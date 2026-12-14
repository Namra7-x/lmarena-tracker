import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { fetchCodexCli } from '../reverse-tracker/sources/openai.mjs';
import { publicUpdates } from '../reverse-tracker/sources/public-updates.mjs';
import { detectChanges } from '../reverse-tracker/pipeline/detect.mjs';
import { supplementReports } from '../reverse-tracker/pipeline/supplement.mjs';
import { releaseBrief } from '../reverse-tracker/reports/brief.mjs';
import { formatCompletionMessage } from '../reverse-tracker/telegram/formatter.mjs';

const version = '0.178.0-alpha.6';
const target = 'darwin-arm64';
const name = 'codex-npm-' + target + '-' + version + '.tgz';
const asset = { name, state: 'uploaded', digest: 'sha256:' + 'a'.repeat(64),
  browser_download_url: 'https://github.com/openai/codex/releases/download/rust-v' + version + '/' + name };
const mockFeed = (t, assets, age = 0) => t.mock.method(globalThis, 'fetch', async (url, options) => {
  if (url.startsWith('https://api.github.com/')) {
    assert.equal(options.redirect, 'error');
    return Response.json([{ tag_name: 'rust-v' + version, assets }]);
  }
  assert.equal(options.headers.Authorization, undefined);
  return Response.json({ 'dist-tags': { alpha: version }, time: { [version]: new Date(Date.now() - age).toISOString() } });
});

test('Codex accepts only a matching publisher tarball before native npm propagation', async t => {
  mockFeed(t, [{ ...asset, digest: null }, { ...asset, browser_download_url: 'https://example.com' }, asset]);
  const result = await fetchCodexCli();
  assert.equal(result.artifacts.length, 1);
  assert.equal(result.artifacts[0].checksum, asset.digest);
  assert.equal(result.artifacts[0].target, target);
  await assert.rejects(fetchCodexCli({ baseline: { version: '0.179.0' } }), /behind/);
});

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-brief-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('staggered upload leaves state untouched and queues no empty scan', async t => {
  mockFeed(t, [{ ...asset, digest: 'sha256:bad' }]);
  const stateDir = temp(t);
  const changes = await detectChanges(null, { stateDir, components: ['codex-cli'], fetcher: () => fetchCodexCli(),
    onError: (_, err) => assert.fail(err.message) });
  assert.deepEqual(changes, []);
  assert.deepEqual(fs.readdirSync(stateDir), []);
});

test('unpublished native packages eventually fail visibly', async t => {
  mockFeed(t, [], 31 * 60000);
  await assert.rejects(fetchCodexCli(), /No matching native/);
});

test('only one legacy target refresh runs at a time and it stays silent', async t => {
  const stateDir = temp(t);
  const components = ['codex-cli', 'claude-code'];
  for (const id of components) fs.writeFileSync(path.join(stateDir, id + '.json'), JSON.stringify({
    schemaVersion: 2, version, scannedVersion: version, coverageState: 'COMPLETE',
  }));
  const changes = await detectChanges(null, { stateDir, components, migrateTargets: true,
    fetcher: async componentId => ({ componentId, version, artifacts: [] }) });
  assert.equal(changes.length, 1);
  assert.ok(changes[0].baselineOnly && changes[0].skipAlert);
});

test('tag comparison is escaped and never presented as a verified binary feature', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'diverged', commits: [
    { commit: { message: 'Show <preview> & settings\nOther text' } },
  ] }));
  const updates = await publicUpdates('codex-cli', '0.178.0-alpha.5', version);
  assert.equal(await publicUpdates('claude-code', '1.0.0', '1.0.1'), null);
  const note = 'Previous platform unknown';
  const brief = releaseBrief({ current: [], previous: [], inventory: [], note, updates });
  const msg = formatCompletionMessage({ componentName: 'Codex', newVersion: version, coverage: { comparisonNote: note }, brief });
  assert.match(msg, /source commits.*\n• Show &lt;preview&gt; &amp; settings/);
  assert.doesNotMatch(msg, /Other text|Changes in the build/);
});

