// Read-only release health check. Never run the installers or send alerts.
import { COMPONENTS } from '../registry/components.mjs';
import { fetchAllowed } from '../registry/allowlist.mjs';
import { rankedArtifacts } from '../pipeline/targets.mjs';
import { discoverComponent } from './index.mjs';
import { loadComponentState } from '../state/store.mjs';

async function inspect(artifact) {
  const response = await fetchAllowed(artifact.url, {
    method: 'HEAD', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'curl/8.5.0' },
  });
  if (!response.ok || /text\/html/i.test(response.headers.get('content-type') || '')) {
    throw new Error('HTTP ' + response.status + ' or web page');
  }
  if (artifact.checksumUrl) {
    const digest = await fetchAllowed(artifact.checksumUrl, { signal: AbortSignal.timeout(10000) });
    if (!digest.ok || !/^[a-f0-9]{64}(?:\s|$)/i.test((await digest.text()).trim())) {
      throw new Error('Missing SHA-256 sidecar');
    }
  }
  return new URL(response.url || artifact.url).hostname;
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
  // GitHub caps notice annotations per step. Group two products per notice.
  for (let i = 0; i < rows.length; i += 2) {
    const group = rows.slice(i, i + 2);
    const message = group.map(({ id, text }) => (id + ' ' + text).replace(/[\r\n]/g, ' ')).join('\n');
    const kind = group.every(row => row.ok) ? 'notice' : 'error';
    console.log(process.env.GITHUB_ACTIONS ? '::' + kind + '::' + message.replace(/%/g, '%25').replace(/\n/g, '%0A') : message);
  }
  if (rows.some(row => !row.ok)) process.exitCode = 1;
}
