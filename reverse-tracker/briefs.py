"""Bounded, evidence-first reading lists for Telegram. Full records stay in the internal comparison archive."""

import re
import textwrap

from feeds import SOURCES

GROUPS = ("MODELS", "FEATURES")
CATEGORIES = {
    "MODELS",
    "FEATURES",
    "FLAGS",
    "TOOLS",
    "SETTINGS",
    "RPC",
    "UI",
    "COMPONENT",
    "EXPERIMENTS",
    "ANNOUNCEMENTS",
    "CAPABILITIES",
    "COMMANDS",
    "API",
    "LIMITS",
    "PRICING",
}
CHANGES = {
    "ADDED": "Added",
    "MODIFIED": "Changed",
    "REMOVED": "Removed",
    "REINTRODUCED": "Returned",
    "COUNT_CHANGED": "Count changed",
}
KINDS = {
    "COMPONENT": "bundled version",
    "EXPERIMENTS": "experimental option",
    "ANNOUNCEMENTS": "release note",
    "CAPABILITIES": "capability",
    "COMMANDS": "command",
    "API": "public interface",
    "LIMITS": "limit",
    "PRICING": "pricing reference",
    "MODELS": "model reference",
    "FEATURES": "feature",
    "FLAGS": "flag",
    "TOOLS": "tool",
    "SETTINGS": "setting",
    "RPC": "RPC",
    "UI": "interface text",
    "DEPENDENCIES": "dependency",
    "UNKNOWN": "unclassified",
}
LEVELS = {
    "STRONG_EVIDENCE": "Direct evidence",
    "PROBABLE": "Probable",
    "POSSIBLE": "Possible",
}
WIDTH = 42


def wrap(value):
    return textwrap.fill(value, WIDTH, break_long_words=False, break_on_hyphens=False)


def readable(value):
    # Do not split an identifier or show an arbitrary slice of a minified bundle.
    return (
        0 < len(value) <= 220
        and value.isprintable()
        and not re.search(r"\S{81}|[a-fA-F0-9]{24}|[{};<>]|=>|\\x[0-9a-fA-F]{2}", value)
    )


def display_field(key):
    if not key or key.startswith("release note/"):
        return ""
    return " › ".join(
        k for k in key.strip("/").split("/") if k not in ("[]", "declaration", "parsed")
    )


def explain(item):
    detail = item["detail"]
    label = display_field(item["field"])
    if item["field"] == "/parsed/method/exports":
        return f"Public function · {detail}"
    if item["field"].startswith("/parsed/"):
        _, _, kind, scope = item["field"].split("/", 3)
        action = "no longer lists" if item["change"] == "REMOVED" else "lists"
        if kind in ("field", "method", "choice", "enum", "RPC", "message"):
            noun = {
                "choice": "option",
                "enum": "value",
                "RPC": "RPC method",
                "message": "field",
            }.get(kind, kind)
            return f"{scope} {action} the {noun} {detail}."
    if item["field"].startswith("declaration/") and label != detail:
        return f"{label} {'no longer lists' if item['change'] == 'REMOVED' else 'lists'} {detail}."
    if label and label != detail and item["kind"] != "COMPONENT":
        if detail in ("false → true", "true → false"):
            return f"{label} switched {'on' if detail.endswith('true') else 'off'}\n{detail}"
        if " → " in detail:
            a, b = detail.split(" → ", 1)
            return f"{label} changed from {a} to {b}."
        return label + "\n" + detail
    return detail


def prose(key, detail):
    if key.startswith("release note/"):
        detail = re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", detail).strip(" #*-")
        detail = detail.replace("`", "").replace("**", "")
        detail = re.sub(r"https?://\S+", "", detail).strip()
    elif key.startswith("declaration/"):
        match = re.fullmatch(r"""\s*\|?\s*['"]([\w./: -]+)['"][,;]?""", detail)
        if not match:
            return ""
        detail = match[1]
    elif key.startswith("/"):
        detail = " → ".join(t.strip('"') for t in detail.split(" → "))
    elif key == "line":
        detail = detail.strip().lstrip("-*# ")
    if re.search(
        r"https?://|[/\\]{2}|\w\(|\)\s*[.\[]|[=\[\]`]|(?:^|\s)(?:export|import|const|return|function|var|let|class|def)\s|[a-zA-Z0-9_-]{45}",
        detail,
    ):
        return ""
    return detail


