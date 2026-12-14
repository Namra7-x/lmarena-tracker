import { setTimeout as delay } from 'node:timers/promises';
import { compareVersions } from '../fingerprint/classifier.mjs';
import { getFilePriority } from '../extraction/dispatcher.mjs';
import { performScan } from '../pipeline/scan.mjs';
import { loadComponentState } from '../state/store.mjs';
import { feed, listing, download, Unavailable, updateURL } from './source.mjs';

const clean = v => String(v).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 180);
const list = values => [...new Set(values.map(clean))].sort();

// Retain only user-facing declarations from the verified root manifest.
export function manifestSummary(m) {
  return {
    'Manifest version': [String(m.manifest_version)],
    'Permission': list(m.permissions || []),
    'Optional permission': list(m.optional_permissions || []),
    'Site access': list(m.host_permissions || []),
    'Optional site access': list(m.optional_host_permissions || []),
    'Command': list(Object.keys(m.commands || {})),
    'Shortcut': list(Object.entries(m.commands || {}).flatMap(([command, def]) =>
      Object.entries(def.suggested_key || {}).map(([os, key]) => command + ' (' + os + ') ' + key))),
    'Minimum Chrome': m.minimum_chrome_version ? [clean(m.minimum_chrome_version)] : [],
    'Interface': ['side_panel', 'options_ui', 'options_page', 'action', 'devtools_page', 'omnibox']
      .filter(key => Object.hasOwn(m, key)).map(k => k.replaceAll('_', ' ')),
  };
}

export function manifestChanges(previous, current, source) {
  if (!previous) return null;
  const lines = [];
  for (const [label, values] of Object.entries(current)) {
    if (!Array.isArray(previous[label])) continue;
    const before = new Set(previous[label]);
    const after = new Set(values);
    for (const value of after) if (!before.has(value)) lines.push(label + ' added · ' + value);
    for (const value of before) if (!after.has(value)) lines.push(label + ' removed · ' + value);
  }
  return lines.length ? { kind: 'manifest', title: 'Chrome manifest changes', lines, source } : null;
}

export async function checkVersion(ext) {
  try {
    return await feed(ext);
  } catch (err) {
    try { return (await listing(ext)).version; }
    catch (other) {
      if (err instanceof Unavailable && other instanceof Unavailable) return null;
      throw err instanceof Unavailable ? other : err;
    }
  }
}

export async function trackExtension(ext, options = {}) {
  const stateDir = options.stateDir || process.env.STATE_DIR || 'state';
  const state = loadComponentState(stateDir, ext.id);
  const version = await (options.checkVersion || checkVersion)(ext);
  if (!version) return 'unavailable';
  const compare = state?.scannedVersion && compareVersions(version, state.scannedVersion);
  if (compare === 0 && !state.pendingDelivery) return 'unchanged ' + version;
  if (compare < 0) return 'older store replica ' + version;
  // Only a signed matching package can cause a Telegram alert. Staggered
  // publication leaves both comparison history and delivery receipts intact.
  const pkg = await (options.download || download)(ext);
  if (pkg.manifest.version !== version) return 'publishing ' + version;
  const summary = manifestSummary(pkg.manifest);
  const candidate = {
    componentId: ext.id, family: ext.family, version, releaseId: ext.storeId + '@' + version,
    channel: 'chrome', extensionManifest: summary,
    artifacts: [{ target: 'chrome', format: 'crx3', manifestVersion: version, url: updateURL(ext.storeId) }],
  };
  const baselineOnly = !state?.scannedVersion && !state?.pendingDelivery;
  const result = await performScan(ext.id, {
    candidate, stateDir, reportsDir: options.reportsDir, telegramClient: options.telegramClient, baselineOnly,
    downloadArtifact: async artifact => ({ ...artifact, buffer: pkg.bytes, size: pkg.bytes.length, verified: true }),
    extractArtifact: () => ({
      files: pkg.files.map(f => ({ ...f, priority: getFilePriority(f.path, f.buffer) })),
      status: { coverageState: 'COMPLETE', analyzers: { crx3: 'completed', zip: 'completed' } },
    }),
    fetchUpdates: async () => manifestChanges(state?.extensionManifest, summary, ext.listing),
  });
  if (result.coverageState !== 'COMPLETE' || result.pendingDelivery) {
    throw new Error('Incomplete extension scan or delivery. Retrying next tick.');
  }
  return (baselineOnly ? 'baseline ' : 'delivered ') + version + ' · ' + pkg.files.length + ' files';
}

export async function runChecks(extensions, run = trackExtension, pause = delay) {
  let failed = 0;
  for (const ext of extensions) {
    try {
      let status;
      try { status = await run(ext); }
      catch (err) {
        if (err instanceof Unavailable || /State checkpoint failed/.test(err.message)) throw err;
        await pause(1200);
        status = await run(ext);
      }
      const level = status === 'unavailable' || status.startsWith('publishing ') ? 'warning' : 'notice';
      console.log('::' + level + '::' + ext.id + ' ' + status);
    } catch (err) {
      if (err instanceof Unavailable) {
        console.warn('::warning::' + ext.id + ' unavailable. Keeping previous comparison.');
      } else {
        failed++;
        console.error('::error::' + ext.id + ' check failed. Inspect source, signature or delivery status.');
      }
    }
  }
  return failed;
}
