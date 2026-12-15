# Fresh package replay

This review used fresh publisher downloads in an isolated Linux workspace. The builds were for macOS ARM64 or universal Mac, Windows x64 for Insiders and signed CRX3 for Chrome. The counts below are the files returned by the extraction dispatcher or signature-checked extension reader. They depend on archive selection, archive format and platform. They do not measure feature completeness.

| Product | Earlier release (files) | Later release (files) |
| --- | --- | --- |
| Codex CLI | 0.179.0-alpha.2 (43) | 0.179.0-alpha.3 (43) |
| Codex Desktop distribution | ChatGPT 26.1209.41427 ZIP (18,840) | ChatGPT 26.1212.21740 DMG (19,269) |
| Claude Code | 2.1.346 (24) | 2.1.347 (24) |
| Claude Desktop | 19.9903.0 (10,425) | 19.9903.1 (10,446) |
| Antigravity CLI | 1.5.30 (1) | 1.5.31 (1) |
| Antigravity Desktop | 2.41.0 (2,550) | 2.41.1 (2,550) |
| Antigravity Insiders | 1.0.20261214110037 (1,796) | 1.0.20261215010056 (1,796) |
| Gemini Desktop | No retained versioned URL found | 1.156.8.1774 (787) |
| Cursor CLI | 2026.12.10-bbb5732 (366) | 2026.12.14-b001b4d (367) |
| Cursor Desktop | 3.34.14 (4,865) | 3.34.23 (4,868) |
| Devin CLI | 3000.17.16 (250) | 3000.17.20 (250) |
| Devin Desktop | 3.17.19 (18,836) | 3.17.20 (18,836) |
| OpenCode CLI | 2.5.0 (21) | 2.5.1 (21) |
| Droid CLI | 1.32.4 (14) | 1.33.0 (14) |
| ChatGPT Search | No publisher archive found | 1.11 (8) |
| Claude Chrome | No publisher archive found | 1.0.112 (525) |
| Antigravity browser | Unavailable | Store offered no package |

Historical references came from saved version identifiers, [Homebrew cask history](https://github.com/Homebrew/homebrew-cask/tree/master/Casks) and [Devin release history](https://windsurf.com/editor/releases). Downloads came from publisher distribution hosts. The Cursor Mac image contained Grok Build.app with Cursor as its bundle name. The Codex desktop link served ChatGPT.app with a bundled Codex CLI. Those package names matter when interpreting a change. A ZIP and a DMG can differ in packaging alone.

## Findings that changed the tracker

- Gemini's three main English binary property lists yielded 4,544 distinct display strings of eligible length. The native Mac staging rules now retain English tables and the reader extracts their values. The initial inventory is a baseline.
- Antigravity Desktop includes an extensionless language server under Resources/bin. Both releases shipped a 207 MiB helper. The raw string comparison found 860 additions and no standalone feature description that passed the brief filter. The staging rules now retain those helpers.
- The text replay found scheduled task wording in Claude Code and memory and plugin controls in Antigravity CLI. These are package observations. A string cannot establish which accounts have access.
- Comparing the same UI text across Devin Desktop releases exposed repeated whitespace-prefixed fragments. The brief now filters incomplete labels and handles surrounding whitespace in history.

The replay sampled English JSON resources, JavaScript literals and readable executable text. It did not run the applications, reconstruct server-side behavior, or send historical Telegram alerts. Linux used 7-Zip 25.01 and the repository readers. The native Mac workflow uses hdiutil. Automated regression tests cover Mac staging, binary property lists, repeat suppression, baseline migration and simulated delivery.
