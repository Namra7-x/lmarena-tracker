import gzip
import json
import re
from collections import Counter

from feeds import SOURCES, digest

RULES = [
    ("DEPENDENCIES", r"dependencies|devdependencies|node_modules/|requirements\.txt"),
    (
        "MODELS",
        r"\bmodels?\b|model[_-]?(id|slug|name|alias|capabilit)|context[_-]?window|max[_-]?output|modalities",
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
    if "node_modules/" in path:
        return "DEPENDENCIES", "ROUTINE"
    if key.startswith("release note/") and kind == "UNKNOWN":
        kind = "FEATURES"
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
    if key.startswith(("release note/", "declaration/")):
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
        for k in ["records", "unique", "native", "structured", "text", "model_fields"]:
            if old.get(k, 0) and (
                new.get(k, 0) == 0 or (old[k] > 20 and not 0.5 <= new[k] / old[k] <= 4)
            ):
                raise ValueError("coverage drift " + k)


class Files:
    def __init__(self, root, prefix, limit=44000000):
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
    files = Files(root, f"{source['lab']}_{name}_{version}")
    totals = Counter()
    top = []
    high = Counter()
    fingerprints = []
    header = f"{name} · {version}\n{source['url']}"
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
                files.write(
                    "HISTORY",
                    f"Possible rename only • {oldkey} → {newkey} shares {value}\n{path}\n{header}",
                )
        sql = """select c.*,m.before from changes c left join mods m using(path,field) where m.before is null or c.n>0"""
        important_seen = set()
        for path, key, value, n, old, first, before in db.execute(sql):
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
            detail = f"{before} → {value}" if before is not None else value
            if before is not None:
                old = db.execute(
                    "select n from prior where path=? and field=? and value=?",
                    (path, key, before),
                ).fetchone()[0]
                if "default" in key.lower():
                    totals["DEFAULT_CHANGED"] += 1
            label = f"{change} · {kind} · {confidence}"
            evidence = f"{label}\n{detail}\n{path} • {key}\nOccurrences {old} → {n}\nFirst observed in {first or version}\n{header}"
            files.write("ALL_CHANGES", evidence)
            files.write(kind, evidence)
            if change == "REINTRODUCED":
                files.write("HISTORY", evidence)
            if change == "REMOVED":
                files.write("REMOVED", evidence)
            if (
                confidence == "STRONG_EVIDENCE"
                and change != "COUNT_CHANGED"
                and not (change == "REMOVED" and key.startswith("release note/"))
                and len(detail) < 600
            ):
                fingerprint = digest(kind + change + key + detail)
                if fingerprint in important_seen:
                    continue
                important_seen.add(fingerprint)
                group = "MODELS" if kind == "MODELS" else "FEATURES"
                msg = f"{change.title()} {kind.lower()} reference in published material. Availability is unverified.\n{evidence}"
                files.write("IMPORTANT_" + group, msg)
                high[group] += 1
                if len(top) < 6:
                    top.append(
                        f"{change.title()} · {key if key != 'line' else kind} · {detail}"[
                            :230
                        ]
                    )
                    fingerprints.append(fingerprint)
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
    files.write(
        "COVERAGE",
        header
        + "\nSupported content only\n"
        + json.dumps(stats, indent=2)
        + "\n"
        + json.dumps(totals, indent=2),
    )
    files.close()
    return {
        "counts": dict(totals),
        "important": dict(high),
        "top": top,
        "fingerprints": fingerprints,
        "parts": dict(files.parts),
    }
