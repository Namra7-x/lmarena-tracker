/**
 * Google Source Adapter
 * Discovers Gemini Desktop, Antigravity Desktop, and Antigravity CLI
 */

import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { resolveGeminiWindows } from './gemini-windows.mjs';
import { compareVersions } from '../fingerprint/classifier.mjs';
import { assertUrlAllowed, fetchAllowed } from '../registry/allowlist.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const INSIDERS_BASE = 'https://storage.googleapis.com/antigravity-public/insiders';

export async function fetchGeminiDesktop() {
  const routes = [
    { target: 'darwin-arm64', url: 'https://gemini.google/download/mac/', format: 'dmg' },
    { target: 'win32-x64', url: 'https://gemini.google/download/windows/', format: 'exe' },
  ];

  const responses = await Promise.allSettled(routes.map(async route => {
    const redirect = await fetch(route.url, {
      headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
    const location = redirect.headers.get('location');
    await redirect.body?.cancel();
    if (!location || redirect.status < 300 || redirect.status >= 400) throw new Error('Missing Gemini redirect');
    const link = new URL(location, route.url).href;
    const pkg = route.target === 'win32-x64' ? await resolveGeminiWindows(link) : { url: link };
    const url = pkg.url;
    // The updater manifest describes uncompressed bytes. Preserve the
    // existing Mac HEAD fingerprint, which uses the negotiated transfer size.
    const headers = { 'User-Agent': UA };
    if (pkg.size) headers['Accept-Encoding'] = 'identity';
    const head = await fetchAllowed(url, {
      method: 'HEAD', headers, signal: AbortSignal.timeout(10000),
    });
    if (!head.ok || /text\/html/i.test(head.headers.get('content-type') || '')) {
      throw new Error('No installer returned for ' + route.target);
    }
    const lastModified = head.headers.get('last-modified');
    const modifiedMs = Date.parse(lastModified);
    if (!Number.isFinite(modifiedMs)) throw new Error('Missing build timestamp for ' + route.target);
    const contentLength = (pkg.size && head.headers.get('x-identity-content-length')) ||
      head.headers.get('content-length');
    if (pkg.size && contentLength && Number(contentLength) !== pkg.size) throw new Error('Gemini installer size mismatch');
    const stamp = new Date(modifiedMs).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
    return {
      ...route, ...pkg, type: route.format, contentLength, modifiedMs, lastModified,
      manifestVersion: 'build-' + stamp,
      checksum: pkg.checksum ?? (contentLength ? 'build:' + lastModified + ':' + contentLength : null),
    };
  }));
  const published = responses.filter(r => r.status === 'fulfilled').map(r => r.value)
    .sort((a, b) => b.modifiedMs - a.modifiedMs);
  if (!published.length) throw new Error('Gemini Desktop has no dated Mac or Windows installer');
  for (const [i, response] of responses.entries()) {
    if (response.status === 'rejected') console.warn('::warning::Gemini ' + routes[i].target +
      ' release source unavailable. Checking the other platform and retrying next poll.');
  }
  // Never label older Mac bytes with the time of a Windows update or vice versa.
  const normalizedVersion = published[0].manifestVersion;
  const artifacts = published.filter(a => a.manifestVersion === normalizedVersion);

  return {
    componentId: 'gemini-desktop',
    family: 'google',
    version: normalizedVersion,
    stableVersion: normalizedVersion,
    versionScheme: 'build',
    releaseId: `gemini-desktop-${normalizedVersion}`,
    channel: 'stable',
    artifacts,
    metadata: {
      lastModified: published[0].lastModified,
    },
  };
}

// The official Hub feed identifies a build by version AND execution ID.
// Publication can be staggered, so a version alone does not guarantee that
// every platform's installer is already available.
async function publishedInstaller(artifact) {
  assertUrlAllowed(artifact.url);
  try {
    const response = await fetch(artifact.url, {
      method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    const size = response.headers.get('content-length');
    const type = response.headers.get('content-type') || '';
    if (response.status !== 200 || (size !== null && Number(size) <= 0) ||
        /^(text\/|application\/(?:json|xml))/i.test(type)) return null;
    return artifact;
  } catch {
    return null;
  }
}

// Keep the original cold-start allowance, but leave time for recovery
// within a minute. Retry only the read, never the scan or Telegram delivery.
const FEED_TIMEOUTS = [15000, 7000, 7000];

function feedFailure(reason, cause) {
  // Only publish controlled diagnostic text, never response bodies or URLs.
  const error = new Error(`Antigravity Desktop release feed: ${reason}`, { cause });
  error.actionSummary = error.message;
  return error;
}

function retryDelay(header, attempt) {
  const fallback = 500 * 2 ** attempt;
  if (!header) return fallback;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isNaN(ms) ? fallback : Math.max(fallback, ms);
}

async function getHubReleases(wait) {
  const apiUrl = 'https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/releases';
  assertUrlAllowed(apiUrl);
  const failures = [];
  for (const [attempt, timeout] of FEED_TIMEOUTS.entries()) {
    let retryAfter;
    let cause;
    const signal = AbortSignal.timeout(timeout);
    try {
      const res = await fetch(apiUrl, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal,
      });
      if (res.ok) {
        const releases = await res.json();
        if (Array.isArray(releases) && releases.length) return releases;
        failures.push('empty or invalid release list');
      } else {
        const reason = `HTTP ${res.status}`;
        await res.body?.cancel().catch(() => {});
        if (![408, 429].includes(res.status) && res.status < 500) throw feedFailure(reason);
        failures.push(reason);
        retryAfter = res.headers.get('retry-after');
      }
    } catch (err) {
      cause = err;
      if (signal.aborted || err.name === 'TimeoutError') {
        failures.push(`timeout after ${timeout / 1000}s`);
      } else if (err instanceof SyntaxError) {
        failures.push('invalid JSON');
      } else if (err instanceof TypeError && err.message === 'fetch failed' ||
                 ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT']
                   .includes(err.cause?.code ?? err.code)) {
        failures.push('network error');
      } else {
        throw err;
      }
    }

    const delay = retryDelay(retryAfter, attempt);
    const summary = failures.join(' → ');
    if (attempt === FEED_TIMEOUTS.length - 1 || delay > 5000) {
      throw feedFailure(delay > 5000 ? `${summary}, retry deferred by server` : summary, cause);
    }
    console.warn(`Antigravity Desktop release feed: ${failures.at(-1)}. Retrying in ${delay}ms.`);
    await wait(delay);
  }
}

export async function fetchAntigravityDesktop({ baseline, wait = sleep } = {}) {
  const releases = await getHubReleases(wait);

  // Preserve the publisher's order for ties, but never take an older row
  // just because it is listed first. Insiders has its own tracker.
  const versions = releases.filter(row => /^\d+\.\d+\.\d+$/.test(String(row?.version).trim()));
  if (!versions.length) throw feedFailure('no stable version');
  const latest = versions.sort((a, b) => compareVersions(String(b.version).trim(), String(a.version).trim()))[0];
  const version = String(latest.version).trim();
  const execution_id = String(latest.execution_id ?? '').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(execution_id)) throw feedFailure('missing or invalid execution ID');
  const releaseId = `antigravity-desktop@${version}-${execution_id}`;
  const base = `https://storage.googleapis.com/antigravity-public/antigravity-hub/${version}-${execution_id}`;
  const builds = [
    ['darwin-arm64', 'darwin-arm/Antigravity.dmg', 'dmg'],
    ['win32-x64', 'windows-x64/Antigravity-x64.exe', 'exe'],
    ['darwin-x64', 'darwin-x64/Antigravity.dmg', 'dmg'],
    ['win32-arm64', 'windows-arm/Antigravity-arm64.exe', 'exe'],
  ].map(([target, file, format]) => ({
    target, url: `${base}/${file}`, format, type: format, manifestVersion: version,
  }));

  // A completed build needs only one feed request on subsequent ticks.
  const reuse = baseline?.releaseId === releaseId && baseline.coverageState === 'COMPLETE' &&
    !baseline.pendingDelivery && baseline.availableTargets?.includes(baseline.analyzedTarget) &&
    builds.some(a => a.target === baseline.analyzedTarget);
  const artifacts = reuse
    ? builds.filter(a => baseline.availableTargets.includes(a.target))
    : (await Promise.all(builds.map(publishedInstaller))).filter(Boolean);
  if (!artifacts.length) {
    throw feedFailure(`No Mac or Windows installer is available yet for ${releaseId}. Will retry next tick.`);
  }

  return {
    componentId: 'antigravity-desktop',
    family: 'google',
    version: String(version || '').trim(),
    stableVersion: String(version || '').trim(),
    versionScheme: 'semver',
    releaseId,
    channel: 'stable',
    artifacts,
    metadata: {
      executionId: execution_id,
      source: 'antigravity-hub-auto-updater',
    },
  };
}

export async function fetchAntigravityCli() {
  const base = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests';
  const platforms = [
    { target: 'darwin-arm64', key: 'darwin_arm64', format: 'tgz' },
    { target: 'win32-x64', key: 'windows_amd64', format: 'exe' },
  ];

  const seenVersions = new Set();
  const artifacts = [];

  for (const p of platforms) {
    const manifestUrl = `${base}/${p.key}.json`;
    assertUrlAllowed(manifestUrl);

    try {
      const res = await fetch(manifestUrl, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });

      if (res.ok) {
        const manifest = await res.json();
        if (manifest.url) assertUrlAllowed(manifest.url);
        if (manifest.version) seenVersions.add(String(manifest.version).trim());

        if (manifest.url) {
          artifacts.push({
            target: p.target,
            url: manifest.url,
            checksum: manifest.sha512 ? `sha512:${manifest.sha512}` : null,
            // The Windows CLI is a standalone PE binary, not an NSIS
            // installer. Scanning it as raw binary avoids a false PARTIAL when
            // 7-Zip is unavailable.
            format: p.format === 'exe' ? 'binary' : p.format,
            type: p.format === 'exe' ? 'binary' : 'tarball',
            manifestVersion: manifest.version ? String(manifest.version).trim() : null,
          });
        }
      }
    } catch (err) {
      // Diagnostics
    }
  }

  if (seenVersions.size === 0) throw new Error('Failed to resolve Antigravity CLI version from manifests');

  // One stale platform manifest must not make the release identity flap. Pick
  // the numerically newest version; later platform catch-up is same-version
  // artifact drift and stays silent.
  const resolvedVersion = Array.from(seenVersions).sort((a, b) => {
    const pa = String(a).match(/\d+/g)?.map(Number) || [];
    const pb = String(b).match(/\d+/g)?.map(Number) || [];
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff;
    }
    return String(a).localeCompare(String(b));
  }).at(-1);

  // Do not scan a stale platform artifact as if it were the newest release.
  // Platform catch-up is same-version artifact drift and stays silent.
  const selectedArtifacts = artifacts
    .filter((artifact) => artifact.manifestVersion === resolvedVersion)
    .map(({ manifestVersion: _manifestVersion, ...artifact }) => artifact);
  if (selectedArtifacts.length === 0) {
    throw new Error(`Antigravity CLI ${resolvedVersion} has no downloadable manifest artifacts`);
  }

  return {
    componentId: 'antigravity-cli',
    family: 'google',
    version: resolvedVersion,
    stableVersion: resolvedVersion,
    versionScheme: 'semver',
    releaseId: `antigravity-cli@${resolvedVersion}`,
    channel: 'stable',
    artifacts: selectedArtifacts,
    metadata: {
      source: 'antigravity-cli-auto-updater/manifests',
      versionSkew: seenVersions.size > 1 ? Array.from(seenVersions) : undefined,
    },
  };
}

