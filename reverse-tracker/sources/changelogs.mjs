import { assertUrlAllowed } from '../registry/allowlist.mjs';

// A shared changelog can contain the same version for unrelated products.
const google = 'https://antigravity.google/docs/changelog.md';
export const CHANGELOGS = {
  'antigravity-desktop': google,
  'antigravity-cli': google,
  'claude-code': 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md',
  'devin-cli': 'https://docs.devin.ai/cli/changelog/stable.md',
  'droid-cli': 'https://docs.factory.com/changelog/release-notes.md',
};

function clean(line) {
  return line.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, '')
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
}

export function parseChangelog(id, version, markdown) {
  if (!Object.hasOwn(CHANGELOGS, id) || !/^\d+\.\d+\.\d+$/.test(version)) return null;
  const source = CHANGELOGS[id];
  const surface = id === 'antigravity-cli' ? 'cli' : 'hub';
  let active = false;
  let title = 'Publisher release notes';
  const lines = new Set();
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    let match;
    if (source === google) {
      match = /^### \[v([\d.]+)\]\(\/releases\?tab=([\w-]+)&version=([\d.]+)[ )]/.exec(line);
      if (/^## /.test(line) || /^### \[/.test(line)) {
        if (active) break;
        active = match?.[1] === version && match[2] === surface && match[3] === version;
        continue;
      }
    } else if (id === 'devin-cli') {
      match = /^\*\*v([\d.]+)\*\*$/.exec(line);
      if (match) {
        if (active) break;
        active = match[1] === version;
        continue;
      }
    } else if (/^## /.test(line)) {
      if (active) break;
      if (id === 'droid-cli') {
        active = /^## CLI v([\d.]+)(?: |$)/.exec(line)?.[1] === version;
        if (active && /Desktop/.test(line)) title = 'Factory · shared CLI and desktop notes';
      } else active = line === '## ' + version;
      continue;
    }
    if (!active) continue;
    const heading = source === google && /^### [^[]/.test(line);
    if (!heading && !/^[-*]\s+/.test(line)) continue;
    const text = clean(line.replace(/^(?:###|[-*])\s+/, ''));
    if (text.length >= 8 && text.length <= 1500 && !/https?:\/\//i.test(text)) lines.add(text);
  }
  return lines.size ? { kind: 'publisher', title, source, lines: [...lines] } : null;
}

export async function publisherNotes(id, version) {
  if (!Object.hasOwn(CHANGELOGS, id)) return null;
  const url = CHANGELOGS[id];
  assertUrlAllowed(url);
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error('Changelog HTTP ' + res.status);
  const parts = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > 6 * 1024 * 1024) throw new Error('Changelog size limit');
    parts.push(part);
  }
  return parseChangelog(id, version, Buffer.concat(parts).toString());
}
