"""Entrypoint for the release workflow. Run from reverse-tracker/."""

import argparse
import copy
import gzip
import io
import json
import os
import re
import resource
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from urllib.error import HTTPError

from briefs import validate_briefs
from feeds import (
    SOURCES,
    RevisionMoved,
    cache,
    codex_asset,
    discover,
    download,
    prepare_release,
)
from inspect_release import Inspector, clean, database
from pages import MAX_MENU, PAGES, menu
from publications import NOTES, TAGS, apply_signals, check_availability, early, tag_feed
from report_links import REPORTS, confirmed, stage
from reports import compare, validate
from state import (
    alert,
    fail,
    finish,
    group_related,
    initialization,
    integrate,
    ready,
    repair_pending,
    retire_old_extensions,
    schedule,
    transaction,
)

WORK = Path("work")


def gh(path, *args):
    return subprocess.check_output(
        [
            "gh",
            "api",
            "repos/" + os.environ["GITHUB_REPOSITORY"] + "/actions/" + path,
            *args,
        ],
        stderr=subprocess.DEVNULL,
        timeout=50,
    )


def artifact(num, target, limit):
    if not str(num).isdigit():
        raise ValueError("invalid artifact")
    with target.open("wb") as f:
        subprocess.run(
            [
                "gh",
                "api",
                f"repos/{os.environ['GITHUB_REPOSITORY']}/actions/artifacts/{num}/zip",
            ],
            stdout=f,
            stderr=subprocess.DEVNULL,
            timeout=150,
            check=True,
        )
    if target.stat().st_size > limit:
        raise ValueError("large artifact")


def receipts(state):
    results = {}
    for owner in {
        j["owner"] for j in state["jobs"].values() if j["status"] == "CLAIMED"
    }:
        try:
            run = owner.split("-")[0]
            items = json.loads(gh("runs/" + run + "/artifacts?per_page=100"))[
                "artifacts"
            ]
            index = {x["name"]: x for x in items if not x["expired"]}
            ended = None
            for ref, j in state["jobs"].items():
                if j.get("owner") != owner:
                    continue
                suffix = ref + "-" + owner
                receipt = index.get("receipt-" + suffix)
                if not receipt:
                    # Allow time for artifact indexing, then check the exact run attempt.
                    if time.time() - j["claimed"] >= 90:
                        if ended is None:
                            attempt = owner.split("-")[1]
                            info = json.loads(gh(f"runs/{run}/attempts/{attempt}"))
                            ended = info["status"] == "completed" and info[
                                "conclusion"
                            ] in ("failure", "cancelled", "timed_out")
                        if ended:
                            results[ref] = (
                                owner,
                                {"error": "worker ended without receipt"},
                            )
                    continue
                if receipt["size_in_bytes"] > 50000:
                    raise ValueError("large receipt")
                data = gh("artifacts/" + str(receipt["id"]) + "/zip")
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    if z.getinfo("result.json").file_size > 64000:
                        raise ValueError("large receipt")
                    result = json.loads(z.read("result.json"))
                if "error" in result:
                    result = {
                        "error": re.sub("[^a-zA-Z0-9 _]", "", str(result["error"]))[:90]
                    }
                else:
                    a = index.get("release-" + suffix)
                    if not a:
                        continue
                    validate({}, result["stats"])
                    if "briefs" in result:
                        validate_briefs(result["briefs"], clean)
                    if not all(
                        isinstance(line, str) and clean(line) for line in result["top"]
                    ):
                        raise ValueError("unsafe receipt")
                    result.update(artifact=a["id"], run=run, expires=a["expires_at"])
                    result.pop("links", None)
                    result.pop("menu_id", None)
                    if result.get("pages") and not j["initial"]:
                        menu_file = index.get(f"menu-{suffix}.json")
                        if (
                            not menu_file
                            or not 0 < menu_file["size_in_bytes"] <= MAX_MENU
                            or not set(result["pages"]).issubset(PAGES)
                        ):
                            print("::warning::Waiting for verified Telegram pages", ref)
                            if time.time() - j["claimed"] > 300:
                                results[ref] = (
                                    owner,
                                    {"error": "missing report upload"},
                                )
                            continue
                        result["menu_id"] = menu_file["id"]
                    elif not j["initial"]:
                        links = confirmed(index, dict(j, result=result), ref, run)
                        if links["ids"]:
                            result["links"] = links
                results[ref] = (owner, result)
        except Exception as exc:  # noqa: BLE001 - isolate external inputs and keep diagnostics secret-free
            print("::warning::Cannot reconcile run", run, type(exc).__name__)
    return results


