"""Bounded streaming inspection. Archive member names never become filesystem paths."""

import json
import re
import shutil
import sqlite3
import stat
import struct
import subprocess
import tarfile
import tempfile
import zipfile
from collections import Counter
from functools import lru_cache
from pathlib import Path

from feeds import SOURCES
from structured import Structural, native_header

TEXT = (
    ".ts",
    ".js",
    ".mjs",
    ".cjs",
    ".py",
    ".pyi",
    ".proto",
    ".rs",
    ".md",
    ".yaml",
    ".yml",
    ".txt",
    ".json",
    ".toml",
    ".graphql",
    ".strings",
    ".html",
    ".css",
    ".xml",
)
EMAIL = re.compile(r"(?i)[\w.+-]{1,80}@[\w.-]+\.\w+")
UNSAFE_CONTROL = re.compile(r"[\x00-\x08\u202a-\u202e\u2066-\u2069]")
PRIVATE = re.compile(
    r'(?i)(?:(?:gh[pousr]_|github_pat_|sk-|AIza|eyJ)[\w.-]{16,}|-----BEGIN .*PRIVATE|(?:password|secret|authorization|api[_-]?key|access_token)["\s]*[:=]\s*["\x27]?[^\s]{6,}|https?://\S+\?\S+=|\d{7,20}:[\w-]{30,})'
)


def clean(s):
    # Avoid the email regex's backtracking on millions of strings without @.
    return not (
        ("@" in s and EMAIL.search(s)) or PRIVATE.search(s) or UNSAFE_CONTROL.search(s)
    )


@lru_cache(maxsize=4096)
def field_info(key):
    sensitive = not clean(key) or bool(
        re.search(
            r"(?i)/(password|secret|authorization|api[_-]?key|access[_-]?token)$",
            key,
        )
    )
    model = key.startswith("/") and bool(
        re.search(r"(?i)/(models?|model[_-]?id|model[_-]?slug)(/|$)", key)
    )
    return sensitive, model


def leaves(j, key=""):
    if isinstance(j, dict) and j:
        for k, v in j.items():
            yield from leaves(v, key + "/" + k.replace("~", "~0").replace("/", "~1"))
    elif isinstance(j, list) and j:
        for v in j:
            yield from leaves(v, key + "/[]")
    else:
        yield key, json.dumps(j, ensure_ascii=False)


def database(path):
    db = sqlite3.connect(path)
    db.execute("pragma temp_store=file")
    db.execute("pragma cache_size=-98304")
    db.execute(
        "create table records(path text, field text, value text, n integer, primary key(path,field,value)) without rowid"
    )
    return db


