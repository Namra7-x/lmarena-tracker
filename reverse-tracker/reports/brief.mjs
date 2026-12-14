import { supportedReference, changeLine } from './highlights.mjs';

// Keep snippets short, standalone and readable. A line is evidence of wording
// in a package, never evidence that the corresponding feature was released.
function sentence(value) {
  return value.length >= 30 && value.length <= 118 &&
    /^[A-Z][A-Za-z0-9 ,’'-]+[.?]$/.test(value) &&
    !/  |[a-z][A-Z]/.test(value) && !/\d{6}|\b(?:error|invalid|failed|exception|password|token|secrets?|instructions?|credentials?|must|RFC\d+|copyright|license|permission denied)\b/i.test(value) &&
    value.split(' ').length >= 6;
}

export function releaseBrief({ current, previous, note, stringDiff, inventory, fileDiff, metadata, updates }) {
  const old = note ? new Set(previous) : null;
  const candidates = note ? current : stringDiff.added;
  const lines = [];
  const seen = new Set();
  for (const value of candidates) {
    if (old?.has(value) || !sentence(value)) continue;
    const key = value.toLowerCase().split(' ').slice(0, 4).join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    const file = metadata?.get(value)?.filePaths?.values().next().value;
    // Favor descriptive controls and short UI questions over prose fragments.
    const rank = /^[A-Z][a-z]{3,}s (?:a |an |the |[A-Z]|whether )/.test(value) ? 2
      : /^(?:Are you |Your |Turn |Select |Choose )| (?:currently|will include) /.test(value) ? 1 : 0;
    lines.push({ value, file, rank });
  }
  // Prefer concise, complete phrases over diagnostic lists.
  lines.sort((a, b) => b.rank - a.rank || Math.abs(a.value.length - 64) - Math.abs(b.value.length - 64));
  const fmt = n => n.toLocaleString('en-US');
  const counts = [fmt(inventory.length) + ' files', fmt(current.length) + ' readable strings'];
  if (!note) {
    counts[1] = '+' + fmt(stringDiff.counts.added) + ' / −' + fmt(stringDiff.counts.removed) + ' strings';
    if (fileDiff) counts[0] = fmt(fileDiff.changed.length) + ' files changed · +' +
      fmt(fileDiff.added.length) + ' / −' + fmt(fileDiff.removed.length);
  }
  const label = !note ? 'New build text' : previous.length ? 'Text absent from the previous scan' : 'Current build text';
  const stats = counts.join(' · ');
  const rows = [stats];
  if (note) rows.push(note, 'Coverage or platform differences can also explain these samples.');
  if (updates) rows.push('', updates.title, ...updates.lines.map(s => '• ' + s), updates.source,
    'Source changes alone cannot confirm availability in the app.');
  if (lines.length) {
    rows.push('', label + ' · examples');
    for (const { value, file } of lines.slice(0, 30)) {
      rows.push('• ' + value);
      if (file) rows.push('  ' + file.replace(/[\r\n]/g, ' '));
    }
  }
  return { stats, label, samples: lines.slice(0, 30).map(x => x.value), updates, text: rows.join('\n') + '\n' };
}

export function currentModels(findings) {
  const rows = ['Current model and price references · first appearance unknown'];
  for (const f of findings) {
    if (!['model_id', 'pricing'].includes(f.category) || !supportedReference(f)) continue;
    rows.push('• ' + changeLine({ ...f, diffStatus: 'BASELINE' }), '  ' + f.filePath);
  }
  if (rows.length === 1) rows.push('No structured model or price entries were verified in the scanned files.');
  return rows.join('\n') + '\n';
}
