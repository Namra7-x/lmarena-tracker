import copy
import json
import os
import subprocess
import tarfile
import tempfile
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import feeds
import state
import telegram
from inspect_release import Inspector, clean, database
from reports import Files, classify, compare, validate

NAME = "Gemini CLI"


def release(v="1.0", **opts):
    return feeds.release(v, "https://github.com/google-gemini/gemini-cli", **opts)


class Queue(unittest.TestCase):
    def setUp(self):
        self.s = state.empty()
        state.integrate(self.s, NAME, [release()], 0, True)

    def test_unchanged(self):
        old = copy.deepcopy(self.s)
        row = release()
        row["url"] += "?time=5"
        state.integrate(self.s, NAME, [row], 20)
        self.assertEqual(old, self.s)

    def test_checksum(self):
        state.integrate(self.s, NAME, [release(checksum="b" * 64)], 20)
        state.integrate(self.s, NAME, [release(checksum="a" * 64)], 30)
        self.assertEqual(len(self.s["jobs"]), 1)
        self.assertEqual(len(self.s["outbox"]), 1)

    def test_versions(self):
        state.integrate(
            self.s,
            NAME,
            [release(), release("1.1"), release("1.2"), release("1.3-exotic.1")],
            20,
        )
        self.assertEqual(len(self.s["jobs"]), 4)
        self.assertEqual(len(self.s["outbox"]), 3)
        self.assertIn("exotic", self.s["feeds"][NAME]["heads"])
        state.integrate(self.s, NAME, [release()], 30)
        self.assertEqual(self.s["feeds"][NAME]["heads"]["stable"], "1.0@")

    def test_reintroduction(self):
        rows = [release(str(i)) for i in range(5)]
        for group in (rows, rows[1:], rows):
            state.integrate(self.s, NAME, group, 30, True)
        self.assertIn("REINTRODUCED", str(self.s["history"]))

    def test_leases(self):
        job = state.schedule(self.s, 0, "one")[0]
        self.assertFalse(state.schedule(self.s, 100, "two"))
        self.assertFalse(state.schedule(self.s, 2500, "two"))
        self.assertTrue(state.schedule(self.s, 3500, "two"))
        state.finish(self.s, job["ref"], "one", {}, 4000)
        self.assertFalse(self.s["baselines"])
        state.finish(self.s, job["ref"], "two", {}, 4100)
        self.assertTrue(self.s["baselines"])

    def test_pending_replaced(self):
        for name in feeds.SOURCES:
            state.integrate(self.s, name, [release()], 10)
        matrix = state.schedule(self.s, 15, "dispatch")
        self.assertEqual(len(matrix), 6)
        self.assertFalse(state.schedule(self.s, 20, "dispatch"))
        self.assertEqual(len(state.schedule(self.s, 4000, "new")), 6)

    def test_failure_does_not_promote(self):
        for i in range(5):
            ref = state.schedule(self.s, i * 50000, "test")[0]["ref"]
            state.finish(self.s, ref, "test", {"error": "lost artifact"}, i * 50000)
        self.assertTrue(self.s["jobs"][ref]["dead"])
        self.assertFalse(self.s["baselines"])

    def test_concurrent_writers(self):
        with tempfile.TemporaryDirectory() as directory:
            subprocess.run(["git", "init", "-q", "--bare", directory], check=True)

            def update(i):
                state.transaction(lambda s: s["history"].update({str(i): i}), directory)

            update(0)
            with ThreadPoolExecutor(3) as pool:
                list(pool.map(update, range(1, 4)))
            self.assertEqual(
                len(state.transaction(lambda s: s["history"], directory)), 4
            )


