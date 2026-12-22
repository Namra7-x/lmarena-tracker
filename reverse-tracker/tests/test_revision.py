import io
import json
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import callbacks
import feeds
import state
import tracker
from briefs import Briefs
from inspect_release import Inspector, database
from pages import PAGES
from reports import classify, validate


class Callbacks(unittest.TestCase):
    def setUp(self):
        self.token = "test-bot"
        self.q = {
            "id": "123",
            "data": callbacks.signed(self.token, -10001, 12, 4321, "FLAGS"),
            "message": {
                "chat": {"id": -10001},
                "message_id": 45,
                "message_thread_id": 12,
            },
        }

    def test_chat_bound(self):
        self.assertEqual(self.q["data"], "rt1:4321:FLAGS:KxWLRk0MwXxG1GuHiqad_g")
        self.assertEqual(
            callbacks.verify(self.q, self.token), (-10001, 12, 45, "4321", "FLAGS")
        )
        self.assertFalse(callbacks.verify(self.q, "other"))
        self.assertFalse(
            callbacks.verify(
                dict(self.q, data=self.q["data"].replace("FLAGS", "TOOLS")), self.token
            )
        )
        self.q["message"]["chat"]["id"] = -10002
        self.assertFalse(callbacks.verify(self.q, self.token))

    def test_keyboard(self):
        b = callbacks.buttons(
            {"menu_id": 1234567890123456789, "pages": list(PAGES)},
            self.token,
            "x",
            None,
        )
        self.assertEqual(len(b), 20)
        self.assertTrue(
            all(
                "url" not in item and len(item["callback_data"].encode()) <= 64
                for item in b
            )
        )

    def test_poll_replays_only_once_and_preserves_unrelated_updates(self):
        ledger = {}
        updates = [
            {"update_id": 1, "message": {}},
            {"update_id": 2, "callback_query": self.q},
        ]
        docs = []

        def api(token, method, fields, file=None, **kw):
            if method == "getWebhookInfo":
                return {}
            if method == "getUpdates":
                self.assertNotIn("offset", fields)
                return updates
            if method == "sendDocument":
                docs.append(
                    (
                        fields["chat_id"],
                        fields["message_thread_id"],
                        file.name,
                        file.read_text(),
                    )
                )

        def artifact(num, target, limit):
            self.assertEqual(num, "4321")
            target.write_text(
                json.dumps(
                    {
                        "FLAGS": {
                            "filename": "Lab_Product_FLAGS.txt",
                            "text": "Switch on",
                        }
                    }
                )
            )

        with (
            patch("callbacks.transaction", side_effect=lambda change: change(ledger)),
            patch("callbacks.call", side_effect=api),
        ):
            for _ in range(2):
                callbacks.poll_one(self.token, artifact)
        self.assertEqual(docs, [(-10001, 12, "Lab_Product_FLAGS.txt", "Switch on")])
        self.assertNotIn(self.token, json.dumps(ledger))

    def test_failed_tap_defers_without_consuming_then_recovers(self):
        ledger = {}
        updates = [{"update_id": 5, "callback_query": self.q}]

        def api(token, method, fields, **kwargs):
            if method == "getWebhookInfo":
                return {}
            return updates

        with (
            patch("callbacks.transaction", side_effect=lambda change: change(ledger)),
            patch("callbacks.call", side_effect=api),
            patch(
                "callbacks.send", side_effect=[callbacks.DeliveryError(350), None]
            ) as sender,
            patch("callbacks.time.time", side_effect=[1000, 1100, 1351]),
        ):
            callbacks.poll_one(self.token, None)
            self.assertTrue(ledger["tap_retry"])
            callbacks.poll_one(self.token, None)
            self.assertEqual(sender.call_count, 1)
            callbacks.poll_one(self.token, None)
            self.assertEqual(sender.call_count, 2)
            self.assertFalse(ledger["tap_retry"])

    def test_existing_webhook_untouched(self):
        with patch("callbacks.call", return_value={"url": "configured"}) as api:
            callbacks.poll_one(self.token, None)
        api.assert_called_once()

    def test_menu_id_comes_from_run(self):
        s = {"jobs": {"ref": {"status": "CLAIMED", "initial": False, "owner": "10-1"}}}
        a = {
            "artifacts": [
                {
                    "name": n,
                    "size_in_bytes": 123,
                    "expired": False,
                    "expires_at": "later",
                    "id": i,
                }
                for i, n in enumerate(
                    ["receipt-ref-10-1", "release-ref-10-1", "menu-ref-10-1.json"], 1
                )
            ]
        }
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr(
                "result.json",
                json.dumps(
                    {
                        "stats": {"records": 5},
                        "top": [],
                        "menu_id": 999,
                        "pages": ["FLAGS"],
                    }
                ),
            )
        with patch("tracker.gh", side_effect=[json.dumps(a), buf.getvalue()]):
            self.assertEqual(tracker.receipts(s)["ref"][1]["menu_id"], 3)


