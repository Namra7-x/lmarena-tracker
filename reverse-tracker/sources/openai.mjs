/**
 * OpenAI Source Adapter
 * Discovers Codex CLI and Codex Desktop
 */

import { NATIVE_TARGETS } from '../registry/components.mjs';
import { codexReleases } from './public-updates.mjs';
import { nativePackage, pendingPublication } from './native-npm.mjs';
import { assertUrlAllowed } from '../registry/allowlist.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseSemverParts(v) {
  const m = String(v || '').trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-([a-z0-9.-]+))?$/i);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] || '',
  };
}

function compareSemverDesc(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa && !pb) return 0;
  if (!pa) return 1;
  if (!pb) return -1;
  if (pa.major !== pb.major) return pb.major - pa.major;
  if (pa.minor !== pb.minor) return pb.minor - pa.minor;
  if (pa.patch !== pb.patch) return pb.patch - pa.patch;
  if (!pa.pre && pb.pre) return -1;
  if (pa.pre && !pb.pre) return 1;
  return pb.pre.localeCompare(pa.pre, undefined, { numeric: true });
}

async function codexRegistry() {
  const url = 'https://registry.npmjs.org/@openai/codex';
  assertUrlAllowed(url);

  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`Codex CLI npm registry returned HTTP ${res.status}`);
  return res.json();
}

export async function fetchCodexCli({ baseline } = {}) {
  const [npm, github] = await Promise.allSettled([codexRegistry(), codexReleases()]);
  const data = npm.value || {};
  const tags = data['dist-tags'] || {};
  const candidates = [
    ...(github.value || []),
    tags.latest ? { version: tags.latest, channel: 'stable' } : null,
    tags.alpha ? { version: tags.alpha, channel: 'alpha' } : null,
  ].filter(c => c && parseSemverParts(c.version));
  if (candidates.length === 0) throw new Error('No latest or alpha dist-tag found for @openai/codex');

  candidates.sort((a, b) => compareSemverDesc(a.version, b.version));
  const chosen = candidates[0];
  if (baseline?.version && compareSemverDesc(chosen.version, baseline.version) > 0) {
    throw new Error('Codex feeds are behind the saved release. Retaining current version.');
  }
  const verData = data.versions?.[chosen.version];
  const artifacts = [];
  for (const target of NATIVE_TARGETS) {
    const nativeVersion = chosen.version + '-' + target;
    const spec = verData?.optionalDependencies?.['@openai/codex-' + target];
    if (spec && spec !== 'npm:@openai/codex@' + nativeVersion) continue;
    const native = nativePackage('@openai/codex', nativeVersion, target, data.versions?.[nativeVersion]);
    if (native) artifacts.push({ ...native, manifestVersion: chosen.version });
  }
  artifacts.push(...(chosen.artifacts || []));
  if (!artifacts.length) return pendingPublication('Codex', chosen.version, data.time?.[chosen.version]);

  return {
    componentId: 'codex-cli',
    family: 'openai',
    version: chosen.version,
    releaseId: `@openai/codex@${chosen.version}`,
    channel: chosen.channel,
    artifacts,
    metadata: {
      npmPublished: data.time?.[chosen.version],
    },
  };
}

function parseBuildStamp(lastModified) {
  if (!lastModified) return null;
  const date = new Date(lastModified);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

export async function fetchCodexDesktop() {
  const dmgUrl = 'https://persistent.oaistatic.com/codex-app-prod/Codex.dmg';
  assertUrlAllowed(dmgUrl);

  const res = await fetch(dmgUrl, {
    method: 'HEAD',
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok && res.status !== 302) {
    throw new Error(`Codex Desktop HEAD returned HTTP ${res.status}`);
  }

  const etag = res.headers.get('etag')?.replace(/"/g, '') || null;
  const lastModified = res.headers.get('last-modified') || null;
  const contentLength = res.headers.get('content-length') || null;
  const stamp = parseBuildStamp(lastModified);

  // Last-Modified is the stable release identity. ETag alternates between
  // CDN replicas on this endpoint and must never be used as a version.
  const normalizedVersion = stamp
    ? `build-${stamp}`
    : (contentLength ? `build-size-${contentLength}` : 'build-unknown');

  return {
    componentId: 'codex-desktop',
    family: 'openai',
    version: normalizedVersion,
    stableVersion: normalizedVersion,
    versionScheme: 'build',
    releaseId: `codex-desktop-${normalizedVersion}`,
    channel: 'prod',
    artifacts: [
      {
        target: 'darwin-universal',
        url: dmgUrl,
        checksum: lastModified && contentLength ? `build:${lastModified}:${contentLength}` : null,
        format: 'dmg',
        type: 'dmg',
        contentLength,
      },
    ],
    metadata: {
      lastModified,
      etag,
      contentLength,
    },
  };
}
