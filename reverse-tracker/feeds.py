"""Public metadata only. No credentials are forwarded to upstreams."""

import base64
import hashlib
import json
import os
import re
import subprocess
import threading
import time
import urllib.request as http
from collections import defaultdict
from http.client import IncompleteRead
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from xml.etree import ElementTree as ET

SOURCES = json.loads(Path(__file__).with_name("sources.json").read_text())
HOSTS = {urlsplit(s["url"]).hostname for s in SOURCES.values()} | {
    "storage.googleapis.com",
    "windsurf-stable.codeiumdata.com",
    "files.pythonhosted.org",
    "clients2.google.com",
    "release-assets.githubusercontent.com",
    "objects.githubusercontent.com",
    "clients2.googleusercontent.com",
    "api.github.com",
    "edgedl.me.gvt1.com",
}
limits = defaultdict(lambda: threading.Semaphore(4))


def safe(url):
    p = urlsplit(url)
    if (
        p.scheme != "https"
        or p.username
        or p.port not in (None, 443)
        or not (
            p.hostname in HOSTS
            or (p.hostname or "").endswith(
                (".vsassets.io", ".gallerycdn.vsassets.io", ".googleusercontent.com")
            )
        )
    ):
        raise ValueError("untrusted URL")
    return url


class Redirect(http.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        safe(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def request(url, timeout=10, **headers):
    return http.build_opener(Redirect()).open(
        http.Request(
            safe(url),
            headers={
                "User-Agent": "ReleaseTracker/1.0 (+https://github.com/Namra7-x/lmarena-tracker)",
                **headers,
            },
        ),
        timeout=timeout,
    )


cache = threading.local()


def read(url, **headers):
    if getattr(cache, "etag", None):
        headers["If-None-Match"] = cache.etag

    with limits[urlsplit(url).hostname], request(url, **headers) as r:
        cache.new = r.headers.get("ETag")
        data = r.read(48_000_001)
        if len(data) > 48_000_000:
            raise ValueError("metadata size")
        return data.decode("utf-8-sig")


def digest(data):
    return hashlib.sha256(data.encode()).hexdigest()


def normalized(s):
    if len(s) < 80 or "Page Not Found" in s[:500] or "<html" in s[:300].lower():
        raise ValueError("invalid document")
    return "\n".join(
        l.rstrip()
        for l in s.splitlines()
        if l.strip() and not re.match("^(last_updated|lastModified):", l)
    )


def channel(v):
    m = re.search(r"\d-([a-zA-Z]+)", v)
    return m[1] if m else "stable"


def release(v, url, ch=None, build="", published="", checksum="", **extra):
    if not re.fullmatch(r"[\w.+-]{1,120}", v):
        raise ValueError("version")
    return dict(
        version=v,
        url=safe(url),
        channel=ch or channel(v),
        build=build,
        published=published,
        checksum=checksum,
        **extra,
    )


def github_release(path):
    for attempt in range(3):
        try:
            return _github_release(path)
        except (OSError, subprocess.SubprocessError) as exc:
            if (
                getattr(exc, "code", None) in (403, 404, 429)
                or b'"404"' in (getattr(exc, "output", b"") or b"")
                or attempt == 2
            ):
                raise
            time.sleep(1 << attempt)


def _github_release(path):
    """Use the runner token only with GitHub's official public API."""
    if os.getenv("GH_TOKEN"):
        return json.loads(
            subprocess.check_output(
                ["gh", "api", "--hostname", "github.com", "repos/" + path],
                timeout=25,
                stderr=subprocess.DEVNULL,
            )
        )
    return json.loads(read("https://api.github.com/repos/" + path))


def codex_asset(tag):
    """Atom can expose a tag before the corresponding release and Linux upload."""
    if not re.fullmatch(r"rust-v[0-9][a-zA-Z0-9.+-]*", tag):
        raise ValueError("invalid Codex tag")
    try:
        data = github_release("openai/codex/releases/tags/" + quote(tag, safe=""))
    except HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    except subprocess.CalledProcessError as exc:
        # gh returns the API JSON on stdout even on a 404.
        if str(json.loads(exc.output or b"{}").get("status")) == "404":
            return None
        raise
    if data["tag_name"] != tag or data.get("draft"):
        raise ValueError("release mismatch")
    for platform in ("gnu", "musl"):
        name = f"codex-x86_64-unknown-linux-{platform}.tar.gz"
        for item in data["assets"]:
            if item["name"] != name or item["state"] != "uploaded" or item["size"] <= 0:
                continue
            url = f"https://github.com/openai/codex/releases/download/{tag}/{name}"
            if item["browser_download_url"] != url:
                raise ValueError("unexpected Codex asset URL")
            checksum = (item.get("digest") or "").removeprefix("sha256:")
            if checksum and not re.fullmatch("[a-f0-9]{64}", checksum):
                raise ValueError("invalid digest")
            return {
                "url": url,
                "size": item["size"],
                "checksum": checksum,
                "release_id": data["id"],
                "published": data.get("published_at") or "",
                "uploaded": item.get("updated_at") or "",
            }
    return None


def prepare_release(name, row):
    source = SOURCES[name]
    if source["kind"] == "codex":
        if "asset" not in row:
            row["asset"] = codex_asset(row["tag"])
        if not row["asset"]:
            raise ValueError("Codex artifact unavailable")
    elif source["kind"] == "atom":
        repo = source["url"].split("github.com/")[1].split("/releases")[0]
        row["metadata"] = github_release(
            repo + "/releases/tags/" + quote(row["tag"], safe="")
        )


def vsix_order(version):
    return tuple(map(int, version.split(".")))


def discover(name, full=False):
    s = SOURCES[name]
    u = s["url"]
    k = s["kind"]
    if k == "redirect":
        try:
            http.build_opener(NoRedirect()).open(
                http.Request(u, method="HEAD"), timeout=10
            )
        except http.HTTPError as e:
            if e.code not in (301, 302, 307, 308):
                raise
            url = e.headers["Location"]
            return [
                release(
                    re.search(r"arm64-([a-z0-9.+-]+)\.dmg", url)[1],
                    url,
                    "next" if "Next" in name else "stable",
                    url.split("/")[-2],
                )
            ]
        raise ValueError("missing redirect")
    if k == "npm":
        pkg = u.split(".org/")[1]
        j = (
            json.loads(read(u, Accept="application/vnd.npm.install-v1+json"))
            if full
            else {}
        )
        tags = j.get("dist-tags") or json.loads(
            read(
                "https://registry.npmjs.org/-/package/"
                + pkg.replace("/", "%2f")
                + "/dist-tags"
            )
        )
        tags = dict(
            sorted(
                tags.items(),
                key=lambda x: x[0] in ("nightly", "preview", "alpha", "beta", "latest"),
            )
        )
        heads = {
            v: ("stable" if key == "latest" else key)
            for key, v in sorted(tags.items(), key=lambda x: x[0] == "latest")
            if not key.startswith("release-")
        }

        def npm(v):
            row = release(v, u + "/" + v, heads.get(v), head=v in heads)
            if full:
                dist = j["versions"][v]["dist"]
                row["integrity"] = dist.get("integrity", "")
            return row

        return [
            npm(v)
            for v in (j.get("versions") or heads)
            if not re.search(r"-(linux|darwin|win32)-(arm64|x64)$", v)
        ]
    try:
        text = read(u)
    except HTTPError as exc:
        if k not in ("atom", "codex") or exc.code == 304:
            raise
        text = "<feed/>"
        full = True
        cache.new = None
    if k == "ide":
        links = set(
            re.findall(
                r"https://edgedl\.me\.gvt1\.com/edgedl/release2/[\w-]+/antigravity/stable/[\d.]+-\d+/darwin-arm/Antigravity%20IDE\.dmg",
                text,
            )
        )
        if len(links) != 1:
            raise ValueError("ambiguous IDE installer")
        link = links.pop()
        version, build = link.split("/")[-3].split("-")
        return [release(version, link, build=build)]
    if k == "doc":
        normalized_text = normalized(text)
        cache.document = normalized_text
        return [release(digest(normalized_text)[:20], u)]
    if k == "vsix":
        pub, ext = u.split("=")[-1].split(".")
        if (
            f'"PublisherName":"{pub}"' not in text
            or f'"ExtensionName":"{ext}"' not in text
        ):
            raise ValueError("publisher")
        # The banner can show another OS while a release is rolling out.
        match = re.search(r'"Versions"\s*:\s*\[', text)
        if not match:
            raise ValueError("marketplace platform list missing")
        entries = json.JSONDecoder().raw_decode(text[match.end() - 1 :])[0]
        versions = {
            i["version"]: i
            for i in entries
            if i.get("targetPlatform") == "linux-x64"
            and re.fullmatch(r"\d+\.\d+\.\d+", i["version"])
        }
        if not versions:
            raise ValueError("no Linux x64 Marketplace package")
        latest = max(versions, key=vsix_order)
        banner = re.search(r'"Version":"(\d+\.\d+\.\d+)"', text)
        if banner and vsix_order(banner[1]) > vsix_order(latest):
            cache.listed = banner[1]
        return [
            release(
                v,
                f"https://marketplace.visualstudio.com/_apis/public/gallery/publishers/{pub}/vsextensions/{ext}/{v}/vspackage?targetPlatform=linux-x64",
                published=versions[v].get("lastUpdated", ""),
                target="linux-x64",
            )
            for v in sorted(versions, key=vsix_order)
        ]
    if k == "chrome":
        v = re.search(r"Version</div><div[^>]*>([\d.]+)", text)[1]
        return [
            release(
                v,
                "https://clients2.google.com/service/update2/crx?response=redirect&prodversion=140.0.0.0&acceptformat=crx3&x=id%3D"
                + u.split("/")[-1]
                + "%26uc",
            )
        ]
    if k in ("atom", "codex", "sparkle"):
        rows = []
        for x in ET.fromstring(text).iter():
            if x.tag == "item":
                a = x.find("enclosure")
                rows.append(
                    release(
                        x.findtext("title"),
                        a.get("url"),
                        build=x.findtext("{*}version"),
                        published=x.findtext("pubDate"),
                        size=int(a.get("length")),
                    )
                )
            elif x.tag.endswith("}entry"):
                tag = x.findtext("{*}id").split("/")[-1]
                if k == "codex" and not re.fullmatch(r"rust-v\d+[\d.]+[-.\w]*", tag):
                    continue
                rows.append(
                    release(
                        tag.removeprefix("rust-v"),
                        u,
                        published=x.findtext("{*}updated"),
                        tag=tag,
                    )
                )
        if k == "sparkle" or not full:
            return rows[::-1]
        # Backfill public releases outside the current Atom window on reconciliation.
        atom_etag = cache.new
        repo = u.split("github.com/")[1].split("/releases")[0]
        recent = {r["tag"]: r for r in rows}
        for page in (1, 2):
            releases = github_release(f"{repo}/releases?per_page=20&page={page}")
            for item in releases:
                tag = item["tag_name"]
                if item["draft"] or not re.fullmatch(r"[\w.+-]+", tag):
                    continue
                if k == "codex" and not re.fullmatch(r"rust-v\d+[\d.]+[-.\w]*", tag):
                    continue
                recent[tag] = release(
                    tag.removeprefix("rust-v"),
                    u,
                    published=item["published_at"],
                    tag=tag,
                    release_id=item["id"],
                )
            if len(releases) < 20:
                break
        cache.new = atom_etag
        return sorted(recent.values(), key=lambda row: row["published"])
    if k == "native":
        v = text.strip()
        if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:[-+][\w.-]+)?", v):
            raise ValueError("invalid native version")
        cache.listed = v
        root = u.rsplit("/", 1)[0] + "/" + v
        j = json.loads(read(root + "/manifest.json"))
        a = j["platforms"]["linux-x64"]
        return [
            release(
                v,
                root + "/linux-x64/claude",
                checksum=a["checksum"],
                size=a["size"],
                published=j["buildDate"],
                commit=j["commit"],
            )
        ]
    j = json.loads(text)
    if k == "pypi":
        rows = []
        for v, files in j["releases"].items():
            a = next(
                (
                    f
                    for f in files
                    if not f["yanked"]
                    and f["filename"].endswith(("none-any.whl", "x86_64.whl"))
                ),
                None,
            ) or next(
                (
                    f
                    for f in files
                    if not f["yanked"] and f["filename"].endswith(".tar.gz")
                ),
                None,
            )
            if a:
                rows.append(
                    release(
                        v,
                        a["url"],
                        published=a["upload_time_iso_8601"],
                        checksum=a["digests"]["sha256"],
                        size=a["size"],
                    )
                )
        return sorted(rows, key=lambda r: r["published"])
    if k == "electron":
        return [
            release(
                i["version"], i["updateTo"]["url"], published=i["updateTo"]["pub_date"]
            )
            for i in reversed(j["releases"])
        ]
    if k == "hub":
        return [
            release(
                i["version"],
                "https://storage.googleapis.com/antigravity-public/antigravity-hub/"
                + i["version"]
                + "-"
                + i["execution_id"]
                + "/darwin-arm/Antigravity.dmg",
                build=i["execution_id"],
            )
            for i in reversed(j)
        ]
    if k in ("manifest", "agy") and re.fullmatch(
        r"[0-9]+\.[0-9]+\.[0-9]+", j.get("version", "")
    ):
        cache.listed = j["version"]
    a = j["platforms"]["x86_64-unknown-linux"] if k == "manifest" else j
    return [release(j["version"], a["url"], checksum=a.get("sha256") or a["sha512"])]


class NoRedirect(http.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class RevisionMoved(ValueError):
    """An unversioned document changed between checking and inspection."""


def resolve(name, row):
    k = SOURCES[name]["kind"]
    url = row["url"]
    if k == "npm":
        j = json.loads(read(url))
        if (
            j["name"] != SOURCES[name]["url"].split(".org/")[1]
            or j["version"] != row["version"]
        ):
            raise ValueError("package mismatch")
        d = j["dist"]
        if row.get("integrity") and d["integrity"] != row["integrity"]:
            raise ValueError("integrity changed")
        algo, val = d["integrity"].split("-", 1)
        if algo != "sha512":
            raise ValueError("integrity")
        row.update(url=safe(d["tarball"]), checksum=base64.b64decode(val).hex())
    if k == "codex":
        prepare_release(name, row)
        row.update(row.pop("asset"))
    if k == "atom":
        if "metadata" not in row:
            prepare_release(name, row)
        j = row.pop("metadata")
        if (
            j["tag_name"] != row["tag"]
            or j.get("draft")
            or not (j.get("body") or "").strip()
        ):
            raise ValueError("release mismatch")
        return ((j["name"] or j["tag_name"]) + "\n" + (j["body"] or "")).encode()
    if k == "doc":
        for attempt in range(3):
            data = normalized(
                read(url, **({"Cache-Control": "no-cache"} if attempt else {}))
            )
            if digest(data)[:20] == row["version"]:
                return data.encode()
            if attempt < 2:
                time.sleep(1 << attempt)
        raise RevisionMoved("revision moved")


def download(name, row, path):
    # Resolve npm metadata and moving URLs afresh on each attempt. Never
    # retry a digest mismatch or parser/coverage failure as a network glitch.
    for attempt in range(3):
        try:
            return download_once(name, dict(row), path)
        except (TimeoutError, ConnectionError, IncompleteRead, http.URLError) as exc:
            if attempt == 2 or (
                isinstance(exc, HTTPError)
                and (exc.code < 500 or (exc.headers and exc.headers.get("Retry-After")))
            ):
                raise
            time.sleep(1 << attempt)


def download_once(name, row, path):
    data = resolve(name, row)
    sha = hashlib.sha256()
    wide = hashlib.sha512()
    with path.open("wb") as f:
        if data is not None:
            f.write(data)
            sha.update(data)
        else:
            with request(
                row["url"], 150 if SOURCES[name]["kind"] == "vsix" else 60
            ) as r:
                while buf := r.read(1024 * 1024):
                    f.write(buf)
                    sha.update(buf)
                    wide.update(buf)
                    if f.tell() > 2_000_000_000:
                        raise ValueError("file limit")
                if (
                    r.headers.get("Content-Length")
                    and int(r.headers["Content-Length"]) != f.tell()
                ):
                    raise ValueError("short read")
        if not f.tell() or f.tell() != row.get("size", f.tell()):
            raise ValueError("length")
        if row["checksum"] and row["checksum"] not in [
            sha.hexdigest(),
            wide.hexdigest(),
        ]:
            raise ValueError("digest mismatch")
        return {
            "sha256": sha.hexdigest(),
            "bytes": f.tell(),
            "integrity": row["checksum"],
        }
