import gzip
import json
import re
from collections import Counter

from briefs import Briefs, explain, public_link, title
from feeds import SOURCES, digest
from pages import render

RULES = [
    ("DEPENDENCIES", r"dependencies|devdependencies|node_modules/|requirements\.txt"),
    ("PRICING", r"\bpricing\b|price[_-]?per|cost[_-]?per"),
    ("LIMITS", r"context[_-]?window|max[_-]?(?:output|tokens)|rate[_-]?limit"),
    ("CAPABILITIES", r"capabilit|modalities"),
    ("EXPERIMENTS", r"experiment(?:al|s)?\b|beta[_-]?flag"),
    ("COMMANDS", r"\bcommands?\b|^/parsed/command"),
    (
        "MODELS",
        r"\bmodels?\b|model[_-]?(id|slug|name|alias|capabilit|picker|catalog|list|selector|family|display)|context[_-]?window|max[_-]?output|modalities",
    ),
    ("RPC", r"\brpc\b|jsonrpc|/method\b|\.proto\b|servernotification|clientrequest"),
    ("FLAGS", r"flags?\b|experimental|(?:^|\s)--[a-z]"),
    ("TOOLS", r"\btools?\b|tool[_-]?call|commands?\b"),
    ("SETTINGS", r"config|settings?|default|reasoning|/enum/"),
    (
        "FEATURES",
        r"feature|capabilit|export (type|class|function|interface)|\b(def|class|enum) \w+|^(added|introducing)",
    ),
    ("UI", r"locales?/|i18n|\.strings|displayname"),
]
PATTERNS = [(k, re.compile(p, re.IGNORECASE)) for k, p in RULES]


def classify(path, key, value):
    context = f"{key} {value}" if key.startswith("/") else f"{path} {key} {value}"
    kind = next((k for k, p in PATTERNS if p.search(context)), "UNKNOWN")
    if key.startswith(("/parsed/method/", "/parsed/field/")):
        kind = "API"
    if key.startswith(("/parsed/choice/", "declaration/")) and re.search(
        r"(?:Model|model)(?:Id|ID|Slug|Name|Alias)?$", key
    ):
        kind = "MODELS"
    if key.startswith("/parsed/native/"):
        return "UNKNOWN", "ROUTINE"
    if "node_modules/" in path:
        return "DEPENDENCIES", "ROUTINE"
    if key.startswith("release note/"):
        kind = "ANNOUNCEMENTS"
    if key.startswith("/parsed/") and kind == "UNKNOWN":
        kind = "API"
    if key.startswith("declaration/") and kind == "UNKNOWN":
        kind = "SETTINGS"
    if kind == "UNKNOWN":
        return kind, "UNKNOWN"
    if kind == "DEPENDENCIES" or re.search(
        r"example|fixture|test[s_/.-]|placeholder|mock|sample",
        path + " " + context,
        re.IGNORECASE,
    ):
        return kind, "ROUTINE"
    if key.startswith(("/parsed/property/", "/parsed/call/")):
        return kind, "POSSIBLE"
    if key.startswith(("release note/", "declaration/", "/parsed/")):
        return kind, "STRONG_EVIDENCE"
    if key in ("binary string", "literal"):
        return kind, "POSSIBLE"
    if re.search(
        r"/(models?|model_id|modelId|flags|capabilities|method|commands|configuration|tools)(/|$)",
        key,
        re.IGNORECASE,
    ) or re.search(
        r"^\s*(rpc\s+\w+|export (type|interface|class|function) \w+|(?:async )?def \w+\()",
        value,
    ):
        return kind, "STRONG_EVIDENCE"
    return kind, "PROBABLE"


def validate(old, new):
    if new.get("records", 0) < 1:
        raise ValueError("empty")
    if old:
        for k in ("syntax_parsed", "python_parsed", "yaml_parsed"):
            if old.get(k, 0) and new.get(k, 0) < old[k] * 0.5:
                raise ValueError("parser coverage drift " + k)
        for k in ["records", "unique", "native", "structured", "text", "model_fields"]:
            if old.get(k, 0) and (
                new.get(k, 0) == 0 or (old[k] > 20 and not 0.5 <= new[k] / old[k] <= 4)
            ):
                raise ValueError("coverage drift " + k)


class Files:
    def __init__(self, root, prefix, limit=44000000, header=""):
        self.header = header
        self.root = root
        self.prefix = re.sub(r"[^A-Za-z0-9_.-]", "_", prefix)
        self.limit = limit
        self.files = {}
        self.parts = Counter()

    def write(self, category, text):
        data = (text + "\n\n").encode()
        if len(data) > self.limit:
            raise ValueError("report record too large")
        out = self.files.get(category)
        if not out or out.tell() + len(data) > self.limit:
            if out:
                out.close()
            self.parts[category] += 1
            suffix = "" if self.parts[category] == 1 else f"_{self.parts[category]:03d}"
            out = self.files[category] = (
                self.root / f"{self.prefix}_{category}{suffix}.txt"
            ).open("wb")
            if self.header:
                title = (
                    category
                    if category in ("API", "UI", "RPC")
                    else category.replace("_", " ").title()
                )
                heading = f"{title}  /  Part {self.parts[category]}\n{self.header}\n\n".encode()
                if len(heading) + len(data) > self.limit:
                    raise ValueError("report record too large")
                out.write(heading)
        out.write(data)

    def close(self):
        for f in self.files.values():
            f.close()


