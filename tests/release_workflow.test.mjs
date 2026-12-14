import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchTick } from '../reverse-tracker/worker/worker.mjs';
import { computeExactDiff } from '../reverse-tracker/diff/engine.mjs';
import { compareVersions } from '../reverse-tracker/fingerprint/classifier.mjs';
import { rankedArtifacts, needsMac } from '../reverse-tracker/pipeline/targets.mjs';
import { COMPONENTS } from '../reverse-tracker/registry/components.mjs';
import { downloadArtifact } from '../reverse-tracker/acquisition/downloader.mjs';

test('each Worker tick sends one unfiltered GitHub dispatch even after a failed tick', async () => {
  const env = { GITHUB_TOKEN: 'fixture' };
  let count = 0;
  function fake(url, options) {
    assert.ok(url.endsWith('/dispatches'));
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { event_type: 'reverse_tracker' });
    return { status: ++count === 1 ? 503 : 204 };
  }
  await assert.rejects(dispatchTick(env, fake), /503/);
  await dispatchTick(env, fake);
  assert.equal(count, 2);
  await assert.rejects(dispatchTick({}, fake), /Missing/);
});

test('Cursor prefers native Mac extraction and retains Windows as a fallback', () => {
  const artifacts = [
    { url: 'a.AppImage', format: 'appimage', target: 'linux-x64' },
    { url: 'b.exe', format: 'exe', target: 'win32-x64' },
    { url: 'c.dmg', format: 'dmg', target: 'darwin-arm64' },
  ];
  const cursor = COMPONENTS['cursor-desktop'];
  assert.equal(rankedArtifacts({ artifacts }, cursor)[0].target, 'darwin-arm64');
  assert.equal(needsMac({ artifacts }, cursor), true);
  assert.equal(rankedArtifacts({ artifacts: artifacts.slice(0, 2) }, cursor)[0].target, 'win32-x64');
  assert.equal(needsMac({ artifacts: [{ ...artifacts[2], target: 'darwin-universal' }] }, COMPONENTS['codex-desktop']), true);
});

test('stable release and numbered previews reject prerelease rollbacks', () => {
  assert.equal(compareVersions('1.0.0-alpha.10', '1.0.0-alpha.9'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0-alpha.10'), 1);
});

test('a changed rate for an existing model is a modification', () => {
  const row = inputPrice => ({ category: 'pricing', model: 'Example', inputPrice, value: 'Example | input $' + inputPrice });
  const diff = computeExactDiff([row(2)], [row(3)]);
  assert.equal(diff.newFindings.length + diff.removedFindings.length, 0);
  assert.equal(diff.changedFindings[0].previousValue, row(2).value);
});

test('reject bad checksums, missing sidecars and HTML, never call build metadata a digest', async t => {
  const url = 'https://registry.npmjs.org/test';
  const get = options => downloadArtifact({ url, ...options }, { maxRetries: 1 });
  t.mock.method(globalThis, 'fetch', async target => target.endsWith('.sha256')
    ? new Response(null, { status: 404 }) : new Response('test'));
  await assert.rejects(get({ checksumUrl: url + '.sha256' }), /Checksum HTTP/);
  await assert.rejects(get({ checksum: '0'.repeat(64) }), /mismatch/);
  assert.equal((await get({ checksum: 'commit:abc' })).verified, false);
  globalThis.fetch.mock.mockImplementation(async () => new Response('oops', { headers: { 'content-type': 'text/html' } }));
  await assert.rejects(get({}), /web page/);
});

test('file comparison distinguishes content changes from renames and platform switches', async () => {
  const { compareFiles } = await import('../reverse-tracker/diff/files.mjs');
  const file = (path, sha256, target = 'linux-x64') => ({ path, sha256, target });
  const old = [file('app-123.js', 'abc'), file('config.json', '1'), file('obsolete.js', 'old')];
  const latest = [file('app-987.js', 'abc'), file('config.json', '2'), file('panel.js', 'new')];
  assert.deepEqual(compareFiles(old, latest), {
    movedOrCopied: ['app-987.js'], changed: ['config.json'], removed: ['obsolete.js'], added: ['panel.js'],
  });
  assert.equal(compareFiles(old, [file('app.js', 'abc', 'win32-x64')]), null);
});

test('a JSON feature default change is distinct from a runtime rollout', async () => {
  const { catalogFindings } = await import('../reverse-tracker/extraction/catalog.mjs');
  const read = value => catalogFindings(JSON.stringify({ features: { notebookPainter: value, unused: 'hello' } }), 'config.json');
  const diff = computeExactDiff(read(false), read(true));
  assert.equal(diff.changedFindings.length, 1);
  assert.equal(diff.changedFindings[0].activationStatus, 'CONFIGURED');
  assert.deepEqual(diff.changedFindings[0].changeReasons, ['bundled default: false -> true']);
});

test('Claude Desktop chooses the manifest entry for the stated version', async t => {
  const { fetchClaudeDesktop } = await import('../reverse-tracker/sources/anthropic.mjs');
  const entry = version => ({ version, updateTo: { version, url: 'https://downloads.claude.ai/' + version + '.zip' } });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    currentRelease: '4.0.0', releases: [entry('3.0.0'), entry('4.0.0')],
  }));
  const release = await fetchClaudeDesktop();
  assert.ok(release.artifacts[0].url.endsWith('/4.0.0.zip'));
});

test('unconfirmed fragments in long native strings stay out of alerts', async () => {
  const { scoreFinding } = await import('../reverse-tracker/finder/scorer.mjs');
  const context = { isNewInDiff: true, isFirstEverSeen: true };
  const f = { category: 'feature_flag', value: 'enable_example_feature', binaryFragment: true };
  assert.ok(scoreFinding(f, context).score < 35);
  assert.ok(scoreFinding({ ...f, independentFiles: 2 }, context).score >= 35);
});