export function generateInsidersCandidates(now = new Date(), minStamp = null) {
  const pad = (n) => String(n).padStart(2, '0');
  const formatDay = (d) =>
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;

  const candidates = new Set();
  const minNum = minStamp ? Number(String(minStamp).replace(/^1\.0\./, '')) : 0;

  // 1. Primary daily cron window (01:00:00..01:01:59 UTC) across the last 5 days
  for (let offset = 0; offset < 5; offset++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset));
    const day = formatDay(d);
    for (const mm of ['00', '01']) {
      for (let ss = 0; ss < 60; ss++) {
        const stamp = `${day}01${mm}${pad(ss)}`;
        if (Number(stamp) > minNum) candidates.add(`1.0.${stamp}`);
      }
    }
  }

  // 2. Rolling top-of-hour fallback (HH:00:35..59 UTC) for today & yesterday
  for (let offset = 0; offset < 2; offset++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset));
    const day = formatDay(d);
    const maxHour = offset === 0 ? now.getUTCHours() : 23;
    for (let hh = 0; hh <= maxHour; hh++) {
      for (let ss = 35; ss < 60; ss++) {
        const stamp = `${day}${pad(hh)}00${pad(ss)}`;
        if (Number(stamp) > minNum) candidates.add(`1.0.${stamp}`);
      }
    }
  }

  return Array.from(candidates).sort().reverse();
}

