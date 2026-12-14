import { EXTENSIONS } from './registry.mjs';
import { listing, feed, download } from './source.mjs';

function safe(s) {
  return String(s).replace(/[^a-z0-9 ._()/-]/gi, ' ').slice(0, 100);
}
for (const ext of Object.values(EXTENSIONS)) {
  const [page, xml, pkg] = await Promise.allSettled([listing(ext), feed(ext), download(ext)]);
  const info = [ext.id, page.value ? safe(page.value.title) + ' ' + page.value.version : safe(page.reason.message),
    'feed ' + (xml.value || safe(xml.reason.message)), pkg.value
      ? 'signed ' + pkg.value.manifest.version + ' ' + safe(pkg.value.manifest.name) + ' ' + pkg.value.files.length + ' files'
      : safe(pkg.reason.message)];
  const ok = pkg.value && (page.value || xml.value);
  console.log((ok ? '::notice::' : '::error::') + info.join(' | '));
  if (!ok) process.exitCode = 1;
}

// Report public Google documentation links to review possible listing moves.
// Never auto-trust or download a replacement extension ID.
for (const url of ['https://antigravity.google/docs/browser', 'https://antigravity.google/llms.txt',
  'https://codelabs.developers.google.com/getting-started-google-antigravity']) {
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!res.ok) continue;
    const text = await res.text();
    const ids = new Set([...text.matchAll(/chromewebstore\.google\.com\/detail\/(?:[\w-]+\/)?([a-p]{32})/g)].map(m => m[1]));
    const references = text.split('\n').filter(line => /browser extension|chrome extension/i.test(line));
    console.log('::notice::' + url + ' | Store IDs ' + [...ids].join(' ') + ' | ' + references.slice(0, 2).map(safe).join(' '));
  } catch { console.warn('No public documentation available at ' + url); }
}
