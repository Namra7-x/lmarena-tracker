"""Plain text Bot API delivery. No callbacks or chat identifiers in Git."""

import json
import os
import re
import subprocess
import tempfile
import time
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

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


def call(token, method, fields, file=None):
    # Pass URL over stdin, never on the command line. Data fields are literal.
    if not re.fullmatch(r"[\w:-]+", token):
        raise DeliveryError()
    args = ["curl", "-q", "--silent", "--max-time", "80", "--config", "-"]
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
        if method == "editMessageText" and "message is not modified" in data.get(
            "description", ""
        ):
            return fields["message_id"]
        raise DeliveryError(int(data.get("parameters", {}).get("retry_after", 0)))
    return int(data["result"]["message_id"])


def message(job, phase):
    name = job["name"]
    s = SOURCES[name]
    r = job["row"]
    when = datetime.fromtimestamp(
        job["seen"], timezone(timedelta(hours=5, minutes=30))
    ).strftime("%d %b %Y · %H:%M IST")
    lines = [
        s["lab"].upper() + " • " + name,
        f"{s['platform']} · {r['channel']}",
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
    if phase == "new":
        lines += [
            "",
            "🔎 Processing release"
            if job.get("status") == "CLAIMED"
            else "🔎 Analysis queued",
        ]
    elif phase == "unavailable":
        lines += ["", "⚠ Download still unconfirmed after retries. Review required."]
    elif phase == "failed":
        lines += ["", "⚠ Analysis incomplete. Review required."]
    else:
        result = job["result"]
        c = result["counts"]
        stats = result["stats"]
        if result.get("historical"):
            lines.append(
                "Historical recovery. Compare version order before interpreting changes."
            )
        if result.get("reused"):
            lines.append("Verified identical bytes. Previous snapshot reused.")
        if result.get("restored"):
            lines.append(
                "Previous baseline rebuilt from verified bytes. Earlier history limited."
            )
        if result.get("recovered"):
            lines.append("Recovered after retry.")
        lines += (
            ["", "Strong evidence • availability unverified", *result["top"]]
            if result["top"]
            else [
                "",
                "No high-confidence highlights in supported content."
                if result.get("previous")
                else "First validated snapshot. No earlier baseline.",
            ]
        )
        lines += [
            "",
            f"+{c.get('ADDED', 0)} added · −{c.get('REMOVED', 0)} removed · {c.get('MODIFIED', 0)} modified",
            f"{c.get('UNKNOWN', 0)} unclassified · {stats['records']:,} records · {result['seconds']}s",
            f"Coverage • {stats.get('unsupported', 0)} unsupported · {stats.get('redacted', 0)} redacted · {stats.get('oversized', 0)} oversized",
        ]
    return "\n".join(lines).encode("utf-16-le")[:7400].decode("utf-16-le", "ignore")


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
    if job.get("upstream") and phase == "final" and not job["result"]["important"]:
        return
    buttons = [{"text": "Official source", "url": s["url"]}]

    def send():
        markup = json.dumps(
            {"inline_keyboard": [buttons[i : i + 2] for i in range(0, len(buttons), 2)]}
        )
        mid = job.get("message")
        fields = {"chat_id": chat, "text": message(job, phase), "reply_markup": markup}
        if mid:
            fields["message_id"] = mid
        else:
            fields["message_thread_id"] = thread
        save(
            "message", call(token, "editMessageText" if mid else "sendMessage", fields)
        )

    if phase != "final":
        send()
        return
    result = job["result"]
    channel = os.getenv("TELEGRAM_REPORT_CHANNEL_ID", "")
    if not re.fullmatch("-100[0-9]+", channel) or channel == chat:
        channel = ""
    buttons.append(
        {
            "text": "GitHub reports",
            "url": f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{result['run']}/artifacts/{result['artifact']}",
        }
    )
    if not channel and not result["important"]:
        send()
        return
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        archive = root / "release.zip"
        artifact(result["artifact"], archive, 600000000)
        main = {}
        prepared = {}
        with zipfile.ZipFile(archive) as z:
            for info in sorted(z.infolist(), key=lambda f: f.filename):
                filename = info.filename
                if (
                    not re.fullmatch(r"[\w.-]+\.txt", filename)
                    or not 0 < info.file_size <= 44000000
                ):
                    continue
                key = "file_" + filename
                if "_IMPORTANT_" in filename:
                    category = filename.split("_IMPORTANT_")[-1].split(".")[0]
                    if (
                        category in ("MODELS", "FEATURES")
                        and result["parts"]["IMPORTANT_" + category] == 1
                        and key not in job
                    ):
                        path = root / filename.replace("_IMPORTANT_", "_")
                        path.write_bytes(z.read(info))
                        main[category] = (key, path)
                elif channel:
                    mid = job.get(key)
                    if not mid:
                        path = root / filename
                        path.write_bytes(z.read(info))
                        try:
                            mid = call(
                                token, "sendDocument", {"chat_id": channel}, path
                            )
                        except (DeliveryError, OSError, ValueError, KeyError) as exc:
                            if getattr(exc, "delay", 0):
                                raise
                            print("::warning::Private channel unavailable")
                            channel = ""
                            continue
                        save(key, mid)
                        time.sleep(1.1)
                    category = next(
                        (
                            label
                            for label in sorted(result["parts"], key=len, reverse=True)
                            if re.search(
                                "_" + re.escape(label) + r"(?:_\d+)?\.txt$", filename
                            )
                        ),
                        None,
                    )
                    if category:
                        prepared.setdefault(category, []).append((filename, mid))
        for category, entries in prepared.items():
            if not channel or len(entries) != result["parts"][category]:
                continue
            mid = entries[0][1]
            if len(entries) > 1:
                key = "index_" + category
                mid = job.get(key)
                if not mid:
                    path = root / (category + "_INDEX.txt")
                    path.write_text(
                        "\n".join(
                            f"{file}\nhttps://t.me/c/{channel[4:]}/{message}"
                            for file, message in entries
                        )
                    )
                    try:
                        mid = call(token, "sendDocument", {"chat_id": channel}, path)
                    except (DeliveryError, OSError, ValueError, KeyError) as exc:
                        if getattr(exc, "delay", 0):
                            raise
                        print("::warning::Report index unavailable")
                        continue
                    save(key, mid)
                    time.sleep(1.1)
            count = result["counts"].get(category)
            label = category.replace("_", " ").title() + (
                f" ({count})" if count else ""
            )
            buttons.append(
                {"text": label, "url": f"https://t.me/c/{channel[4:]}/{mid}"}
            )
        send()
        for key, path in main.values():
            time.sleep(1.1)
            save(
                key,
                call(
                    token,
                    "sendDocument",
                    {"chat_id": chat, "message_thread_id": thread},
                    path,
                ),
            )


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
