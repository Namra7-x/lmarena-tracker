import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { COMPONENTS, NATIVE_TARGETS } from '../reverse-tracker/registry/components.mjs';
import { FETCHERS } from '../reverse-tracker/sources/index.mjs';
import { rankedArtifacts } from '../reverse-tracker/pipeline/targets.mjs';
import { stageMacBundle, getFilePriority } from '../reverse-tracker/extraction/dispatcher.mjs';
import { fetchAllowed } from '../reverse-tracker/registry/allowlist.mjs';
import { nativePackage } from '../reverse-tracker/sources/native-npm.mjs';
import { auditSource } from '../reverse-tracker/sources/audit.mjs';

test('every product selects only native Mac or Windows builds for the chosen release', () => {
  assert.deepEqual(Object.keys(COMPONENTS).sort(), Object.keys(FETCHERS).sort());
  for (const comp of Object.values(COMPONENTS)) {
    const targets = ['linux-x64', 'all', 'linux-arm64', 'darwin-universal', ...NATIVE_TARGETS];
    const artifacts = targets.map(target => ({ target, url: 'https://example.com/' + target }));
    artifacts.unshift({ target: comp.primaryTargets[0], url: 'stale', manifestVersion: '0.1' });
    const ranked = rankedArtifacts({ version: '1.0', artifacts }, comp);
    assert.deepEqual(ranked.map(a => a.target), comp.primaryTargets, comp.name);
    assert.ok(ranked.every(a => /^(darwin|win32)-/.test(a.target)));
  }
});

test('a Windows-first rollout wins even when all remaining builds are older', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    const query = new URL(url).searchParams;
    const platform = query.get('platform') || query.get('build');
    const version = platform === 'win32-x64' ? '1.10.0' : '1.9.9';
    if (query.has('build')) return Response.redirect('https://windsurf-stable.codeiumdata.com/Devin-' + version + '.exe');
    return Response.json({ version, downloadUrl: 'https://downloads.cursor.com/agent-' + version + '.exe' });
  });
  for (const id of ['cursor-desktop', 'devin-desktop']) {
    const release = await FETCHERS[id]();
    assert.equal(release.version, '1.10.0');
    assert.deepEqual(release.artifacts.map(a => a.target), ['win32-x64']);
  }
  assert.ok(calls.every(url => !url.includes('linux')));
});

test('Gemini never substitutes Mac data for a later Windows build', async t => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const windows = url.includes('windows');
    if (opts.method !== 'HEAD') return Response.redirect('https://dl.google.com/' + (windows ? 'windows.exe' : 'mac.dmg'));
    return new Response(null, { headers: { 'last-modified': windows ? '2026-12-14T12:00:00Z' : '2026-12-13T12:00:00Z' } });
  });
  const release = await FETCHERS['gemini-desktop']();
  assert.equal(release.version, 'build-20261214-120000');
  assert.deepEqual(release.artifacts.map(a => a.target), ['win32-x64']);
});

test('Cursor CLI can use one installer script when the other times out', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('win32')) throw new Error('timeout');
    return new Response('https://downloads.cursor.com/lab/2026.12.14-aaa1234/darwin/arm64/');
  });
  const result = await FETCHERS['cursor-cli']();
  assert.equal(result.version, '2026.12.14-aaa1234');
  assert.ok(result.artifacts.every(a => !a.url.includes('linux')));
});

test('npm platform releases require package identity, version, compatible CPU and digest', async t => {
  const name = '@opencode/cli-windows-x64';
  const entry = { name, version: '2.5.1', os: ['win32'], cpu: ['x64'], dist: {
    tarball: 'https://registry.npmjs.org/@opencode/cli-windows-x64/-/cli-windows-x64-2.5.1.tgz',
    integrity: 'sha512-test',
  } };
  const resolve = patch => nativePackage(name, '2.5.1', 'win32-x64', { ...entry, ...patch });
  assert.equal(resolve({}).nativePackage, name);
  for (const patch of [{ version: '2.5.0' }, { cpu: ['arm64'] }, { os: ['linux'] }, { name: 'other' },
    { dist: { tarball: entry.dist.tarball } }, { dist: { ...entry.dist, tarball: 'https://example.com/file.tgz' } }]) {
    assert.equal(resolve(patch), null);
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    'dist-tags': { latest: '2.5.1' }, versions: { '2.5.1': { dist: { tarball: 'launcher.tgz' }, optionalDependencies: {} } },
  }));
  await assert.rejects(FETCHERS['opencode-cli'](), /No matching native/);
  await assert.rejects(FETCHERS['codex-cli'](), /No matching native/);
});

