# Implementation ledger

- [x] Inspect the public repository and prior Telegram routing. Fast Signals owns its own snapshots. The external Worker dispatches tracker.
- [x] Probe vendor registries, manifests, release feeds, docs, Actions limits and Bot API.
- [x] Implement bounded discovery, channel histories and isolated optimistic state.
- [x] Add read-only inspection, comparison, anomaly checks and retained evidence.
- [x] Add durable Telegram delivery, private report preparation and recovery.
- [x] Wire job isolation and concurrency. Test with offline fixtures and live public materials.
- [ ] Verify deployment and private settings with authorized access.

Acceptance requires explicit coverage gaps, no execution of package code, silent baselines, preserved previous good results, and no Telegram traffic during tests.

## Evidence from implementation

- Two consecutive live metadata checks using a temporary local Git remote saw 53 feeds and 71 baseline jobs. The first scheduled six jobs in 10.73 seconds. The second used 3.08 seconds and scheduled none while those claims were active. Both produced zero release alerts.
- Public release replays compared Codex Python 0.178.0 to 0.179.0 and Claude Agent TS 0.3.352 to 0.3.353. The former produced seven added records with declaration context enabled. The latter produced 23,685 unknown differences, illustrating why a change count cannot be interpreted as a feature count.
- Live download and inspection samples included Claude Chrome, Codex VS Code, Gemini CLI, Devin CLI, Antigravity Desktop, Devin Desktop and ChatGPT Classic. The Codex extension produced 12,005,765 records in 475.51 seconds. The Antigravity DMG produced 170,679 in 70.99 seconds and the Devin DMG produced 3,962,088 in 108.93 seconds. These are development measurements of selected content before reporting. Devin Next was downloaded and its archive layout inspected.
- The stress-enabled suite passed 28 tests including two million SQLite insertions, real local Git conflicts, synthetic malicious paths, mocked Telegram retries, private report buttons and file limits. Ruff and actionlint passed. The existing unrelated Node suite passed 61 of 62 tests. Its Artificial Analysis manifest test failed.
- Real Telegram delivery, the remote state branch and hosted worker handoff have not been exercised. The repository API denied access to secret names and Actions settings. Source exceptions and operational limits are in README.md.

## Release quality revision

- [x] Confirmed the short Claude Code note and separated individual announcements from cumulative catalogue validation. Obsolete document revisions retire only after a more recent baseline succeeds. Unavailable tags can return on publication.
- [x] Verified 54 primary feeds and 12 tag feeds. The official Antigravity IDE macOS ARM64 image yielded 652,331 supported records in 14 selected components.
- [x] Compared Claude Code release notes 2.1.354 to 2.1.355, Anthropic TS 1.23.0 to 1.24.0, OpenAI Python 3.74.0 to 3.74.1, Google GenAI TS 3.11.1 to 3.12.0 and Devin CLI 3000.17.27 to 3000.18.2. Review exposed misleading comments about data models, SDK methods labelled as RPC, and machine-code suffixes on options. Added regression checks.
- [x] Separate retained raw evidence from all Telegram files. Prepare pages before publishing buttons. Use the original chat and topic with scoped signed requests. Mocked polling and optional webhook delivery.
- [ ] Optional webhook deployment and real Telegram tap verification require external access. The existing scheduler is unchanged.

Live verification in [run 51023480002](https://github.com/Namra7-x/lmarena-tracker/actions/runs/51023480002) recovered Claude Code Releases v2.1.355, validated the Antigravity IDE baseline and recorded Telegram acknowledgements for a completion message and both automatic documents. The menu artifact contained six pages. [The following checker](https://github.com/Namra7-x/lmarena-tracker/actions/runs/51023864949) ran polling without a delivery error. No synthetic alerts were posted.
