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
  if (brief?.updates?.kind === 'manifest') {
    rows.push('<b>Extension changes</b>');
    for (const line of brief.updates.lines.slice(0, 3)) rows.push('• ' + text(line, 128));
    if (highlights.length) rows.push('More findings in changes.txt');
  } else if (!coverage?.comparisonNote && highlights.length) {
    rows.push('<b>Changes in the build</b>');
    for (const f of highlights.slice(0, inlineLimit)) rows.push('• ' + text(changeLine(f), lineLimit));
    if (highlights.length > inlineLimit) rows.push('+' + (highlights.length - inlineLimit) + ' more in changes.txt');
  } else if (brief?.updates) {
    rows.push('<b>' + escapeHtml(brief.updates.title) + '</b>');
    for (const line of brief.updates.lines.slice(0, 3)) rows.push('• ' + text(line, 128));
  } else if (brief?.samples.length) {
    rows.push('<b>' + escapeHtml(brief.label) + '</b>');
    rows.push('<blockquote>' + brief.samples.slice(0, 2).map(s => text(s, 120)).join('\n') + '</blockquote>');
  } else if (brief?.evidence?.length) {
    rows.push('<b>File changes</b>');
    for (const item of brief.evidence.slice(0, 2)) rows.push('• ' + text(item, 128));
  } else if (!coverage?.comparisonNote) {
    rows.push('No verified model, pricing or feature changes.');
  }
  if (coverage?.comparisonNote) rows.push('<i>' + escapeHtml(coverage.comparisonNote) + '</i>');
  if (brief) rows.push('', '<code>' + escapeHtml(brief.stats) + '</code>');
  const readers = coverage?.resources;
  const skipped = readers && readers.failed + readers.limited + readers.parsers.failed;
  if (skipped) rows.push('Optional checks incomplete · ' + skipped + ' (see scan-summary.txt)');
  if (fileCount) rows.push('📎 ' + fileCount + ' files attached');
  return rows.join('\n');
}
