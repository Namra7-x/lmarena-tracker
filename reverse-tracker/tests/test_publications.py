import re
import unittest
from unittest.mock import MagicMock, patch

import feeds
import state
import telegram
from publications import (
    NOTES,
    Availability,
    apply_signals,
    check_availability,
    probe_download,
    tag_feed,
)


class PublishTests(unittest.TestCase):
    def setUp(self):
        self.s = state.empty()
        self.name = "Codex CLI"
        self.feed = feeds.SOURCES[self.name]["url"]
        self.tags = "https://github.com/openai/codex/tags.atom"
        state.integrate(
            self.s, self.name, [feeds.release("1.0.0-alpha.1", self.feed)], 1
        )
        self.s["jobs"].clear()
        self.v = "1.0.0-alpha.2"

    def add(self):
        state.integrate(
            self.s,
            self.name,
            [feeds.release(self.v, self.feed, tag="rust-v" + self.v)],
            60,
        )
        self.ref = next(iter(self.s["jobs"]))
        self.job = self.s["jobs"][self.ref]

    def test_official_tag_identity(self):
        xml = f'<feed><entry><id>tag:test/foo/rust-v{self.v}</id><link href="https://github.com/openai/codex/releases/tag/rust-v{self.v}"/></entry></feed>'
        with patch("publications.read", return_value=xml):
            self.assertEqual(tag_feed(self.name)[1], [self.v])
        with patch("publications.read", return_value=xml.replace("openai/", "other/")):
            self.assertEqual(tag_feed(self.name)[1], [])

    def test_silent_bootstrap_dedup_and_no_synthetic_job(self):
        url = self.tags
        apply_signals(self.s, [(self.name, url, ["1.0.0-alpha.1"])], 1)
        self.assertFalse(self.s["outbox"])
        for now in [2, 3]:
            apply_signals(
                self.s,
                [(self.name, url, [self.v, "1.0.0-alpha.1", "1.0.0-alpha.0"])],
                now,
            )
        self.assertEqual(len(self.s["outbox"]), 1)
        self.assertFalse(self.s["jobs"])
        self.add()
        check_availability(self.s, 60, {self.ref: Availability(False, "404")})
        self.assertEqual(len(self.s["outbox"]), 1)
        self.assertNotIn(self.ref, self.s["outbox"])

    def test_pre_then_live_then_completion(self):
        self.add()
        check_availability(self.s, 60, {self.ref: Availability(False, "404")})
        self.assertEqual(state.schedule(self.s, 60, "first"), [])
        before = self.s["outbox"].popitem()[1]
        self.assertIn("EARLY VERSION", before["text"])
        with (
            patch("telegram.route", return_value=("bot", "chat", "1")),
            patch("telegram.call", side_effect=[100, 101, 102, 103, 104]) as api,
            patch.dict("os.environ", GITHUB_REPOSITORY="repo/test", clear=True),
            patch("telegram.time.sleep"),
        ):
            telegram.deliver("hint", before, None, None, None)
            check_availability(
                self.s, 120, {self.ref: Availability(True, asset={"size": 500})}
            )
            self.assertEqual(len(state.schedule(self.s, 120, "second")), 1)
            live = self.s["outbox"].pop(self.ref)
            telegram.deliver(self.ref, live, self.job, None, self.job.__setitem__)
            state.finish(
                self.s,
                self.ref,
                "second",
                {
                    "run": 1,
                    "artifact": 10,
                    "stats": {"records": 200},
                    "counts": {},
                    "seconds": 3,
                    "important": {},
                    "top": [],
                },
                180,
            )
            telegram.deliver(
                self.ref,
                self.s["outbox"][self.ref],
                self.job,
                None,
                self.job.__setitem__,
            )
            self.assertEqual(
                [c.args[1] for c in api.call_args_list],
                ["sendMessage"] * 3 + ["sendDocument"] * 2,
            )
            self.assertIn("LIVE RELEASE", api.call_args_list[1].args[2]["text"])
            self.assertIn("ANALYSIS COMPLETE", api.call_args_list[2].args[2]["text"])
            self.assertEqual(self.job["message"], 101)
            self.assertEqual(self.job["completion_message"], 102)
            self.assertEqual(self.job["sent_MODELS"], 103)
            self.assertEqual(self.job["sent_FEATURES"], 104)

    def test_existing_queue_message_is_migrated_once(self):
        self.add()
        self.job.update(
            message=34, publication_checks=3, status="RETRY_PENDING", retry=400
        )
        self.s["outbox"].clear()
        check_availability(self.s, 60, {self.ref: Availability(False, "404")})
        self.assertEqual(self.s["outbox"].popitem()[1]["edit"], 34)
        self.assertNotIn("message", self.job)
        check_availability(self.s, 120, {self.ref: Availability(False, "404")})
        self.assertFalse(self.s["outbox"])

    def test_unpublished_tag_does_not_block_next_live_cli(self):
        self.add()
        check_availability(self.s, 60, {self.ref: Availability(False, "404")})
        row = feeds.release("1.0.0-alpha.3", self.feed, tag="rust-v1.0.0-alpha.3")
        state.integrate(self.s, self.name, [row], 61)
        latest = next(r for r in self.s["jobs"] if r != self.ref)
        check_availability(
            self.s, 61, {latest: Availability(True, asset={"size": 200})}
        )
        self.assertEqual(state.schedule(self.s, 61, "test")[0]["ref"], latest)
        self.assertEqual(self.job["status"], "RETRY_PENDING")

    def test_late_publication_reopens_exhausted_tag_once(self):
        self.add()
        self.job.update(publication_checks=179)
        check_availability(self.s, 60, {self.ref: Availability(False, "404")})
        self.assertTrue(self.job["dead"])
        row = dict(self.job["row"], release_id=123)
        state.integrate(self.s, self.name, [row], 70)
        self.assertNotIn("dead", self.job)
        self.assertEqual(self.job["status"], "QUEUED")
        self.job.update(dead=True, status="FAILED", publication_checks=84)
        state.integrate(self.s, self.name, [row], 71)
        self.assertTrue(self.job["dead"])

    def test_no_artificial_early_alert(self):
        self.add()
        check_availability(
            self.s, 60, {self.ref: Availability(True, asset={"size": 500})}
        )
        self.assertEqual(list(self.s["outbox"]), [self.ref])
        self.assertEqual(self.job["live_at"], 60)

    def test_changelog_selects_product(self):
        notes = '### [v3.2.1](/releases?tab=cli&version=3.2.1 "View release 3.2.1")'
        patterns = NOTES["Antigravity Changelog"]
        self.assertEqual(re.findall(patterns["Antigravity CLI"], notes), ["3.2.1"])
        self.assertFalse(re.findall(patterns["Antigravity Desktop"], notes))

    def test_download_probe_does_not_accept_html_or_mismatched_size(self):
        row = feeds.release("3.2.1", "https://downloads.claude.ai/bin", size=200)
        response = MagicMock(status=206, headers={"Content-Range": "bytes 0-15/200"})
        response.__enter__.return_value = response
        with patch("publications.request", return_value=response) as get:
            response.read.return_value = b"<html>missing!!!"
            self.assertFalse(probe_download("Claude Code CLI", row).available)
            response.read.return_value = b"\x7fELF" + bytes(12)
            self.assertTrue(probe_download("Claude Code CLI", row).available)
            response.headers["Content-Range"] = "bytes 0-15/20"
            self.assertFalse(probe_download("Claude Code CLI", row).available)
            self.assertEqual(get.call_args.kwargs["Range"], "bytes=0-15")
            response.read.assert_called_with(16)
