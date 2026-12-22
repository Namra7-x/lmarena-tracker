"""Observe public version hints without advancing comparison baselines."""

import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
from typing import NamedTuple
from urllib.error import HTTPError
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

from feeds import (
    SOURCES,
    cache,
    channel,
    codex_asset,
    digest,
    limits,
    read,
    request,
    resolve,
)
from state import ready

# Names and tag prefixes are publisher identities, not predicted version numbers.
TAGS = {
    "Codex CLI": ("openai/codex", "rust-v"),
    "Claude Code CLI": ("anthropics/claude-code", "v"),
    "Anthropic TS": ("anthropics/anthropic-sdk-typescript", "sdk-v"),
    "Anthropic Python": ("anthropics/anthropic-sdk-python", "v"),
    "Claude Agent TS": ("anthropics/claude-agent-sdk-typescript", "v"),
    "Claude Agent Python": ("anthropics/claude-agent-sdk-python", "v"),
    "OpenAI TS": ("openai/openai-node", "v"),
    "OpenAI Python": ("openai/openai-python", "v"),
    "Gemini CLI": ("google-gemini/gemini-cli", "v"),
    "Google GenAI TS": ("googleapis/js-genai", "v"),
    "Google GenAI Python": ("googleapis/python-genai", "v"),
    "Antigravity Python": ("google-antigravity/antigravity-sdk-python", "v"),
}
VERSION = r"\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?"
NOTES = {
    "Claude Code Changelog": {"Claude Code CLI": rf"^## ({VERSION})\s*$"},
    "Antigravity Changelog": {
        "Antigravity Desktop": rf"^### \[v({VERSION})\]\(/releases\?tab=hub&version=\1[ )]",
        "Antigravity CLI": rf"^### \[v({VERSION})\]\(/releases\?tab=cli&version=\1[ )]",
    },
    "Desktop Changelog": {
        "Devin Desktop": rf"^> \[accordion\] Download ({VERSION})\s*$"
    },
    "CLI Changelog": {"Devin CLI": rf"^\*\*v({VERSION})\*\*\s*$"},
}


def tag_feed(name):
    repo, prefix = TAGS[name]
    url = f"https://github.com/{repo}/tags.atom"
    cache.etag = None
    try:
        xml = ET.fromstring(read(url))
        versions = []
        for entry in xml.findall("{*}entry"):
            tag = entry.findtext("{*}id", "").split("/")[-1]
            link = entry.find("{*}link")
            if (
                link is None
                or link.get("href") != f"https://github.com/{repo}/releases/tag/{tag}"
            ):
                continue
            if (
                len(tag) <= 120
                and tag.startswith(prefix)
                and re.fullmatch(VERSION, tag[len(prefix) :])
            ):
                versions.append(tag[len(prefix) :])
        if not versions:
            raise ValueError("no matching tag")
        return url, versions
    except (OSError, ValueError, ET.ParseError, HTTPException) as exc:
        print("::warning::Tag feed unavailable", name, type(exc).__name__)
        return url, []


def notice_key(name, version):
    return "early-" + digest(name + "|" + version)[:32]


def early(s, name, version, now, url, reason, previous_message=None):
    key = notice_key(name, version)
    if name in TAGS and url.endswith(".atom"):
        repo, prefix = TAGS[name]
        url = f"https://github.com/{repo}/releases/tag/{prefix}{version}"
    history = s.setdefault("early", {})
    if key in history:
        return
    history[key] = {"name": name, "version": version, "seen": now, "source": url}
    src = SOURCES[name]
    stamp = datetime.fromtimestamp(now, timezone(timedelta(hours=5, minutes=30)))
    text = (
        f"🟡 EARLY VERSION DETECTED\n{src['lab'].upper()} • {name}\n"
        f"{src['platform']} · {channel(version)} · {version}\n\n{reason}\n"
        f"Download unconfirmed. Watching for availability.\n"
        f"{stamp:%d %b %Y · %H:%M IST}\n{url}"
    )
    s["outbox"][key] = {
        "name": name,
        "phase": "early",
        "text": text,
        "edit": previous_message,
    }


def apply_signals(s, signals, now):
    """Seed each additional feed silently. Never treat a tag as a package."""
    for name, url, versions in signals:
        if not versions:
            continue
        src = s.setdefault("signal_history", {}).setdefault(name, {})
        known = set(src.get(url, []))
        current = set(versions)
        if known == current:
            continue
        src[url] = sorted(current)
        feed = s["feeds"].get(name, {})
        seen = {v.partition("@")[0] for v in feed.get("seen", {})}
        if not known or not seen:
            continue
        for version in reversed(versions):
            if version in known or version in seen:
                continue
            # A rolling feed can bring older tags back into view.
            head = feed["heads"].get(channel(version), "").partition("@")[0]
            if head and natural(version) <= natural(head):
                continue
            early(
                s,
                name,
                version,
                now,
                url,
                "Official Git tag observed."
                if url.endswith(".atom")
                else "Version listed in the official changelog.",
            )


def natural(version):
    return [
        (0, int(part)) if part.isdigit() else (1, part)
        for part in re.findall(r"\d+|\D+", version)
    ]


class Availability(NamedTuple):
    available: bool
    reason: str = ""
    retry_after: int = 0
    asset: dict | None = None


