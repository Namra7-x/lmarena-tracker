import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { extractArtifact } from '../reverse-tracker/extraction/dispatcher.mjs';
import { interfaceStrings } from '../reverse-tracker/extraction/interface.mjs';
import { catalogFindings } from '../reverse-tracker/extraction/catalog.mjs';
import { extractSignalsFromAst } from '../reverse-tracker/extraction/ast.mjs';
import { computeExactDiff } from '../reverse-tracker/diff/engine.mjs';
import { releaseBrief } from '../reverse-tracker/reports/brief.mjs';
import { changeLine, selectHighlights } from '../reverse-tracker/reports/highlights.mjs';
import { parseChangelog, publisherNotes } from '../reverse-tracker/sources/changelogs.mjs';
import { formatCompletionMessage } from '../reverse-tracker/telegram/formatter.mjs';
import { checkLateNotes } from '../reverse-tracker/pipeline/late-notes.mjs';
import { loadComponentState, saveComponentState } from '../reverse-tracker/state/store.mjs';

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-news-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test('same version across Google surfaces never borrows notes from another product or patch', async t => {
  const md = [
    '## Antigravity App',
    '### [v2.41.0](/releases?tab=hub&version=2.41.0 "View release 2.41.0")',
    '### Manual plan refresh, Overview browser launcher, and new partner plugins',
    '*   Added a built-in browser launcher.',
    '### [v2.40.1](/releases?tab=hub&version=2.40.1 "View release 2.40.1")',
    '### Reduces excessive background disk writes.',
    '## CLI',
    '### [v2.41.0](/releases?tab=cli&version=2.41.0 "View release 2.41.0")',
    '- Added /plugin to the CLI.',
  ].join('\n');
  t.mock.method(globalThis, 'fetch', async () => new Response(md));
  const app = await publisherNotes('antigravity-desktop', '2.41.0');
  assert.equal(app.lines.length, 2);
  assert.match(app.lines[0], /Overview/);
  assert.equal(await publisherNotes('antigravity-desktop', '2.41.1'), null);
  assert.deepEqual((await publisherNotes('antigravity-cli', '2.41.0')).lines, ['Added /plugin to the CLI.']);
  assert.equal(await publisherNotes('antigravity-insiders', '2.41.0'), null);
});

test('publisher delimiters separate Claude, Devin and shared Factory notes', () => {
  for (const [id, h, next] of [
    ['claude-code', '## 2.1.347', '## 2.1.346'],
    ['devin-cli', '**v2.1.347**', '**v2.1.346**'],
    ['droid-cli', '## CLI v2.1.347 · Desktop v2.1.347', '## SDK v2.1.346'],
  ]) {
    const md = [h, '### Added', '* **New** plugin management', next, '- Some older feature'].join('\n');
    assert.deepEqual(parseChangelog(id, '2.1.347', md).lines, ['New plugin management']);
    assert.equal(parseChangelog(id, '2.1.34', md), null);
  }
});

test('readable CLI actions, historical wording and structured messages stay distinct', () => {
  const memory = "Memory is off for this conversation. New turns won't read or write saved memories. Run /memory on to resume.";
  const plugin = 'Open /plugin to install or sign in to this plugin.';
  const ui = new Set();
  interfaceStrings('out/nls.messages.json', '["Edit conversation history"]', ui);
  interfaceStrings('resources/i18n/en-US.json', '{"x":"Try voice mode (Beta)"}', ui);
  interfaceStrings('_locales/en/messages.json', '{"id":{"message":"Experimental panels","description":"Other words here"}}', ui);
  interfaceStrings('package.json', '{"contributes":{"commands":[{"title":"New chat window"}]}}', ui);
  interfaceStrings('resources/i18n/de.json', '{"test":"Add an unrelated translation"}', ui);
  assert.equal(ui.size, 4);
  const data = { previous: [], stringDiff: { added: [plugin, memory, 'Enable/Disable Skills', 'Some brokenText.'] },
    interfaceText: ui, history: ['Open /plugin to install or sign in to this plugin!'] };
  assert.deepEqual(releaseBrief(data).samples.sort(), [memory, 'Enable/Disable Skills'].sort());
  const samples = releaseBrief({ ...data, priorInterface: ['Experimental panels'] }).samples;
  assert.equal(samples.length, 5);
  assert.ok(samples.includes('Try voice mode (Beta)'));
  assert.deepEqual(releaseBrief({ ...data, identicalBuild: true }).samples, []);
  assert.deepEqual(releaseBrief({ ...data, current: [plugin], note: 'New target' }).samples, []);
});

