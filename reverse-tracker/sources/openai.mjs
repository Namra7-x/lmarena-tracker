/**
 * OpenAI Source Adapter
 * Discovers Codex CLI and Codex Desktop (ChatGPT Desktop)
 */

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

export async function fetchCodexCli() {
  const url = 'https://registry.npmjs.org/@openai/codex';
  assertUrlAllowed(url);

  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`Codex CLI npm registry returned HTTP ${res.status}`);
  const data = await res.json();
  const tags = data['dist-tags'] || {};
  const candidates = [
    tags.latest ? { version: tags.latest, channel: 'stable' } : null,
    tags.alpha ? { version: tags.alpha, channel: 'alpha' } : null,
  ].filter(Boolean);
  if (candidates.length === 0) throw new Error('No latest or alpha dist-tag found for @openai/codex');

  candidates.sort((a, b) => compareSemverDesc(a.version, b.version));
  const chosen = candidates[0];
  const verData = data.versions?.[chosen.version];
  const wrapperTarball = verData?.dist?.tarball;
  const wrapperIntegrity = verData?.dist?.integrity || verData?.dist?.shasum;
  if (!wrapperTarball) throw new Error(`No tarball found for @openai/codex@${chosen.version}`);

  // Resolve real native Rust binaries from optionalDependencies (npm:@openai/codex@<ver>-<target>)
  const targetOrder = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64'];
  const artifacts = [];
  const optDeps = verData?.optionalDependencies || {};
  for (const target of targetOrder) {
    const depSpec = optDeps[`@openai/codex-${target}`];
    let targetVerKey = `${chosen.version}-${target}`;
    if (typeof depSpec === 'string' && depSpec.startsWith('npm:@openai/codex@')) {
      targetVerKey = depSpec.slice('npm:@openai/codex@'.length);
    }
    const targetData = data.versions?.[targetVerKey];
    const tarball = targetData?.dist?.tarball;
    if (tarball) {
      assertUrlAllowed(tarball);
      artifacts.push({
        target,
        url: tarball,
        checksum: targetData?.dist?.integrity || targetData?.dist?.shasum || null,
        format: 'tgz',
        type: 'tarball',
      });
    }
  }

  if (artifacts.length === 0) {
    assertUrlAllowed(wrapperTarball);
    artifacts.push({
      target: 'all',
      url: wrapperTarball,
      checksum: wrapperIntegrity,
      format: 'tgz',
      type: 'tarball',
    });
  }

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