class Analysis(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)

    def snapshot(self, version, values, prev=None):
        d = self.root / version
        d.mkdir()
        db = database(d / "idx")
        ins = Inspector(db)
        path = d / "a.zip"
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("config.json", json.dumps(values))
        stats = ins.archive(path, NAME, release(version))
        res = compare(db, prev, d, NAME, release(version), stats)
        db.close()
        return res, d / "baseline.jsonl.gz"

    def test_structured(self):
        old, a = self.snapshot(
            "a",
            {
                "models": ["Ω", "Ω", "teal"],
                "flags": {"nebula": False},
                "field": "removed",
            },
        )
        self.assertFalse(old["counts"])
        diff, b = self.snapshot(
            "b",
            {
                "models": ["teal", "strange-slug"],
                "flags": {"nebula": True},
                "method": "foo",
                "unexpected": "🌍",
            },
            a,
        )
        self.assertEqual(diff["counts"]["MODIFIED"], 1)
        self.assertEqual(diff["counts"]["REMOVED"], 2)
        self.assertEqual(diff["counts"]["ADDED"], 3)
        self.assertTrue(diff["counts"]["UNKNOWN"])
        self.assertEqual(len(diff["important"]), 2)
        again, _ = self.snapshot("c", {"models": ["Ω", "teal"]}, b)
        self.assertEqual(again["counts"]["REINTRODUCED"], 1)

    def test_noise(self):
        self.assertEqual(classify("example.py", "/model", "new-name")[1], "ROUTINE")
        self.assertEqual(classify("pkg", "binary string", "some model")[1], "POSSIBLE")
        self.assertEqual(classify("a.ts", "line", "export enum NewType")[0], "FEATURES")
        self.assertEqual(classify("a.proto", "line", "rpc Test()")[0], "RPC")
        self.assertFalse(clean('password="badvalue"'))

    def test_limits(self):
        for count in [0, 12000, 25000000]:
            with self.assertRaises(ValueError):
                validate({"records": 4800000}, {"records": count})
        with self.assertRaises(ValueError):
            validate({"native": 1}, {"records": 30})

    def test_bad_archive(self):
        path = self.root / "bad"
        db = database(":memory:")
        for name, text in [
            ("../bad.json", "{}"),
            ("manifest.json", "{"),
            ("foo.txt", ""),
        ]:
            with zipfile.ZipFile(path, "w") as z:
                z.writestr(name, text)
            with self.assertRaises(ValueError):
                Inspector(db).archive(path, NAME, release())
        path.write_bytes(b"corrupt")
        with self.assertRaises(tarfile.ReadError):
            Inspector(db).archive(path, NAME, release())
        db.close()

    def test_split(self):
        files = Files(self.root, "demo", 12)
        for i in range(3):
            files.write("ALL", "αβγ")
        files.close()
        self.assertEqual(len(list(self.root.glob("*.txt"))), 3)

    def test_https(self):
        for url in [
            "http://github.com",
            "https://github.com.evil.test",
            "https://user@github.com",
        ]:
            with self.assertRaises(ValueError):
                feeds.safe(url)

    def test_unchanged_doc(self):
        self.assertEqual(
            feeds.normalized("abc " * 50), feeds.normalized("abc " * 50 + "\n\n")
        )

    @unittest.skipUnless(os.getenv("STRESS"), "opt-in volume test")
    def test_millions(self):
        db = database(self.root / "db")
        ins = Inspector(db)
        for i in range(2000000):
            ins.add("catalog", "/models/[]", str(i % 1000000))
        self.assertEqual(
            db.execute("select count(*),sum(n) from records").fetchone(),
            (1000000, 2000000),
        )
        db.close()