def later_links(state, now):
    """Optional uploads can finish after the validated result was collected."""
    updates = {}
    indexes = {}
    for ref, job in state["jobs"].items():
        result = job.get("result", {})
        if (
            job["status"] != "COMPLETED"
            or job["initial"]
            or job.get("report_buttons")
            or result.get("menu_id")
            or "briefs" not in result
            or now - job["completed"] > 900
        ):
            continue
        ids = result.get("links", {}).get("ids", {})
        if set(ids) >= set(result["parts"]).intersection(REPORTS):
            continue
        run = result["run"]
        if run not in indexes:
            try:
                items = json.loads(gh(f"runs/{run}/artifacts?per_page=100"))[
                    "artifacts"
                ]
                indexes[run] = {i["name"]: i for i in items}
            except (subprocess.SubprocessError, ValueError, KeyError):
                print("::warning::Waiting for report index", run)
                indexes[run] = {}
        found = confirmed(indexes[run], job, ref, run)
        if found["ids"].keys() > ids.keys():
            updates[ref] = found
    return updates


def adopt(state, completed, updates, now):
    for ref, (owner, result) in completed.items():
        finish(state, ref, owner, result, now)
    for ref, links in updates.items():
        job = state["jobs"][ref]
        result = job["result"]
        existing = result.get("links", {})
        if (
            str(result["run"]) == str(links["run"])
            and links["ids"].keys() > existing.get("ids", {}).keys()
        ):
            result["links"] = links
    # A send can race with late uploads. Reconcile the keyboard independently,
    # never clear an in-flight delivery or retry its two acknowledged documents.
    for ref, job in state["jobs"].items():
        if (
            job.get("completion_message")
            and not job.get("report_buttons")
            and "briefs" in job.get("result", {})
            and job.get("github_buttons", 0)
            < len(job["result"].get("links", {}).get("ids", {}))
        ):
            state["outbox"].setdefault(ref, {"name": job["name"], "phase": "buttons"})


def collect():
    state = transaction(lambda s: s)
    now = int(time.time())
    completed = receipts(state)
    updates = later_links(state, now)
    transaction(lambda s: adopt(s, completed, updates, now))
    print("Worker receipts", len(completed), "late report sets", len(updates))


def output(key, val):
    with open(os.environ["GITHUB_OUTPUT"], "a") as f:
        print(key + "=" + json.dumps(val, separators=(",", ":")), file=f)


def backfill_links(ref, publish):
    """Attach missing buttons to a past completion without resending the reports."""
    if not re.fullmatch("[a-f0-9]{32}", ref):
        raise ValueError("Invalid release ID")

    def eligible(s):
        job = s["jobs"][ref]
        if (
            job["status"] != "COMPLETED"
            or job["initial"]
            or not job.get("completion_message")
            or job.get("report_buttons")
            or ref in s["outbox"]
        ):
            raise ValueError(
                "Expected an already delivered completion without private buttons"
            )
        return job

    job = transaction(eligible)
    if not publish:
        WORK.mkdir(exist_ok=True)
        artifact(job["result"]["artifact"], WORK / "download.zip", 600000000)
        stage(WORK, ref, job)
        output("matrix", [])
        output("notify", True)
        return
    run = os.environ["GITHUB_RUN_ID"]
    for attempt in range(4):
        items = json.loads(gh(f"runs/{run}/artifacts?per_page=100"))["artifacts"]
        links = confirmed({a["name"]: a for a in items}, job, ref, run)
        if links["ids"].keys() == set(job["result"]["parts"]).intersection(REPORTS):
            break
        time.sleep(2**attempt)
    else:
        raise ValueError("Report upload incomplete")

    def update(s):
        current = eligible(s)
        current["result"]["links"] = links
        s["outbox"][ref] = {"name": current["name"], "phase": "buttons"}

    transaction(update)


