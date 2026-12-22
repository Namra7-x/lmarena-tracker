"""Plain text Bot API delivery. No chat identifiers in Git."""

import contextlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from briefs import brief_text, explain, platform, public_link
from briefs import title as brief_title
from feeds import SOURCES
from state import fail, ready, transaction


class DeliveryError(Exception):
    def __init__(self, delay=0):
        self.delay = delay


def route(lab):
    alias = {"openai": "CHATGPT", "anthropic": "CLAUDE", "google": "GEMINI"}.get(lab)

    def get(prefix, *fallback):
        return next(
            (
                os.environ[n]
                for n in [
                    prefix + "_" + lab.upper(),
                    prefix + "_" + str(alias),
                    *fallback,
                ]
                if os.getenv(n)
            ),
            None,
        )

    token = get("TELEGRAM_TOKEN", "TELEGRAM_TOKEN", "TELEGRAM_BOT_TOKEN")
    chat = get("TELEGRAM_CHAT_ID", "TELEGRAM_CHAT_ID")
    if not token or not chat:
        raise DeliveryError()
    return token, chat, get("TELEGRAM_TOPIC")


def call(token, method, fields, file=None, raw=False):
    # Pass URL over stdin, never on the command line. Data fields are literal.
    if not re.fullmatch(r"[\w:-]+", token):
        raise DeliveryError()
    args = [
        "curl",
        "-q",
        "--silent",
        "--max-time",
        "8" if raw else "80",
        "--config",
        "-",
    ]
    for key, val in fields.items():
        if val is not None:
            args += ["--form-string", f"{key}={val}"]
    if file:
        if file.suffix != ".txt" or not 0 < file.stat().st_size <= 44000000:
            raise DeliveryError()
        args += ["-F", "document=@" + str(file)]
    response = subprocess.run(
        args,
        input=f'url = "https://api.telegram.org/bot{token}/{method}"\n'.encode(),
        capture_output=True,
        check=False,
    )
    data = json.loads(response.stdout)
    if not data.get("ok"):
        if method in (
            "editMessageText",
            "editMessageReplyMarkup",
        ) and "message is not modified" in data.get("description", ""):
            return fields["message_id"]
        raise DeliveryError(int(data.get("parameters", {}).get("retry_after", 0)))
    return data["result"] if raw else int(data["result"]["message_id"])


def message(job, phase):
    name = job["name"]
    s = SOURCES[name]
    r = job["row"]
    when = datetime.fromtimestamp(
        job["seen"], timezone(timedelta(hours=5, minutes=30))
    ).strftime("%d %b %Y · %H:%M IST")
    lines = [
        s["lab"].upper() + " • " + name,
        f"{platform(s)} · {r['channel']}",
        f"{job.get('result', {}).get('previous') or job['previous'] or 'First observation'} → {r['version']}",
    ]
    if s["kind"] in ("npm", "pypi"):
        lines.append(
            s["url"].split(".org/")[-1].removeprefix("pypi/").removesuffix("/json")
        )
    if job.get("wrapper"):
        lines.append("Includes the matching npm release")
    if r.get("build"):
        lines.append("Build " + str(r["build"]))
    if r.get("published"):
        lines.append("Published " + r["published"])
    lines.append("Detected " + when)
    if job.get("live_at"):
        live = datetime.fromtimestamp(
            job["live_at"], timezone(timedelta(hours=5, minutes=30))
        )
        lines.insert(0, "🟢 LIVE RELEASE")
        lines.append(f"Download confirmed {live:%d %b %Y · %H:%M IST}")
    elif s["kind"] in ("atom", "doc"):
        lines.insert(
            0, "📄 RELEASE NOTES" if s["kind"] == "atom" else "📄 DOCUMENT UPDATED"
        )
    if phase == "final":
        result = job["result"]
        c = result["counts"]
        stats = result["stats"]
        lines = [
            "✅ ANALYSIS COMPLETE",
            f"{s['lab'].upper()} • {name}",
            f"{r['version']} · {r['channel']} · {platform(s)}",
        ]
        if r.get("build"):
            lines.append("Build " + str(r["build"]))
        if result.get("historical"):
            lines.append("Historical release. Check the comparison order.")
        if result.get("restored"):
            lines.append("Baseline rebuilt. Earlier history is limited.")
        if result.get("recovered"):
            lines.append("Recovered after retry.")
        lines.append("")
        if result.get("reused"):
            lines.append("The package matches the previous release.")
        elif not result.get("previous"):
            lines.append("First validated snapshot. No earlier baseline.")
        elif "briefs" in result:
            groups = result["briefs"]
            candidates = [
                item for group in ("MODELS", "FEATURES") for item in groups[group]
            ]
            candidates.sort(
                key=lambda x: (
                    x["kind"] == "COMPONENT",
                    x["level"] != "STRONG_EVIDENCE",
                    x["change"] == "REMOVED",
                )
            )
            for entry in candidates[:3]:
                lead = brief_title(entry)
                if entry["level"] != "STRONG_EVIDENCE":
                    lead += " · unverified"
                lines.append(f"• {lead}\n" + explain(entry))
            if not candidates:
                lines.append(
                    "No clear model or feature change stood out in the supported files."
                )
            elif any(
                i["kind"] not in ("COMPONENT", "ANNOUNCEMENTS") for i in candidates
            ):
                lines.append("Availability is unconfirmed.")
        else:
            lines.extend(
                result["top"] or ["No high-confidence highlights in supported content."]
            )
        if s["kind"] != "atom":
            lines += [
                "",
                f"{stats['records']:,} records checked · {result['seconds']}s",
                f"{c.get('UNKNOWN', 0):,} unclassified · {stats.get('unsupported', 0):,} unsupported",
            ]
        if stats.get("parser_fallback") or stats.get("parser_size_skipped"):
            lines.append(
                f"Text fallback · {stats.get('parser_fallback', 0) + stats.get('parser_size_skipped', 0):,} files"
            )
        if result.get("menu_id"):
            lines.extend(["", "Tap a report to receive its TXT here."])
        if stats.get("redacted") or stats.get("oversized"):
            lines.append(
                f"{stats.get('redacted', 0):,} redacted · {stats.get('oversized', 0):,} oversized"
            )
    elif phase == "new":
        lines += [
            "",
            "🔎 Analysis started. Results will follow separately."
            if job.get("status") == "CLAIMED"
            else "🔎 Analysis requested. Results will follow separately.",
        ]
    elif phase == "older":
        lines = [
            "ℹ️ OLDER MARKETPLACE LISTING",
            s["lab"].upper() + " • " + name,
            r["version"],
            "This build predates the validated version. The tracker kept the newer baseline.",
        ]
    elif phase == "unavailable":
        lines += ["", "⚠ Download still unconfirmed after retries. Review required."]
    elif phase == "failed":
        lines += ["", "⚠ Analysis incomplete. Review required."]
    return "\n".join(lines).encode("utf-16-le")[:7400].decode("utf-16-le", "ignore")