class Revisions(unittest.TestCase):
    def test_noise(self):
        with sqlite3.connect(":memory:") as db:
            b = Briefs(db)
            for path, key, detail in [
                ("api.py", "line", "Generated models with untyped extras"),
                ("sdk.ts", "line", "case 'feature':"),
                ("asar/@scope/pkg/api.ts", "declaration/Model", "'other-lab'"),
                ("sdk.py", "line", "if field.default is None:"),
                ("native", "binary string", "--outputH"),
            ]:
                kind, confidence = classify(path, key, detail)
                b.add(path, key, detail, kind, "ADDED", confidence)
            self.assertEqual(b.finish(), {"MODELS": [], "FEATURES": []})
        self.assertEqual(classify("api.ts", "/parsed/method/Tool", "submit")[0], "API")

    def test_parser_drop(self):
        with self.assertRaises(ValueError):
            validate({"syntax_parsed": 100}, {"records": 900, "syntax_parsed": 1})

    def test_note_repair_once(self):
        s = state.empty()
        j = s["jobs"]["a"] = {
            "status": "FAILED",
            "dead": True,
            "error": "coverage validation ValueError",
            "name": "Claude Code Releases",
        }
        state.repair_pending(s)
        self.assertEqual(j["status"], "QUEUED")
        j.update(dead=True, status="FAILED")
        state.repair_pending(s)
        self.assertEqual(j["status"], "FAILED")

    def test_ide_link(self):
        link = "https://edgedl.me.gvt1.com/edgedl/release2/abc/antigravity/stable/9.1.2-331/darwin-arm/Antigravity%20IDE.dmg"
        with patch("feeds.read", return_value=link):
            self.assertEqual(feeds.discover("Antigravity IDE")[0]["build"], "331")
        with (
            patch(
                "feeds.read",
                return_value=link.replace("edgedl.me.gvt1.com", "other.invalid"),
            ),
            self.assertRaises(ValueError),
        ):
            feeds.discover("Antigravity IDE")

    def test_structure(self):
        with tempfile.TemporaryDirectory() as d:
            db = database(Path(d) / "test.db")
            self.addCleanup(db.close)
            ins = Inspector(db)
            if not ins.structure.enabled:
                self.skipTest("install locked parser dependencies")
            for name, data in [
                ("api.ts", b'export type Model = "new-slug";'),
                (
                    "schema.proto",
                    b'syntax = "proto3"; service Agent { rpc Start (Req) returns (Resp); }',
                ),
                ("app.js", b'const opt = {featureFlag: "new-option"};'),
            ]:
                ins.member(name, len(data), io.BytesIO(data))
            ins.structure.flush()
            rows = dict(
                db.execute(
                    "select field,value from records where field like '/parsed/%'"
                )
            )
            self.assertEqual(rows["/parsed/choice/Model"], "new-slug")
            self.assertEqual(rows["/parsed/RPC/Agent"], "Start")
            self.assertEqual(rows["/parsed/property/featureFlag"], "new-option")
