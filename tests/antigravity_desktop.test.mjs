import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchAntigravityDesktop } from '../reverse-tracker/sources/google.mjs';
import { COMPONENTS } from '../reverse-tracker/registry/components.mjs';
import { needsMac, rankedArtifacts } from '../reverse-tracker/pipeline/targets.mjs';
import { detectChanges } from '../reverse-tracker/pipeline/detect.mjs';
import { performScan } from '../reverse-tracker/pipeline/scan.mjs';
import { saveComponentState, loadComponentState } from '../reverse-tracker/state/store.mjs';
import { computeReleaseKey } from '../reverse-tracker/state/baseline.mjs';

const id = 'antigravity-desktop';
const app = COMPONENTS[id];
const releases = [
  { version: '2.9.9', execution_id: '100' },
  { version: '3.0.0-beta.1', execution_id: '105' },
  { version: '2.10.1', execution_id: '104' },
];

function mockFeed(t, available) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/releases')) return Response.json(releases);
    calls.push({ url, method: options.method });
    return new Response(null, { status: available(url) ? 200 : 404 });
  });
  return calls;
}

test('selects the newest stable execution, checking Mac and Windows without waiting for Linux', async t => {
  const calls = mockFeed(t, () => true);
  const candidate = await fetchAntigravityDesktop();
  assert.equal(candidate.releaseId, 'antigravity-desktop@2.10.1-104');
  assert.equal(calls.length, 4);
  assert.ok(calls.every(c => c.method === 'HEAD' && c.url.includes('/2.10.1-104/') && !c.url.includes('linux')));
  candidate.artifacts.unshift({ target: 'linux-x64', format: 'tgz', url: 'old.tar.gz' });
  assert.deepEqual(rankedArtifacts(candidate, app).map(a => a.target), app.primaryTargets);
  assert.ok(needsMac(candidate, app));
});

test('Windows can publish first without waiting for a DMG', async t => {
  mockFeed(t, url => url.endsWith('.exe'));
  const candidate = await fetchAntigravityDesktop();
  assert.equal(rankedArtifacts(candidate, app)[0].target, 'win32-x64');
  assert.equal(needsMac(candidate, app), false);
});

test('Mac-only publication can use the Intel DMG', async t => {
  mockFeed(t, url => url.includes('/darwin-x64/'));
  const candidate = await fetchAntigravityDesktop();
  assert.equal(rankedArtifacts(candidate, app)[0].target, 'darwin-x64');
  assert.ok(needsMac(candidate, app));
});

test('an unavailable release is retried without storing an older build as current', async t => {
  let ready = false;
  mockFeed(t, () => ready);
  await assert.rejects(fetchAntigravityDesktop(), /retry next tick/);
  ready = true;
  assert.equal((await fetchAntigravityDesktop()).version, '2.10.1');
});

test('Linux migration is silent, preserves prior delivery and stops after a successful Windows fallback', async t => {
  const calls = mockFeed(t, () => true);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-bootstrap-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const candidate = await fetchAntigravityDesktop();
  saveComponentState(stateDir, id, {
    ...candidate, coverageState: 'COMPLETE', analyzedTarget: 'linux-x64',
    scannedVersion: candidate.version, deliveredVersion: candidate.version, alertedVersion: candidate.version,
  });
  const detect = () => detectChanges(null, { stateDir, components: [id], onError: (_, err) => { throw err; } });
  const [job] = await detect();
  assert.equal(job.baselineOnly, true);
  const result = await performScan(id, {
    ...job, stateDir, reportsDir: path.join(stateDir, 'reports'), telegramClient: {},
    downloadArtifact: async a => {
      if (a.format === 'dmg') throw new Error('DMG unavailable');
      return { ...a, buffer: Buffer.from('fixture') };
    },
    extractArtifact: () => ({
      files: [{ path: 'settings.json', priority: 1, buffer: Buffer.from('{"features":{"sampleControl":true}}') }],
      status: { coverageState: 'COMPLETE' },
    }),
  });
  assert.equal(result.coverageState, 'COMPLETE');
  const saved = loadComponentState(stateDir, id);
  assert.equal(saved.analyzedTarget, 'win32-x64');
  assert.equal(saved.deliveredVersion, candidate.version);
  const count = calls.length;
  assert.deepEqual(await detect(), []);
  assert.equal(calls.length, count, 'unchanged releases only need the release feed');
  const replacement = { ...candidate, releaseId: id + '@2.10.1-110' };
  const replaced = () => detectChanges(null, { stateDir, components: [id], fetcher: async () => replacement });
  const [change] = await replaced();
  assert.equal(change.rebuild, true);
  assert.equal(change.skipAlert, true);
  saveComponentState(stateDir, id, { ...saved, releaseHistory: [{ releaseKey: computeReleaseKey(id, replacement) }] });
  assert.deepEqual(await replaced(), []);
});

