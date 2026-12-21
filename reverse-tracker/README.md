# Reverse Tracker

Public release monitoring for Anthropic, OpenAI, Google and Cognition. The source inventory in [sources.json](sources.json) contains the exact URLs and platform choices. The tracker reads public materials without starting the distributed applications, installing packages or calling private product APIs.

## Deployment

The external Worker already sends the `tracker` repository dispatch to main. Once the workflow is on main, that event starts both independent trackers. No Worker change or extra schedule is needed. Manual runs on main accept `check`, `reconcile`, `recover` and `self-test`. Use self-test for an offline run. Deploying to main enables actual notifications.

Enable Actions, allow the pinned checkout and upload-artifact actions, and allow the workflow token to read artifacts and create and update the orphan `reverse-tracker-state` branch. Do not pre-create that branch from main. Its only file is state.json. Restrict pushes to trusted administrators and Actions. The public branch and Actions artifacts must be treated as public data. Do not put private URLs, tokens or chat IDs in source entries. The notification job stores numeric message IDs for edits and checkpoints. No Telegram chat IDs, tokens or private channel URLs belong in the ledger.

| Lab | Token | Destination | Optional topic |
| --- | --- | --- | --- |
| Anthropic | TELEGRAM_TOKEN_ANTHROPIC | TELEGRAM_CHAT_ID_ANTHROPIC | TELEGRAM_TOPIC_ANTHROPIC |
| OpenAI | TELEGRAM_TOKEN_OPENAI | TELEGRAM_CHAT_ID_OPENAI | TELEGRAM_TOPIC_OPENAI |
| Google | TELEGRAM_TOKEN_GOOGLE | TELEGRAM_CHAT_ID_GOOGLE | TELEGRAM_TOPIC_GOOGLE |
| Cognition | TELEGRAM_TOKEN_DEVIN | TELEGRAM_CHAT_ID_DEVIN | TELEGRAM_TOPIC_DEVIN |

The same prefixes with CLAUDE, CHATGPT and GEMINI suffixes are accepted after the canonical names. Shared fallbacks are TELEGRAM_TOKEN, TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. Configure all four destinations explicitly if they must differ. For optional private report buttons, set TELEGRAM_REPORT_CHANNEL_ID to a separate numeric private channel ID starting with -100. Give each bot permission to post there and give recipients membership. A successful upload supplies the Telegram link. Users without access cannot read those messages. Without private storage the bot offers individual GitHub TXT downloads. Sign in to GitHub with repository read access to open these links. The workflow requests 14 days of retention for separate downloads. The combined report archive has a longer lifetime. Both are subject to repository limits and deletion.

