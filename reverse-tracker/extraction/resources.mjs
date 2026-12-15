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

// Read only display values. A translation ID can resemble a product flag.
export function appleMessages(name, bytes, budget, out) {
  if (!/(?:^|\/)(?:en(?:[-_]US)?|Base)\.lproj\/[^/]+\.strings$/i.test(name)) return;
  if (bytes.length > 4 * MiB || (budget.tables || 0) >= 16) { budget.limited++; return; }
  budget.tables = (budget.tables || 0) + 1;
  try {
    let values;
    if (bytes.subarray(0, 8).toString() === 'bplist00' || bytes[0] === 60) {
      values = JSON.parse(helper('python3', ['-I', metadataReader, 'strings'], bytes, 4 * MiB, budget));
    } else {
      const text = bytes.toString(bytes.readUInt16LE(0) === 0xfeff ? 'utf16le' : 'utf8');
      values = [];
      for (const line of text.split(/\r?\n/)) {
        const match = /^\s*"(?:[^"\\]|\\.)*"\s*=\s*("(?:[^"\\]|\\.)*")\s*;/.exec(line);
        if (match) values.push(JSON.parse(match[1]));
      }
    }
    for (const value of values) {
      if (out.size >= 100000) break;
      if (value.length >= 8 && value.length <= 240) out.add(value);
    }
  } catch (error) {
    if (error instanceof RangeError) budget.limited++;
    else budget.failed++;
  }
}

export function mainBundleLabel(inventory) {
  const main = inventory.find(f => /(?:^|\/)[^/]+\.app\/Contents\/Info\.plist$/i.test(f.path) &&
    !/\.app\/Contents\/.+\.app\//i.test(f.path) && f.label?.startsWith('App bundle · '));
  if (!main) return null;
  const [, name, version] = main.label.split(' · ');
  if (!/^[\w .+-]{1,64}$/.test(name) || !/^\d[\w.+-]{0,50}$/.test(version || '')) return null;
  return name + ' ' + version;
}