class Notifications(unittest.TestCase):
    def test_route(self):
        for lab in ["openai", "anthropic", "google", "devin"]:
            with patch.dict(
                os.environ,
                {
                    "TELEGRAM_TOKEN_" + lab.upper(): "bot",
                    "TELEGRAM_CHAT_ID": "dest",
                    "TELEGRAM_TOPIC_" + lab.upper(): "11",
                },
                clear=True,
            ):
                self.assertEqual(telegram.route(lab), ("bot", "dest", "11"))

    def test_rate(self):
        with patch(
            "telegram.subprocess.run",
            return_value=subprocess.CompletedProcess(
                [], 0, b'{"ok":false,"parameters":{"retry_after":150}}'
            ),
        ):
            with self.assertRaises(telegram.DeliveryError) as e:
                telegram.call("bot", "sendMessage", {})
            self.assertEqual(e.exception.delay, 150)

    def test_fresh_completion_and_files(self):
        job = {
            "row": release(),
            "name": NAME,
            "seen": 1,
            "previous": "0",
            "message": 22,
            "result": {
                "artifact": 123,
                "run": 1,
                "counts": {},
                "seconds": 2,
                "stats": {"records": 60},
                "top": ["<&" + "🙂" * 6000],
                "important": {"MODELS": 1, "FEATURES": 1},
                "parts": {"IMPORTANT_MODELS": 1, "IMPORTANT_FEATURES": 1},
            },
        }

        def fixture(n, path, limit):
            with zipfile.ZipFile(path, "w") as z:
                for suffix in [
                    "IMPORTANT_MODELS.txt",
                    "IMPORTANT_FEATURES.txt",
                    "UNKNOWN.txt",
                    "models.zip",
                ]:
                    z.writestr("Product_" + suffix, "test")

        with (
            patch.dict(
                os.environ,
                {
                    "GITHUB_REPOSITORY": "a/b",
                    "TELEGRAM_CHAT_ID": "dest",
                    "TELEGRAM_TOKEN": "bot",
                },
                clear=True,
            ),
            patch("telegram.call", return_value=22) as api,
            patch("telegram.time.sleep"),
        ):
            for i in range(2):
                telegram.deliver(
                    "x", {"name": NAME, "phase": "final"}, job, fixture, job.__setitem__
                )
            methods = [c.args[1] for c in api.call_args_list]
            self.assertEqual(methods.count("sendDocument"), 2)
            self.assertEqual(methods.count("editMessageText"), 0)
            self.assertEqual(methods.count("sendMessage"), 1)
            self.assertEqual(
                json.loads(api.call_args_list[0].args[2]["reply_parameters"])[
                    "message_id"
                ],
                22,
            )
            self.assertLess(
                len(api.call_args_list[0].args[2]["text"].encode("utf-16-le")), 7600
            )
            for c in api.call_args_list:
                if c.args[1] == "sendDocument":
                    self.assertEqual(c.args[3].suffix, ".txt")


