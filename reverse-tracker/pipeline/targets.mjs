import { NATIVE_TARGETS } from '../registry/components.mjs';

const allowed = new Set([...NATIVE_TARGETS, 'darwin-universal']);

// Compare one native build per release. Keep only exact-version alternatives.
export function rankedArtifacts(candidate, component) {
  const order = component.primaryTargets || ['darwin-universal', ...NATIVE_TARGETS];
  const seen = new Set();
  return (candidate.artifacts || []).filter(a => {
    if (component.type === 'extension') {
      if (a.target !== 'chrome' || a.format !== 'crx3') return false;
    } else if (!allowed.has(a.target) || !order.includes(a.target)) return false;
    if (!a.url || seen.has(a.url) || (a.manifestVersion && a.manifestVersion !== candidate.version)) return false;
    seen.add(a.url);
    return true;
  }).sort((a, b) => order.indexOf(a.target) - order.indexOf(b.target));
}

export function selectArtifacts(candidate, component) {
  return rankedArtifacts(candidate, component).slice(0, 1);
}

export function needsMac(candidate, component) {
  const [primary] = selectArtifacts(candidate, component);
  return primary?.format === 'dmg' || /\.dmg(?:\?|$)/i.test(primary?.url || '');
}