def compare(db, previous, root, name, row, stats):
    """Snapshot contains current counts plus first-observed versions of past records."""
    db.execute(
        "create table prior(path,field,value,n,first, primary key(path,field,value)) without rowid"
    )
    if previous:
        with gzip.open(previous, "rt", encoding="utf8") as f:
            db.executemany("insert into prior values(?,?,?,?,?)", map(json.loads, f))
        prior = db.execute("select count(*) from prior where n>0").fetchone()[0]
        if not prior:
            raise ValueError("missing baseline")
    version = row["version"]
    source = SOURCES[name]
    url = public_link(source, row)
    header = f"{name} · {version}\n{url}"
    files = Files(root, f"{source['lab']}_{name}_{version}", header=header)
    briefs = Briefs(db)
    totals = Counter()
    unknown = Counter()
    top = []
    high = Counter()
    fingerprints = []
    if previous:
        db.execute(
            "create temp table changes as select path,field,value,records.n as n,coalesce(prior.n,0) as old,prior.first as first from records left join prior using(path,field,value) where records.n!=coalesce(prior.n,0) union all select path,field,value,0,n,first from prior where n>0 and not exists(select 1 from records where path=prior.path and field=prior.field and value=prior.value)"
        )
    if previous:
        db.execute("create index lookup on changes(path,field)")
        db.execute(
            """create temp table mods as select path,field,max(case when n=0 then value end) before,max(case when old=0 then value end) after from changes where field not in ('line','literal','binary string') and instr(field,'[]')=0 group by path,field having count(*)=2 and sum(n=0)=1 and sum(old=0)=1"""
        )
        db.execute("create unique index byfield on mods(path,field)")
        db.execute(
            """create temp table potential as select path,value,max(case when n=0 then field end) oldfield,max(case when old=0 then field end) newfield from changes where field like '/%' and length(value) between 6 and 200 group by path,value having count(*)=2 and sum(n=0)=1 and sum(old=0)=1"""
        )
        for path, value, oldkey, newkey in db.execute("select * from potential"):
            if oldkey != newkey:
                totals["POSSIBLE_RENAME"] += 1
        sql = """select c.*,m.before from changes c left join mods m using(path,field) where m.before is null or c.n>0"""
        with gzip.open(
            root / "evidence.jsonl.gz", "wt", encoding="utf8", compresslevel=1
        ) as archive:
            for number, (path, key, value, n, old, first, before) in enumerate(
                db.execute(sql), 1
            ):
                change = (
                    "MODIFIED"
                    if before is not None
                    else "REMOVED"
                    if not n
                    else "COUNT_CHANGED"
                    if old
                    else "REINTRODUCED"
                    if first
                    else "ADDED"
                )
                totals[change] += 1
                kind, confidence = classify(path, key, value)
                totals[kind] += 1
                if kind == "UNKNOWN":
                    scope = {
                        "line": "Text",
                        "binary string": "Native strings",
                        "literal": "App literals",
                    }.get(key, "Structured fields")
                    unknown[(scope, change)] += 1
                detail = f"{before} → {value}" if before is not None else value
                if before is not None:
                    old = db.execute(
                        "select n from prior where path=? and field=? and value=?",
                        (path, key, before),
                    ).fetchone()[0]
                    if "default" in key.lower():
                        totals["DEFAULT_CHANGED"] += 1
                reference = f"#{number:06d}"
                archive.write(
                    json.dumps(
                        [
                            reference,
                            change,
                            kind,
                            confidence,
                            path,
                            key,
                            before,
                            value,
                            old,
                            n,
                            first or version,
                        ],
                        ensure_ascii=False,
                    )
                    + "\n"
                )
                if source["kind"] == "atom" and change == "REMOVED":
                    continue
                if key.startswith("/parsed/") and stats.get("parser_baseline"):
                    continue
                briefs.add(path, key, detail, kind, change, confidence, reference)

        totals["UNCHANGED"] = (
            prior - totals["MODIFIED"] - totals["REMOVED"] - totals["COUNT_CHANGED"]
        )
        if totals["UNCHANGED"] < 0:
            raise ValueError("invalid counts")
        if (
            prior + totals["ADDED"] + totals["REINTRODUCED"] - totals["REMOVED"]
            != stats["unique"]
        ):
            raise ValueError("accounting mismatch")
    with gzip.open(
        root / "baseline.jsonl.gz", "wt", encoding="utf8", compresslevel=3
    ) as f:
        for rec in db.execute(
            "select path,field,value,records.n,coalesce(prior.first,?) from records left join prior using(path,field,value) union all select path,field,value,0,first from prior where not exists(select 1 from records where records.path=prior.path and records.field=prior.field and records.value=prior.value)",
            (version,),
        ):
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    summary = briefs.finish()
    presentation = totals
    if source["kind"] == "atom":
        # Previous notes describe a different release. Missing sentences are not removals.
        presentation = Counter(
            ANNOUNCEMENTS=sum(i["kind"] == "ANNOUNCEMENTS" for i in briefs.selected)
        )
    render(files, briefs.selected, stats, presentation, unknown)
    for item in briefs.selected:
        if item["level"] != "STRONG_EVIDENCE":
            continue
        group = "MODELS" if item["kind"] == "MODELS" else "FEATURES"
        high[group] += 1
        if len(top) < 6:
            top.append((title(item) + " · " + explain(item))[:230])
            fingerprints.append(
                digest(item["kind"] + item["change"] + item["field"] + item["detail"])
            )
    files.close()
    return {
        "briefs": summary,
        "counts": dict(totals),
        "important": dict(high),
        "top": top,
        "fingerprints": fingerprints,
        "parts": dict(files.parts),
    }