class Workflow(unittest.TestCase):
    def test_receipt_without_uploaded_report(self):
        import tracker

        s = state.empty()
        state.integrate(s, NAME, [release()], 0, True)
        ref = state.schedule(s, 0, "123-1")[0]["ref"]
        index = {
            "artifacts": [
                {
                    "name": "receipt-" + ref + "-123-1",
                    "id": 5,
                    "expired": False,
                    "size_in_bytes": 300,
                }
            ]
        }
        import io

        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as z:
            z.writestr("result.json", json.dumps({"stats": {"records": 34}, "top": []}))
        with patch("tracker.gh", side_effect=[json.dumps(index), data.getvalue()]):
            self.assertEqual(tracker.receipts(s), {})
        index["artifacts"].append(
            {
                "name": "release-" + ref + "-123-1",
                "id": 6,
                "expires_at": "2027",
                "expired": False,
            }
        )
        with patch("tracker.gh", side_effect=[json.dumps(index), data.getvalue()]):
            self.assertEqual(tracker.receipts(s)[ref][1]["artifact"], 6)

    def test_init_once(self):
        s = state.empty()
        for n in feeds.SOURCES:
            state.integrate(s, n, [release()], 0)
        for j in s["jobs"].values():
            j["status"] = "COMPLETED"
        state.initialization(s)
        self.assertEqual(len(s["outbox"]), 4)
        s["outbox"].clear()
        state.initialization(s)
        self.assertFalse(s["outbox"])

    def test_optional_reports(self):
        def fixture(n, path, limit):
            with zipfile.ZipFile(path, "w") as z:
                for suffix in ["UNKNOWN.txt", "UNKNOWN_002.txt"]:
                    z.writestr("Report_" + suffix, "abc")

        job = {
            "row": release(),
            "name": NAME,
            "seen": 1,
            "previous": "0",
            "result": {
                "artifact": 123,
                "run": 1,
                "counts": {"UNKNOWN": 2},
                "seconds": 2,
                "stats": {"records": 60},
                "top": [],
                "important": {},
                "parts": {"UNKNOWN": 2},
            },
        }
        env = {
            "GITHUB_REPOSITORY": "a/b",
            "TELEGRAM_CHAT_ID": "dest",
            "TELEGRAM_TOKEN": "bot",
            "TELEGRAM_REPORT_CHANNEL_ID": "-10012345",
        }
        with (
            patch.dict(os.environ, env, clear=True),
            patch("telegram.call", side_effect=[1, 2, 3, 4, 5, 1]) as api,
            patch("telegram.time.sleep"),
        ):
            telegram.deliver(
                "x", {"name": NAME, "phase": "final"}, job, fixture, job.__setitem__
            )
            self.assertIn("t.me/c/12345/4", api.call_args.args[2]["reply_markup"])
            self.assertIn("t.me/c/12345/5", api.call_args.args[2]["reply_markup"])
            self.assertEqual(api.call_args.args[1], "editMessageReplyMarkup")
            self.assertEqual(job["report_buttons"], 2)
            self.assertEqual(api.call_count, 6)
        with (
            patch.dict(os.environ, env, clear=True),
            patch(
                "telegram.call", side_effect=[5, 6, 7, telegram.DeliveryError()]
            ) as api,
            patch("telegram.time.sleep"),
        ):
            telegram.deliver(
                "x",
                {"name": NAME, "phase": "final"},
                {
                    k: v
                    for k, v in job.items()
                    if not k.startswith(("file_", "sent_", "completion_", "report_"))
                },
                fixture,
                job.__setitem__,
            )
            self.assertNotIn("t.me/", api.call_args_list[0].args[2]["reply_markup"])

    def test_npm_head(self):
        tags = json.dumps(
            {
                "preview": "2.0-preview",
                "brandnew": "3.0",
                "latest": "1.0",
                "alias": "1.0",
            }
        )
        with patch("feeds.read", return_value=tags):
            rows = feeds.discover(NAME)
        self.assertEqual(
            {r["channel"] for r in rows}, {"stable", "preview", "brandnew"}
        )

    def test_interrupted_download_retries_with_clean_metadata(self):
        row = release()
        first_url = row["url"]

        def interrupted(name, copy, path):
            self.assertEqual(copy["url"], first_url)
            copy["url"] = "changed"
            if download.call_count < 2:
                raise ConnectionResetError()
            return {"bytes": 42}

        with (
            patch("feeds.download_once", side_effect=interrupted) as download,
            patch("feeds.time.sleep"),
        ):
            self.assertEqual(feeds.download(NAME, row, None)["bytes"], 42)
            self.assertEqual(download.call_count, 2)

    def test_integrity(self):
        with (
            tempfile.TemporaryDirectory() as d,
            patch("feeds.resolve", return_value=b"bad"),
            self.assertRaises(ValueError),
        ):
            feeds.download(NAME, release(checksum="0" * 64), Path(d) / "artifact")

    def test_forged_telegram_destinations(self):
        with (
            patch.dict(os.environ, {}, clear=True),
            self.assertRaises(telegram.DeliveryError),
        ):
            telegram.route("devin")

    def test_linked_wrappers(self):
        s = state.empty()
        for name in ("Codex CLI", "Codex npm", "OpenAI TS"):
            state.integrate(s, name, [release()], 1)
            state.integrate(s, name, [release("2.0")], 2)
        state.group_related(s, 2)
        self.assertEqual(
            {v["name"] for v in s["outbox"].values()}, {"Codex CLI", "OpenAI TS"}
        )
        self.assertEqual(len(s["jobs"]), 6)

    def test_catalog_disappearance(self):
        with self.assertRaises(ValueError):
            validate({"records": 400, "model_fields": 20}, {"records": 399})

    def test_identical_artifact_reuses_validated_snapshot(self):
        import gzip

        import tracker

        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            with zipfile.ZipFile(root / "old.zip", "w") as z:
                z.writestr(
                    "baseline.jsonl.gz",
                    gzip.compress(b'["config","/flag","false",1,"1.0"]\n'),
                )
            job = {
                "name": NAME,
                "row": release(),
                "prior_sha": "a" * 64,
                "prior": {"unique": 1, "records": 1},
                "previous": "1.0",
            }
            with (
                patch("tracker.download", return_value={"sha256": "a" * 64}),
                patch("tracker.Inspector") as parser,
            ):
                result = tracker.analyze(job, root)
            self.assertTrue(result["reused"])
            parser.assert_not_called()


