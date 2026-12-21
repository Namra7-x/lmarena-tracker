import json
import os
import unittest
import zipfile
from unittest.mock import patch

import telegram
import tracker


class Delivery(unittest.TestCase):
    def setUp(self):
        self.ref = "a" * 32
        self.job = {
            "row": {"version": "2", "channel": "stable"},
            "name": "Codex Desktop",
            "initial": False,
            "status": "COMPLETED",
            "seen": 1,
            "live_at": 2,
            "previous": "1",
            "message": 42,
            "result": {
                "artifact": 1,
                "run": 2,
                "counts": {"MODELS": 1, "FEATURES": 1},
                "seconds": 10,
                "previous": "1",
                "stats": {"records": 40},
                "top": [],
                "important": {},
                "parts": {"MODELS": 1, "FEATURES": 1},
            },
        }
        self.env = {
            "GITHUB_REPOSITORY": "test/repo",
            "TELEGRAM_TOKEN_OPENAI": "bot",
            "TELEGRAM_CHAT_ID_OPENAI": "main",
            "TELEGRAM_TOPIC_OPENAI": "3",
        }
        self.enterContext(patch.dict(os.environ, self.env, clear=True))
        self.enterContext(patch("telegram.time.sleep"))
        self.sent = []
        self.api = self.enterContext(patch("telegram.call", side_effect=self.capture))

    def capture(self, token, method, fields, file=None):
        self.sent.append(
            (
                method,
                fields,
                file.name if file else "",
                file.read_text() if file else "",
            )
        )
        return len(self.sent)

    def fixture(self, num, path, limit):
        with zipfile.ZipFile(path, "w") as z:
            for cat in ("MODELS", "FEATURES"):
                z.writestr(
                    "test_" + cat + ".txt", f"ADDED · {cat} · POSSIBLE\nExample Δ"
                )
            z.writestr("baseline.jsonl.gz", "private")
            z.writestr("../bad_MODELS.txt", "unsafe")
            z.writestr("test_UNKNOWN.txt", "undeclared")

    def deliver(self):
        telegram.deliver(
            self.ref,
            {"name": self.job["name"], "phase": "final"},
            self.job,
            self.fixture,
            self.job.__setitem__,
        )

    def test_no_highlights_still_sends_two_reports(self):
        self.deliver()
        self.deliver()
        self.assertEqual(
            [s[0] for s in self.sent], ["sendMessage", "sendDocument", "sendDocument"]
        )
        self.assertNotIn("disable_notification", self.sent[0][1])
        for category, (_, fields, name, body) in zip(
            telegram.MAIN, self.sent[1:], strict=True
        ):
            self.assertEqual(fields["chat_id"], "main")
            self.assertEqual(fields["message_thread_id"], "3")
            self.assertEqual(json.loads(fields["reply_parameters"])["message_id"], 1)
            self.assertTrue(name.endswith("_" + category + ".txt"))
            self.assertIn("0 high-confidence", body)
            self.assertIn("POSSIBLE", body)
            self.assertIn("Example Δ", body)
            self.assertNotIn("unsafe", body)

    def test_retry_second_file_and_late_channel(self):
        self.api.side_effect = [10, 11, telegram.DeliveryError(12)]
        with self.assertRaises(telegram.DeliveryError):
            self.deliver()
        self.assertEqual(self.job["sent_MODELS"], 11)
        self.assertNotIn("sent_FEATURES", self.job)
        self.api.side_effect = self.capture
        self.deliver()
        self.assertEqual(len(self.sent), 1)
        self.assertTrue(self.sent[0][2].endswith("_FEATURES.txt"))
        os.environ["TELEGRAM_REPORT_CHANNEL_ID"] = "-100555"
        self.deliver()
        self.deliver()
        self.assertEqual(len(self.sent), 4)
        self.assertEqual(self.sent[-1][1]["message_id"], 10)
        self.assertEqual(self.job["report_buttons"], 2)
        self.assertEqual(sum(s[1]["chat_id"] == "-100555" for s in self.sent), 2)
        self.assertNotIn("555", json.dumps(self.job))

    def test_zero_and_significant_setting(self):
        self.job["result"].update(counts={}, parts={})
        os.environ["REVERSE_REPORT_MODE"] = "significant"
        self.deliver()
        self.assertEqual(len(self.sent), 1)
        os.environ["REVERSE_REPORT_MODE"] = "always"
        self.deliver()
        for _, _, _, text in self.sent[1:]:
            self.assertIn("No changes in this category", text)
            self.assertIn("40 records", text)
        self.assertEqual(len(self.sent), 3)

    def test_missing_declared_report_is_not_an_empty_success(self):
        self.job["result"]["parts"]["MODELS"] = 2
        with self.assertRaises(telegram.DeliveryError):
            self.deliver()
        self.assertEqual(len(self.sent), 1)

    def test_manual_delivery(self):
        state = {"jobs": {self.ref: self.job}, "outbox": {}}
        self.job["initial"] = True
        with self.assertRaises(ValueError):
            tracker.queue_delivery(state, self.ref)
        self.job["initial"] = False
        with self.assertRaises(ValueError):
            tracker.queue_delivery(state, "bogus")
        self.assertTrue(tracker.queue_delivery(state, self.ref))
        with self.assertRaises(ValueError):
            tracker.queue_delivery(state, self.ref)
        state["outbox"].clear()
        self.job.update(
            sent_MODELS=3, sent_FEATURES=4, completion_message=1, report_buttons=2
        )
        self.assertFalse(tracker.queue_delivery(state, self.ref))
        self.assertFalse(state["outbox"])