const sample = 'Turns a topic into a short captioned video with music.';
test('sampled wording preserves the evidence path and excludes machine fragments', () => {
  const brief = releaseBrief({ current: [sample], inventory: [], previous: [], stringDiff: {
    added: [sample, 'Some brokenText from more than five other applications.'], counts: { added: 2, removed: 0 } },
    metadata: new Map([[sample, { filePaths: new Set(['app.js']) }]]) });
  assert.deepEqual(brief.samples, [sample]);
  assert.match(brief.text, /music\.\n  app.js/);
});

test('supplement checks both archives and records only one accepted correction', async t => {
  const stateDir = temp(t);
  const git = (...args) => execFileSync('git', args, { cwd: stateDir }).toString().trim();
  git('init', '-q');
  git('remote', 'add', 'origin', stateDir);
  const scanId = 'CX-20261214-001';
  const previous = { scanId: 'CX-20261212-002', version: '0.178.0-alpha.5' };
  const master = path.join(stateDir, 'codex-cli_master.json.gz');
  fs.writeFileSync(master, gzipSync(JSON.stringify({ releaseHistory: [previous], lastVersionStrings: ['old'] })));
  git('add', '.');
  git('-c', 'user.email=test@example.org', '-c', 'user.name=test', 'commit', '-qm', 'previous');
  const release = { scanId, version, target, stringCount: 2, deliveredAt: 'now', comparisonNote: 'Unknown target' };
  const deliveryLedger = [{ scanId, version, status: 'DELIVERED', coverageState: 'COMPLETE', deliveredFiles: ['leaks.txt'] }];
  const compact = path.join(stateDir, 'codex-cli.json');
  fs.writeFileSync(compact, JSON.stringify({ releaseHistory: [release, previous], deliveryLedger }));
  fs.writeFileSync(master, gzipSync(JSON.stringify({ releaseHistory: [release], lastVersionStrings: ['old', sample], inventory: [] })));
  let sent = 0;
  const args = { stateDir, reportsDir: stateDir, request: git('rev-parse', 'HEAD') + ' ' + scanId,
    prepareHistory() {}, fetchUpdates: async () => null, telegramClient: {
      getTopicId() { return 1; }, async sendDocument(file, caption) {
        sent++;
        assert.match(caption, /Text absent from the previous scan/);
        assert.match(fs.readFileSync(file, 'utf8'), /captioned video/);
        return { ok: true, result: { message_id: 12 } };
      },
    } };
  await supplementReports(args);
  await supplementReports(args);
  assert.equal(sent, 1);
  assert.equal(JSON.parse(fs.readFileSync(compact)).deliveryLedger[0].supplementMessageId, 12);
});

test('OpenCode uses the stable v2 CLI archive and omits desktop release notes', async t => {
  const { fetchOpenCodeCli } = await import('../reverse-tracker/sources/other.mjs');
  const name = 'opencode-windows-x64.zip';
  const release = {
    tag_name: 'v2.10.0',
    assets: [{ ...asset, name, browser_download_url: 'https://github.com/anomalyco/opencode/releases/download/v2.10.0/' + name }],
    body: '### Highlights\n- Improved desktop layout.\n### Core\n#### Bug fixes\n- Fixed session caching.\n### Desktop\n- Window resizing is faster.',
  };
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('registry.npmjs.org')) return Response.json({ 'dist-tags': { latest: '2.9.0' } });
    return Response.json(url.endsWith('/v2.10.0') ? release : [{ tag_name: 'cli-rs-v3.1.0' }, release]);
  });
  const result = await fetchOpenCodeCli();
  assert.equal(result.version, '2.10.0');
  assert.equal(result.artifacts[0].target, 'win32-x64');
  assert.equal(result.artifacts[0].format, 'zip');
  const notes = await publicUpdates('opencode-cli', '2.9.0', result.version);
  assert.deepEqual(notes.lines, ['Fixed session caching.']);
});