test('single-bundle explicit gates and experiments appear beside UI wording and publisher notes', () => {
  const raw = extractSignalsFromAst('x.checkGate("enable_new_canvas");x.getExperiment("sidebar_preview");const a={title:"Add files to your chat"};', 'app.js');
  const highlights = selectHighlights(raw.map(f => ({ ...f, diffStatus: 'NEW' })), []);
  assert.deepEqual(highlights.map(f => f.category), ['feature_flag', 'experiment']);
  const brief = releaseBrief({ previous: [], priorInterface: [], interfaceText: raw.interfaceText, stringDiff: { added: [] },
    updates: { title: 'Publisher release notes', lines: ['New <chat> & settings'], kind: 'publisher' } });
  const msg = formatCompletionMessage({ componentName: 'Demo', newVersion: '1.2.3', highlights, brief, fileCount: 7 });
  for (const expected of ['New &lt;chat&gt; &amp; settings', 'enable new canvas', 'Experiment · sidebar preview',
    'Add files to your chat', '7 files attached']) assert.ok(msg.includes(expected), msg);
  assert.doesNotMatch(msg, /app.js|SHA|files changed/);
});

test('a changed rollout percentage is evidence even if the flag name is unchanged', () => {
  const experiment = pct => catalogFindings(JSON.stringify({
    experiments: [{ id: 'sidebar_preview', rolloutPercentage: pct }], features: { fake_flag: { rolloutPercentage: 999 } },
  }), 'features.json');
  const before = experiment(5);
  const after = experiment(25);
  assert.equal(before.length, 1);
  const diff = computeExactDiff(before, after, new Set());
  const highlights = selectHighlights([{ ...after[0], diffStatus: 'CHANGED' }], diff.changedFindings);
  assert.match(changeLine(highlights[0]), /bundled rollout 5% → 25%/);
  assert.equal(computeExactDiff(after, after, new Set()).changedFindings.length, 0);
});

test('late notes retry an unacknowledged attachment and stop after Telegram confirms it', async t => {
  const stateDir = temp(t);
  const id = 'antigravity-desktop';
  const version = '2.41.1';
  saveComponentState(stateDir, id, { version, releaseHistory: [
    { version, awaitingNotes: true, deliveredAt: new Date().toISOString() },
    { version: '2.41.0', deliveredAt: new Date().toISOString() },
  ] });
  let sent = 0;
  const options = { stateDir, reportsDir: stateDir, fetchNotes: async (product, v) => {
    assert.equal(product, id);
    assert.equal(v, version);
    return { title: 'Publisher release notes', lines: ['An exact version fix.'], source: 'https://antigravity.google/' };
  }, telegramClient: { getTopicId: () => 7, async sendDocument(file, caption, { topicId }) {
    assert.equal(topicId, 7);
    assert.match(caption, /2\.41\.1/);
    assert.match(fs.readFileSync(file, 'utf8'), /exact version fix/);
    return { ok: true, result: ++sent === 1 ? {} : { message_id: 17 } };
  } } };
  await checkLateNotes(options);
  assert.equal(loadComponentState(stateDir, id).releaseHistory[0].awaitingNotes, true);
  await checkLateNotes(options);
  await checkLateNotes(options);
  assert.equal(sent, 2);
  assert.equal(loadComponentState(stateDir, id).releaseHistory[0].notesMessageId, 17);
});

