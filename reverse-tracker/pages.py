"""Plain-text pages, generated before delivery. No raw changes reach these renderers."""

import json
import re
from collections import defaultdict

from briefs import CHANGES, LEVELS, brief_text, explain, title, wrap
from feeds import SOURCES

PAGES = (
    "MODELS",
    "FEATURES",
    "FLAGS",
    "EXPERIMENTS",
    "ANNOUNCEMENTS",
    "CAPABILITIES",
    "TOOLS",
    "COMMANDS",
    "SETTINGS",
    "RPC",
    "API",
    "UI",
    "LIMITS",
    "PRICING",
    "REMOVED",
    "HISTORY",
    "UNKNOWN",
    "EVIDENCE",
    "COVERAGE",
    "ALL_CHANGES",
)
MAX_MENU = 4_000_000


def render(files, items, stats, counts, unknown):
    rows = defaultdict(list)
    for item in items:
        kind = item["kind"]
        page = "FEATURES" if kind == "COMPONENT" else kind
        text = "\n".join(
            [
                title(item),
                *(wrap(line) for line in explain(item).splitlines()),
                "",
                LEVELS[item["level"]] + " · " + item["origin"],
            ]
        )
        rows[page].append(text)
        if item["change"] == "REMOVED":
            rows["REMOVED"].append(text)
        if item["change"] == "REINTRODUCED":
            rows["HISTORY"].append(text)
        if item["origin"].startswith("Release note") and page != "ANNOUNCEMENTS":
            rows["ANNOUNCEMENTS"].append(text)
        if item["level"] == "STRONG_EVIDENCE":
            group = "MODELS" if kind == "MODELS" else "FEATURES"
            rows["IMPORTANT_" + group].append(text)
        rows["EVIDENCE"].append(text)
    rows["COVERAGE"] = [
        "Supported content only. Unreadable or unselected material may contain other changes."
    ] + [
        k.replace("_", " ").capitalize() + f"   {v:,}" for k, v in sorted(stats.items())
    ]
    rows["ALL_CHANGES"] = [
        "Comparison totals across all supported records. One change may count in multiple sections."
    ] + [
        k.replace("_", " ").capitalize() + f"   {v:,}"
        for k, v in sorted(counts.items())
    ]
    rows["ALL_CHANGES"] += rows["EVIDENCE"][:30]
    if counts.get("UNKNOWN"):
        rows["UNKNOWN"] = [
            wrap(
                f"{counts['UNKNOWN']:,} changes lacked reliable context. They remain in the internal comparison archive. No product claim can be made from these alone."
            )
        ]
        rows["UNKNOWN"].extend(
            f"{scope} · {CHANGES[change]}   {n:,}"
            for (scope, change), n in unknown.most_common()
        )
    if counts.get("POSSIBLE_RENAME"):
        rows["HISTORY"].append(
            wrap(
                f"{counts['POSSIBLE_RENAME']:,} pairs share a value under different names. These are possible renames only."
            )
        )
    for page, entries in rows.items():
        if not entries:
            continue
        if page not in ("ALL_CHANGES", "COVERAGE", "UNKNOWN"):
            files.write(
                page,
                wrap(
                    "Selected published evidence. A reference does not confirm availability. Up to 60 entries per category."
                ),
            )
        for i, text in enumerate(entries[:60], 1):
            files.write(page, f"{i:02d}   " + text + "\n" + "─" * 30)
        if len(entries) > 60:
            files.write(page, f"{len(entries) - 60:,} further entries kept internally.")


def menu(root, job, result):
    # Fixed names, never paths supplied by an archive.
    name = job["name"]
    source = SOURCES[name]
    version = job["row"]["version"]
    prefix = re.sub(r"[^A-Za-z0-9_.-]", "_", f"{source['lab']}_{name}_{version}")
    data = {}
    for category in PAGES:
        filename = f"{prefix}_{category}.txt"
        if result["parts"].get(category) != 1:
            if category in ("MODELS", "FEATURES"):
                data[category] = {
                    "filename": filename,
                    "text": brief_text(dict(job, result=result), category),
                }
            continue
        path = root / "reports" / ("COVERAGE.txt" if result.get("reused") else filename)
        text = path.read_text()
        if not text.strip() or len(text.encode()) > 400000:
            raise ValueError("invalid page")
        data[category] = {"filename": filename, "text": text}
    raw = json.dumps(data, ensure_ascii=False).encode()
    if not data or len(raw) > MAX_MENU:
        raise ValueError("invalid menu")
    (root / "menu.json").write_bytes(raw)
    result["pages"] = list(data)