def evidence_kind(key):
    if key.startswith("release note/"):
        return "Release note"
    if key.startswith(("declaration/", "/parsed/")):
        return "Declaration"
    if key.startswith("/"):
        return "Published field"
    if key == "literal":
        return "App text"
    return "Source text"


class Briefs:
    def __init__(self, db):
        self.db = db
        db.execute("""create temp table candidates(
             category, identity, score, change, kind, level, field, detail, origin, path)""")

    def add(self, path, key, detail, kind, change, level, reference=""):
        if (
            change == "MODIFIED"
            and key == "/version"
            and path.endswith("-package.json")
            and "node_modules/" not in path
            and level != "ROUTINE"
            and re.fullmatch(r'"[0-9][\w.+-]+" → "[0-9][\w.+-]+"', detail)
        ):
            kind, level = "COMPONENT", "STRONG_EVIDENCE"
        if (
            re.search(
                r"(^|/)(?:node_modules|vendor|__tests__|fixtures?|examples?|mocks?|test[s]?|asar/@[^/]+)(/|$)",
                path,
                re.IGNORECASE,
            )
            or not path.isprintable()
        ):
            return
        if key == "binary string" and not re.fullmatch(
            r"(?:--[a-z][a-z0-9-]{2,50}|(?:Model|Command|Feature|Tool)(?: ID| name)?[: ][ ]?[\w./-]{2,64})",
            detail,
        ):
            return
        if key == "line" and not path.endswith((".md", ".txt", ".strings")):
            return
        if key == "line" and (
            detail.startswith(("    ", "\t"))
            or detail.strip().startswith(("`", "|", "#", "//"))
        ):
            return
        if key.startswith("release note/") and (len(detail) > 400 or "@" in detail):
            return
        if key.startswith("/parsed/property/") and detail in (
            "true",
            "false",
            "null",
            "undefined",
            "string",
            "number",
        ):
            return
        if re.search(
            r"""^\s*[\w.]+:\s*["']|(?:^|\s)(?:case|if|else|while|for|throw)\s.*:$""",
            detail,
        ):
            return
        detail = prose(key, detail)
        if not detail or re.search(r"[=();{}<>]|https?:|[\w-]{64}", key):
            return
        if change == "COUNT_CHANGED" or level not in LEVELS or kind not in CATEGORIES:
            return
        if (
            not readable(detail)
            or not readable(key)
            or (key.startswith("release note/") and change == "REMOVED")
        ):
            return
        structured = key.startswith(("/", "declaration/", "release note/"))
        # Unstructured text needs to be a standalone label, key or sentence.
        if (
            not structured
            and key != "binary string"
            and (
                len(detail) < 7
                or not re.fullmatch(r"[\w][\w .,'’()?!:/-]*", detail)
                or re.search(
                    r"[a-z]{3}[A-Z][a-z]+[A-Z].*\s|\w{1,5}[A-Z]\d{3}|https?://", detail
                )
                or (
                    " " not in detail
                    and not re.fullmatch(r"[a-zA-Z]\w*(?:[.:-][\w-]+)+", detail)
                )
            )
        ):
            return
        group = "MODELS" if kind == "MODELS" else "FEATURES"
        score = {"STRONG_EVIDENCE": 100, "PROBABLE": 60, "POSSIBLE": 20}[level]
        score += {"MODIFIED": 9, "ADDED": 7, "REINTRODUCED": 6, "REMOVED": 0}[change]
        if key == "literal":
            score += 5
        if kind in ("MODELS", "FLAGS", "FEATURES", "RPC"):
            score += 4
        if " " in detail:
            score += 2
        if kind == "COMPONENT":
            score = 12
        # A move between fingerprinted bundles can create two opposing rows.
        # Keep both in the full reports and omit the pair from the reading list.
        identity = (key if structured else "") + "\n" + detail
        if (
            kind == "MODELS"
            and re.fullmatch(r"[\w./:-]+", detail)
            and key.startswith(("declaration/", "/parsed/choice/"))
        ):
            identity = "model-choice/" + detail
            if key.startswith("/parsed/"):
                score += 2
        self.db.execute(
            "insert into candidates values(?,?,?,?,?,?,?,?,?,?)",
            (
                group,
                identity,
                score,
                change,
                kind,
                level,
                key if structured else "",
                detail,
                evidence_kind(key) + (" · " + reference if reference else ""),
                path,
            ),
        )

    def finish(self):
        out = {}
        self.selected = []
        for group in GROUPS:
            rows = self.db.execute(
                """with ranked as (
                select *,row_number() over(partition by identity order by score desc, path, field) as pos,
                min(change='REMOVED') over(partition by identity) as lo,
                max(change='REMOVED') over(partition by identity) as hi
                from candidates where category=?)
                select change,kind,level,field,detail,origin,path from (
                select *,row_number() over(partition by kind order by score desc,length(detail),identity) as rank
                from ranked where pos=1 and lo=hi) where rank<=60
                order by score desc, length(detail), identity""",
                (group,),
            )
            out[group] = [
                {
                    "change": c,
                    "kind": k,
                    "level": l,
                    "field": f,
                    "detail": d,
                    "origin": o,
                    "source": p if len(p) <= 105 else "…/" + p.rsplit("/", 1)[-1][-95:],
                }
                for c, k, l, f, d, o, p in rows
            ]
            self.selected.extend(out[group])
            out[group] = out[group][:8]
        self.db.execute("drop table candidates")
        return out