const zip = ['7z', '7za', '7zz'].find(cmd => spawnSync(cmd, ['i']).status === 0);
test('NSIS inner 7z opens the app, rejects a damaged payload and never reports just an uninstaller', { skip: !zip }, t => {
  const cwd = temp(t);
  const dir = path.join(cwd, '$PLUGINSDIR');
  fs.mkdirSync(dir);
  fs.mkdirSync(path.join(cwd, 'resources/app'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'resources/app/package.json'), '{"name":"demo"}');
  fs.writeFileSync(path.join(cwd, 'Uninstall Demo.exe'), 'placeholder');
  const pack = (...args) => execFileSync(zip, ['a', '-t7z', ...args], { cwd });
  pack('$PLUGINSDIR/app-64.7z', 'resources');
  for (const [name, good] of [['valid.exe', true], ['broken.exe', false]]) {
    if (!good) fs.writeFileSync(path.join(dir, 'app-64.7z'), 'corrupted');
    pack(name, 'Uninstall Demo.exe', '$PLUGINSDIR');
    const res = extractArtifact(fs.readFileSync(path.join(cwd, name)), 'exe', 'win32-x64', 'https://example.com/' + name, { streamFromDisk: true });
    try {
      assert.equal(res.status.coverageState, good ? 'COMPLETE' : 'PARTIAL', res.status.error);
      if (good) assert.deepEqual(res.files.map(f => f.path), ['resources/app/package.json']);
    } finally { res.cleanup(); }
  }
});

test('a tiny Windows Insiders baseline gets one silent refresh, with no repeated migration', async t => {
  const { detectChanges } = await import('../reverse-tracker/pipeline/detect.mjs');
  const stateDir = temp(t);
  const id = 'antigravity-insiders';
  const version = '1.0.20261215010056';
  const state = { version, deliveredVersion: version, scannedVersion: version, analyzedTarget: 'win32-x64', coverageState: 'COMPLETE',
    releaseHistory: [{ version, stringCount: 1913 }] };
  const detect = () => detectChanges(null, { stateDir, components: [id], migrateTargets: true,
    fetcher: async componentId => ({ componentId, version, artifacts: [] }) });
  saveComponentState(stateDir, id, state);
  const [refresh] = await detect();
  assert.ok(refresh.baselineOnly && refresh.skipAlert);
  saveComponentState(stateDir, id, { ...state, checkedInstaller: true });
  assert.ok(!(await detect()).some(change => change.baselineOnly));
});

test('Codex uses exact notes first and skips generated PR lists, with a source comparison for sparse tags', async t => {
  const { publicUpdates } = await import('../reverse-tracker/sources/public-updates.mjs');
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/compare/')) return Response.json({ status: 'ahead', commits: [{ commit: { message: 'Improve terminal navigation' } }] });
    const body = url.endsWith('0.177.0') ?
      '## New Features\n- Search installed ChatGPT plugins with /plugins. (#66558, #66567)\n## Changelog\n- Some other raw PR' :
      '## Changelog\nFull Changelog: https://github.com/openai/codex/compare/old...new';
    return Response.json({ tag_name: url.split('/').at(-1), body });
  });
  const release = await publicUpdates('codex-cli', '0.176.0', '0.177.0');
  assert.equal(release.kind, 'publisher');
  assert.deepEqual(release.lines, ['Search installed ChatGPT plugins with /plugins.']);
  const patch = await publicUpdates('codex-cli', '0.177.3', '0.177.4');
  assert.equal(patch.kind, 'commits');
  assert.deepEqual(patch.lines, ['Improve terminal navigation']);
});

test('Google Mac resource upgrades refresh an unchanged build silently once', async t => {
  const { detectChanges } = await import('../reverse-tracker/pipeline/detect.mjs');
  const stateDir = temp(t);
  const id = 'gemini-desktop';
  const version = 'build-20261213-232127';
  const releaseId = 'gemini-desktop-' + version;
  const state = { version, releaseId, deliveredVersion: version, scannedVersion: version,
    analyzedTarget: 'darwin-arm64', coverageState: 'COMPLETE' };
  const detect = () => detectChanges(null, { stateDir, components: [id], migrateTargets: true,
    fetcher: async componentId => ({ componentId, version, releaseId, artifacts: [] }) });
  saveComponentState(stateDir, id, state);
  const [refresh] = await detect();
  assert.ok(refresh.baselineOnly && refresh.skipAlert);
  saveComponentState(stateDir, id, { ...state, macResourcesRead: true });
  assert.ok(!(await detect()).some(change => change.baselineOnly));
});
