// One representative build per release. Keep alternatives in preference order
// so a broken installer does not poison the comparison with raw container bytes.
export function rankedArtifacts(candidate, component) {
  const seen = new Set();
  const rank = (artifact) => {
    const { target = '', url = '', format = '' } = artifact;
    const mac = /darwin|mac/i.test(target);
    const archive = /^(tgz|zip|tar\.gz)$/i.test(format) || /\.(tar\.gz|tgz|zip)(\?|$)/i.test(url);
    const arm = /arm64|universal/i.test(target);
    if (component.id === 'antigravity-desktop') {
      return component.primaryTargets.indexOf(target);
    }
    if (component.type === 'cli') {
      if (mac && arm) return 0;
      if (target === 'linux-x64') return 1;
      if (target === 'win32-x64') return 2;
      return mac ? 3 : 4;
    }
    // Cursor's Windows installer can expose only setup metadata to 7-Zip.
    if (component.id === 'cursor-desktop' && mac && arm) return -1;
    if (mac && archive && arm) return 0;
    if (target === 'linux-x64' && archive) return 1;
    if (archive) return 2;
    if (component.id === 'gemini-desktop' && mac) return 3;
    if (target === 'win32-x64') return 4;
    if (mac && arm) return 5;
    if (mac) return 6;
    return 7;
  };
  return (candidate.artifacts || []).filter((a) => {
    if (component.id === 'antigravity-desktop' && !component.primaryTargets.includes(a.target)) return false;
    if (!a.url || seen.has(a.url) || (a.manifestVersion && a.manifestVersion !== candidate.version)) return false;
    seen.add(a.url);
    return true;
  }).sort((a, b) => rank(a) - rank(b));
}

export function selectArtifacts(candidate, component) {
  return rankedArtifacts(candidate, component).slice(0, 1);
}

export function needsMac(candidate, component) {
  const [primary] = selectArtifacts(candidate, component);
  return primary?.format === 'dmg' || /\.dmg(?:\?|$)/i.test(primary?.url || '');
}
