"""Pure queue transitions. Replay on fast-forward conflicts, never replay network sends."""

import base64
import json
import os
import random
import subprocess
import tempfile
import time
from pathlib import Path

from feeds import SOURCES, digest, vsix_order

BRANCH = "reverse-tracker-state"


def empty():
    return {
        "feeds": {},
        "jobs": {},
        "outbox": {},
        "history": {},
        "baselines": {},
        "matches": {},
    }


def transaction(change, remote=None):
    env = os.environ.copy()
    if not remote:
        remote = "https://github.com/" + env["GITHUB_REPOSITORY"] + ".git"
        auth = base64.b64encode(("x-access-token:" + env["GH_TOKEN"]).encode()).decode()
        env.update(
            GIT_CONFIG_COUNT="1",
            GIT_CONFIG_KEY_0="http.https://github.com/.extraheader",
            GIT_CONFIG_VALUE_0="AUTHORIZATION: basic " + auth,
        )
    with tempfile.TemporaryDirectory() as folder:

        def git(*args, check=True):
            return subprocess.run(
                ["git", *args],
                cwd=folder,
                env=env,
                capture_output=True,
                check=check,
                timeout=40,
            )

        git("init", "-q")
        git("remote", "add", "origin", remote)
        file = Path(folder) / "state.json"
        for attempt in range(7):
            if git("ls-remote", "--heads", "origin", BRANCH).stdout:
                git("fetch", "-q", "--depth=1", "origin", BRANCH)
                git("checkout", "-q", "-f", "--detach", "FETCH_HEAD")
                current = json.loads(file.read_text())
            else:
                current = empty()
            before = json.dumps(current, sort_keys=True)
            result = change(current)
            if before == json.dumps(current, sort_keys=True):
                return result
            file.write_text(json.dumps(current, sort_keys=True, indent=1))
            git("add", "state.json")
            git(
                "-c",
                "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                "-c",
                "user.name=github-actions[bot]",
                "commit",
                "-qm",
                "Update release ledger [skip ci]",
            )
            if (
                git(
                    "push", "origin", "HEAD:refs/heads/" + BRANCH, check=False
                ).returncode
                == 0
            ):
                return result
            time.sleep(random.uniform(0.2, 1.2))
    raise RuntimeError("state push conflict or permission denied")


def alert(state, key, name, message):
    state["outbox"].setdefault(key, {"name": name, "text": message})


def fail(item, now, error, delay=0):
    count = item.get("failures", 0) + 1
    item.update(
        failures=count,
        error=error,
        retry=now
        + max(delay, min(21600, 60 * 2 ** min(count, 8)) + random.randrange(50)),
    )
    if count >= 5:
        item["dead"] = True


def integrate(state, name, rows, now, full=False):
    if not rows:
        raise ValueError("empty feed")
    feeds = state["feeds"]
    source = SOURCES[name]
    k = source["kind"]
    f = feeds.setdefault(name, {"seen": {}, "heads": {}})
    first = not f["seen"]
    ids = {r["version"] + "@" + str(r["build"] or ""): r for r in rows}
    if k == "vsix" and not first:
        # Seed old history without treating a stale Marketplace page as a release.
        floor = max((vsix_order(v.partition("@")[0]) for v in f["seen"]), default=())
        for ident, row in list(ids.items()):
            ref = digest(name + "|" + ident)[:32]
            existing = state["jobs"].get(ref)
            if existing and existing["status"] in ("QUEUED", "RETRY_PENDING"):
                existing["row"].update(row)
            if vsix_order(row["version"]) < floor:
                if ident not in f["seen"]:
                    f["seen"][ident] = ""
                    state["history"].setdefault(name, []).append(
                        [now, "OLDER_LISTING", ident]
                    )
                del ids[ident]
    if full and k in ("npm", "pypi") and len(ids) < len(f["seen"]) * 0.65:
        raise ValueError("history collapsed")
    heads = {r["channel"]: i for i, r in ids.items() if r.get("head", True)}
    original_heads = f["heads"].copy()
    if first and k != "npm":
        heads = {
            ch: i for ch, i in heads.items() if ch == "stable" or i in list(ids)[-12:]
        }
    for order, (ident, row) in enumerate(ids.items()):
        ch = row["channel"]
        lane = name + "@" + ch
        ref = digest(name + "|" + ident)[:32]
        if ident in f["seen"]:
            # A tag that previously exhausted its availability probes can ship later.
            prior_job = state["jobs"].get(ref)
            if (
                k == "codex"
                and prior_job
                and prior_job.get("dead")
                and not prior_job.get("live_at")
                and prior_job.get("publication_checks")
                and row.get("release_id")
                and row["release_id"] != prior_job["row"].get("release_id")
            ):
                prior_job.update(row=row, status="QUEUED", publication_checks=0)
                for field in ("dead", "retry", "error"):
                    prior_job.pop(field, None)
                state["outbox"].pop(ref, None)
            signature = row["checksum"] or row.get("integrity")
            if signature and f["seen"][ident] and f["seen"][ident] != signature:
                alert(
                    state,
                    "checksum" + ref + signature,
                    name,
                    "Published checksum changed for " + ident,
                )
            if signature:
                f["seen"][ident] = signature
            continue
        f["seen"][ident] = row["checksum"] or row.get("integrity", "")
        if first and ident not in heads.values():
            continue
        prev = f["heads"].get(ch, "").partition("@")[0]
        job = {
            "order": order,
            "name": name,
            "lane": lane,
            "row": row,
            "seen": now,
            "initial": first,
            "status": "QUEUED",
            "previous": prev,
        }
        state["jobs"][ref] = job
        if not first:
            state["outbox"][ref] = {"name": name, "phase": "new"}
        if not first:
            f["heads"][ch] = ident
    if full and k in ("npm", "pypi"):
        missing = sorted(set(f["seen"]) - ids.keys())
        for i in set(f.get("removed", [])) - set(missing):
            state["history"].setdefault(name, []).append([now, "REINTRODUCED", i])
        for i in set(missing) - set(f.get("removed", [])):
            state["history"].setdefault(name, []).append([now, "REMOVED", i])
        f.update(removed=missing, reconciled=now)
    for ch, i in heads.items():
        old = original_heads.get(ch)
        if old and old != i:
            state["history"].setdefault(name, []).append([now, ch, old, i])
    f["heads"].update(heads)
    if f.get("failures", 0) >= 3:
        alert(state, "up" + name + str(now), name, "Source recovered")
    for key in ("failures", "retry", "error", "dead"):
        f.pop(key, None)


