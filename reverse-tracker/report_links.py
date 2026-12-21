"""Prepare separate authenticated TXT downloads from the validated report set."""

import json
import re
import shutil
import zipfile

from telegram import REPORTS, reports_in


def file_name(job, ref, category):
    if not re.fullmatch("[a-f0-9]{32}", ref) or category not in REPORTS:
        raise ValueError("Invalid report identity")
    label = re.sub("[^A-Za-z0-9_.-]", "_", job["name"] + "_" + job["row"]["version"])
    return f"{label[:120]}_{ref}_{category}.txt"


def stage(work, ref, job=None):
    """Use only tracker-generated TXT, never arbitrary archive paths or baselines."""
    root = work / "links"
    if job is None:
        job = json.loads((work / "request.json").read_text())
        if job["initial"]:
            return
        job["result"] = json.loads((work / "result.json").read_text())
    parts = job["result"]["parts"]
    with (
        zipfile.ZipFile(work / "download.zip")
        if (work / "download.zip").exists()
        else LocalReports(work / "reports") as source
    ):
        reports = reports_in(source, parts)
        for category in REPORTS:
            if not parts.get(category):
                continue
            entries = reports.get(category, [])
            if len(entries) != parts[category]:
                raise ValueError("Missing report part for " + category)
            directory = root / category
            directory.mkdir(parents=True, exist_ok=True)
            dest = directory / file_name(job, ref, category)
            # Materialize a split category as one complete GitHub text file.
            with dest.open("wb") as output:
                for entry in entries:
                    with source.open(entry) as stream:
                        shutil.copyfileobj(stream, output)


class LocalReports:
    def __init__(self, path):
        self.path = path

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def infolist(self):
        return [
            zipfile.ZipInfo.from_file(p, p.name)
            for p in self.path.glob("*.txt")
            if p.is_file() and not p.is_symlink()
        ]

    def open(self, entry):
        return (self.path / entry.filename).open("rb")


def confirmed(index, job, ref, run):
    ids = {}
    for category in REPORTS:
        if category not in job["result"].get("parts", {}):
            continue
        item = index.get(file_name(job, ref, category))
        if (
            item
            and not item["expired"]
            and item["size_in_bytes"] > 0
            and isinstance(item["id"], int)
        ):
            ids[category] = item["id"]
    return {"run": int(run), "ids": ids}