test('unknown hosts cannot receive a redirected publisher request', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://untrusted.example/'));
  await assert.rejects(fetchAllowed('https://registry.npmjs.org/droid'), /allowlist/);
  assert.equal(mock.mock.callCount(), 1);
});

test('Mac staging includes deeply nested application resources and ignores symlinks', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-staging-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const mount = path.join(root, 'mounted');
  const out = path.join(root, 'stage');
  const dir = 'Editor.app/Contents/Resources/app/extensions/example/dist/server/nested';
  fs.mkdirSync(path.join(mount, dir), { recursive: true });
  fs.writeFileSync(path.join(mount, dir, 'settings.json'), '{"enabled":false}');
  fs.symlinkSync(root, path.join(mount, 'external'));
  const staged = stageMacBundle(mount, out, { streamFromDisk: true });
  assert.equal(staged.truncated, false);
  assert.deepEqual(staged.files.map(f => f.path), [dir + '/settings.json']);
  assert.equal(fs.readFileSync(staged.files[0].fullPath, 'utf8'), '{"enabled":false}');
});

test('audit reports unavailable installers without downloading any app', async t => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.method, 'HEAD');
    return new Response(null, { status: 503 });
  });
  await assert.rejects(auditSource('codex-desktop'), /HTTP 503/);
});

test('the declared platform must agree with executable headers, including universal Mac slices', async () => {
  const { matchesNativeExecutable: matches } = await import('../reverse-tracker/extraction/archive.mjs');
  const arm = Buffer.alloc(128);
  arm.writeUInt32LE(0xfeedfacf);
  arm.writeUInt32LE(0x0100000c, 4);
  arm.writeUInt32LE(2, 12);
  assert.equal(matches(arm, 'darwin-arm64'), true);
  assert.equal(matches(arm, 'darwin-x64'), false);
  const universal = Buffer.alloc(256);
  universal.writeUInt32BE(0xcafebabe);
  universal.writeUInt32BE(1, 4);
  universal.writeUInt32BE(0x0100000c, 8);
  universal.writeUInt32BE(128, 16);
  arm.copy(universal, 128);
  assert.equal(matches(universal, 'darwin-arm64'), true);
  universal.writeUInt32BE(0xffffffff, 16);
  assert.equal(matches(universal, 'darwin-arm64'), false);

  const exe = Buffer.alloc(512);
  exe.write('MZ');
  assert.equal(matches(exe, 'win32-x64'), false);
  exe.writeUInt32LE(128, 60);
  exe.write('PE', 128);
  exe.writeUInt16LE(0x8664, 132);
  exe.writeUInt16LE(2, 150);
  assert.equal(matches(exe, 'win32-x64'), true);
  assert.equal(matches(exe, 'win32-arm64'), false);
  exe.writeUInt16LE(0x2002, 150);
  assert.equal(matches(exe, 'win32-x64'), false, 'a DLL is not the application');
});

test('Mac staging keeps native helpers and English UI catalogs inside Resources', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-resources-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const mount = path.join(root, 'mounted');
  const files = ['bin/language_server', 'en.lproj/App.strings', 'fr.lproj/App.strings'];
  for (const file of files) {
    const dst = path.join(mount, 'Demo.app/Contents/Resources', file);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, 'test payload');
  }
  const staged = stageMacBundle(mount, path.join(root, 'stage'), { streamFromDisk: true });
  assert.equal(staged.files.length, 2);
  assert.equal(getFilePriority(staged.files.find(f => f.path.endsWith('/language_server')).path), 2);
  assert.ok(staged.files.some(f => f.path.endsWith('en.lproj/App.strings')));
});