test('a timed out feed recovers on a fresh request without another scan', async t => {
  const signals = [];
  const delays = [];
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    assert.ok(url.endsWith('/releases'), 'no installer checks for an unchanged build');
    signals.push(signal);
    if (signals.length === 1) throw new DOMException('timed out', 'TimeoutError');
    return Response.json(releases);
  });
  const baseline = {
    releaseId: id + '@2.10.1-104', analyzedTarget: 'darwin-arm64',
    availableTargets: ['darwin-arm64'], coverageState: 'COMPLETE',
  };
  const candidate = await fetchAntigravityDesktop({ baseline, wait: ms => delays.push(ms) });
  assert.equal(candidate.releaseId, baseline.releaseId);
  assert.equal(signals.length, 2);
  assert.notEqual(signals[0], signals[1]);
  assert.deepEqual(delays, [500]);
});

test('transient HTTP and truncated JSON responses recover and honor Retry-After', async t => {
  const delays = [];
  const responses = [
    new Response(null, { status: 429, headers: { 'Retry-After': '2' } }),
    new Response('[{'),
    Response.json(releases),
  ];
  t.mock.method(globalThis, 'fetch', async url =>
    url.endsWith('/releases') ? responses.shift() : new Response(null, { status: 200 }));
  const candidate = await fetchAntigravityDesktop({ wait: ms => delays.push(ms) });
  assert.equal(candidate.version, '2.10.1');
  assert.deepEqual(delays, [2000, 1000]);
});

test('exhausted feed retries surface diagnostics and leave the saved baseline untouched', async t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-feed-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  saveComponentState(stateDir, id, {
    version: '2.10.1', scannedVersion: '2.10.1', coverageState: 'COMPLETE',
  });
  const saved = loadComponentState(stateDir, id);
  const errors = [];
  const delays = [];
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempts++;
    if (attempts === 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    return new Response('sensitive content', { status: 503 });
  });
  const jobs = await detectChanges(null, {
    stateDir, components: [id],
    fetcher: (_, options) => fetchAntigravityDesktop({ ...options, wait: ms => delays.push(ms) }),
    onError: (_, error) => errors.push(error),
  });
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [500, 1000]);
  assert.deepEqual(jobs, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0].actionSummary, /network error → HTTP 503 → HTTP 503/);
  assert.doesNotMatch(errors[0].actionSummary, /sensitive content/);
  assert.deepEqual(loadComponentState(stateDir, id), saved);
});

test('permanent errors and long server delays do not cause repeated feed requests', async t => {
  for (const status of [403, 429]) {
    const request = t.mock.method(globalThis, 'fetch', async () =>
      new Response(null, { status, headers: { 'Retry-After': '60' } }));
    await assert.rejects(fetchAntigravityDesktop({ wait: () => assert.fail('unexpected wait') }),
      err => err.actionSummary.includes('HTTP ' + status));
    assert.equal(request.mock.callCount(), 1);
    request.mock.restore();
  }
});
