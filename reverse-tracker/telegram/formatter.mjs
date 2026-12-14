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
  return ({ darwin: 'macOS', macos: 'macOS', win32: 'Windows', windows: 'Windows', linux: 'Linux', all: '' })[platform] ?? platform;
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
  const { highlights = [], coverage, retrying, reportUrl } = data;
  const rows = [heading(data, coverage?.selectedTargets?.[0]), ''];
  if (retrying) rows.push('Scan incomplete. Retrying automatically.');
  else if (coverage?.comparisonNote) rows.push(escapeHtml(coverage.comparisonNote));
  else if (!highlights.length) rows.push('No clear model, pricing or feature changes found.');
  else {
    for (const f of highlights.slice(0, inlineLimit)) rows.push('• ' + text(changeLine(f), lineLimit));
    if (highlights.length > inlineLimit) rows.push('+' + (highlights.length - inlineLimit) + ' more in changes.txt');
  }
  if (reportUrl) rows.push('', '<a href="' + escapeHtml(reportUrl) + '">Full reports</a>');
  return rows.join('\n');
}