def finish(state, ref, owner, result, now):
    job = state["jobs"][ref]
    if job.get("owner") != owner or job["status"] != "CLAIMED":
        return
    job.pop("owner")
    job.pop("lease")
    name = job["name"]
    lane = job["lane"]
    if "error" in result:
        fail(job, now, result["error"])
        job["status"] = "FAILED" if job.get("dead") else "RETRY_PENDING"
        if job.get("dead"):
            if job["initial"]:
                alert(
                    state, "error" + ref, name, "Baseline failed · " + result["error"]
                )
            else:
                state["outbox"][ref] = {"name": name, "phase": "failed"}
        return
    last = state["jobs"].get(state["baselines"].get(lane), {})
    if (job["seen"], job.get("order", 0)) >= (
        last.get("seen", 0),
        last.get("order", 0),
    ):
        state["baselines"][lane] = ref
    else:
        result["historical"] = True
    for key in ("error", "retry", "dead"):
        job.pop(key, None)
    job.update(status="COMPLETED", result=result, completed=now)
    if job.get("verify_manifest"):
        job["live_at"] = now
    for fp in result.get("fingerprints", []):
        state["matches"].setdefault(fp, []).append(ref)
    if not job["initial"]:
        if job.get("failures"):
            result["recovered"] = True
        state["outbox"][ref] = {"name": name, "phase": "final"}


def ready(item, now):
    return not item.get("dead") and item.get("retry", 0) <= now


def initialization(s):
    for lab in sorted({src["lab"] for src in SOURCES.values()}):
        if lab in s.get("initialized", []):
            continue
        names = [n for n, v in SOURCES.items() if v["lab"] == lab]
        if not all(
            s["feeds"].get(n, {}).get("seen")
            or s["feeds"].get(n, {}).get("failures", 0) >= 3
            for n in names
        ):
            continue
        jobs = [j for j in s["jobs"].values() if j["name"] in names and j["initial"]]
        if not jobs or any(
            j["status"] not in ("COMPLETED", "FAILED", "SUPERSEDED", "UNAVAILABLE")
            for j in jobs
        ):
            continue
        success = sum(j["status"] == "COMPLETED" for j in jobs)
        unavailable = sum(not s["feeds"][n].get("seen") for n in names)
        alert(
            s,
            "init-" + lab,
            names[0],
            f"{lab.upper()} • {success}/{len(jobs)} baselines validated. {unavailable} sources unavailable.",
        )
        s.setdefault("initialized", []).append(lab)


def retire_old_extensions(state, now):
    """Retire only pre-migration regressions older than a validated baseline."""
    for ref, j in state["jobs"].items():
        if (
            SOURCES[j["name"]]["kind"] != "vsix"
            or j["initial"]
            or j["row"].get("target")
            or j["status"] not in ("QUEUED", "RETRY_PENDING", "FAILED")
        ):
            continue
        base = state["jobs"].get(state["baselines"].get(j["lane"]))
        if not base or vsix_order(j["row"]["version"]) >= vsix_order(
            base["row"]["version"]
        ):
            continue
        j.update(status="OLDER_LISTING", retired=now)
        j.pop("dead", None)
        state["outbox"].pop(ref, None)
        if j.get("message"):
            state["outbox"][ref] = {"name": j["name"], "phase": "older"}


