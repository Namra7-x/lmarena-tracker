import { EXTENSIONS } from './registry.mjs';
import { listing, feed, download, Unavailable } from './source.mjs';

function safe(s) {
  return String(s).replace(/[^a-z0-9 ._()/-]/gi, ' ').slice(0, 100);
}
for (const ext of Object.values(EXTENSIONS)) {
  const [page, xml, pkg] = await Promise.allSettled([listing(ext), feed(ext), download(ext)]);
  const info = [ext.id, page.value ? safe(page.value.title) + ' ' + page.value.version : safe(page.reason.message),
    'feed ' + (xml.value || safe(xml.reason.message)), pkg.value
      ? 'signed ' + pkg.value.manifest.version + ' ' + safe(pkg.value.manifest.name) + ' ' + pkg.value.files.length + ' files'
      : safe(pkg.reason.message)];
  const unavailable = pkg.reason instanceof Unavailable;
  const ok = pkg.value && [page.value?.version, xml.value].includes(pkg.value.manifest.version);
  const level = unavailable ? 'warning' : ok ? 'notice' : 'error';
  console.log('::' + level + '::' + info.join(' | '));
  if (!ok && !unavailable) process.exitCode = 1;
}