The [Bot API](https://core.telegram.org/bots/api) supports 4096 message characters, 1024 caption characters and 50 MB bot document uploads. The renderer uses plain text, at most 3700 UTF-16 units, no captions and TXT parts up to 44,000,000 bytes. During the current test, each successfully processed non-baseline update gets a fresh completion notification followed by two quiet TXT replies, MODELS and FEATURES. These include the high-confidence highlights and the full category evidence when it fits. A category with zero matches explains the comparison and its coverage. Oversized files point to the detailed reports. Set the Actions **variable** `REVERSE_REPORT_MODE` to `significant` to return to automatic attachments only for high-confidence findings. The default is `always`.

The optional channel receives the prepared detailed files. Once uploaded, buttons are added to the completion notification. Each part opens its own Telegram message. This requires no callback, extra workflow run or forwarding into the main chat. Available categories are Models, Features, Flags, RPC, Tools, Settings, UI, Removed, Unknown, Dependencies, All Changes (including evidence), Coverage and History. Empty categories are omitted. The keyboard allows up to 96 report buttons. Additional reports remain in the GitHub artifact.

The `links` manual mode adds fresh GitHub TXT buttons to an existing completion message. Enter its job key as `release_ref`. It needs the original unexpired report artifact. The workflow combines multipart TXT categories in order, uploads each category separately with archiving disabled, checks GitHub artifact IDs, and edits only the keyboard. The logs button goes to the original analysis run. This mode never resends the release or its attachments. The raw downloads contain the same public evidence as the reports, without the internal baseline.

To complete a past delivery or add buttons after configuring a channel, manually run Reverse Tracker on main with mode `deliver` and `release_ref` set to the 32-character job key in the state branch. Use a completed non-baseline job with an unexpired artifact. This queues missing delivery steps only. For an already pending job use the normal retry process. Keep channel IDs stable during delivery.

GitHub's internal artifact archive also contains a compressed snapshot. Archives are never sent to the chat. Delivery is serialized and acknowledged sends are checkpointed. Losing an acknowledgement before persistence can cause a repeat.

## Operation

- The checker queries up to 20 sources concurrently, with four reads per host. Conditional requests cover selected feeds. npm uses tag metadata between six-hour reconciliations. Registry reconciliation retains available history. GitHub uses Atom and two recent pages of releases. Version, build and source determine identity. Rotating URLs do not trigger work. Content hashes identify normalized documentation revisions.
- A fast-forward-only Git push persists the discovery, initial outbox record and lease before scheduling. Concurrent writers re-read and replay changes on conflict. A no-change read needs no push. The first successful observation records history and queues only current heads. Initialization summaries wait for terminal baseline states. Related CLI and npm releases can share the first alert.
- Six global lease slots bound the matrix. Up to two desktop, two CLI, four SDK or documentation and two extension slots compete within that limit. A lane processes one product channel in order. A tag still waiting on a download cannot reserve the lane ahead of an available build. If a new GitHub release ID later appears during reconciliation, an exhausted Codex tag becomes eligible again. Pending Actions replacement cannot erase the queue. Work that loses its 40-minute claim retries. The worker timeout is 32 minutes, with 25 minutes for inspection, a 5 GiB address space cap and a 6 GiB individual file cap.
- Analysis jobs have read permissions. Only the prepare step receives the read token. Inspection runs with an empty environment plus PATH and locale. The pinned 7-Zip binary is checksum verified on desktop jobs. Other processing uses Ubuntu, Python 3.12+, GNU strings, SQLite, curl, Git and the GitHub CLI. No pip install is required.
- Marketplace discovery uses the publisher's Linux x64 entries in the version list. A newer banner for another platform can generate an early signal. Older Marketplace listings are recorded without moving the version head backward. Pending legacy listings older than a validated extension baseline are marked `OLDER_LISTING`. The tracker corrects any corresponding live message and preserves the newer comparison baseline. An updated document that no longer matches its detected revision gets bounded retries and an explicit deferred receipt. It cannot replace a validated snapshot.
- Each worker uploads reports and a small receipt. A subsequent check accepts receipts only for the current lease and requires a matching report artifact for success. Processing failure leaves the old baseline active. Missing artifacts trigger a rebuild only from matching SHA-256 bytes. Earlier first-seen history may be lost on rebuild. Reports request 90 days and receipts seven. Active baselines are scheduled for refresh after 75 days. A lower effective retention period can require earlier recovery.
- Source warnings begin after three failures. Exponential delay, jitter and retry intervals defer work without holding runners. Five processing or delivery failures require review. Use recover after addressing the cause to reopen dead letters. Reconcile requests full metadata again. Check the workflow logs and ledger for stale claims, failures, unsupported components and pending deliveries. A complete GitHub outage is invisible from inside Actions.

## Coverage and verification

| Provider | Feeds | Scope |
| --- | ---: | --- |
| Anthropic | 14 | Native Claude Code Linux x64, universal Mac desktop, Claude Code npm, Agent and API SDKs in TS and Python, VS Code, Chrome, release notes, changelog, headless and MCP docs, Agent types |
| OpenAI | 13 | Stable and prerelease Codex Linux x64, Codex Mac, ChatGPT Classic Mac, npm, four SDKs, App Server JSON, TypeScript requests and notifications, protocol docs, VS Code |
| Google | 14 | Antigravity Mac and Linux CLI, Python SDK and changelog, Gemini CLI channels and core, GitHub releases, Google GenAI TS and Python, published protobuf service and model definitions, ACP and MCP docs |
| Cognition | 12 | Devin Desktop and Next Mac, Linux CLI, API v3 OpenAPI, models, Adaptive, Fusion, ACP and MCP docs, commands and two changelogs |

Registry verification used the vendor scopes and linked source repositories. Codex Python points to openai/codex/sdk/python. Google Antigravity points to Google-Antigravity/antigravity-sdk-python. Claude Chrome is linked from [Claude Code docs](https://code.claude.com/docs/en/chrome). OpenAI still publishes its IDE package as openai.chatgpt. The Codex desktop appcast currently serves a ChatGPT-named ARM64 ZIP. The other feed identifies itself as ChatGPT Classic. The current Codex Linux release asset is musl. The Devin installer redirects retain the Windsurf domain referenced by the [Devin migration](https://devin.ai/blog/windsurf-is-now-devin-desktop). The [Devin documentation index](https://docs.devin.ai/llms.txt) lists v3-openapi.yaml.

No independently verified Codex Chrome, Antigravity Insiders or VS Code, Devin IDE package, Devin SDK or additional Devin CLI channels are enabled. Published docs and shipped declarations cover some protocol changes. There is no independent full ACP or MCP schema history. A latest-only feed cannot reveal releases it no longer lists. GitHub tag-only pushes outside the watched files and release feeds can be missed.

## Validation and limits

Run from reverse-tracker on Linux.

```sh
python3 tracker.py self-test
STRESS=1 python3 tracker.py self-test
python3 tracker.py replay 'Codex Python' 0.178.0 0.179.0
```

Replay downloads public historical versions in the order given without changing the ledger or sending messages. Use versions still present in the registry. Tests use a temporary bare Git repository and mocked Telegram.

Comparison uses JSON paths, source lines and declaration context, selected JavaScript literals, ASAR entries and native printable strings. These are observable references. A reference alone does not establish a launch. Binary strings and examples cannot qualify as high-confidence declarations. The pipeline counts supported occurrences and keeps unknown changes, previous values, evidence and counts. It checks coverage drift, missing categories and comparison totals. Raw media, compiled semantics, encrypted data, omitted image members, some minified code, unrecognized encodings and oversized or redacted records are outside coverage. Redaction is heuristic. Do not supply private materials. A major legitimate repackaging may require human review.

The state machine checkpoints whole jobs and Telegram uploads. Interrupted inspection restarts from the artifact. Identical consecutive bytes can reuse the same channel baseline. Cross-source fingerprints cover top findings only. No universal cross-product deduplication, complete AST or semantic schema comparison, daily health digest, or independent heartbeat service is provided. Large reports may exceed the 600 MB compressed retrieval guard. The ledger retains release history and needs periodic size review.

Review [Actions limits](https://docs.github.com/en/actions/reference/limits) and [GitHub additional product terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features) before enabling continuous dispatch. A minute cadence is about 1440 checker runs per day in addition to Fast Signals. Standard Ubuntu runners on a public repository remain subject to fair use, concurrency limits and storage policy. GitHub can restrict excessive use. Neither a precise start time nor unlimited capacity is guaranteed. Account-specific billing, branch rules, effective retention, runner capacity and secrets require administrator verification.

## Early sightings and live releases

The 53 primary feeds remain authoritative for analysis. [publications.py](publications.py) also watches 12 public GitHub tag feeds. For the exact URL, append `/tags.atom` to each GitHub repository URL in TAGS. Claude Code, Antigravity and both Devin changelogs provide five additional version lists from pages the checker already reads. The first read of each list is silent. The checker matches explicit version headings, publisher repositories and tag prefixes. It never treats a document hash as a software version.

| Telegram status | Evidence and behavior |
| --- | --- |
| 🟡 EARLY VERSION DETECTED | A new tag, version heading, incomplete platform manifest or published listing appeared before download confirmation. The alert is deduplicated by product and version. An alpha or beta channel can itself be live. |
| 🟢 LIVE RELEASE | The exact version's distribution URL returned recognizable file bytes. The checker requests bytes 0–15 and compares the advertised size where possible. It sends a separate message and queues analysis. Full integrity checks still run in the worker. |
| Completed report | The bot sends a new reply with findings and coverage. The original release message remains in the chat. |

If the first observation is already downloadable, the live alert precedes the completion report. If a tag never ships, it cannot trigger a release or advance a baseline. Untagged documentation and release notes keep separate labels. The Chrome update URL can return a previous build, so Chrome's live confirmation waits for a matching manifest in a successful worker report.

Only new or pending distributions get a download probe. For an early listing with a missing download, the checker retries on approximately each minute dispatch for the first 60 checks, then at five-minute intervals up to 84 checks, respecting longer server retry times. An exhausted entry needs review. A tag-only sighting without a release job continues to rely on normal polling. There is no guarantee that a vendor will expose an early signal. The tracker uses public vendor URLs, including documented distribution manifests and release storage links, without listing cloud buckets.
