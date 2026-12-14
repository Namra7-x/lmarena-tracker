// Read-only release health check. Never run the installers or send alerts.
import { COMPONENTS } from '../registry/components.mjs';
import { assertUrlAllowed } from '../registry/allowlist.mjs';
import { rankedArtifacts } from '../pipeline/targets.mjs';
import { discoverComponent } from './index.mjs';
import { loadComponentState } from '../state/store.mjs';

async function inspect(artifact) {
  let url = artifact.url;
  for (let hop = 0; hop <= 5; hop++) {
    assertUrlAllowed(url);
    const response = await fetch(url, {
      method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': 'curl/8.5.0' },
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      url = new URL(location, url).href;
      continue;
    }
    if (!response.ok || /text\/html/i.test(response.headers.get('content-type') || '')) {
      throw new Error('HTTP ' + response.status + ' or web page');
    }
    return new URL(url).hostname;
  }
  throw new Error('Too many redirects');
}

export async function auditSource(id, stateDir) {
  const component = COMPONENTS[id];
  // Insiders has no catalog adapter. Check the last recorded published build
  // instead of treating a retained version as proof of fresh discovery.
  const recorded = id === 'antigravity-insiders';
  let release;
  if (recorded) {
    const version = loadComponentState(stateDir, id)?.version;
    if (!/^1\.0\.\d{14}$/.test(version)) throw new Error('No recorded Insiders release');
    const base = 'https://storage.googleapis.com/antigravity-public/insiders/' + version;
    release = { version, artifacts: [
      { target: 'darwin-arm64', url: base + '/Antigravity-arm64-mac.zip', format: 'zip' },
      { target: 'win32-x64', url: base + '/Antigravity-x64.exe', format: 'exe' },
    ] };
  } else {
    release = await discoverComponent(id);
  }
  const builds = rankedArtifacts(release, component);
  const results = await Promise.all(builds.map(async a => {
    try {
      const host = await inspect(a);
      const digest = a.checksumUrl || /^(sha(256|512)[:-]|[a-f0-9]{64}$)/i.test(a.checksum);
      return { ok: true, text: [a.target, a.format, host, digest ? 'digest advertised' : 'no digest'].join(' ') };
    } catch (err) {
      return { ok: false, text: a.target + ' ' + err.message };
    }
  }));
  return {
    ok: results.some(r => r.ok),
    text: (recorded ? 'recorded ' : '') + release.version + ' | ' + results.map(r => r.text).join(' | '),
  };
}

export async function auditSources(stateDir = 'state') {
  const rows = await Promise.all(Object.keys(COMPONENTS).map(async id => {
    try { return { id, ...await auditSource(id, stateDir) }; }
    catch (err) { return { id, ok: false, text: err.message }; }
  }));
  for (const { id, ok, text } of rows) {
    const message = (id + ' ' + text).replace(/[\r\n]/g, ' ').replace(/%/g, '%25');
    console.log(process.env.GITHUB_ACTIONS ? '::' + (ok ? 'notice' : 'error') + '::' + message : message);
  }
  if (rows.some(row => !row.ok)) process.exitCode = 1;
}
