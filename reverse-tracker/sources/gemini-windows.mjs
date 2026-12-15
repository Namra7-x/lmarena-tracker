import { assertUrlAllowed } from '../registry/allowlist.mjs';

// Public product ID in the tagged download redirect. The tag points to
// Google Update, whose own Last-Modified is independent of Gemini's.
const appId = '{533DD80C-942A-4464-B6A9-2E59428D784E}';
const endpoint = 'https://update.googleapis.com/service/update2/json';

export function windowsPackage(data) {
  const app = data?.response?.app?.find?.(entry => entry?.appid?.toUpperCase() === appId);
  const check = app?.updatecheck;
  if (app?.status !== 'ok' || check?.status !== 'ok') throw new Error('No Gemini Windows release');
  const manifest = check.manifest;
  const version = manifest?.version;
  const pkg = manifest?.packages?.package?.find?.(item =>
    item?.name === 'GeminiSetup-' + version + '_uncompressed.exe' || item?.name === 'GeminiSetup-' + version + '.exe');
  if (!/^\d+(?:\.\d+){2,3}$/.test(version) || !pkg || !/^[a-f0-9]{64}$/i.test(pkg.hash_sha256) ||
      !Number.isSafeInteger(pkg.size) || pkg.size <= 0) throw new Error('Invalid Gemini Windows package');
  const base = check.urls?.url?.find?.(entry =>
    /^https:\/\/dl\.google\.com\/release2\/(?:[\w.-]|%20| |\/)+\/$/.test(entry?.codebase))?.codebase;
  if (!base) throw new Error('Missing HTTPS Gemini download');
  const url = new URL(pkg.name, base);
  if (!url.pathname.startsWith('/release2/')) throw new Error('Unexpected Gemini package path');
  return { url: url.href, checksum: 'sha256:' + pkg.hash_sha256.toLowerCase(), size: pkg.size, productVersion: version };
}

export async function resolveGeminiWindows(location) {
  const link = new URL(location);
  assertUrlAllowed(link.href);
  const tag = /^\/tag\/s\/([^/]+)\/update2\/installers\/gemini\/GeminiSetup\.exe$/i.exec(link.pathname);
  if (!tag) {
    if (/\/update2\/|\/GeminiSetup\.exe$/i.test(link.pathname)) throw new Error('Unrecognized Google bootstrapper');
    return { url: link.href };
  }
  const params = new URLSearchParams(decodeURIComponent(tag[1]));
  if (link.hostname !== 'dl.google.com' || params.get('appguid')?.toUpperCase() !== appId || params.get('ap') !== 'prod') {
    throw new Error('Unexpected Gemini update tag');
  }
  assertUrlAllowed(endpoint);
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request: {
      protocol: '3.1', '@os': 'win', '@updater': 'GoogleUpdate', arch: 'x64',
      os: { platform: 'win', version: '10.0.22631.0', arch: 'x64' },
      app: [{ appid: appId, version: '0.0.0.0', ap: 'prod', updatecheck: {} }],
    } }),
  });
  if (!response.ok) throw new Error('Gemini Windows update HTTP ' + response.status);
  const raw = await response.text();
  return windowsPackage(JSON.parse(raw.replace(/^\)\]\}'\s*/, '')));
}