def probe_download(name, row):
    """Check a versioned public link without saving redirects or downloading the app."""
    candidate = dict(row)
    cache.etag = None
    try:
        if SOURCES[name]["kind"] == "codex" and "asset" not in candidate:
            candidate["asset"] = codex_asset(row["tag"])
            if not candidate["asset"]:
                return Availability(
                    False, "Waiting for GitHub release or Linux artifact"
                )
        resolve(name, candidate)
        url = candidate["url"]
        host = urlsplit(url).hostname
        with (
            limits[host],
            request(
                url,
                timeout=100 if SOURCES[name]["kind"] == "vsix" else 8,
                Range="bytes=0-15",
            ) as response,
        ):
            data = response.read(16)
            if response.status not in (200, 206) or len(data) != 16:
                return Availability(False, "Incomplete response")
            if response.status == 206:
                match = re.fullmatch(
                    r"bytes 0-\d+/(\d+)", response.headers.get("Content-Range", "")
                )
                if not match:
                    return Availability(False, "Invalid byte range")
                total = int(match[1])
            else:
                total = int(response.headers.get("Content-Length", 0))
            if total and candidate.get("size") and total != candidate["size"]:
                return Availability(False, "Size mismatch")
            if not data.startswith(
                (b"PK\x03\x04", b"\x7fELF", b"\x1f\x8b", b"xar!", b"Cr24")
            ) and not (
                url.endswith(".dmg") and data.startswith((b"\x78", b"koly", b"BZh"))
            ):
                return Availability(False, "Unexpected download format")
        asset = None
        if SOURCES[name]["kind"] == "codex":
            asset = {
                key: candidate[key]
                for key in (
                    "url",
                    "size",
                    "checksum",
                    "release_id",
                    "published",
                    "uploaded",
                )
                if key in candidate
            }
        return Availability(True, asset=asset)
    except (
        OSError,
        HTTPException,
        ValueError,
        KeyError,
        TypeError,
        subprocess.SubprocessError,
    ) as exc:
        delay = (
            exc.headers.get("Retry-After", "")
            if isinstance(exc, HTTPError) and exc.headers
            else ""
        )
        return Availability(
            False,
            f"HTTP {exc.code}" if isinstance(exc, HTTPError) else type(exc).__name__,
            retry_after=int(delay) if delay.isdigit() else 0,
        )


def check_availability(s, now, results):
    """Run once per candidate per check, even if a state push has to be replayed."""
    pending = {}
    for ref, job in s["jobs"].items():
        name = job["name"]
        kind = SOURCES[name]["kind"]
        if job["initial"] or kind in ("doc", "atom") or job.get("live_at"):
            continue
        if job["status"] not in ("QUEUED", "RETRY_PENDING"):
            continue
        # Migrate an outstanding old-style queued alert without repeating it.
        if job.get("message") and not job.get("publication_checks"):
            continue
        if not ready(job, now) and not (
            job.get("publication_checks") and job.get("message")
        ):
            continue
        if kind == "chrome":
            results[ref] = Availability(False, "manifest check")
        if kind == "vsix" and not job["row"].get("target"):
            # A pending job from before platform-specific Marketplace discovery.
            results[ref] = Availability(False, "Waiting for the Linux x64 listing")
        pending[ref] = job

    def check_one(ref):
        job = pending[ref]
        return ref, probe_download(job["name"], job["row"])

    todo = [ref for ref in pending if ref not in results]
    if todo:
        with ThreadPoolExecutor(8) as pool:
            results.update(pool.map(check_one, todo[:12]))

    for ref, job in pending.items():
        name = job["name"]
        row = job["row"]
        version = row["version"]
        src = SOURCES[name]
        # The Chrome store has a rolling CRX URL. Only the manifest in the
        # worker can confirm an exact version, even if the link responds.
        if src["kind"] == "chrome":
            s["outbox"].pop(ref, None)
            early(
                s, name, version, now, src["url"], "Chrome Web Store listing changed."
            )
            job["verify_manifest"] = True
            continue
        if ref not in results:
            s["outbox"].pop(ref, None)
            job.update(status="RETRY_PENDING", retry=now + 30)
            continue
        result = results[ref]
        if not result.available:
            reason = result.reason
            s["outbox"].pop(ref, None)
            waits = job.get("publication_checks", 0) + 1
            old = job.pop("message", None)
            early(
                s,
                name,
                version,
                now,
                src["url"],
                "Version listed by the publisher.",
                old,
            )
            job.update(
                publication_checks=waits,
                status="RETRY_PENDING",
                error=reason,
                retry=now + max(result.retry_after, 45),
            )
            print("Waiting for download", name, reason, waits)
            if waits >= 180:
                job.update(status="UNAVAILABLE", dead=True)
                s["outbox"][ref] = {"name": name, "phase": "unavailable"}
            continue
        if src["kind"] == "codex":
            job["row"]["asset"] = result.asset
            if result.asset and result.asset.get("published"):
                row["published"] = result.asset["published"]
                row["uploaded"] = result.asset.get("uploaded", "")
        job.update(live_at=now, status="QUEUED")
        job.pop("retry", None)
        job.pop("error", None)
        s["outbox"].pop(notice_key(name, version), None)
        s["outbox"][ref] = {"name": name, "phase": "new"}