MAIN = ("MODELS", "FEATURES")
REPORTS = (
    *MAIN,
    "FLAGS",
    "RPC",
    "TOOLS",
    "SETTINGS",
    "UI",
    "REMOVED",
    "UNKNOWN",
    "DEPENDENCIES",
    "ALL_CHANGES",
    "COVERAGE",
    "HISTORY",
)
MAX_FILE = 44_000_000


def keyboard(buttons):
    return json.dumps(
        {"inline_keyboard": [buttons[i : i + 2] for i in range(0, len(buttons), 2)]}
    )


def reports_in(archive, parts):
    """Only use declared text reports. Never unpack paths or the internal baseline."""
    reports = {}
    for info in archive.infolist():
        if not re.fullmatch(r"[\w.-]{1,220}\.txt", info.filename):
            continue
        for category in (*("IMPORTANT_" + c for c in MAIN), *REPORTS):
            if not re.search(r"(?:^|_)" + category + r"(?:_\d+)?\.txt$", info.filename):
                continue
            if category in parts and 0 < info.file_size <= MAX_FILE:
                reports.setdefault(category, []).append(info)
            break
    for entries in reports.values():
        entries.sort(key=lambda info: info.filename)
    return reports


def attachment(job, category, root, archive, reports, always):
    r = job["result"]
    name = job["name"]
    source = SOURCES[name]
    version = job["row"]["version"]
    previous = r.get("previous") or job.get("previous")
    prefix = re.sub(r"[^A-Za-z0-9_.-]", "_", f"{source['lab']}_{name}_{version}")[:180]
    path = root / f"{prefix}_{category}.txt"
    if "briefs" in r:
        path.write_text(brief_text(job, category), encoding="utf-8")
        return path
    # Compatibility with receipts produced before compact summaries.
    important = "IMPORTANT_" + category
    n = r["counts"].get(category, 0)
    highlights = r["important"].get(category, 0)
    lines = [
        f"{name} · {category}",
        f"{previous or 'First observation'} → {version} · {job['row']['channel']}",
        source["url"],
        "",
        f"{n:,} changed {category.lower().rstrip('s')} references · {highlights:,} high-confidence highlights",
        f"{r['stats']['records']:,} records inspected in supported content.",
        "References can include bundled strings, examples and removals.",
        "A reference alone does not establish availability or a launch.",
    ]
    if r.get("reused"):
        lines.append("The downloaded bytes matched the previous release.")
    elif not previous:
        lines.append(
            "First validated snapshot. No earlier version was available to compare."
        )
    elif not n and not highlights:
        lines.append(
            "No changes in this category were classified in the supported content."
        )
    if category == "FEATURES":
        lines.append(
            "Highlights may also include flags, tools, settings and RPC changes."
        )
    with path.open("wb") as f:
        f.write(("\n".join(lines) + "\n").encode())
        for label, title, expected in [
            (important, "High-confidence highlights", highlights),
            (
                category,
                "All classified references · includes lower-confidence evidence",
                n if always else 0,
            ),
        ]:
            if not expected:
                continue
            entries = reports.get(label, [])
            if not entries or len(entries) != r["parts"].get(label):
                raise DeliveryError()
            heading = f"\n{title}\n\n".encode()
            if (
                f.tell() + len(heading) + sum(i.file_size for i in entries)
                > MAX_FILE - 512
            ):
                f.write(
                    f"\n{title} exceed the attachment budget. See the complete {category.title()} report in the report links.\n".encode()
                )
                continue
            f.write(heading)
            for info in entries:
                with archive.open(info) as src:
                    shutil.copyfileobj(src, f)
    return path


