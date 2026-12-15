import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchGeminiDesktop } from '../reverse-tracker/sources/google.mjs';
import { resolveGeminiWindows, windowsPackage } from '../reverse-tracker/sources/gemini-windows.mjs';
import { retireGeminiUpdater } from '../reverse-tracker/pipeline/gemini-recovery.mjs';
import { saveComponentState, loadComponentState } from '../reverse-tracker/state/store.mjs';

const appid = '{533DD80C-942A-4464-B6A9-2E59428D784E}';
const tag = encodeURIComponent('appguid=' + appid + '&appname=Gemini&needsadmin=false&ap=prod');
const setup = 'https://dl.google.com/tag/s/' + tag + '/update2/installers/gemini/GeminiSetup.exe';
const base = 'https://dl.google.com/release2/Google%20DeepMind/build_1.27.4/';
const pkg = { name: 'GeminiSetup-1.27.4_uncompressed.exe', size: 415357632, hash_sha256: 'a'.repeat(64) };
function manifest(item = pkg, codebase = base) {
  return { response: { app: [{ appid, status: 'ok', updatecheck: {
    status: 'ok', urls: { url: [{ codebase: 'http://dl.google.com/' }, { codebase }] },
    manifest: { version: '1.27.4', packages: { package: [item] } },
  } }] } };
}

test('Gemini compares real package dates, never the newer Google Update timestamp', async t => {
  let winDate = '2026-12-11T17:01:15Z';
  const heads = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (opts.method === 'POST') {
      assert.equal(url, 'https://update.googleapis.com/service/update2/json');
      assert.equal(opts.redirect, 'error');
      assert.equal(JSON.parse(opts.body).request.app[0].appid, appid);
      return new Response(")]}'\n" + JSON.stringify(manifest()));
    }
    if (opts.method !== 'HEAD') return Response.redirect(url.includes('windows') ? setup : 'https://dl.google.com/mac.dmg');
    heads.push(url);
    assert.equal(opts.headers['Accept-Encoding'], url.endsWith('.dmg') ? undefined : 'identity');
    return new Response(null, { headers: url.endsWith('.dmg') ? {
      'last-modified': '2026-12-13T23:21:27Z', 'content-length': '218957386', 'x-identity-content-length': '219051486',
    } :
      { 'last-modified': winDate, 'content-length': '181136868', 'x-identity-content-length': String(pkg.size) } });
  });
  const mac = await fetchGeminiDesktop();
  assert.equal(mac.version, 'build-20261213-232127');
  assert.equal(mac.artifacts[0].target, 'darwin-arm64');
  assert.equal(mac.artifacts[0].checksum, 'build:2026-12-13T23:21:27Z:218957386');
  assert.ok(heads.includes(base + pkg.name));
  assert.ok(!heads.includes(setup));
  winDate = '2026-12-16T01:02:03Z';
  const win = await fetchGeminiDesktop();
  assert.equal(win.version, 'build-20261216-010203');
  assert.equal(win.artifacts[0].target, 'win32-x64');
  assert.equal(win.artifacts[0].productVersion, '1.27.4');
  assert.equal(win.artifacts[0].checksum, 'sha256:' + pkg.hash_sha256);
  assert.equal(win.artifacts[0].url, base + pkg.name);
});

test('Gemini rejects unrelated apps, missing digests and non-publisher download paths', async () => {
  for (const codebase of ['https://example.org/release2/a/', 'https://dl.google.com/release2/../']) {
    assert.throws(() => windowsPackage(manifest(pkg, codebase)));
  }
  for (const bad of [{ hash_sha256: '' }, { size: -1 }, { name: 'GeminiSetup.exe' }, { name: '../other.exe' }]) {
    assert.throws(() => windowsPackage(manifest({ ...pkg, ...bad })));
  }
  const data = manifest();
  data.response.app[0].appid = 'another-product';
  assert.throws(() => windowsPackage(data));
  await assert.rejects(resolveGeminiWindows(setup.replace('533DD80C', '00000000')));
  await assert.rejects(resolveGeminiWindows('https://dl.google.com/GeminiSetup.exe'));
});

test('a Windows manifest timeout leaves Mac discovery available and never falls back to the updater', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'POST') throw new Error('Timeout');
    if (options.method !== 'HEAD') return Response.redirect(url.includes('windows') ? setup : 'https://dl.google.com/mac.dmg');
    return new Response(null, { headers: { 'last-modified': '2026-12-13T23:21:27Z' } });
  });
  const result = await fetchGeminiDesktop();
  assert.deepEqual(result.artifacts.map(a => a.target), ['darwin-arm64']);
});

test('only the verified updater retry is corrected in place, preserving real deliveries and history', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-repair-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let edits = 0;
  const client = { async editMessageText(id, text) {
    assert.equal(id, 100);
    assert.match(text, /Correction/);
    edits++;
    return { ok: true };
  } };
  const id = 'gemini-desktop', version = 'build-20261213-232127';
  const prior = { version, scanId: 'previous', deliveredAt: 'before' };
  const state = { version, scannedVersion: version, deliveredVersion: version, lastSuccessfulScan: 'before',
    releaseHistory: [prior], coverageState: 'PARTIAL', deliveryLedger: [{ scanId: 'previous' }] };
  const pending = { version: 'build-20261215-094218', scanId: 'bad', target: 'win32-x64', alertMessageId: 100,
    status: 'PARTIAL', deliveredFiles: [], artifactSha256: 'dd7aa19d4ef7f5d12ebf764fa9f2bb05079bf14adac57d0160151b50138565c3' };
  for (const change of [{ artifactSha256: 'different' }, { deliveredFiles: ['changes.txt'] }, { target: 'darwin-arm64' }]) {
    saveComponentState(dir, id, { ...state, pendingDelivery: { ...pending, ...change } });
    assert.equal(await retireGeminiUpdater(dir, client), false);
  }
  saveComponentState(dir, id, { ...state, pendingDelivery: pending });
  assert.equal(await retireGeminiUpdater(dir, client), true);
  assert.equal(await retireGeminiUpdater(dir, client), false);
  const repaired = loadComponentState(dir, id);
  assert.deepEqual(repaired.releaseHistory, [prior]);
  assert.equal(repaired.pendingDelivery, null);
  assert.equal(repaired.version, version);
  assert.equal(repaired.deliveryLedger[0].status, 'UPDATER_ONLY');
  assert.equal(repaired.deliveryLedger[1].scanId, 'previous');
  assert.equal(edits, 1);
});

test('the first Gemini inventory shows translated product labels ahead of Chromium profiler switches', async () => {
  const { releaseBrief } = await import('../reverse-tracker/reports/brief.mjs');
  const brief = releaseBrief({ previous: [], note: 'Initial inventory', preferLabels: true,
    current: ['Enable experimental annotate support for perf profiler.'],
    interfaceText: new Set(['Choose a folder on this drive instead of the whole drive.']) });
  assert.deepEqual(brief.samples, ['Choose a folder on this drive instead of the whole drive.']);
});
