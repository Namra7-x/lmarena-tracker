# Reverse tracker

The external scheduler already sends a repository dispatch every minute. Release checks, build selection and analysis run in GitHub Actions. No changes to that scheduler are required.

GitHub Actions checks registered sources and has a five-minute backup schedule. The workflow serializes state writers. GitHub can delay runs or replace pending ticks while a scan is running. A poll sees the newest version offered by each adapter and cannot guarantee capture of every intermediate release.

## Build selection

- Codex Desktop uses its published universal Mac DMG on a macOS runner. Claude Desktop uses the release ZIP matching the selected manifest version.
- CLIs prefer a native Apple Silicon package, then Linux x64 and Windows x64. Ubuntu can read these archives and binary data without running the downloaded applications.
- Antigravity Desktop checks the newest stable Hub release. It checks Mac and Windows installers for that exact build in parallel, preferring Apple Silicon, Windows x64, Intel Mac and Windows ARM64 in that order. It never waits for Linux. If neither platform is available, the next tick retries. The first switch from Linux refreshes the comparison history silently.
- Other desktop clients prefer a Mac archive or Linux tarball. Cursor prefers native Mac extraction because its Windows installer can yield only setup resources and some AppImages fail to unpack.
- If unpacking fails before analysis, the tracker tries alternatives from the same release, up to three operating systems. A partial analysis cannot replace the prior baseline. Only one successful build is analyzed. A platform change can introduce differences unrelated to a product release.

The pipeline inspects supported archive contents, Electron resources, JavaScript structure, source maps, JSON catalogs and readable strings from compiled files. A reference or a bundled default does not establish that a feature is live. Server-only functionality and unsupported formats may be invisible.

## Results and retries

A new component is scanned silently to establish history. A new version sends one Telegram alert. Same-version rebuilds without supported changes stay quiet. The bot edits it in place with up to three findings. Every completed release sends six separate Telegram documents, even when there are no highlights. They are `leaks.txt`, `diff.txt`, `strings.txt`, `urls.txt`, `models-and-pricing.txt` and `scan-summary.txt`. A highlighted release also includes `changes.txt` with source paths. The bot compresses the strings report only when it exceeds the Telegram document limit. Larger reports that still exceed the limit arrive as numbered text files. If the original message was deleted or cannot be edited, the bot sends a replacement.

Highlights require evidence such as a model catalog, a structured price, a bundled default or a feature check in multiple independent files. A keyword score alone never qualifies. Other matches remain in the Actions artifacts for review. The run retains the full reports for 14 days, including `leaks.txt` for new references, `diff.txt` for detailed changes and `scan-summary.txt` for coverage.

A missing previous text inventory, unknown or changed build target, or a greater than fivefold text inventory change with at least 10,000 strings on one side starts a fresh comparison. The bot explains why it skipped the comparison. The new inventory becomes the reference only after successful analysis and delivery.

The state branch is `state/all`. Compact JSON is loaded for detection. Only selected components need their compressed history fetched. Failed checks set a failing exit status while healthy components continue. Successful attachment receipts are checkpointed and reused when the same build is retried. A crash between Telegram acceptance and a checkpoint can still duplicate a message. Avoid deleting history to recover a failed download.

To recover a missed attachment during the 14-day retention period, manually run Reverse Signal Tracker with both `recovery_run` and `recovery_scan`. The workflow checks the source run, component, version, scan ID and build hash against completed delivery history. It sends only missing documents to the original component’s configured Telegram destination. It never advances release history in recovery mode.

## Local verification

From the repository root with Node 22, run `npm ci` and then

```sh
node --test tests/pipeline_delivery.test.mjs tests/release_workflow.test.mjs
```

These tests use simulated downloads and Telegram delivery. Manual workflow tests use real Telegram credentials and leave production history untouched. Keep test mode off for routine runs.
