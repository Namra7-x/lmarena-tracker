# Reverse tracker

The external scheduler already sends a repository dispatch every minute. Release checks, build selection and analysis run in GitHub Actions. No changes to that scheduler are required.

GitHub Actions checks registered sources and has a five-minute backup schedule. The workflow serializes state writers. GitHub can delay runs. The queue holds up to 100 waiting runs so a minute tick can no longer replace a pending repair during a long scan. A poll sees the newest version offered by each adapter and cannot guarantee capture of every intermediate release.

## Products and release sources

The native tracker covers seven desktop applications and seven CLIs. A separate workflow watches three Chrome extension IDs. Six routing groups send results to Telegram. The Other group contains two separate publishers, OpenCode and Factory.

| Publisher | Product | Release metadata and download | Eligible native builds |
| --- | --- | --- | --- |
| OpenAI | Codex Desktop | [Codex distribution](https://persistent.oaistatic.com/codex-app-prod/Codex.dmg), HTTP build date | Mac universal DMG |
| OpenAI | Codex CLI | [@openai/codex](https://www.npmjs.com/package/@openai/codex), and [OpenAI release JSON](https://api.github.com/repos/openai/codex/releases?per_page=5), newest stable or alpha with exact native package | Mac, Windows |
| Anthropic | Claude Desktop | [Universal Mac update feed](https://downloads.claude.ai/releases/darwin/universal/RELEASES.json), current release ZIP | Mac universal |
| Anthropic | Claude Code | [Release channel](https://downloads.claude.ai/claude-code-releases/latest) and [npm](https://www.npmjs.com/package/@anthropic-ai/claude-code) latest and next. Use the matching manifest or native package | Mac, Windows |
| Google | Gemini Desktop | [Mac](https://gemini.google/download/mac/) and [Windows](https://gemini.google/download/windows/) redirects, newest dated installer | Mac ARM64, Windows x64 |
| Google | Antigravity Desktop | [Hub updater](https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/releases), newest stable version and execution ID in the public distribution bucket | Mac, Windows |
| Google | Antigravity Insiders | Timestamp-based discovery in the antigravity-public bucket. Windows publication is currently required for discovery | Mac ARM64 ZIP, Windows x64 EXE |
| Google | Antigravity CLI | [Mac](https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/darwin_arm64.json) and [Windows](https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/windows_amd64.json) updater manifests | Mac ARM64, Windows x64 |
| Cursor | Cursor Desktop | [Stable download API](https://cursor.com/api/download?platform=darwin-arm64&releaseTrack=stable), newest published version | Mac, Windows |
| Cursor | Cursor CLI | [Shell](https://cursor.com/install) and [PowerShell](https://cursor.com/install?win32=true) installer text, versioned archive on downloads.cursor.com | Mac, Windows x64 |
| Cognition | Devin Desktop | [Windsurf download redirects](https://windsurf.com/api/windsurf/download-redirect?build=darwin-arm64-dmg&isNext=false), newest stable installer | Mac, Windows |
| Cognition | Devin CLI | [Devin release manifest](https://static.devin.ai/cli/current/manifest.json) | Mac, Windows |
| OpenCode | OpenCode CLI v2 | [@opencode/cli](https://www.npmjs.com/package/@opencode/cli) latest and [OpenCode release JSON](https://api.github.com/repos/anomalyco/opencode/releases?per_page=5), matching native packages or checksummed ZIP | Mac, Windows |
| Factory | Droid CLI | [droid](https://www.npmjs.com/package/droid) latest, binaries and SHA-256 sidecars on downloads.factory.ai | Mac, Windows x64 |

## Build selection and verification

Each version gets one successful analysis. Among matching builds the preference is Apple Silicon, Windows x64, Intel Mac, then Windows ARM64 where offered. A universal Mac build serves both Mac architectures. An unavailable or incomplete package can fall back to another eligible build of that release. A Windows-only feature can be absent from the Mac build and vice versa.

Ubuntu runs the release checks and can read Mac and Windows archives. Native Mac runners mount DMGs read-only with hdiutil. The tracker never selects a Linux product build. The first migration from a known Linux build to a supported target on the same version refreshes the baseline silently.

Run the manual workflow with `audit_sources` enabled to check the feeds, download redirects and HTTP headers without sending messages or changing state. It checks the recorded Insiders build because the adapter has no authoritative release index. The audit reports whether a digest is advertised. Actual downloads check the digest where supplied. A local SHA-256 records file identity only. The check cannot establish ownership of every endpoint, prove an unpublished version exists or validate code signatures.

The pipeline inspects supported archives with 7-Zip, tar and in-process readers, Electron ASARs, JavaScript syntax trees, source maps, JSON catalogs and readable text from compiled files. The source adapters and evidence rules are product-specific. Findings are references in distributed files. They do not prove public availability. Server-side changes, protected content and unsupported formats may be invisible.

### Additional readers

Use Node 22.15+ and Python 3.11+. Babel loads on demand when Acorn cannot parse a script of up to two million characters. The tracker handles TypeScript and JSX and uses Python's plistlib and SQLite to report app versions and database statistics. The SQLite reader uses an in-memory copy and never selects application rows. Package manifests provide name and version metadata.

Gzip, Brotli and Zstandard document resources can be nested up to three layers. LZ4 uses the optional runner command `lz4` when installed. The scan limits each layer to 8 MiB, total decoded data to 64 MiB and helper processes to 24 calls of 1.5 seconds each. Check `scan-summary.txt` for optional failures and skipped resources. At most one historical Electron baseline per idle run is refreshed silently to correct Pickle padding.

## Chrome extensions

The Chrome extension tracker listens for the same Cloudflare dispatch and has its own five-minute backup schedule. Its queue is independent of native scans. A newer check may replace a waiting extension check. Only the following Chrome Store IDs are configured.

| Telegram destination | Chrome Web Store listing |
| --- | --- |
| OpenAI | [ChatGPT Search](https://chromewebstore.google.com/detail/chatgpt-search/ejcfepkfckglbgocfkanmcdngdijcgld) |
| Anthropic | [Claude](https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn) |
| Google | [Antigravity Browser Extension](https://chromewebstore.google.com/detail/antigravity-browser-exten/eeijfnjmjelapkebgockoeaadonbchdd) |

The Google update service provides versions. The public listing is a fallback. Missing listings and HTTP 204 responses produce warnings and preserve history. Antigravity returned HTTP 204 at setup. The first available package establishes a silent baseline. Manual workflow dispatch defaults to a read-only audit of all three package downloads.

The tracker checks the CRX3 developer signature against the pinned ID and matches the signed manifest version to the advertised release. It reads ZIP entries in memory with size, CRC and path checks. It never launches an extension. Each product has separate history and Telegram receipts in `state/all`. Extension checks write only the extension files. The native workflow and Chrome workflow can checkpoint concurrently using the store's push and rebase retries.

Subsequent releases use the same seven reports as the native tracker. Manifest changes in commands, shortcuts, permissions, site access and minimum Chrome versions are highlighted in the Telegram summary and `changes.txt`. An unavailable store response does not stop other products. Repeated verification and delivery errors fail the check after the other products have run.

## Results and retries

A new component is scanned silently to establish history. A new version sends one Telegram alert. Same-version rebuilds without supported changes stay quiet. The bot edits it in place with up to three findings. Every completed release sends seven separate Telegram reports, even when there are no highlights. They are `changes.txt`, `leaks.txt`, `diff.txt`, `strings.txt`, `urls.txt`, `models-and-pricing.txt` and `scan-summary.txt`. The first report includes file changes with byte counts and hash prefixes or a snapshot of the largest inspected files. When evidence exists, it also includes structured findings, examples of build wording with source paths when available, or publisher context. Codex CLI uses a comparison of public OpenAI source tags. Claude Code and OpenCode check exact version tags for release notes. Source commits, package text and confirmed changes are labeled separately. The bot compresses the strings report only when it exceeds the Telegram document limit. Larger reports that still exceed the limit arrive as numbered text files. If the original message was deleted or cannot be edited, the bot sends a replacement.

Highlights require evidence such as a model catalog, a structured price, a bundled default or a feature check in multiple independent files. A keyword score alone never qualifies. Other matches remain in the Actions artifacts for review. The run retains the full reports for 14 days, including `leaks.txt` for new references, `diff.txt` for detailed changes and `scan-summary.txt` for coverage.

On an idle run, the tracker can refresh one legacy baseline without a stored target. Each scan prefers the prior architecture when available. For staggered npm releases the tracker checks again on the next tick for up to 30 minutes from publication. It reports an error if native packages are still missing after that window. A matching checksummed OpenAI tarball or OpenCode ZIP from the publisher’s GitHub release can be used before npm finishes publishing.

A missing previous text inventory, unknown or changed build target, or a greater than fivefold text inventory change with at least 10,000 strings on one side starts a fresh comparison. The bot explains why it skipped the comparison. The new inventory becomes the reference only after successful analysis and delivery.

The state branch is `state/all`. Compact JSON is loaded for detection. Only selected components need their compressed history fetched. Failed checks set a failing exit status while healthy components continue. Successful attachment receipts are checkpointed and reused when the same build is retried. A crash between Telegram acceptance and a checkpoint can still duplicate a message. Avoid deleting history to recover a failed download.

To recover a missed attachment during the 14-day retention period, manually run Reverse Signal Tracker with both `recovery_run` and `recovery_scan`. The workflow checks the source run, component, version, scan ID and build hash against completed delivery history. It sends only missing documents to the original component’s configured Telegram destination. It never advances release history in recovery mode.

For a completed baseline report missing `changes.txt`, use workflow input `supplement` with a full previous state commit SHA, a space and comma-separated scan IDs. Both archives must match the last two entries in each product’s history. The bot sends a single captioned document per missing receipt. It never labels unmatched scan differences as confirmed changes.

## Local verification

From the repository root with Node 22, run `npm ci` and then

```sh
node --test tests/pipeline_delivery.test.mjs tests/release_workflow.test.mjs tests/native_releases.test.mjs
```

These tests use simulated downloads and Telegram delivery. Manual workflow tests use real Telegram credentials and leave production history untouched. Keep test mode off for routine runs.