def publish_reports(channel, token, job, archive, reports, save):
    """Only link complete sets. Each split document has its own one-tap button."""
    buttons = []
    r = job["result"]
    for category in REPORTS:
        entries = reports.get(category, [])
        if not entries or len(entries) != r["parts"].get(category):
            continue
        count = r["counts"].get(category)
        title = (
            category.replace("_", " ").title()
            if category not in ("RPC", "UI")
            else category
        )
        if count:
            title += f" ({count:,})"
        group = []
        for number, info in enumerate(entries, 1):
            key = "file_" + info.filename
            mid = job.get(key)
            if not mid:
                with tempfile.TemporaryDirectory() as folder:
                    path = Path(folder) / info.filename
                    with archive.open(info) as src, path.open("wb") as out:
                        shutil.copyfileobj(src, out)
                    mid = call(
                        token,
                        "sendDocument",
                        {"chat_id": channel, "disable_notification": "true"},
                        path,
                    )
                save(key, mid)
                time.sleep(1.1)
            suffix = f" · {number}/{len(entries)}" if len(entries) > 1 else ""
            group.append(
                {"text": title + suffix, "url": f"https://t.me/c/{channel[4:]}/{mid}"}
            )
        if len(buttons) + len(group) <= 96:
            buttons.extend(group)
    return buttons


def github_buttons(result):
    """Use GitHub-issued artifact IDs only. Never build a link from a report value."""
    links = result.get("links", {})
    run = links.get("run")
    if not isinstance(run, int) or run <= 0:
        return []
    buttons = []
    for category in REPORTS:
        number = links["ids"].get(category)
        if not isinstance(number, int) or number <= 0:
            continue
        title = (
            category
            if category in ("RPC", "UI")
            else category.replace("_", " ").title()
        )
        count = result["counts"].get(category)
        buttons.append(
            {
                "text": "TXT · " + title + (f" ({count:,})" if count else ""),
                "url": f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{run}/artifacts/{number}",
            }
        )
    return buttons