class Inspector:
    def __init__(self, db):
        self.db = db
        self.stats = Counter()
        self.structure = Structural(self)

    def add(self, path, key, val):
        if not val.strip():
            return
        if len(val) > 64000 or len(key) > 2000:
            self.stats["oversized"] += 1
            return
        sensitive, model = field_info(key)
        if sensitive or not clean(val):
            self.stats["redacted"] += 1
            return
        self.db.execute(
            "insert into records values(?,?,?,1) on conflict do update set n=n+1",
            (path, key, val),
        )
        self.stats["records"] += 1
        if model:
            self.stats["model_fields"] += 1

    def member(self, name, size, f):
        self.stats["members"] += 1
        self.stats["expanded"] += size
        if (
            self.stats["members"] > 130000
            or self.stats["expanded"] > 8_000_000_000
            or size < 0
        ):
            raise ValueError("expansion limit")
        path = Path(name)
        if path.is_absolute() or ".." in path.parts or "\\" in name or len(name) > 700:
            raise ValueError("invalid member")
        if not clean(name):
            self.stats["redacted"] += 1
            return
        name = re.sub(r"^(\./|package/|extension/)", "", name)
        if name.endswith(".asar"):
            with tempfile.TemporaryFile() as tmp:
                shutil.copyfileobj(f, tmp)
                tmp.seek(0)
                self.asar(tmp, size)
        elif name.endswith(TEXT):
            if size > 100_000_000:
                raise ValueError("text limit")
            buf = f.read(size)
            if len(buf) != size:
                raise ValueError("truncated")
            if buf.startswith(b"bplist00") and name.endswith(".strings"):
                import plistlib

                for key, val in leaves(plistlib.loads(buf)):
                    self.add(name, key, val)
                self.stats["structured"] += 1
                return
            try:
                text = buf.decode(
                    "utf-16"
                    if buf.startswith((b"\xff\xfe", b"\xfe\xff"))
                    else "utf-8-sig"
                )
            except UnicodeDecodeError:
                if name.endswith(".json"):
                    raise
                self.stats["unsupported"] += 1
                return
            if name.endswith(".json"):
                try:
                    j = json.loads(text)
                except json.JSONDecodeError:
                    if Path(name).name in ("manifest.json", "package.json"):
                        raise
                    self.stats["text_fallback"] += 1
                else:
                    for key, val in leaves(j):
                        self.add(name, key, val)
                    self.stats["structured"] += 1
                    return
            self.structure.parse(name, text)
            header = ""
            for line in text.splitlines():
                if name.endswith(".md") and line.startswith("#"):
                    header = line.strip("# ")[:160]

                if name.endswith((".js", ".mjs", ".cjs")) and len(line) > 1500:
                    self.stats["minified_lines"] += 1
                    for m in re.finditer(r"""(["'])([^'"\n]{3,2048})\1""", line):
                        self.add(name, "literal", m[2])
                else:
                    self.add(name, "line", line)
                    if name.endswith((".d.ts", ".ts", ".py", ".pyi", ".proto", ".rs")):
                        decl = re.match(
                            r"^\s*(?:export |pub |readonly |async )*(?:type|interface|enum|class|def|function|rpc|message|struct)\s+(\w+)",
                            line,
                        )
                        if decl:
                            header = decl[1]
                        if (
                            header
                            and re.search(
                                r"model|capabilit|config|flag|method|tool|command|feature|request|notification",
                                header,
                                re.IGNORECASE,
                            )
                            and re.match(r"^\s*(?:\||[\x22\x27]|\w+\??\s*:)", line)
                        ):
                            self.add(name, "declaration/" + header, line)
                    if (
                        name == "public.md"
                        and ("Changelog" in self.product or "Releases" in self.product)
                        and len(line.strip()) > 5
                        and (
                            line.startswith(("- ", "* ", "### "))
                            or (
                                "Releases" in self.product
                                and line != text.split("\n", 1)[0]
                                and not line.startswith("#")
                            )
                        )
                    ):
                        self.add(name, "release note/" + header, line)

            self.stats["text"] += 1
        elif size > 1000000:
            with tempfile.TemporaryFile() as tmp:
                shutil.copyfileobj(f, tmp)
                tmp.seek(0)
                if tmp.read(4) in [
                    b"\x7fELF",
                    b"\xcf\xfa\xed\xfe",
                    b"\xca\xfe\xba\xbe",
                ]:
                    tmp.seek(0)
                    self.native(tmp, name)
                else:
                    self.stats["unsupported"] += 1
        else:
            self.stats["unsupported"] += 1

    def native(self, f, name):
        native_header(self, f, name)
        with subprocess.Popen(
            ["strings", "-a", "-n", "7"], stdin=f, stdout=subprocess.PIPE
        ) as proc:
            for raw in proc.stdout:
                self.add(name, "binary string", raw.decode("ascii").rstrip("\n"))
            proc.stdout.close()
            if proc.wait():
                raise ValueError("strings")
        self.stats["native"] += 1

    def asar(self, f, size):
        _, span, _, n = struct.unpack("<4I", f.read(16))
        if not 0 < n <= min(span, 32000000):
            raise ValueError("asar header")

        def visit(files, prefix):
            for name, entry in files.items():
                path = prefix + name
                if "files" in entry:
                    visit(entry["files"], path + "/")
                elif "offset" in entry:
                    pos = 8 + span + int(entry["offset"])
                    length = entry["size"]
                    if pos < 8 + span or length < 0 or pos + length > size:
                        raise ValueError("asar bounds")
                    if path.endswith(TEXT):
                        f.seek(pos)
                        self.member(path, length, f)
                    else:
                        self.stats["unsupported"] += 1
                else:
                    self.stats["links"] += 1

        visit(json.loads(f.read(n))["files"], "asar/")

    def archive(self, path, name, row):
        self.product = name
        s = SOURCES[name]
        k = s["kind"]
        if k in ("doc", "atom"):
            with path.open("rb") as f:
                self.member(
                    "public." + (s["url"].split(".")[-1] if k == "doc" else "md"),
                    path.stat().st_size,
                    f,
                )
        elif k == "native":
            with path.open("rb") as f:
                if f.read(4) != b"\x7fELF":
                    raise ValueError("expected ELF")
                f.seek(0)
                self.native(f, "cli")
        elif row["url"].endswith((".dmg", ".pkg")):
            # Only stream selected contents. Never materialize untrusted paths.
            self.disk_image(path)
        elif k == "vsix" and not zipfile.is_zipfile(path):
            import gzip

            with gzip.open(path) as f, tempfile.NamedTemporaryFile() as tmp:
                shutil.copyfileobj(f, tmp)
                tmp.flush()
                if not zipfile.is_zipfile(tmp.name):
                    raise ValueError("vsix")
                return self.archive(Path(tmp.name), name, row)
        elif zipfile.is_zipfile(path):
            with zipfile.ZipFile(path) as z:
                if k in ("vsix", "chrome"):
                    m = json.loads(
                        z.read(
                            "manifest.json"
                            if k == "chrome"
                            else "extension/package.json"
                        )
                    )
                    if m["version"] != row["version"]:
                        raise ValueError("extension version")
                for item in z.infolist():
                    if item.is_dir() or stat.S_ISLNK(item.external_attr >> 16):
                        self.stats["links"] += 1
                        continue
                    with z.open(item) as f:
                        self.member(item.filename, item.file_size, f)
        else:
            with tarfile.open(path, mode="r|gz") as tar:
                for item in tar:
                    if item.isfile():
                        with tar.extractfile(item) as f:
                            self.member(item.name, item.size, f)
                    else:
                        self.stats["links"] += 1
        self.structure.flush()
        self.stats["parser_generation"] = 1
        if not self.stats["records"]:
            raise ValueError("empty extraction")
        self.stats["unique"] = self.db.execute(
            "select count(*) from records"
        ).fetchone()[0]
        self.db.commit()
        return dict(self.stats)

    def disk_image(self, path, depth=0):
        if depth > 3:
            raise ValueError("nested image")
        exe = shutil.which("7zz") or "7z"
        listing = subprocess.check_output(
            [exe, "l", "-slt", "-ba", str(path)], timeout=100, stderr=subprocess.DEVNULL
        ).decode()
        paths = re.findall(r"^Path = (.*)$", listing, re.MULTILINE)
        targets = [
            p
            for p in paths
            if p.endswith(
                (
                    ".asar",
                    ".hfs",
                    ".apfs",
                    "Payload",
                    "Payload~",
                    "Payload.cpio",
                    ".app.zip",
                )
            )
            or ("/Contents/MacOS/" in p and "/Frameworks/" not in p)
        ]
        # Some editors ship their application outside ASAR. Select the main
        # bundles and public configuration by size and location.
        loose = [
            (int(size), p)
            for p, size in re.findall(
                r"^Path = (.*)\n(?:Folder = [+-]\n)?Size = (\d+)", listing, re.MULTILINE
            )
            if "/Resources/app/" in p
            and "/node_modules/" not in p
            and p.endswith((".js", ".json", ".mjs"))
        ]
        targets += list(
            dict.fromkeys(
                [
                    p
                    for _, p in loose
                    if p.endswith(("/app/product.json", "/app/package.json"))
                ]
                + [p for _, p in sorted(loose, reverse=True)[:10]]
            )
        )
        self.stats["image_entries_unselected"] += len(paths) - len(targets)
        if not 0 < len(targets) < 24:
            raise ValueError("unsupported image")
        self.stats["selective_images"] += 1
        for p in targets:
            if ".." in Path(p).parts or p.startswith(("@", "-", "/")):
                raise ValueError("image path")
            with tempfile.NamedTemporaryFile() as tmp:
                subprocess.run(
                    [exe, "x", "-so", "-spd", str(path), p],
                    stdout=tmp,
                    stderr=subprocess.DEVNULL,
                    timeout=180,
                    check=True,
                )
                n = tmp.tell()
                tmp.seek(0)
                if p.endswith(".app.zip"):
                    self.archive(Path(tmp.name), self.product, {"url": p})
                elif (
                    p.endswith((".asar", ".js", ".json", ".mjs"))
                    or "/Contents/MacOS/" in p
                ):
                    self.member(p, n, tmp)
                else:
                    self.disk_image(Path(tmp.name), depth + 1)
