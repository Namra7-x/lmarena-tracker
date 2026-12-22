"""Optional offline parsers for public declarations and native file metadata."""

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

SCRIPT = Path(__file__).parent / "tooling" / "extract.mjs"


def declarations(text):
    import tree_sitter_python
    from tree_sitter import Language, Parser

    tree = Parser(Language(tree_sitter_python.language())).parse(text.encode())
    if tree.root_node.has_error:
        raise ValueError("syntax")
    stack = [(tree.root_node, "exports")]
    while stack:
        node, scope = stack.pop()
        if node.type in ("function_definition", "class_definition"):
            name = node.child_by_field_name("name").text.decode()
            if name.startswith("_"):
                continue
            if node.type == "function_definition":
                yield "/parsed/method/" + scope, name
                continue
            scope = name
        if node.type == "assignment":
            target = node.child_by_field_name("left")
            if target.type != "identifier":
                continue
            name = target.text.decode()
            if scope != "exports" and not name.startswith("_"):
                yield "/parsed/field/" + scope, name
            if "Literal[" in node.text.decode():
                for value in re.findall(
                    r"""["']([a-zA-Z][\w./:-]{1,128})["']""", node.text.decode()
                ):
                    yield "/parsed/choice/" + name, value
            continue
        if node.type in (
            "module",
            "block",
            "class_definition",
            "decorated_definition",
            "expression_statement",
        ):
            stack.extend((child, scope) for child in node.named_children)


class Structural:
    def __init__(self, ins):
        self.ins = ins
        self.batch = []
        self.size = 0
        self.enabled = (
            SCRIPT.parent / "node_modules" / "oxc-parser"
        ).exists() and shutil.which("node")

    def parse(self, name, text):
        ext = name.split(".")[-1]
        stats = self.ins.stats
        if ext not in (
            "ts",
            "js",
            "cjs",
            "mjs",
            "py",
            "pyi",
            "proto",
            "yaml",
            "yml",
        ) or re.search(r"(^|/)(node_modules|vendor|asar/@[^/]+)/", name):
            return
        if len(text) > 3_000_000:
            stats["parser_size_skipped"] += 1
            return
        try:
            if ext in ("py", "pyi"):
                for k, v in declarations(text):
                    self.ins.add(name, k, v)
                stats["python_parsed"] += 1
            elif ext in ("yaml", "yml"):
                import yaml

                from inspect_release import leaves

                if any(isinstance(t, yaml.tokens.AliasToken) for t in yaml.scan(text)):
                    raise ValueError("aliases")
                for k, v in leaves(yaml.load(text, Loader=yaml.BaseLoader)):
                    self.ins.add(name, "/parsed/schema" + k, v)
                stats["yaml_parsed"] += 1
            elif self.enabled:
                self.batch.append((name, json.dumps([ext, text], ensure_ascii=False)))
                self.size += len(text)
                if self.size >= 8_000_000 or len(self.batch) >= 500:
                    self.flush()
            else:
                stats["parser_unavailable"] += 1
        except Exception:  # noqa: BLE001 - library parser failures retain independent text extraction
            stats["parser_fallback"] += 1

    def flush(self):
        if not self.batch:
            return
        batch, self.batch = self.batch, []
        self.size = 0
        with tempfile.TemporaryFile() as out:
            try:
                subprocess.run(
                    ["node", "--max-old-space-size=768", str(SCRIPT)],
                    input=("\n".join(x[1] for x in batch) + "\n").encode(),
                    stdout=out,
                    stderr=subprocess.DEVNULL,
                    timeout=75,
                    check=True,
                )
            except (OSError, subprocess.SubprocessError):
                self.ins.stats["parser_fallback"] += len(batch)
                return
            out.seek(0)
            for name, _ in batch:
                records = json.loads(out.readline())
                if records is None:
                    self.ins.stats["parser_fallback"] += 1
                    continue
                self.ins.stats["syntax_parsed"] += 1
                for key, value in records:
                    self.ins.add(name, key, value)


def native_header(ins, f, name):
    # Header metadata only. Do not run the binary or follow library paths.
    try:
        import lief

        buf = f.read(64)
        if buf.startswith(b"\x7fELF"):
            arch = lief.ELF.ARCH(
                int.from_bytes(buf[18:20], "little" if buf[5] == 1 else "big")
            ).name
            ins.add(name, "/parsed/native/architecture", arch)
        exe = shutil.which("llvm-readobj")
        if exe and f.seekable() and hasattr(f, "fileno"):
            f.seek(0)
            output = subprocess.check_output(
                [exe, "--file-headers", "-"],
                stdin=f,
                stderr=subprocess.DEVNULL,
                timeout=15,
            )
            for key, value in re.findall(
                r"^(Format|Arch|AddressSize): ([\w-]+)$", output.decode(), re.MULTILINE
            ):
                ins.add(name, "/parsed/native/" + key, value)
        ins.stats["native_headers"] += 1
    except (
        ImportError,
        OSError,
        ValueError,
        subprocess.SubprocessError,
        AttributeError,
    ):
        ins.stats["header_fallback"] += 1
    finally:
        f.seek(0)
