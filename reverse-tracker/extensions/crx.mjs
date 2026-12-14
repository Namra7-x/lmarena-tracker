import { createHash, createVerify } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// CRX3 headers contain length-delimited protobuf fields. Reject malformed
// envelopes before touching the ZIP or using any publisher-supplied text.
function fields(bytes) {
  let pos = 0;
  function uint() {
    let value = 0;
    for (let shift = 0; shift <= 28 && pos < bytes.length; shift += 7) {
      const b = bytes[pos++];
      value += (b & 127) * 2 ** shift;
      if (!(b & 128)) return value;
    }
    throw new Error('Invalid CRX length');
  }
  const result = [];
  while (pos < bytes.length) {
    const tag = uint();
    check(tag % 8 === 2 && result.length < 64, 'Unsupported CRX field');
    const size = uint();
    check(pos + size <= bytes.length, 'Truncated CRX field');
    result.push([Math.floor(tag / 8), bytes.subarray(pos, pos + size)]);
    pos += size;
  }
  return result;
}

function one(entries, number) {
  const matches = entries.filter(([tag]) => tag === number);
  check(matches.length === 1, 'Missing or repeated CRX field');
  return matches[0][1];
}

export function verifyCrx(bytes, storeId) {
  check(bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'Cr24' && bytes.readUInt32LE(4) === 3,
    'Expected a signed CRX3 extension');
  const start = 12 + bytes.readUInt32LE(8);
  check(start < bytes.length && start <= 1024 ** 2, 'Invalid CRX header size');
  const header = fields(bytes.subarray(12, start));
  const signed = one(header, 10000);
  const id = one(fields(signed), 1);
  const actual = id.toString('hex').replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
  check(id.length === 16 && actual === storeId, 'Unexpected Chrome extension ID');
  const length = Buffer.alloc(4);
  length.writeUInt32LE(signed.length);
  const zip = bytes.subarray(start);
  for (const [type, proof] of header) {
    if (type !== 2 && type !== 3) continue;
    const pair = fields(proof);
    const key = one(pair, 1);
    if (!createHash('sha256').update(key).digest().subarray(0, 16).equals(id)) continue;
    const verifier = createVerify('sha256');
    verifier.update('CRX3 SignedData\0');
    verifier.update(length);
    verifier.update(signed);
    verifier.update(zip);
    if (verifier.verify({ key, type: 'spki', format: 'der' }, one(pair, 2))) return zip;
  }
  throw new Error('CRX developer signature verification failed');
}

export const validVersion = v => typeof v === 'string' && /^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(v) &&
  v.split('.').every(n => Number(n) < 65536 && String(Number(n)) === n) && /[1-9]/.test(v);

// Read in memory only. Never install, run or unpack extension code to disk.
export async function readExtension(bytes, storeId) {
  const zip = await fromBufferPromise(verifyCrx(bytes, storeId), { strictFileNames: true });
  const files = [];
  const names = new Set();
  let expanded = 0;
  try {
    check(zip.entryCount <= 20000, 'Extension file limit exceeded');
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (name.endsWith('/')) continue;
      check(!names.has(name) && !/[\x00-\x1f]/.test(name), 'Invalid or duplicate extension path');
      names.add(name);
      expanded += entry.uncompressedSize;
      check(expanded <= 256 * 1024 ** 2 && entry.uncompressedSize <= 64 * 1024 ** 2, 'Extension expansion limit exceeded');
      const data = await buffer(await zip.openReadStreamPromise(entry));
      check(crc32(data) === entry.crc32 && data.length === entry.uncompressedSize, 'Corrupt extension file');
      files.push({ path: name, buffer: data });
    }
  } finally {
    zip.close();
  }
  const root = files.find(f => f.path === 'manifest.json');
  check(root && root.buffer.length <= 1024 ** 2, 'Missing or oversized Chrome manifest');
  const manifest = JSON.parse(root.buffer.toString().replace(/^\uFEFF/, ''));
  check([2, 3].includes(manifest.manifest_version) && validVersion(manifest.version) &&
    typeof manifest.name === 'string' && manifest.name.trim(), 'Invalid Chrome manifest');
  return { files, manifest };
}
