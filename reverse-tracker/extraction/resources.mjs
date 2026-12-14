import { gunzipSync, brotliDecompressSync, zstdDecompressSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MiB = 1024 ** 2;
const metadataReader = fileURLToPath(new URL('./metadata.py', import.meta.url));
const codecs = { gz: gunzipSync, br: brotliDecompressSync, zst: zstdDecompressSync, zstd: zstdDecompressSync };
const resource = /\.(?:json|map|[cm]?js|[jt]sx?|html?|txt|md|ya?ml|toml|plist)(?:\.(?:br|gz|zstd?|lz4))+$/i;

export function resourceBudget() {
  return { remaining: 64 * MiB, attempts: 0, helpers: 0, decoded: 0, failed: 0, limited: 0,
    metadata: [], packages: 0, parsers: { acorn: 0, babel: 0, failed: 0 } };
}

function helper(command, args, input, maxBuffer, budget) {
  if (++budget.helpers > 24) throw new RangeError('Helper limit');
  const result = spawnSync(command, args, { input, timeout: 1500, maxBuffer, killSignal: 'SIGKILL' });
  if (result.status !== 0 || result.error) throw new Error('Metadata or resource reader unavailable');
  return result.stdout;
}

// Only decode known document types. Never write publisher-supplied paths.
export function decodeResource(name, bytes, budget) {
  if (!resource.test(name)) return null;
  const original = name;
  try {
    for (let depth = 0; resource.test(name); depth++) {
      if (depth >= 3 || ++budget.attempts > 256 || bytes.length > 8 * MiB || !budget.remaining) {
        budget.limited++;
        return null;
      }
      const suffix = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
      const maxOutputLength = Math.min(8 * MiB, budget.remaining);
      bytes = suffix === 'lz4' ? helper('lz4', ['-dc'], bytes, maxOutputLength, budget)
        : codecs[suffix](bytes, { maxOutputLength });
      budget.remaining -= bytes.length;
      name = name.slice(0, name.lastIndexOf('.'));
    }
    if (!bytes.length || bytes.includes(0) && !bytes.subarray(0, 8).equals(Buffer.from('bplist00'))) {
      throw new Error('Unexpected binary payload');
    }
    budget.decoded++;
    return { path: original + '!/' + name.split('/').at(-1), priority: 1, buffer: bytes };
  } catch (err) {
    if (err.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) budget.limited++;
    else budget.failed++;
    return null;
  }
}

export function releaseMetadata(name, bytes, budget) {
  const kind = /(?:^|\/)Info\.plist$/i.test(name) ? 'plist'
    : bytes.subarray(0, 16).toString('latin1') === 'SQLite format 3\0' ? 'sqlite'
    : /(?:^|\/)package\.json$/i.test(name) ? 'package' : null;
  if (!kind) return null;
  if (bytes.length > (kind === 'sqlite' ? 8 : 1) * MiB) { budget.limited++; return null; }
  try {
    let label;
    if (kind === 'package') {
      const pkg = JSON.parse(bytes.toString());
      if (!/^[\w@./-]{1,120}$/.test(pkg.name || '') || !/^\d[\w.+-]{0,70}$/.test(pkg.version || '')) return null;
      label = pkg.name + ' ' + pkg.version;
      budget.packages++;
    } else {
      label = helper('python3', ['-I', metadataReader, kind], bytes, 4096, budget).toString().trim();
    }
    if (label && budget.metadata.length < 40) budget.metadata.push(label + ' · ' + name.replace(/[\r\n]/g, ' '));
    return label || null;
  } catch (err) {
    if (err instanceof RangeError) budget.limited++;
    else budget.failed++;
    return null;
  }
}