function readInsidersBaselineVersion() {
  try {
    const stateDir = process.env.STATE_DIR || path.resolve(process.cwd(), 'state');
    const filePath = path.join(stateDir, 'antigravity-insiders.json');
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed?.version || null;
  } catch {
    return null;
  }
}

export async function fetchAntigravityInsiders(now = new Date()) {
  const baselineVer = readInsidersBaselineVersion();
  const candidates = generateInsidersCandidates(now, baselineVer);
  const CONCURRENCY = 48;
  const hits = [];

  let cursor = 0;
  async function worker() {
    while (cursor < candidates.length) {
      const ver = candidates[cursor++];
      const exeUrl = `${INSIDERS_BASE}/${ver}/Antigravity-x64.exe`;
      assertUrlAllowed(exeUrl);
      try {
        const res = await fetch(exeUrl, {
          method: 'HEAD',
          headers: { 'User-Agent': 'curl/8.5.0' },
          signal: AbortSignal.timeout(4500),
        });
        if (res.ok) {
          hits.push({
            ver,
            exeUrl,
            contentLength: res.headers.get('content-length') || null,
            lastModified: res.headers.get('last-modified') || null,
          });
        }
      } catch {
        // Ignore transient timeouts on individual probe slots
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, candidates.length)) }, () => worker()));

  hits.sort((a, b) => b.ver.localeCompare(a.ver));
  const best = hits[0];

  if (!best && baselineVer) {
    const exeUrl = `${INSIDERS_BASE}/${baselineVer}/Antigravity-x64.exe`;
    assertUrlAllowed(exeUrl);
    return {
      componentId: 'antigravity-insiders',
      family: 'google',
      version: baselineVer,
      stableVersion: baselineVer,
      versionScheme: 'semver',
      releaseId: `antigravity-insiders@${baselineVer}`,
      channel: 'insiders',
      artifacts: [{ target: 'win32-x64', url: exeUrl, format: 'exe', type: 'exe' }],
      metadata: { source: 'gcs-insiders-baseline-retained' },
    };
  }

  if (!best) {
    throw new Error('Antigravity Insiders probe found no active build in the last 5 days');
  }

  const artifacts = [
    {
      target: 'win32-x64',
      url: best.exeUrl,
      checksum: best.lastModified && best.contentLength ? `build:${best.lastModified}:${best.contentLength}` : null,
      format: 'exe',
      type: 'exe',
      contentLength: best.contentLength,
    },
  ];

  // Check if Antigravity-arm64-mac.zip also exists for this build (unpacks directly on Ubuntu too)
  const macZipUrl = `${INSIDERS_BASE}/${best.ver}/Antigravity-arm64-mac.zip`;
  assertUrlAllowed(macZipUrl);
  try {
    const macRes = await fetch(macZipUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': 'curl/8.5.0' },
      signal: AbortSignal.timeout(4500),
    });
    if (macRes.ok) {
      artifacts.unshift({
        target: 'darwin-arm64',
        url: macZipUrl,
        format: 'zip',
        type: 'zip',
        contentLength: macRes.headers.get('content-length') || null,
      });
    }
  } catch {
    // Optional mac zip check failed cleanly
  }

  return {
    componentId: 'antigravity-insiders',
    family: 'google',
    version: best.ver,
    stableVersion: best.ver,
    versionScheme: 'semver',
    releaseId: `antigravity-insiders@${best.ver}`,
    channel: 'insiders',
    artifacts,
    metadata: {
      lastModified: best.lastModified,
      source: 'gcs-insiders-timestamp-probe',
    },
  };
}
