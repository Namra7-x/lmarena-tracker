import { NATIVE_TARGETS } from '../registry/components.mjs';
import { assertNpmPackageAllowed } from '../registry/allowlist.mjs';

// Only the selected native release can supply a CLI binary. A launcher or
// the dist-tag of an independently published platform package may be stale.
export function nativePackage(name, version, target, entry) {
  if (!entry?.dist?.tarball || !NATIVE_TARGETS.includes(target)) return null;
  const [os, arch] = target.split('-');
  if ((entry.name && entry.name !== name) || (entry.version && entry.version !== version) ||
      (entry.os && !entry.os.includes(os)) || (entry.cpu && !entry.cpu.includes(arch))) return null;
  const url = new URL(entry.dist.tarball);
  const file = name.split('/').at(-1) + '-' + version + '.tgz';
  if (url.origin !== 'https://registry.npmjs.org' || url.username || url.password ||
      decodeURIComponent(url.pathname) !== '/' + name + '/-/' + file) return null;
  const checksum = entry.dist.integrity || entry.dist.shasum;
  if (!checksum) return null;
  return { target, url: url.href, checksum, manifestVersion: entry.version || version, format: 'tgz', type: 'tarball', nativePackage: name };
}

export async function platformPackages(name, version, dependencies) {
  assertNpmPackageAllowed(name);
  const results = await Promise.all(NATIVE_TARGETS.map(async target => {
    const suffix = name === '@opencode/cli' ? target.replace('win32-', 'windows-') : target;
    const platformPackage = name + '-' + suffix;
    if (dependencies && dependencies[platformPackage] !== version) return null;
    try {
      const response = await fetch('https://registry.npmjs.org/' + platformPackage + '/' + encodeURIComponent(version), {
        signal: AbortSignal.timeout(10000), redirect: 'error',
      });
      if (!response.ok) return null;
      return nativePackage(platformPackage, version, target, await response.json());
    } catch {
      return null;
    }
  }));
  return results.filter(Boolean);
}

// npm publishes launcher and native tarballs independently.
export function pendingPublication(name, version, timestamp) {
  const age = Date.now() - Date.parse(timestamp);
  if (age >= 0 && age < 30 * 60_000 && /^[\w.-]+$/.test(version)) return { version, pendingPublication: true };
  const error = new Error('No matching native ' + name + ' package for ' + version);
  error.actionSummary = name + ' native packages missing or invalid. Check publisher version, target and checksum.';
  throw error;
}
