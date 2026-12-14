import { readExtension, validVersion } from './crx.mjs';

const updater = 'https://clients2.google.com/service/update2/crx';
const hosts = new Set(['clients2.google.com', 'clients2.googleusercontent.com', 'chromewebstore.google.com',
  'chrome.google.com', 'redirector.gvt1.com', 'dl.google.com']);

export function updateURL(id, response = 'redirect') {
  const params = new URLSearchParams({ response, prodversion: '150.0.0.0', acceptformat: 'crx3',
    x: 'id=' + id + '&installsource=ondemand&uc' });
  return updater + '?' + params;
}

async function get(url, max, timeout) {
  const signal = AbortSignal.timeout(timeout);
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !hosts.has(u.hostname) || u.username || u.password || u.port) {
      throw new Error('Unexpected Chrome Store redirect');
    }
    const res = await fetch(url, { signal, redirect: 'manual', headers: { 'Accept-Language': 'en-US' } });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      await res.body?.cancel();
      url = new URL(res.headers.get('location'), url).href;
      continue;
    }
    if (res.status !== 200 || Number(res.headers.get('content-length')) > max) {
      await res.body?.cancel();
      if (res.status === 204) throw new Unavailable('Chrome Store offers no package');
      throw new Error('Chrome Store HTTP ' + res.status + ' or size limit');
    }
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > max) throw new Error('Chrome response exceeds size limit');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  throw new Error('Too many Chrome Store redirects');
}

export class Unavailable extends Error {}

export async function listing(ext) {
  const html = (await get(ext.listing + '?hl=en', 5 * 1024 ** 2, 12000)).toString();
  const title = html.match(/<title>([^<]+)/i)?.[1] || '';
  const version = html.match(/<meta[^>]+itemprop="version"[^>]+content="([.\d]+)"/i)?.[1];
  const details = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const publicVersion = version || details.match(/\bVersion\s+([.\d]+)/i)?.[1];
  if (!validVersion(publicVersion)) throw new Unavailable('No public listing version');
  return { title, version: publicVersion };
}

export async function feed(ext) {
  const xml = (await get(updateURL(ext.storeId, 'updatecheck'), 65536, 10000)).toString();
  const version = xml.match(/<updatecheck\b[^>]*\bversion=['"]([.\d]+)['"]/i)?.[1];
  if (!xml.includes(ext.storeId)) throw new Error('Unexpected update feed');
  if (!validVersion(version)) {
    const status = xml.match(/<app\b[^>]*\bstatus=['"]([A-Za-z_-]+)['"]/i)?.[1];
    if (status === 'error-unknownApplication' || /<updatecheck\b[^>]*status=['"]noupdate['"]/i.test(xml)) {
      throw new Unavailable('Store lists no current release');
    }
    throw new Error('No update version, app status ' + (status || 'unknown'));
  }
  return version;
}

export async function download(ext) {
  const bytes = await get(updateURL(ext.storeId), 64 * 1024 ** 2, 45000);
  return { bytes, ...await readExtension(bytes, ext.storeId) };
}
