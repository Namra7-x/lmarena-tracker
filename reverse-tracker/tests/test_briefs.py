import json
import os
import sqlite3
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import briefs
import report_links
import telegram
import tracker
from inspect_release import clean
from reports import classify


class ReadingLists(unittest.TestCase):
    def setUp(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        self.b = briefs.Briefs(db)
        self.job = {
            "name": "Codex VS Code",
            "row": {"version": "2", "channel": "stable"},
            "previous": "1",
            "seen": 12,
            "completed": 24,
            "status": "COMPLETED",
            "initial": False,
            "result": {
                "run": "123",
                "artifact": 42,
                "previous": "1",
                "parts": {"MODELS": 1},
                "counts": {"MODELS": 1},
                "stats": {"records": 234},
                "seconds": 3,
                "important": {},
                "top": [],
            },
        }
        self.ref = "1" * 32

    def add(self, value, key="literal", change="ADDED", path="view.2345678.js"):
        kind, level = classify(path, key, value)
        self.b.add(path, key, value, kind, change, level)

    def finish(self):
        data = self.b.finish()
        briefs.validate_briefs(data, clean)
        self.job["result"]["briefs"] = data
        return data

    def test_moved_duplicate_noise_and_unfamiliar_ui_key(self):
        self.add("menu.modelPicker.catalogue.saffron")
        self.add("menu.modelPicker.catalogue.saffron", path="other.js")
        self.add("Unchanged model copied between bundles")
        self.add(
            "Unchanged model copied between bundles", change="REMOVED", path="old.js"
        )
        self.add("model gibberish" + "x" * 250)
        self.add("modelrequestzz helpmessage response", key="binary string")
        self.add("new model goes here", path="fixture.js")
        data = self.finish()
        self.assertEqual(len(data["MODELS"]), 1)
        self.assertEqual(data["MODELS"][0]["level"], "POSSIBLE")
        self.assertEqual(
            data["MODELS"][0]["detail"], "menu.modelPicker.catalogue.saffron"
        )
        self.assertIn("unverified", telegram.message(self.job, "final"))

    def test_ranked_changes_and_coverage(self):
        for i in range(100):
            self.add(f"Toggle this feature {i}")
        self.add("false → true", key="/flags/new_x/default", change="MODIFIED")
        self.add('"new-name"', key="/models/[]", change="REINTRODUCED")
        self.add('"old-name"', key="/models/[]", change="REMOVED")
        data = self.finish()
        self.assertEqual(len(data["FEATURES"]), 8)
        self.assertEqual(data["FEATURES"][0]["field"], "/flags/new_x/default")
        txt = briefs.brief_text(self.job, "FEATURES")
        self.assertIn("false → true", txt)
        self.assertEqual(txt.count("https://"), 1)
        self.assertIn("Returned", briefs.brief_text(self.job, "MODELS"))
        self.assertIn("Removed", briefs.brief_text(self.job, "MODELS"))
        with self.assertRaises(ValueError):
            data["MODELS"][0]["detail"] = "private@example.net"
            briefs.validate_briefs(data, clean)

    def test_version_never_claims_new_feature(self):
        self.add(
            '"1.0" → "2.0"',
            key="/version",
            change="MODIFIED",
            path="bin/app-package.json",
        )
        self.assertEqual(self.finish()["FEATURES"][0]["kind"], "COMPONENT")
        self.assertIn("bundled", briefs.brief_text(self.job, "FEATURES"))

    def test_two_files_without_archive_and_late_buttons(self):
        self.add("New model label")
        self.finish()
        state = {"jobs": {self.ref: self.job}, "outbox": {}}
        artifact = Mock(
            side_effect=AssertionError("Large archive should not be downloaded")
        )
        with (
            patch.dict(
                os.environ,
                {
                    "GITHUB_REPOSITORY": "a/b",
                    "TELEGRAM_TOKEN": "bot",
                    "TELEGRAM_CHAT_ID": "x",
                },
                clear=True,
            ),
            patch("telegram.call", side_effect=[1, 2, 3, 1]) as api,
            patch("telegram.time.sleep"),
        ):
            telegram.deliver(
                self.ref,
                {"phase": "final", "name": self.job["name"]},
                self.job,
                artifact,
                self.job.__setitem__,
            )
            index = {
                "artifacts": [
                    {
                        "name": report_links.file_name(self.job, self.ref, "MODELS"),
                        "size_in_bytes": 123,
                        "expired": False,
                        "id": 12,
                    }
                ]
            }
            with patch("tracker.gh", return_value=json.dumps(index)):
                updates = tracker.later_links(state, 28)
            tracker.adopt(state, {}, updates, 28)
            telegram.deliver(
                self.ref,
                state["outbox"].pop(self.ref),
                self.job,
                artifact,
                self.job.__setitem__,
            )
            tracker.adopt(state, {}, updates, 30)
            self.assertFalse(state["outbox"])
            self.assertEqual(
                [c.args[1] for c in api.call_args_list],
                [
                    "sendMessage",
                    "sendDocument",
                    "sendDocument",
                    "editMessageReplyMarkup",
                ],
            )
            artifact.assert_not_called()

    def test_workflow_boundaries(self):
        text = (
            Path(__file__).parents[2] / ".github/workflows/reverse-tracker.yml"
        ).read_text()
        self.assertLess(
            text.index("name: Stage prepared Telegram pages"),
            text.index("name: receipt-"),
        )
        self.assertLess(text.index("\n  notify:"), text.index("steps: &delivery"))
        self.assertLess(text.index("\n  complete:"), text.index("steps: *delivery"))
        self.assertNotIn(
            "TELEGRAM_TOKEN", text.split("\n  analyze:")[1].split("\n  notify:")[0]
        )

    def test_redaction_guards(self):
        for secret in (
            "name@example.net",
            "abc\u202d",
            "# github_pat_" + "z" * 24,
            "https://url.invalid/?auth=anything",
            "password=hidden123",
        ):
            self.assertFalse(clean(secret))
        self.assertTrue(clean("x" * 1800))
