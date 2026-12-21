import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import report_links
import telegram


class Buttons(unittest.TestCase):
    def setUp(self):
        self.ref = "e" * 32
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.job = {
            "row": {"version": "1.2.3", "channel": "stable"},
            "name": "Codex VS Code",
            "initial": False,
            "previous": "1.2.2",
            "seen": 1,
            "completion_message": 101,
            "result": {
                "parts": {"COVERAGE": 1, "UNKNOWN": 2},
                "counts": {"UNKNOWN": 2},
                "artifact": 88,
                "run": 33,
                "stats": {"records": 20},
                "important": {},
                "top": [],
                "seconds": 2,
            },
        }

    def test_raw_uploads_scoped_and_split(self):
        with zipfile.ZipFile(self.work / "download.zip", "w") as z:
            z.writestr("baseline.jsonl.gz", "ignore")
            z.writestr("a_UNKNOWN_002.txt", "Δ")
            z.writestr("a_UNKNOWN.txt", "β")
            z.writestr("a_COVERAGE.txt", "OK")
            z.writestr("../evil_UNKNOWN.txt", "unsafe")
        report_links.stage(self.work, self.ref, self.job)
        files = list((self.work / "links").glob("*/*"))
        self.assertEqual(sorted(p.read_text() for p in files), ["OK", "βΔ"])
        index = {
            p.name: {"expired": False, "id": i, "size_in_bytes": 3}
            for i, p in enumerate(files, 1)
        }
        index[files[0].name]["expired"] = True
        links = report_links.confirmed(index, self.job, self.ref, 400)
        self.assertEqual(len(links["ids"]), 1)
        self.assertFalse(report_links.confirmed(index, self.job, "b" * 32, 400)["ids"])

    def test_local_stage_and_baseline_skip(self):
        (self.work / "request.json").write_text(json.dumps(self.job))
        (self.work / "result.json").write_text(json.dumps(self.job["result"]))
        root = self.work / "reports"
        root.mkdir()
        for n in ("COVERAGE", "UNKNOWN", "UNKNOWN_002"):
            (root / (n + ".txt")).write_text(n)
        report_links.stage(self.work, self.ref)
        self.assertEqual(len(list((self.work / "links").glob("*/*.txt"))), 2)
        (self.work / "request.json").write_text('{"initial":true}')
        report_links.stage(self.work, "invalid")

    def test_backfill_only_edits_buttons(self):
        self.job["result"]["links"] = {
            "run": 555,
            "ids": {"UNKNOWN": 9, "COVERAGE": 10, "FAKE": 12},
        }
        with (
            patch.dict(
                os.environ,
                {
                    "GITHUB_REPOSITORY": "a/b",
                    "TELEGRAM_TOKEN": "x",
                    "TELEGRAM_CHAT_ID": "test",
                },
                clear=True,
            ),
            patch("telegram.call", return_value=101) as api,
        ):
            telegram.deliver(
                self.ref,
                {"name": self.job["name"], "phase": "buttons"},
                self.job,
                None,
                self.job.__setitem__,
            )
            api.assert_called_once()
            self.assertEqual(api.call_args.args[1], "editMessageReplyMarkup")
            self.assertEqual(api.call_args.args[2]["message_id"], 101)
            keyboard = api.call_args.args[2]["reply_markup"]
            self.assertIn("runs/555/artifacts/9", keyboard)
            self.assertIn("runs/33/artifacts/88", keyboard)
            self.assertNotIn("FAKE", keyboard)
            self.assertNotIn("t.me/", keyboard)
            self.assertEqual(self.job["github_buttons"], 2)

    def test_category_workflow_parity(self):
        text = (Path(__file__).parents[1] / "publish/action.yml").read_text()
        for label in telegram.REPORTS:
            self.assertIn("path: reverse-tracker/work/links/" + label + "/*.txt", text)
        self.assertEqual(text.count("archive: false"), len(telegram.REPORTS))
