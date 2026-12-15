import { changeLine, inlineLimit, lineLimit } from '../reports/highlights.mjs';

export function escapeHtml(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function text(value, limit) {
  const chars = Array.from(String(value ?? '').replace(/[\s\u202a-\u202e\u2066-\u2069]+/g, ' ').trim());
  return escapeHtml(chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join(''));
}

export function platformName(target) {
  const platform = target?.split('-')[0];
  return ({ chrome: 'Chrome', darwin: 'macOS', macos: 'macOS', win32: 'Windows', windows: 'Windows', linux: 'Linux', all: '' })[platform] ?? platform;
}

function versionLabel(version) {
  const build = /^(?:build-|\d+\.\d+\.)(\d{4})(\d{2})(\d{2})-?(\d{2})(\d{2})(\d{2})$/.exec(version);
  if (!build) return text(version, 64);
  const [, year, month, day, hour, minute, second] = build;
  const date = new Date(year + '-' + month + '-' + day + 'T' + hour + ':' + minute + ':' + second + 'Z');
  if (!Number.isFinite(date.getTime())) return text(version, 64);
  return 'Build ' + date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) +
    ' · ' + hour + ':' + minute + ':' + second + ' UTC';
}

function heading({ componentName, newVersion, oldVersion, isTestRun }, target) {
  const platform = text(platformName(target), 32);
  const title = (isTestRun ? 'Test · ' : '') + '<b>' + text(componentName, 64) + '</b>' + (platform ? ' · ' + platform : '');
  const version = versionLabel(newVersion);
  const previous = oldVersion && oldVersion !== 'none' && oldVersion !== newVersion && !version.startsWith('Build ')
    ? versionLabel(oldVersion) + ' → ' : '';
  return title + '\n' + previous + version;
}

export function formatImmediateAlert(data) {
  return heading(data, data.targets?.[0]) + '\nChecking this build…';
}

export function formatCompletionMessage(data) {
  const { highlights = [], coverage, retrying, fileCount, brief } = data;
  const rows = [heading(data, coverage?.selectedTargets?.[0]), ''];
  if (retrying) return [...rows, 'Scan incomplete. Retrying automatically.'].join('\n');
  if (brief?.bundle) rows.splice(1, 0, 'App version · ' + text(brief.bundle, 116));
  const updates = brief?.updates;
  if (updates?.lines.length) {
    rows.push('<b>' + text(updates.kind === 'manifest' ? 'Extension changes' : updates.title, 80) + '</b>');
    for (const line of updates.lines.slice(0, 3)) rows.push('• ' + text(line, 184));
    if (updates.lines.length > 3) rows.push('+' + (updates.lines.length - 3) + ' more in changes.txt');
  }
  if (!coverage?.comparisonNote && highlights.length) {
    // Reserve space for different types of evidence even in large model catalogs.
    const first = new Map();
    for (const f of highlights) if (!first.has(f.category)) first.set(f.category, f);
    const preview = [...new Set([...first.values(), ...highlights])].slice(0, inlineLimit);
    if (updates) rows.push('');
    rows.push('<b>Changes in the build</b>');
    for (const f of preview) rows.push('• ' + text(changeLine(f), lineLimit));
    if (highlights.length > inlineLimit) rows.push('+' + (highlights.length - inlineLimit) + ' more in changes.txt');
  }
  if (brief?.samples?.length) {
    if (rows.length > 2) rows.push('');
    rows.push('<b>' + escapeHtml(brief.label) + '</b>');
    rows.push('<blockquote>' + brief.samples.slice(0, 2).map(s => text(s, 180)).join('\n') + '</blockquote>');
  }
  if (coverage?.comparisonNote) rows.push('<i>' + text(coverage.comparisonNote, 150) + '</i>');
  if (!coverage?.comparisonNote && !updates && !highlights.length && !brief?.samples?.length) rows.push('Build published. No feature announcement or new product wording verified for this version.');
  const readers = coverage?.resources;
  const skipped = readers && readers.failed + readers.limited + readers.parsers.failed;
  if (skipped) rows.push('Optional checks incomplete · ' + skipped + ' (see scan-summary.txt)');
  if (fileCount) rows.push('', '📎 ' + fileCount + ' files attached');
  return rows.join('\n');
}
