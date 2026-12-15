import { supportedReference, changeLine } from './highlights.mjs';

const keyOf = value => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const action = /^(?:Add|Allow|Ask|Change|Choose|Configure|Connect|Create|Customize|Disable|Edit|Enable|Export|Generate|Import|Install|Manage|New|Open|Preview|Run|Save|Select|Set up|Show|Start|Switch|Toggle|Try|Turn|Use|View|You can|You can now)\b/;
const preview = /\b(?:experimental|beta|alpha|preview|early access|coming soon|now available|introducing|what.s new)\b/i;
const feature = /\b(?:agent|model|memory|chat|voice|plugin|skills?|conversation|workspace|tools?|settings|plan|subscription|context|browser|image|video|sessions?|commands?)s?\b/i;

function rankText(value, structured) {
  if (value.length < 8 || value.length > 240 ||
      !/^[A-Z][A-Za-z0-9 ,’'“”":/()!?.+–—-]+$/.test(value) ||
      !/[a-z] [a-zA-Z/]/i.test(value) ||
      /  |[.!?][a-zA-Z]|https?:|\.\w{2,4}\b|\d{6}|\b(?:error|invalid|failed|exception|password|token|secrets?|instructions?|credentials?|must|copyright|license|permission denied|timed out|prompt injection|ignore previous|stack trace)\b/i.test(value.replace(/[.!?] /g, ' ')) ||
      /[a-z][A-Z]/.test(value) || !/^(?:[^()]|\([^()]*\))*$/.test(value)) return 0;
  // Binary string tables often end in half a sentence or splice several messages.
  if (!structured && /^(?:[A-Z] |Use this tool |Number of bytes |(?:The )?user (?:wants|asked)|Task name for )/.test(value)) return 0;
  if (/\b(?:and|or|the|in|to|with|a|your|for|of|from|until|on|an|by)\s*$/i.test(value) ||
      /\)[A-Z]|\b(?:You are an? (?:agent|assistant)|user-provided data|your task is|use this tool|internal error)\b/i.test(value)) return 0;
  const lead = action.test(value);
  const beta = preview.test(value);
  const product = feature.test(value);
  const sentence = /[.?!]$/.test(value) && value.split(' ').length >= 5;
  if (!structured && !lead && !beta && !(sentence && (product || /^[A-Z][a-z]{3,}s (a |an |the |whether )/.test(value)))) return 0;
  if (!structured && !sentence && !product && !beta) return 0;
  return 1 + 4 * /\b(?:recommended|scheduled task|early access)\b/i.test(value) + 5 * beta + 4 * /(?:^| )\/[a-z]+\b/.test(value) + 3 * lead + 3 * product + 2 * structured + Number(sentence);
}

export function releaseBrief({ current, previous, note, stringDiff, history = [], interfaceText = [],
  priorInterface, metadata, updates, identicalBuild, preferLabels = false, allowSamples = true }) {
  const ranked = new Map();
  function consider(raw, structured) {
    if (raw.length > 260 || raw.length < 8) return;
    if (structured && raw !== raw.trim()) return;
    const value = raw.trim().replace(/:([A-Z][a-z])/g, ': $1');
    const rank = rankText(value, structured);
    if (!rank) return;
    const paths = metadata?.get(raw)?.filePaths;
    if (paths?.size && [...paths].every(p => /(?:^|\/)(?:node_modules|third_party|vendor)\//i.test(p))) return;
    const key = keyOf(value);
    if (rank > (ranked.get(key)?.rank || 0)) ranked.set(key, { value, rank });
  }
  if (!identicalBuild && allowSamples) {
    // The outer Electron executable ships hundreds of Chromium developer
    // switches. On first inventory, prefer the app's own translated controls.
    const hasLabels = preferLabels && note && !previous.length && interfaceText.size > 0;
    if (hasLabels) {
      for (const raw of interfaceText) consider(raw, true);
    } else {
      for (const raw of note ? current : stringDiff.added) consider(raw, false);
    }
    // First pass seeds a baseline for newly supported tables and AST fields.
    if (priorInterface && !note) for (const raw of interfaceText) consider(raw, true);
  }
  for (const source of [previous, history, priorInterface || [], updates?.lines || []]) {
    if (!ranked.size) break;
    for (const raw of source) {
      if (raw.length >= 8 && raw.length <= 260 && /^\s*[A-Za-z]/.test(raw)) ranked.delete(keyOf(raw));
    }
  }
  const ordered = [...ranked.values()].sort((a, b) => b.rank - a.rank ||
    Math.abs(a.value.length - 64) - Math.abs(b.value.length - 64)).map(x => x.value);
  const samples = note ? ordered.slice(0, 12) : ordered;
  const label = !note ? 'New build text' : previous.length ? 'Text absent from the previous scan' : 'Current build text';
  const rows = [];
  if (updates) {
    rows.push(updates.title, ...updates.lines.map(s => '• ' + s), updates.source);
    if (updates.kind === 'commits') rows.push('Source changes alone cannot confirm availability in the app.');
  }
  if (note) rows.push('', note, 'Coverage changes can also explain differences in wording.');
  if (samples.length) rows.push('', label, 'Wording in the package does not confirm a rollout.', ...samples.map(s => '• ' + s));
  if (!rows.length) rows.push(identicalBuild ? 'The publisher reused the previous package.' :
    'No matching announcement or new product wording was found for this version.');
  return { label, samples, updates, text: rows.join('\n').trim() + '\n' };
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