def validate_briefs(data, clean):
    if not isinstance(data, dict) or set(data) != set(GROUPS):
        raise ValueError("invalid reading lists")
    for group, items in data.items():
        if not isinstance(items, list) or len(items) > 8:
            raise ValueError("invalid reading list size")
        for i in items:
            if (
                not isinstance(i, dict)
                or i.keys()
                != {"change", "kind", "level", "field", "detail", "origin", "source"}
                or i["kind"] not in CATEGORIES
                or (group == "MODELS") != (i["kind"] == "MODELS")
                or i["level"] not in LEVELS
                or i["change"] not in CHANGES
                or not all(
                    isinstance(v, str)
                    and len(v) <= 220
                    and v.isprintable()
                    and clean(v)
                    for v in i.values()
                )
            ):
                raise ValueError("invalid reading list entry")


def title(item):
    label = KINDS[item["kind"]]
    if item["kind"] == "MODELS" and re.search(
        r"model[ ._-]?picker", item["detail"], re.IGNORECASE
    ):
        label = "model picker text"
    if item["kind"] == "FLAGS" and "default" in item["field"].lower():
        label = "flag default"
    return f"{CHANGES[item['change']]} · {label}"


def platform(source):
    return {"atom": "Release notes", "doc": "Documentation", "pypi": "PyPI"}.get(
        source["platform"], source["platform"]
    )


def public_link(source, row):
    if source["kind"] == "atom" and row.get("tag"):
        return source["url"].removesuffix(".atom") + "/tag/" + row["tag"]
    return source["url"]


def brief_text(job, group):
    result = job["result"]
    items = result["briefs"][group]
    previous = result.get("previous") or job.get("previous")

    row = job["row"]
    name = job["name"]
    source = SOURCES[name]
    lines = [
        f"{name}  /  {group.title()}",
        f"{previous or 'First snapshot'} → {row['version']}",
        f"{platform(source)} · {row['channel']}",
        "",
        "─" * 30,
    ]
    if items:
        if all(i["kind"] == "ANNOUNCEMENTS" for i in items):
            lines += ["From the publisher’s release notes", ""]
        elif all(i["kind"] == "COMPONENT" for i in items):
            lines += [
                wrap(
                    "The bundled software changed version. No feature rollout is confirmed."
                ),
                "",
            ]
        else:
            lines += [
                wrap("Published references only. Availability is unconfirmed."),
                "",
            ]
        for number, item in enumerate(items, 1):
            lines.extend(
                [
                    f"{number:02d}  {title(item)}",
                    f"{LEVELS[item['level']]} · {item['origin']}",
                ]
            )
            lines.extend([wrap(line) for line in explain(item).splitlines()])
            lines.extend(["", "─" * 30])
    elif result.get("reused"):
        lines.append(wrap("The package is identical to the previous version."))
    elif not result.get("previous"):
        lines.append(
            wrap(
                "First validated snapshot. Future versions will use this comparison point."
            )
        )
    else:
        lines.append(
            wrap(
                "No clear "
                + ("model" if group == "MODELS" else "feature")
                + " change stood out in the supported files."
            )
        )
    lines += [
        "",
        wrap(
            f"{result['stats']['records']:,} records inspected. Up to eight distinct findings are shown here."
        ),
        "",
        public_link(source, row),
    ]
    return "\n".join(lines) + "\n"
