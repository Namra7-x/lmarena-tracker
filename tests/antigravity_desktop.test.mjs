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
