import json
import unittest
from unittest.mock import patch

import feeds
import state
from publications import Availability, check_availability

NAME = "Codex VS Code"


def market(banner, *versions):
    html = json.dumps(
        {
            "PublisherName": "openai",
            "ExtensionName": "chatgpt",
            "Version": banner,
            "Versions": [
                {"version": v, "targetPlatform": plat} for v, plat in versions
            ],
        },
        separators=(",", ":"),
    )
    with patch("feeds.read", return_value=html):
        feeds.cache.listed = None
        return feeds.discover(NAME)


class Marketplace(unittest.TestCase):
    def test_partial_rollout_and_stale_page(self):
        s = state.empty()
        rows = market(
            "26.110.2",
            ("26.110.2", "darwin-arm64"),
            ("26.110.1", "linux-x64"),
            ("26.99.3", "linux-x64"),
        )
        self.assertEqual(feeds.cache.listed, "26.110.2")
        state.integrate(s, NAME, rows, 1)
        self.assertEqual(len(s["jobs"]), 1)
        self.assertEqual(s["feeds"][NAME]["heads"]["stable"], "26.110.1@")
        state.integrate(s, NAME, market("26.99.4", ("26.99.4", "linux-x64")), 2)
        self.assertEqual(len(s["jobs"]), 1)
        self.assertFalse(s["outbox"])
        self.assertEqual(s["feeds"][NAME]["heads"]["stable"], "26.110.1@")
        state.integrate(s, NAME, market("26.110.2", ("26.110.2", "linux-x64")), 3)
        self.assertEqual(len(s["jobs"]), 2)

    def test_stale_retry_cannot_block_valid_build(self):
        s = state.empty()
        url = feeds.SOURCES[NAME]["url"]
        for n, v in enumerate(("26.110.1", "26.99.3", "26.110.2")):
            ref = feeds.digest(NAME + "|" + v + "@")[:32]
            s["jobs"][ref] = {
                "row": feeds.release(v, url),
                "seen": n,
                "name": NAME,
                "lane": NAME + "@stable",
                "initial": n == 0,
                "status": "RETRY_PENDING" if n else "COMPLETED",
            }
            if not n:
                s["baselines"][NAME + "@stable"] = ref
            if n == 1:
                old = ref
                s["jobs"][ref].update(message=7, retry=999)
        s["feeds"][NAME] = {
            "seen": {j["row"]["version"] + "@": "" for j in s["jobs"].values()},
            "heads": {"stable": "26.110.2@"},
        }
        state.retire_old_extensions(s, 10)
        state.integrate(s, NAME, market("26.110.2", ("26.110.2", "linux-x64")), 11)
        check_availability(s, 11, {ref: Availability(True)})
        self.assertEqual(s["jobs"][old]["status"], "OLDER_LISTING")
        self.assertEqual(s["outbox"][old]["phase"], "older")
        self.assertEqual(
            state.schedule(s, 11, "test"), [{"ref": ref, "slot": "extension0"}]
        )

    def test_document_retry_keeps_identity(self):
        text = "Document " * 12
        row = feeds.release(
            feeds.digest(text.strip())[:20], feeds.SOURCES["App Server JSON"]["url"]
        )
        with (
            patch("feeds.read", side_effect=["Other " * 20, text]),
            patch("feeds.time.sleep"),
        ):
            self.assertEqual(
                feeds.resolve("App Server JSON", row), text.strip().encode()
            )
        with (
            patch("feeds.read", return_value="Other " * 20),
            patch("feeds.time.sleep"),
            self.assertRaises(feeds.RevisionMoved),
        ):
            feeds.resolve("App Server JSON", row)