def completion(job, artifact, save, token, chat, thread, buttons, links_only=False):
    result = job["result"]
    if result.get("menu_id"):
        from callbacks import buttons as report_buttons

        fallback = report_buttons(result, token, chat, thread)
    else:
        buttons.append(
            {
                "text": "GitHub reports",
                "url": f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{result['run']}/artifacts/{result['artifact']}",
            }
        )
        buttons.append(
            {
                "text": "Action logs",
                "url": f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{result['run']}",
            }
        )
        fallback = github_buttons(result)
    mid = job.get("completion_message")
    if links_only:
        if not mid or not fallback:
            raise DeliveryError()
        call(
            token,
            "editMessageReplyMarkup",
            {
                "chat_id": chat,
                "message_id": mid,
                "reply_markup": keyboard(fallback + buttons),
            },
        )
        save(
            "report_buttons" if result.get("menu_id") else "github_buttons",
            len(fallback),
        )
        return
    if not mid:
        fields = {
            "chat_id": chat,
            "message_thread_id": thread,
            "text": message(job, "final"),
            "reply_markup": keyboard(fallback + buttons),
            "link_preview_options": '{"is_disabled":true}',
        }
        if job.get("message"):
            fields["reply_parameters"] = reply(job["message"])
        mid = call(token, "sendMessage", fields)
        save("completion_message", mid)
        if fallback:
            save(
                "report_buttons" if result.get("menu_id") else "github_buttons",
                len(fallback),
            )

    always = os.getenv("REVERSE_REPORT_MODE", "always") != "significant"
    pending = [
        c
        for c in MAIN
        if not job.get("sent_" + c)
        and (
            always
            or (
                result["important"].get(c)
                and result["parts"].get("IMPORTANT_" + c) == 1
            )
        )
    ]
    channel = os.getenv("TELEGRAM_REPORT_CHANNEL_ID", "")
    if (
        not re.fullmatch("-100[0-9]+", channel)
        or result.get("menu_id")
        or channel == chat
        or job.get("report_buttons")
    ):
        channel = ""
    if not pending and not channel:
        return
    parts = result.get("parts", {})
    with tempfile.TemporaryDirectory() as folder, contextlib.ExitStack() as stack:
        root = Path(folder)
        archive = None
        reports = {}
        if "briefs" not in result and any(
            result["counts"].get(c) or result["important"].get(c) for c in pending
        ):
            path = root / "release.zip"
            artifact(result["artifact"], path, 600000000)
            archive = stack.enter_context(zipfile.ZipFile(path))
            reports = reports_in(archive, parts)
        for category in pending:
            path = attachment(job, category, root, archive, reports, always)
            time.sleep(1.1)
            doc = call(
                token,
                "sendDocument",
                {
                    "chat_id": chat,
                    "message_thread_id": thread,
                    "reply_parameters": reply(mid),
                    "disable_notification": "true",
                },
                path,
            )
            save("sent_" + category, doc)
        if channel:
            if archive is None:
                path = root / "release.zip"
                artifact(result["artifact"], path, 600000000)
                archive = stack.enter_context(zipfile.ZipFile(path))
                reports = reports_in(archive, parts)
            try:
                links = publish_reports(channel, token, job, archive, reports, save)
                if links:
                    call(
                        token,
                        "editMessageReplyMarkup",
                        {
                            "chat_id": chat,
                            "message_id": mid,
                            "reply_markup": keyboard(links + buttons),
                        },
                    )
                    save("report_buttons", len(links))
            except DeliveryError as exc:
                if exc.delay:
                    raise
                print(
                    "::warning::Private report delivery unavailable. GitHub link retained."
                )


def reply(mid):
    return json.dumps({"message_id": mid, "allow_sending_without_reply": True})


def deliver(ref, item, job, artifact, save):
    name = item["name"]
    s = SOURCES[name]
    token, chat, thread = route(s["lab"])
    if item.get("phase") == "early":
        fields = {
            "chat_id": chat,
            "text": item["text"],
            "link_preview_options": json.dumps({"is_disabled": True}),
        }
        if item.get("edit"):
            fields["message_id"] = item["edit"]
            call(token, "editMessageText", fields)
        else:
            fields["message_thread_id"] = thread
            call(token, "sendMessage", fields)
        return
    if "text" in item:
        call(
            token,
            "sendMessage",
            {
                "chat_id": chat,
                "message_thread_id": thread,
                "text": name + "\n" + item["text"],
            },
        )
        return
    phase = item["phase"]
    buttons = [{"text": "Official source", "url": public_link(s, job["row"])}]
    if phase in ("final", "buttons"):
        completion(
            job, artifact, save, token, chat, thread, buttons, phase == "buttons"
        )
        return
    mid = job.get("message")
    fields = {
        "chat_id": chat,
        "text": message(job, phase),
        "reply_markup": keyboard(buttons),
    }
    if mid:
        fields["message_id"] = mid
    else:
        fields["message_thread_id"] = thread
    save("message", call(token, "editMessageText" if mid else "sendMessage", fields))


def notify(artifact):
    state = transaction(lambda s: s)
    blocked = set()
    failed = False
    for ref, item in sorted(
        state["outbox"].items(), key=lambda x: x[1].get("phase") != "new"
    ):
        lab = SOURCES[item["name"]]["lab"]
        if lab in blocked or not ready(item, time.time()):
            continue

        def save(key, val, ref=ref):
            transaction(lambda s: s["jobs"][ref].update({key: val}))

        try:
            deliver(ref, item, state["jobs"].get(ref), artifact, save)

            def ack(s, ref=ref, item=item):
                if s["outbox"].get(ref) == item:
                    s["outbox"].pop(ref)

            transaction(ack)
            time.sleep(1.1)
        except Exception as exc:  # noqa: BLE001 - isolate a single destination
            failed = True
            blocked.add(lab)
            delay = getattr(exc, "delay", 0)

            def defer(s, ref=ref, item=item, delay=delay):
                if s["outbox"].get(ref) == item:
                    fail(
                        s["outbox"][ref],
                        int(time.time()),
                        "Telegram unavailable",
                        delay,
                    )

            transaction(defer)
            print("::error::Delivery deferred for", lab)
    if failed:
        raise RuntimeError("Pending Telegram deliveries")
