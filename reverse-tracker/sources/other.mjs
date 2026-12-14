/**
 * Other Source Adapter
 * Discovers OpenCode CLI (v2 channel) and Droid CLI (Factory)
 */

import { openCodeReleases } from './public-updates.mjs';
import { platformPackages, pendingPublication } from './native-npm.mjs';
import { assertUrlAllowed } from '../registry/allowlist.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function openCodeRegistry() {
  const url = 'https://registry.npmjs.org/@opencode/cli';
  assertUrlAllowed(url);

  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`OpenCode CLI npm registry returned HTTP ${res.status}`);
  return res.json();
}

export async function fetchOpenCodeCli() {
  const [npm, github] = await Promise.allSettled([openCodeRegistry(), openCodeReleases()]);
  const data = npm.value || {};
  const registryVersion = data['dist-tags']?.latest;
  const candidates = [registryVersion, ...(github.value || []).map(r => r.version)];
  const latest = candidates.filter(v => /^2\.\d+\.\d+$/.test(v))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
  if (!latest) throw new Error('OpenCode v2 unavailable from npm and GitHub');
  const verData = data.versions?.[latest];
  const artifacts = latest === registryVersion
    ? await platformPackages('@opencode/cli', latest, verData?.optionalDependencies) : [];
  artifacts.push(...(github.value?.find(r => r.version === latest)?.artifacts || []));
  if (!artifacts.length) return pendingPublication('OpenCode', latest, data.time?.[latest]);

  return {
    componentId: 'opencode-cli',
    family: 'other',
    version: latest,
    stableVersion: latest,
    versionScheme: 'semver',
    releaseId: `@opencode/cli@${latest}`,
    channel: 'v2',
    artifacts,
    metadata: {
      npmPublished: data.time?.[latest],
    },
  };
}

export async function fetchDroidCli() {
  // Query npm droid for current latest version
  const npmUrl = 'https://registry.npmjs.org/droid';
  assertUrlAllowed(npmUrl);

  const res = await fetch(npmUrl, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`Droid CLI npm registry returned HTTP ${res.status}`);
  const data = await res.json();
  const version = data['dist-tags']?.latest;
  if (!version) throw new Error('No latest dist-tag found for droid');

  const base = 'https://downloads.factory.ai/factory-cli/releases';
  const artifacts = [
    {
      target: 'darwin-arm64',
      url: `${base}/${version}/darwin/arm64/droid`,
      format: 'binary',
      type: 'binary',
      checksumUrl: `${base}/${version}/darwin/arm64/droid.sha256`,
    },
    {
      target: 'darwin-x64',
      url: `${base}/${version}/darwin/x64/droid`,
      format: 'binary',
      type: 'binary',
      checksumUrl: `${base}/${version}/darwin/x64/droid.sha256`,
    },
    {
      target: 'win32-x64',
      // This is a standalone PE binary, not an NSIS installer. Treating it as
      // an installer would make the scan depend on 7-Zip unnecessarily.
      url: `${base}/${version}/windows/x64/droid.exe`,
      format: 'binary',
      type: 'binary',
      checksumUrl: `${base}/${version}/windows/x64/droid.exe.sha256`,
    },
  ];

  for (const a of artifacts) {
    assertUrlAllowed(a.url);
    if (a.checksumUrl) assertUrlAllowed(a.checksumUrl);
  }

  return {
    componentId: 'droid-cli',
    family: 'other',
    version,
    stableVersion: version,
    versionScheme: 'semver',
    releaseId: `droid@${version}`,
    channel: 'stable',
    artifacts,
    metadata: {
      npmPublished: data.time?.[version],
    },
  };
}