class CodexPublication(unittest.TestCase):
    tag = "rust-v1.0.0-alpha.1"
    name = "Codex CLI"

    def setUp(self):
        self.s = state.empty()
        row = feeds.release(self.tag[6:], feeds.SOURCES[self.name]["url"], tag=self.tag)
        state.integrate(self.s, self.name, [row], 1)
        self.ref = next(iter(self.s["jobs"]))
        self.job = self.s["jobs"][self.ref]
        filename = "codex-x86_64-unknown-linux-musl.tar.gz"
        self.asset = {
            "name": filename,
            "size": 123,
            "state": "uploaded",
            "browser_download_url": f"https://github.com/openai/codex/releases/download/{self.tag}/{filename}",
        }

    def test_early_tag_and_partial_upload(self):
        with patch(
            "feeds.github_release",
            side_effect=subprocess.CalledProcessError(
                1, ["gh"], output=b'{"status":"404"}'
            ),
        ):
            self.assertIsNone(feeds.codex_asset(self.tag))
        with patch(
            "feeds.github_release",
            return_value={
                "id": 7,
                "tag_name": self.tag,
                "assets": [{**self.asset, "state": "starter"}],
            },
        ):
            self.assertIsNone(feeds.codex_asset(self.tag))

    def test_no_slot_until_downloadable(self):
        state.integrate(self.s, NAME, [release()], 1)
        matrix = state.schedule(self.s, 1, "1-1", lambda tag: (None, "waiting"))
        self.assertEqual(len(matrix), 1)
        self.assertNotEqual(matrix[0]["ref"], self.ref)
        self.assertEqual(self.job["status"], "RETRY_PENDING")
        self.assertNotIn("owner", self.job)
        self.assertFalse(self.s["baselines"])
        self.assertEqual(
            state.schedule(self.s, 20, "2-1", lambda tag: self.fail("early retry")), []
        )
        with patch(
            "feeds.github_release",
            return_value={"id": 7, "tag_name": self.tag, "assets": [self.asset]},
        ) as api:
            jobs = state.schedule(
                self.s, 62, "3-1", lambda tag: (feeds.codex_asset(tag), "")
            )
            self.assertEqual(jobs[0]["ref"], self.ref)
            row = copy.deepcopy(self.job["row"])
            feeds.prepare_release(self.name, row)
            feeds.resolve(self.name, row)
            self.assertEqual(row["url"], self.asset["browser_download_url"])
            api.assert_called_once()
        self.assertEqual(state.schedule(self.s, 63, "4-1"), [])

    def test_finished_worker_reclaimed(self):
        import tracker

        state.schedule(self.s, 1, "123-1")
        with patch(
            "tracker.gh",
            side_effect=[
                b'{"artifacts":[]}',
                b'{"status":"completed","conclusion":"failure"}',
            ],
        ):
            owner, result = tracker.receipts(self.s)[self.ref]
        state.finish(self.s, self.ref, owner, result, 120)
        self.assertEqual(self.job["status"], "RETRY_PENDING")
        self.assertNotIn("owner", self.job)