def repair_pending(s):
    for ref, j in s["jobs"].items():
        if j["status"] not in ("FAILED", "RETRY_PENDING"):
            continue
        k = SOURCES[j["name"]]["kind"]
        if (
            k == "atom"
            and j.get("error") == "coverage validation ValueError"
            and not j.get("note_retry")
        ):
            j.update(status="QUEUED", note_retry=True, failures=0, retry=0)
            j.pop("dead", None)
        elif (
            k == "doc"
            and j.get("error") == "published document changed during download"
        ):
            newer = s["jobs"].get(s["baselines"].get(j["lane"]), {})
            if newer.get("seen", 0) > j["seen"]:
                j["status"] = "SUPERSEDED"
                j.pop("dead", None)
                s["outbox"].pop(ref, None)
        elif (
            k == "codex"
            and j.get("dead")
            and j.get("publication_checks")
            and not j.get("live_at")
        ):
            j["status"] = "UNAVAILABLE"


def schedule(state, now, owner, asset_lookup=None):
    jobs = state["jobs"]
    busy = set()
    slots = set()
    matrix = []
    for ref, j in jobs.items():
        if j["status"] == "CLAIMED":
            if j["lease"] <= now:
                finish(state, ref, j["owner"], {"error": "lease expired"}, now)
            else:
                busy.add(j["lane"])
                slots.add(j["slot"])

    def priority(pair):
        j = pair[1]
        k = SOURCES[j["name"]]["platform"]
        if j.get("refresh"):
            return 4 + j["seen"] / 900
        if k.startswith("Linux") and j["row"]["channel"] != "stable":
            return j["seen"] / 900
        return (
            3
            if SOURCES[j["name"]]["kind"] in ("vsix", "chrome")
            else 2
            if k.startswith("mac")
            else 1
            if k.startswith("Linux")
            else 0
        ) + j["seen"] / 900

    waiting = {}
    for ref, j in sorted(
        jobs.items(), key=lambda x: (x[1]["seen"], x[1].get("order", 0))
    ):
        if j["status"] in ("QUEUED", "RETRY_PENDING"):
            # The first *downloadable* build owns this lane. Unpublished tags
            # may remain visible for hours or never ship at all.
            if (
                j["status"] == "RETRY_PENDING"
                and not j["initial"]
                and not j.get("live_at")
                and not ready(j, now)
                and not j.get("failures")
                and not j.get("verify_manifest")
            ):
                continue
            waiting.setdefault(j["lane"], (ref, j))
    for ref, j in sorted(waiting.values(), key=priority):
        if len(slots) >= 6:
            break
        if j["lane"] in busy or not ready(j, now):
            continue
        k = SOURCES[j["name"]]["platform"]
        group = (
            "desktop"
            if k.startswith("mac")
            else "extension"
            if SOURCES[j["name"]]["kind"] in ("vsix", "chrome")
            else "native"
            if k.startswith("Linux")
            else "sdk"
        )
        slot = next(
            (
                group + str(i)
                for i in range(4 if group == "sdk" else 2)
                if group + str(i) not in slots
            ),
            None,
        )
        if not slot:
            continue
        if (
            asset_lookup
            and SOURCES[j["name"]]["kind"] == "codex"
            and not j["row"].get("asset")
        ):
            asset, reason = asset_lookup(j["row"]["tag"])
            if not asset:
                waits = j.get("publication_checks", 0) + 1
                j.update(
                    publication_checks=waits,
                    status="RETRY_PENDING",
                    error=reason,
                    retry=now + min(300, 60 * 2 ** min(waits - 1, 3)),
                )
                print("Codex release deferred", reason, "check", waits)
                if waits >= 30:
                    j.update(status="FAILED", dead=True)
                    if j["initial"]:
                        alert(state, "error" + ref, j["name"], reason)
                    else:
                        state["outbox"][ref] = {"name": j["name"], "phase": "failed"}
                continue
            j["row"]["asset"] = asset
            j.pop("error", None)
            j.pop("retry", None)
        slots.add(slot)
        busy.add(j["lane"])
        j.update(
            owner=owner, slot=slot, lease=now + 2400, status="CLAIMED", claimed=now
        )
        matrix.append({"ref": ref, "slot": slot})
    return matrix


def group_related(s, now):
    """Join only known upstream/wrapper pairs discovered in this transaction."""
    pairs = {"Codex CLI": "Codex npm", "Claude Code CLI": "Claude Code npm"}
    batch = {
        (j["name"], j["row"]["version"], j["row"]["channel"]): ref
        for ref, j in s["jobs"].items()
        if j["seen"] == now and not j["initial"]
    }
    for (name, v, ch), ref in batch.items():
        child = batch.get((pairs.get(name), v, ch))
        if child and not any(
            s["jobs"][key].get("status") == "RETRY_PENDING" for key in (ref, child)
        ):
            s["jobs"][ref]["wrapper"] = child
            s["jobs"][child]["upstream"] = ref
            s["outbox"].pop(child, None)