def queue_delivery(state, ref):
    job = state["jobs"].get(ref)
    if (
        not re.fullmatch("[a-f0-9]{32}", ref)
        or not job
        or job["status"] != "COMPLETED"
        or job["initial"]
        or not job["result"].get("artifact")
    ):
        raise ValueError("Expected a completed, non-baseline release ID")
    if ref in state["outbox"]:
        raise ValueError("Delivery already pending. Use recover for failed deliveries.")
    if not all(
        job.get(k)
        for k in (
            "completion_message",
            "sent_MODELS",
            "sent_FEATURES",
            "report_buttons",
        )
    ):
        state["outbox"][ref] = {"name": job["name"], "phase": "final"}
        return True
    return False


def check(mode):
    now = int(time.time())
    owner = os.environ["OWNER"]
    state = transaction(lambda s: s)

    note_signals = {}
    incomplete = {}

    def probe(name):
        f = state["feeds"].get(name, {})
        if mode == "recover" or (mode != "reconcile" and f.get("retry", 0) > now):
            return None
        full = mode == "reconcile" or now - f.get("reconciled", 0) > 21600
        try:
            cache.new = None
            cache.etag = (
                f.get("etag")
                if not (full and SOURCES[name]["kind"] == "atom")
                and SOURCES[name]["kind"]
                in (
                    "doc",
                    "pypi",
                    "atom",
                    "sparkle",
                    "vsix",
                    "chrome",
                    "hub",
                    "electron",
                )
                and mode != "reconcile"
                and (
                    name not in NOTES
                    or all(
                        SOURCES[name]["url"]
                        in state.get("signal_history", {}).get(target, {})
                        for target in NOTES[name]
                    )
                )
                else None
            )
            cache.listed = None
            cache.document = None
            rows = discover(name, full)
            if SOURCES[name]["kind"] == "vsix" and cache.listed:
                incomplete[name] = cache.listed
            if name in NOTES and cache.document:
                note_signals[name] = [
                    (
                        target,
                        SOURCES[name]["url"],
                        re.findall(pattern, cache.document, re.MULTILINE)[:20],
                    )
                    for target, pattern in NOTES[name].items()
                ]
            if not rows:
                raise ValueError("empty feed")
            return rows, full, cache.new
        except Exception as exc:  # noqa: BLE001 - isolate external inputs and keep diagnostics secret-free
            if isinstance(exc, HTTPError) and exc.code == 304:
                return [], False, None
            if getattr(cache, "listed", None):
                incomplete[name] = cache.listed
            print("::warning::Source unavailable", name, type(exc).__name__)
            return (
                type(exc).__name__,
                getattr(exc, "headers", {}).get("Retry-After", "0"),
                None,
            )

    with ThreadPoolExecutor(20) as pool:
        pending = pool.submit(receipts, state)
        late = pool.submit(later_links, state, now)
        primary = pool.map(probe, SOURCES)
        additional = pool.map(tag_feed, TAGS) if mode != "recover" else []
        observations = dict(zip(SOURCES, primary))
        signals = [
            (name, url, versions) for name, (url, versions) in zip(TAGS, additional)
        ]
        for notes in note_signals.values():
            signals.extend(notes)
        completed = pending.result()
        updates = late.result()
    print(
        "Early version lists parsed (unchanged cached notes skipped)",
        sum(bool(versions) for _, _, versions in signals),
    )
    availability = {}

    @lru_cache(maxsize=32)
    def lookup(tag):
        try:
            return codex_asset(tag), "waiting for GitHub release or Linux artifact"
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
            print("::warning::Codex metadata lookup failed", type(exc).__name__)
            return None, "GitHub release metadata unavailable"

    def apply(s):
        repair_pending(s)
        if mode == "recover":
            for j in [*s["jobs"].values(), *s["outbox"].values()]:
                if j.pop("dead", False):
                    j.update(failures=0, retry=0, publication_checks=0)
                    if "status" in j:
                        j["status"] = "QUEUED"
        adopt(s, completed, updates, now)
        retire_old_extensions(s, now)
        for name, obs in observations.items():
            if not obs:
                continue
            rows, full, etag = obs
            if rows == []:
                f = s["feeds"][name]
                if f.get("failures", 0) >= 3:
                    alert(s, "up" + name + str(now), name, "Source recovered")
                for key in ("failures", "retry", "error", "dead"):
                    f.pop(key, None)
                continue
            if isinstance(rows, list):
                try:
                    integrate(s, name, rows, now, full)
                    if full and SOURCES[name]["kind"] in ("codex", "atom"):
                        s["feeds"][name]["reconciled"] = now
                    if etag and SOURCES[name]["kind"] in (
                        "doc",
                        "pypi",
                        "atom",
                        "sparkle",
                        "vsix",
                        "chrome",
                        "hub",
                        "electron",
                    ):
                        s["feeds"][name]["etag"] = etag
                    continue
                except ValueError:
                    rows, full = "history anomaly", "0"
            f = s["feeds"].setdefault(name, {"seen": {}, "heads": {}})
            fail(f, now, rows, int(full) if str(full).isdigit() else 0)
            if f["failures"] == 3:
                alert(
                    s,
                    "down" + name + str(now),
                    name,
                    "Metadata check failed three times · " + rows,
                )
        for lane, ref in list(s["baselines"].items()):
            job = s["jobs"][ref]
            if now - job["completed"] > 75 * 86400 and job["status"] == "COMPLETED":
                key = ref.split("_")[0] + "_" + str(now // 86400)
                if not any(
                    j["lane"] == lane
                    and j["status"] not in ("COMPLETED", "OLDER_LISTING")
                    for j in s["jobs"].values()
                ):
                    s["jobs"][key] = {
                        "name": job["name"],
                        "lane": lane,
                        "seen": now,
                        "initial": True,
                        "refresh": True,
                        "status": "QUEUED",
                        "row": job["row"],
                    }
        for name, version in incomplete.items():
            seen = s["feeds"][name]["seen"]
            if seen and version + "@" not in seen:
                early(
                    s,
                    name,
                    version,
                    now,
                    SOURCES[name]["url"],
                    "Version listed before complete platform metadata.",
                )
        apply_signals(s, signals, now)
        check_availability(s, now, availability)
        group_related(s, now)
        initialization(s)
        matrix = schedule(s, now, owner, lookup)
        return matrix, any(ready(v, now) for v in s["outbox"].values())

    matrix, notify = transaction(apply)
    output(
        "poll",
        any(
            j.get("result", {}).get("menu_id") and now - j["completed"] < 90 * 86400
            for j in state["jobs"].values()
        ),
    )
    output("matrix", matrix)
    output("notify", notify)
    current = transaction(lambda s: s) if mode == "reconcile" else state
    jobs = list(current["jobs"].values())
    waiting = [
        now - j["seen"] for j in jobs if j["status"] in ("QUEUED", "RETRY_PENDING")
    ]
    print(
        "Ledger at read time • pending",
        len(waiting),
        "oldest seconds",
        max(waiting, default=0),
        "dead letters",
        sum(bool(j.get("dead")) for j in jobs),
        "unsent",
        len(current["outbox"]),
        "validated",
        len(current["baselines"]),
    )
    print(
        "Checked",
        sum(bool(v) for v in observations.values()),
        "sources. Scheduled",
        len(matrix),
        "jobs. Adopted",
        len(completed),
        "receipts.",
    )


def prepare():
    WORK.mkdir(exist_ok=True)
    s = transaction(lambda s: s)
    ref = os.environ["REF"]
    j = s["jobs"][ref]
    if j.get("owner") != os.environ["OWNER"]:
        raise ValueError("lease mismatch")
    last = s["baselines"].get(j["lane"])
    if last:
        prev = s["jobs"][last]
        j["prior"] = prev["result"]["stats"]
        j["prior_sha"] = prev["result"]["sha256"]
        j["previous"] = prev["row"]["version"]
        try:
            artifact(prev["result"]["artifact"], WORK / "old.zip", 600000000)
        except (subprocess.SubprocessError, ValueError):
            j["restore"] = {"row": prev["row"], "sha256": prev["result"]["sha256"]}
    prepare_release(j["name"], j["row"])
    (WORK / "request.json").write_text(json.dumps(j))
    if os.getenv("GITHUB_OUTPUT"):
        output("install", SOURCES[j["name"]]["kind"] != "atom")


def analyze(j, root):
    start = time.monotonic()
    name = j["name"]
    row = copy.deepcopy(j["row"])
    out = root / "reports"
    out.mkdir()
    if shutil.disk_usage(root).free < 3_000_000_000:
        raise OSError("low disk")
    if "restore" in j:
        # Only an identical original artifact may rebuild a missing comparison base.
        prior = root / "restore"
        prior.mkdir()
        restored = analyze({"name": name, "row": j["restore"]["row"]}, prior)
        if restored["sha256"] != j["restore"]["sha256"]:
            raise ValueError("baseline identity changed")
        with zipfile.ZipFile(root / "old.zip", "w") as z:
            z.write(prior / "reports/baseline.jsonl.gz", "baseline.jsonl.gz")
        shutil.rmtree(prior)
    j["stage"] = "download or integrity"
    path = root / "package"
    result = download(name, row, path)
    t = time.monotonic()
    if result["sha256"] == j.get("prior_sha"):
        with (
            zipfile.ZipFile(root / "old.zip") as z,
            z.open("baseline.jsonl.gz") as source,
            (out / "baseline.jsonl.gz").open("wb") as dest,
        ):
            shutil.copyfileobj(source, dest)
        with gzip.open(out / "baseline.jsonl.gz") as stream:
            if not stream.read(1):
                raise ValueError("empty baseline")
            while stream.read(1024 * 1024):
                pass
        (out / "COVERAGE.txt").write_text(
            name
            + " • Identical SHA-256 to the preceding validated artifact.\n"
            + "\n".join(
                f"{key.replace('_', ' ')}  {value:,}"
                for key, value in j["prior"].items()
            )
        )
        return dict(
            result,
            stats=j["prior"],
            counts={"UNCHANGED": j["prior"]["unique"]},
            important={},
            top=[],
            parts={"COVERAGE": 1},
            seconds=round(time.monotonic() - start, 2),
            previous=j["previous"],
            reused=True,
            briefs={"MODELS": [], "FEATURES": []},
        )
    j["stage"] = "inspection"
    db = database(root / "index.db")
    stats = Inspector(db).archive(path, name, row)
    if j.get("prior") and not j["prior"].get("parser_generation"):
        stats["parser_baseline"] = 1
    path.unlink()
    j["stage"] = "coverage validation"
    try:
        # A GitHub release body describes one release, not a cumulative catalogue.
        validate(None if SOURCES[name]["kind"] == "atom" else j.get("prior"), stats)
    except ValueError:
        for metric in (
            "records",
            "unique",
            "native",
            "structured",
            "text",
            "model_fields",
        ):
            print(
                "Coverage",
                metric,
                j.get("prior", {}).get(metric, 0),
                "to",
                stats.get(metric, 0),
            )
        raise
    t2 = time.monotonic()
    previous = None
    if "prior" in j:
        with zipfile.ZipFile(root / "old.zip") as z:
            previous = root / "before.gz"
            with previous.open("wb") as dest, z.open("baseline.jsonl.gz") as src:
                shutil.copyfileobj(src, dest)
    j["stage"] = "comparison and reporting"
    result.update(compare(db, previous, out, name, row, stats))
    db.close()
    result.update(
        restored="restore" in j,
        stats=stats,
        seconds=round(time.monotonic() - start, 2),
        download=round(t - start, 2),
        inspection=round(t2 - t, 2),
        comparison=round(time.monotonic() - t2, 2),
        previous=j.get("previous", "") if previous else "",
    )
    return result


def worker():
    resource.setrlimit(resource.RLIMIT_AS, (5 << 30, 5 << 30))
    resource.setrlimit(resource.RLIMIT_FSIZE, (6 << 30, 6 << 30))
    j = {}
    try:
        j = json.loads((WORK / "request.json").read_text())
        result = analyze(j, WORK)
        if not j.get("initial"):
            j["stage"] = "prepare Telegram pages"
            menu(WORK, j, result)
    except RevisionMoved:
        result = {"error": "published document changed during download"}
        print(
            "::warning::Document revision moved. Deferring comparison, keeping the previous baseline."
        )
        shutil.rmtree(WORK / "reports", ignore_errors=True)
        (WORK / "result.json").write_text(
            json.dumps(result, ensure_ascii=False), encoding="utf-8"
        )
        return int(j.get("failures", 0) >= 4)
    except Exception as exc:  # noqa: BLE001 - isolate external inputs and keep diagnostics secret-free
        result = {"error": j.get("stage", "analysis") + " " + type(exc).__name__}
        print("::error::", result["error"])
        shutil.rmtree(WORK / "reports", ignore_errors=True)
    (WORK / "result.json").write_text(
        json.dumps(result, ensure_ascii=False), encoding="utf-8"
    )
    return int("error" in result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "mode",
        choices=[
            "check",
            "recover",
            "reconcile",
            "analyze",
            "prepare",
            "poll",
            "notify",
            "collect",
            "deliver",
            "links",
            "link-ready",
            "stage-links",
            "self-test",
            "replay",
        ],
    )
    parser.add_argument("name", nargs="?", choices=SOURCES)
    parser.add_argument("versions", nargs="*")
    args = parser.parse_args()
    if args.mode == "self-test":
        sys.exit(
            subprocess.call(
                [sys.executable, "-m", "unittest", "discover", "-s", "tests"]
            )
        )
    elif args.mode == "analyze":
        sys.exit(worker())
    elif args.mode == "prepare":
        prepare()
    elif args.mode in ("links", "link-ready"):
        backfill_links(os.environ.get("RELEASE_REF", ""), args.mode == "link-ready")
    elif args.mode == "stage-links":
        stage(WORK, os.environ["REF"])
    elif args.mode == "deliver":
        ref = os.environ.get("RELEASE_REF", "")
        output("notify", transaction(lambda s: queue_delivery(s, ref)))
        output("matrix", [])
    elif args.mode == "collect":
        collect()
    elif args.mode == "poll":
        from callbacks import poll

        poll(artifact)
    elif args.mode == "notify":
        from telegram import notify

        notify(artifact)
    elif args.mode == "replay":
        rows = discover(args.name, True)
        with tempfile.TemporaryDirectory() as d:
            last = prior = last_version = None
            for version in args.versions:
                root = Path(d) / version
                row = next(r for r in rows if r["version"] == version)
                root.mkdir()
                j = {"name": args.name, "row": row}
                if last:
                    j["previous"] = last_version
                    j["prior"] = last["stats"]
                    with zipfile.ZipFile(root / "old.zip", "w") as z:
                        z.write(prior, "baseline.jsonl.gz")
                last = analyze(j, root)
                last_version = version
                prior = root / "reports/baseline.jsonl.gz"
                print(version, last["stats"], last["seconds"], last["counts"])
    else:
        check(args.mode)
