import { assertUrlAllowed } from '../registry/allowlist.mjs';
import { NATIVE_TARGETS } from '../registry/components.mjs';

const versionPattern = /^\d+\.\d+\.\d+(?:-alpha\.\d+)?$/;

async function github(path) {
  const url = 'https://api.github.com/repos/' + path;
  assertUrlAllowed(url);
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.TRACKER_GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.TRACKER_GITHUB_TOKEN;
  const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error('Public release feed returned HTTP ' + res.status);
  return res.json();
}

export async function codexReleases() {
  const releases = await github('openai/codex/releases?per_page=5');
  const result = [];
  for (const release of releases) {
    if (release.draft || !release.tag_name?.startsWith('rust-v')) continue;
    const version = release.tag_name.slice(6);
    if (!versionPattern.test(version)) continue;
    const artifacts = [];
    for (const target of NATIVE_TARGETS) {
      const name = 'codex-npm-' + target + '-' + version + '.tgz';
      const url = 'https://github.com/openai/codex/releases/download/rust-v' + version + '/' + name;
      const asset = release.assets?.find(a => a.name === name && a.browser_download_url === url &&
        a.state === 'uploaded' && /^sha256:[a-f0-9]{64}$/.test(a.digest));
      if (asset) artifacts.push({ target, url, checksum: asset.digest, manifestVersion: version,
        format: 'tgz', type: 'tarball', nativePackage: '@openai/codex' });
    }
    if (artifacts.length) result.push({ version, channel: version.includes('-') ? 'alpha' : 'stable', artifacts });
  }
  return result;
}

// Source headings are context, never input to the binary change detector.
export async function publicUpdates(componentId, previous, version) {
  if (!versionPattern.test(version) || previous === version) return null;
  try {
    if (componentId === 'codex-cli' && versionPattern.test(previous)) {
      const range = 'rust-v' + previous + '...rust-v' + version;
      const data = await github('openai/codex/compare/' + range + '?per_page=60');
      if (!['ahead', 'diverged'].includes(data.status)) return null;
      const lines = data.commits.map(c => c.commit.message.split(/[\r\n]/)[0].trim())
        .filter(s => s.length > 12 && !/^(?:merge |release |chore|ci\b|bump |revert |docs?\b|test[s]?\b)/i.test(s));
      // Prefer user-facing fixes and additions for the compact preview.
      const priority = s => Number(/^(?:add|show|support|enable|fix|allow) /i.test(s));
      lines.sort((a, b) => priority(b) - priority(a));
      return context('OpenAI · source commits on the new tag', lines, 'https://github.com/openai/codex/compare/' + range);
    }
    if (componentId === 'claude-code' || componentId === 'opencode-cli') {
      const repo = componentId === 'claude-code' ? 'anthropics/claude-code' : 'anomalyco/opencode';
      const tag = 'v' + version;
      const release = await github(repo + '/releases/tags/' + tag);
      if (release.draft || release.tag_name !== tag) return null;
      const lines = release.body.split(/\r?\n/).filter(s => /^[-*] /.test(s))
        .map(s => s.slice(2).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, '').trim());
      return context('Publisher release notes', lines, 'https://github.com/' + repo + '/releases/tag/' + tag);
    }
  } catch {
    console.warn('Exact release notes unavailable for ' + componentId + '. Continuing with build evidence.');
  }
  return null;
}

function context(title, lines, source) {
  const items = [...new Set(lines.filter(s => s.length >= 10 && s.length <= 350 && !/https?:|[\u0000-\u001f\u202a-\u202e]/.test(s)))];
  return items.length ? { title, lines: items, source } : null;
}
