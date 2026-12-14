import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EXTENSIONS } from '../reverse-tracker/extensions/registry.mjs';
import { readExtension, validVersion } from '../reverse-tracker/extensions/crx.mjs';
import { checkVersion, runChecks, trackExtension } from '../reverse-tracker/extensions/monitor.mjs';
import { loadComponentState } from '../reverse-tracker/state/store.mjs';

process.env.DISABLE_STATE_CHECKPOINT = 'true';
const ext = EXTENSIONS['claude-chrome'];
const uint = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
function varint(n) {
  const bytes = [];
  while (n > 127) { bytes.push((n & 127) | 128); n >>>= 7; }
  return Buffer.from([...bytes, n]);
}
function field(tag, bytes) { return Buffer.concat([varint(tag * 8 + 2), varint(bytes.length), bytes]); }

function signedPackage(m, type = 'ec') {
  const { publicKey, privateKey } = generateKeyPairSync(type, { namedCurve: 'prime256v1', modulusLength: 2048 });
  const key = publicKey.export({ format: 'der', type: 'spki' });
  const id = createHash('sha256').update(key).digest().subarray(0, 16);
  const storeId = id.toString('hex').replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
  const data = field(1, id);
  const zip = execFileSync('python3', ['-c', [
    'import io,zipfile,sys',
    'b=io.BytesIO()',
    'with zipfile.ZipFile(b,"w",zipfile.ZIP_DEFLATED) as f:',
    ' f.writestr("manifest.json",sys.stdin.read())',
    ' f.writestr("help.txt", "Choose a new theme in application settings.")',
    'sys.stdout.buffer.write(b.getvalue())',
  ].join('\n')], { input: JSON.stringify(m) });
  const signature = sign('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), uint(data.length), data, zip]), privateKey);
  const header = Buffer.concat([field(type === 'ec' ? 3 : 2, Buffer.concat([field(1, key), field(2, signature)])), field(10000, data)]);
  return { storeId, bytes: Buffer.concat([Buffer.from('Cr24'), uint(3), uint(header.length), header, zip]) };
}

const manifest = { name: 'Test Extension', version: '1.1', manifest_version: 3, permissions: ['storage'] };
for (const type of ['ec', 'rsa']) test('CRX3 verifies ' + type + ' signatures, ID and payload', async () => {
  const { storeId, bytes } = signedPackage(manifest, type);
  const result = await readExtension(bytes, storeId);
  assert.deepEqual(result.manifest, manifest);
  assert.equal(result.files.length, 2);
  await assert.rejects(readExtension(bytes, ext.storeId), /ID/);
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(readExtension(bytes, storeId), /signature/);
});

test('invalid versions and unsigned packages are rejected', async () => {
  for (const s of ['01', '65536', '1.2.3.4.5', '0.0', 'beta', '1.0\n']) assert.equal(validVersion(s), false);
  await assert.rejects(readExtension(Buffer.alloc(30), ext.storeId), /CRX3/);
  const pkg = signedPackage({ ...manifest, version: 'beta' });
  await assert.rejects(readExtension(pkg.bytes, pkg.storeId), /manifest/);
});

test('check only the requested IDs, fall back to listing and isolate unavailability', async t => {
  assert.deepEqual(Object.keys(EXTENSIONS), ['chatgpt-search', 'claude-chrome', 'antigravity-browser']);
  let feed = '<app appid="' + ext.storeId + '"><updatecheck version="1.3"/></app>';
  let html = '<div>Version</div><div>1.2.3</div>';
  t.mock.method(globalThis, 'fetch', async url => new Response(url.startsWith('https://clients2.google.com/') ? feed : html));
  assert.equal(await checkVersion(ext), '1.3');
  feed = feed.replace('version="1.3"', 'status="noupdate"');
  assert.equal(await checkVersion(ext), '1.2.3');
  html = '<title>Chrome Web Store</title>';
  assert.equal(await checkVersion(ext), null);
});

test('Chrome baseline stays silent and stale, mismatched or duplicate versions do not advance delivery', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-tracker-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const docs = [], alerts = [], edits = [];
  let downloads = 0;
  let fail = true;
  const tg = {
    async sendMessage(msg) { alerts.push(msg); return { ok: true, result: { message_id: 15 } }; },
    async editMessageText(id, msg) { edits.push(msg); return { ok: true }; },
    async sendDocument(file) {
      const name = path.basename(file);
      if (fail && name === 'diff.txt') return { ok: false };
      docs.push(name);
      return { ok: true };
    },
  };
  const check = (version, actual = version) => trackExtension(ext, {
    stateDir: root, reportsDir: root, telegramClient: tg, checkVersion: async () => version,
    download: async () => {
      downloads++;
      const m = { ...manifest, version: actual, permissions: actual === '1.1' ? ['storage'] : ['storage', 'tabs'] };
      const pkg = signedPackage(m);
      return { ...await readExtension(pkg.bytes, pkg.storeId), bytes: Buffer.from(JSON.stringify(m)) };
    },
  });
  assert.match(await check('1.1'), /baseline/);
  assert.match(await check('1.1'), /unchanged/);
  assert.match(await check('1.0'), /older/);
  assert.equal(downloads, 1);
  assert.match(await check('1.2', '1.1'), /publishing/);
  assert.equal(alerts.length + docs.length, 0);
  await assert.rejects(check('1.2'), /Incomplete/);
  assert.equal(loadComponentState(root, ext.id).version, '1.1');
  fail = false;
  assert.match(await check('1.2'), /delivered/);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /Chrome/);
  assert.match(edits.at(-1), /Permission added · tabs/);
  assert.deepEqual(docs, ['changes.txt','leaks.txt','diff.txt','strings.txt','urls.txt','models-and-pricing.txt','scan-summary.txt']);
  const state = loadComponentState(root, ext.id);
  assert.equal(state.pendingDelivery, null);
  assert.match(state.releaseHistory[0].scanId, /^CH-/);
  assert.equal(state.version, '1.2');
});

test('one failed source retries without suppressing the following product', async () => {
  const calls = [];
  const count = await runChecks(Object.values(EXTENSIONS), async product => {
    calls.push(product.id);
    if (product === ext) throw new Error('timeout');
    return 'unchanged';
  }, async () => {});
  assert.equal(count, 1);
  assert.deepEqual(calls, ['chatgpt-search', 'claude-chrome', 'claude-chrome', 'antigravity-browser']);
});
