"""Signed Telegram report requests. Never use a callback as a URL or a path."""

import base64
import contextlib
import hashlib
import hmac
import json
import re
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from feeds import SOURCES, digest
from pages import MAX_MENU, PAGES
from state import fail, transaction
from telegram import DeliveryError, call, reply, route


def signed(token, chat, thread, artifact, category):
    prefix = f"rt1:{artifact}:{category}"
    msg = f"{prefix}:{chat}:{thread or ''}".encode()
    sig = (
        base64.urlsafe_b64encode(hmac.digest(token.encode(), msg, hashlib.sha256)[:16])
        .decode()
        .rstrip("=")
    )
    return f"{prefix}:{sig}"


def buttons(result, token, chat, thread):
    return [
        {
            "text": k if k in ("RPC", "API", "UI") else k.replace("_", " ").title(),
            "callback_data": signed(token, chat, thread, result["menu_id"], k),
        }
        for k in result["pages"]
        if k in PAGES
    ]


def verify(query, token):
    data = query.get("data", "")
    m = re.fullmatch(r"rt1:([1-9]\d{0,18}):([A-Z_]{2,18}):[\w-]{22}", data, re.ASCII)
    msg = query.get("message") or {}
    if (
        not m
        or m[2] not in PAGES
        or not msg.get("chat")
        or not msg.get("message_id")
        or msg.get("forward_origin")
    ):
        return
    chat = msg["chat"]["id"]
    thread = msg.get("message_thread_id")
    chats = [chat]
    if msg["chat"].get("username"):
        chats.append("@" + msg["chat"]["username"])
    if any(
        hmac.compare_digest(data, signed(token, target, thread, m[1], m[2]))
        for target in chats
    ):
        return chat, thread, msg["message_id"], m[1], m[2]


def send(token, query, request, artifact):
    chat, thread, mid, ident, category = request
    with contextlib.suppress(Exception):
        call(
            token,
            "answerCallbackQuery",
            {"callback_query_id": query["id"], "text": "Preparing your TXT file"},
            raw=True,
        )
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "data.json"
        artifact(ident, path, MAX_MENU)
        entry = json.loads(path.read_bytes())[category]
        filename = entry["filename"]
        if (
            not re.fullmatch(
                r"[\w.-]{1,210}_" + category + r"\.txt", filename, re.ASCII
            )
            or not entry["text"].strip()
        ):
            raise ValueError("invalid document")
        doc = path.with_name(filename)
        doc.write_text(entry["text"], encoding="utf8")
        call(
            token,
            "sendDocument",
            {
                "chat_id": chat,
                "message_thread_id": thread,
                "reply_parameters": reply(mid),
            },
            doc,
        )


def poll_one(token, artifact):
    # Never disable an existing webhook or acknowledge unrelated updates.
    if call(token, "getWebhookInfo", {}, raw=True).get("url"):
        return "webhook"
    updates = call(token, "getUpdates", {"timeout": 0, "limit": 100}, raw=True)
    if not updates:
        return "polled"
    offset = None
    contiguous = True
    now = int(time.time())
    done = None
    delivered = 0
    retries = {}
    for update in updates:
        q = update.get("callback_query") or {}
        req = verify(q, token)
        if not req:
            contiguous = False
            continue
        if done is None:
            done, retries = transaction(
                lambda s: (s.get("taps", {}), s.get("tap_retry", {}))
            )
        key = digest(q["id"])
        cooldown = digest(q["data"])
        if not done.get(key) and done.get(cooldown, 0) < now - 30:
            if delivered >= 5:
                break
            if delivered:
                time.sleep(1.1)
            if retries.get(key, {}).get("retry", 0) > now:
                contiguous = False
                continue
            delivered += 1
            try:
                send(token, q, req, artifact)
            except Exception as exc:  # noqa: BLE001 - avoid leaking callback fields and signed URLs
                delay = getattr(exc, "delay", 0)

                def defer(s, key=key, delay=delay):
                    pending = s["tap_retry"] = {
                        k: v
                        for k, v in s.get("tap_retry", {}).items()
                        if v.get("retry", 0) > now - 90000
                    }
                    item = pending.setdefault(key, {})
                    fail(item, now, "report request failed", delay)
                    if item.get("dead"):
                        pending.pop(key)
                        s.setdefault("taps", {})[key] = now
                        return True
                    return False

                exhausted = transaction(defer)
                print(
                    "::warning::Report request exhausted"
                    if exhausted
                    else "::warning::Report request deferred",
                    type(exc).__name__,
                )
                contiguous = False
                if delay:
                    break
                continue
            done.update({key: now, cooldown: now})

            def remember(s, key=key, cooldown=cooldown):
                s["taps"] = {
                    k: v for k, v in s.get("taps", {}).items() if v > now - 90000
                }
                s["taps"].update({key: now, cooldown: now})
                s.get("tap_retry", {}).pop(key, None)

            transaction(remember)
        elif not done.get(key):
            # Shared channel readers tapping the same button in one poll.
            transaction(lambda s, key=key: s.setdefault("taps", {}).update({key: now}))
        if contiguous:
            offset = update["update_id"] + 1
    if offset is not None:
        call(
            token, "getUpdates", {"offset": offset, "limit": 1, "timeout": 0}, raw=True
        )
    if len(updates) == 100 and not offset:
        print("::warning::Shared bot queue full. A dedicated listener is needed.")

    return "polled"


def poll(artifact):
    tokens = set()
    for lab in {s["lab"] for s in SOURCES.values()}:
        with contextlib.suppress(DeliveryError):
            tokens.add(route(lab)[0])

    def run(token):
        try:
            return poll_one(token, artifact)
        except Exception as exc:  # noqa: BLE001 - never log Bot API request details
            print("::warning::Telegram button check deferred", type(exc).__name__)

    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(run, tokens))
    print(
        "Telegram report listeners",
        results.count("polled"),
        "polled,",
        results.count("webhook"),
        "with existing webhook,",
        results.count(None),
        "deferred",
    )
