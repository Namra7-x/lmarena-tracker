/**
 * Anthropic Source Adapter
 * Discovers Claude Code and Claude Desktop
 */

import { assertUrlAllowed } from '../registry/allowlist.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CLAUDE_CODE_RELEASES_BASE = 'https://downloads.claude.ai/claude-code-releases';

function parseSemver(v) {
  const m = String(v || '').trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-([a-z0-9.-]+))?$/i);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || '' };
}

function compareSemverDesc(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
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

export async function fetchClaudeCode() {
  const npmUrl = 'https://registry.npmjs.org/@anthropic-ai/claude-code';
  const cdnLatestUrl = `${CLAUDE_CODE_RELEASES_BASE}/latest`;
  assertUrlAllowed(npmUrl);
  assertUrlAllowed(cdnLatestUrl);

  const [npmRes, cdnRes] = await Promise.allSettled([
    fetch(npmUrl, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) }),
    fetch(cdnLatestUrl, { headers: { 'User-Agent': 'curl/8.5.0' }, signal: AbortSignal.timeout(10000) }),
  ]);

  let npmData = null;
  if (npmRes.status === 'fulfilled' && npmRes.value.ok) {
    npmData = await npmRes.value.json();
  }
  let cdnLatest = null;
  if (cdnRes.status === 'fulfilled' && cdnRes.value.ok) {
    const txt = (await cdnRes.value.text()).trim();
    if (/^\d+\.\d+\.\d+/.test(txt)) cdnLatest = txt;
  }

  const tags = npmData?.['dist-tags'] || {};
  const candidates = [
    cdnLatest ? { version: cdnLatest, channel: 'cdn-latest' } : null,
    tags.next ? { version: tags.next, channel: 'next' } : null,
    tags.latest ? { version: tags.latest, channel: 'stable' } : null,
  ].filter(Boolean);

  if (candidates.length === 0) {
    throw new Error('Both Claude Code npm registry and downloads.claude.ai failed');
  }

  candidates.sort((a, b) => compareSemverDesc(a.version, b.version));
  const chosen = candidates[0];
  const artifacts = [];

  // 1. Prefer official CDN manifest (updates before npm & contains native Bun/V8 binaries)
  try {
    const manifestUrl = `${CLAUDE_CODE_RELEASES_BASE}/${chosen.version}/manifest.json`;
    assertUrlAllowed(manifestUrl);
    const mRes = await fetch(manifestUrl, { headers: { 'User-Agent': 'curl/8.5.0' }, signal: AbortSignal.timeout(10000) });
    if (mRes.ok) {
      const manifest = await mRes.json();
      for (const [target, platKey] of [
        ['darwin-arm64', 'darwin-arm64'],
        ['linux-x64', 'linux-x64'],
        ['win32-x64', 'win32-x64'],
      ]) {
        const entry = manifest?.platforms?.[platKey];
        if (entry?.checksum) {
          const binName = target.startsWith('win32') ? 'claude.exe' : 'claude';
          const binUrl = `${CLAUDE_CODE_RELEASES_BASE}/${chosen.version}/${platKey}/${binName}`;
          assertUrlAllowed(binUrl);
          artifacts.push({
            target,
            url: binUrl,
            checksum: `sha256:${entry.checksum}`,
            format: 'binary',
            type: 'binary',
          });
        }
      }
    }
  } catch {
    // Fall back to npm optionalDependencies / wrapper tarball
  }

  // 2. Fallback: resolve npm optionalDependencies native binary (@anthropic-ai/claude-code-darwin-arm64 / linux-x64)
  if (artifacts.length === 0) {
    const optUrl = `https://registry.npmjs.org/@anthropic-ai/claude-code-darwin-arm64`;
    assertUrlAllowed(optUrl);
    try {
      const optRes = await fetch(optUrl, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      if (optRes.ok) {
        const optData = await optRes.json();
        const optVer = optData.versions?.[chosen.version] ? chosen.version : (optData['dist-tags']?.next || optData['dist-tags']?.latest);
        const optTar = optData.versions?.[optVer]?.dist?.tarball;
        if (optTar && optVer === chosen.version) {
          assertUrlAllowed(optTar);
          artifacts.push({
            target: 'darwin-arm64',
            url: optTar,
            checksum: optData.versions[optVer]?.dist?.integrity || null,
            format: 'tgz',
            type: 'tarball',
          });
        }
      }
    } catch {
      // Fallback below
    }
  }

  // 3. Final fallback: main npm tarball
  const verData = npmData?.versions?.[chosen.version];
  if (artifacts.length === 0 && verData?.dist?.tarball) {
    assertUrlAllowed(verData.dist.tarball);
    artifacts.push({
      target: 'all',
      url: verData.dist.tarball,
      checksum: verData.dist.integrity || verData.dist.shasum || null,
      format: 'tgz',
      type: 'tarball',
    });
  }

  if (artifacts.length === 0) {
    throw new Error(`No downloadable artifact found for claude-code@${chosen.version}`);
  }

  return {
    componentId: 'claude-code',
    family: 'anthropic',
    version: chosen.version,
    releaseId: `@anthropic-ai/claude-code@${chosen.version}`,
    channel: chosen.channel,
    artifacts,
    metadata: {
      npmPublished: npmData?.time?.[chosen.version] || null,
    },
  };
}

export async function fetchClaudeDesktop() {
  const manifestUrl = 'https://downloads.claude.ai/releases/darwin/universal/RELEASES.json';
  assertUrlAllowed(manifestUrl);

  const res = await fetch(manifestUrl, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`Claude Desktop RELEASES.json returned HTTP ${res.status}`);
  const data = await res.json();
  const currentRelease = data.currentRelease || data.releases?.[0]?.updateTo?.version || data.releases?.[0]?.version;
  if (!currentRelease) throw new Error('No currentRelease found in Claude Desktop RELEASES.json');

  const releaseInfo = data.releases?.find(entry =>
    (entry.updateTo?.version || entry.version) === currentRelease)?.updateTo;
  const downloadUrl = releaseInfo?.url;
  if (!downloadUrl) throw new Error('No download URL found in Claude Desktop RELEASES.json');
  assertUrlAllowed(downloadUrl);

  return {
    componentId: 'claude-desktop',
    family: 'anthropic',
    version: currentRelease,
    stableVersion: currentRelease,
    versionScheme: 'semver',
    releaseId: `claude-desktop@${currentRelease}`,
    channel: 'stable',
    artifacts: [
      {
        target: 'darwin-arm64',
        url: downloadUrl,
        format: 'zip',
        type: 'zip',
      },
    ],
    metadata: {
      publishedAt: releaseInfo?.pub_date || null,
      name: releaseInfo?.name || null,
    },
  };
}
