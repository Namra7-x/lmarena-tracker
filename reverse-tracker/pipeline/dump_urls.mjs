/**
 * One-Time All-Lab URL Dumper
 * Reverses the live version of every registered CLI & Desktop app, extracts all
 * embedded URLs/endpoints across every file/folder, deduplicates cleanly, and writes:
 *  - all_lab_urls.txt (1 URL per line, ready for web-hunt / AI agents)
 *  - all_lab_urls_grouped.json (grouped by family -> category -> component + file)
 *  - summary.md
 *
 * Does NOT touch state/all or send Telegram alerts.
 */

import fs from 'node:fs';
import path from 'node:path';
import { FAMILIES, COMPONENTS } from '../registry/components.mjs';
import { discoverComponent } from '../sources/index.mjs';
import { downloadArtifact } from '../acquisition/downloader.mjs';
import { extractArtifact } from '../extraction/dispatcher.mjs';
import { extractApplicationUrls } from '../extraction/urls.mjs';
import { selectArtifacts } from './scan.mjs';

const THIRD_PARTY_OR_NOISE_HOST_RE =
  /(?:^|\.)(?:w3\.org|schema\.org|json-schema\.org|mozilla\.org|creativecommons\.org|opensource\.org|apache\.org|gnu\.org|apple\.com\/dtds|purl\.org|xmlns\.com|example\.com|example\.org|localhost|127\.0\.0\.1|0\.0\.0\.0)$/i;

export function isRelevantLabUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  if (!/^https?:\/\//i.test(urlStr)) return false;
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    if (THIRD_PARTY_OR_NOISE_HOST_RE.test(host)) return false;
    if (/\.(?:png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|otf|mp4|mp3|wav)$/i.test(u.pathname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function mergeUrlRecords(records = []) {
  const byUrl = new Map();
  for (const rec of records) {
    if (!rec?.url || !isRelevantLabUrl(rec.url)) continue;
    const existing = byUrl.get(rec.url);
    if (!existing) {
      byUrl.set(rec.url, {
        url: rec.url,
        category: rec.category || 'GENERAL',
        families: new Set(rec.family ? [rec.family] : []),
        components: new Set(rec.componentId ? [rec.componentId] : []),
        files: new Set(rec.filePath ? [rec.filePath] : []),
      });
    } else {
      if (rec.family) existing.families.add(rec.family);
      if (rec.componentId) existing.components.add(rec.componentId);
      if (rec.filePath && existing.files.size < 5) existing.files.add(rec.filePath);
    }
  }

  const flatUrls = Array.from(byUrl.keys()).sort();
  const grouped = {};
  for (const entry of byUrl.values()) {
    const fams = entry.families.size > 0 ? Array.from(entry.families) : ['other'];
    for (const fam of fams) {
      if (!grouped[fam]) grouped[fam] = {};
      if (!grouped[fam][entry.category]) grouped[fam][entry.category] = [];
      grouped[fam][entry.category].push({
        url: entry.url,
        components: Array.from(entry.components).sort(),
        files: Array.from(entry.files).sort(),
      });
    }
  }

  for (const fam of Object.keys(grouped)) {
    for (const cat of Object.keys(grouped[fam])) {
      grouped[fam][cat].sort((a, b) => a.url.localeCompare(b.url));
    }
  }

  return { flatUrls, grouped };
}

export async function runUrlDump({ family = null, outDir = 'reports/url_dump', includeDmg = false } = {}) {
  const targetOut = path.resolve(process.cwd(), outDir);
  fs.mkdirSync(targetOut, { recursive: true });

  const componentIds = family
    ? (FAMILIES[family]?.components || [])
    : Object.keys(COMPONENTS);

  const records = [];
  const componentStats = [];

  for (const compId of componentIds) {
    const comp = COMPONENTS[compId];
    if (!comp) continue;
    console.log(`[Dump URLs] Resolving ${compId} (${comp.family})...`);

    try {
      const candidate = await discoverComponent(compId);
      const selected = selectArtifacts(candidate, comp);
      const artifact = selected[0];
      if (!artifact) {
        componentStats.push({ componentId: compId, status: 'skipped_no_artifact', urls: 0 });
        continue;
      }

      const isDmg = /\.dmg(?:$|\?)/i.test(artifact.url || '') || artifact.format === 'dmg';
      if (isDmg && !includeDmg && process.platform !== 'darwin') {
        console.log(`[Dump URLs] Skipping APFS DMG on ${process.platform} for ${compId} (covered when macOS job runs).`);
        componentStats.push({ componentId: compId, version: candidate.version, status: 'skipped_dmg_non_darwin', urls: 0 });
        continue;
      }

      const dl = await downloadArtifact(artifact);
      const ext = extractArtifact(dl.buffer, artifact.format, artifact.target, artifact.url, { streamFromDisk: true });
      let compCount = 0;

      try {
        for (const file of ext.files || []) {
          let buf = file?.buffer || null;
          if (!buf && file?.fullPath && fs.existsSync(file.fullPath)) {
            try {
              buf = fs.readFileSync(file.fullPath);
            } catch {
              continue;
            }
          }
          if (!buf || buf.length === 0) continue;

          try {
            const found = extractApplicationUrls(buf);
            for (const item of found) {
              if (!item?.url || !isRelevantLabUrl(item.url)) continue;
              records.push({
                url: item.url,
                category: item.category || 'GENERAL',
                family: comp.family,
                componentId: compId,
                filePath: file.path || '',
              });
              compCount++;
            }
          } catch {
            // Best-effort per file
          }
        }
      } finally {
        if (typeof ext.cleanup === 'function') ext.cleanup();
      }

      componentStats.push({
        componentId: compId,
        family: comp.family,
        version: candidate.version,
        filesAnalyzed: ext.files?.length || 0,
        rawUrlHits: compCount,
        status: 'ok',
      });
      console.log(`[Dump URLs] ✓ ${compId} v${candidate.version}: ${ext.files?.length || 0} files -> ${compCount} URL hits`);
    } catch (err) {
      console.warn(`[Dump URLs] ✗ ${compId} failed: ${err.message}`);
      componentStats.push({ componentId: compId, family: comp.family, status: `error: ${err.message}`, urls: 0 });
    }
  }

  const { flatUrls, grouped } = mergeUrlRecords(records);

  fs.writeFileSync(path.join(targetOut, 'all_lab_urls.txt'), flatUrls.join('\n') + (flatUrls.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(
    path.join(targetOut, 'all_lab_urls_grouped.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), totalUniqueUrls: flatUrls.length, stats: componentStats, grouped }, null, 2),
    'utf8'
  );

  const mdLines = [
    `# All Lab URLs Dump (${family || 'ALL'})`,
    '',
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Total Unique URLs:** ${flatUrls.length}`,
    '',
    '## Components',
    '',
    '| Component | Version | Files | Status |',
    '|---|---|---:|---|',
    ...componentStats.map((s) => `| \`${s.componentId}\` | \`${s.version || '-'}\` | ${s.filesAnalyzed || 0} | ${s.status} |`),
    '',
  ];
  fs.writeFileSync(path.join(targetOut, 'summary.md'), mdLines.join('\n'), 'utf8');

  return { outDir: targetOut, totalUniqueUrls: flatUrls.length, componentStats };
}

export function mergeUrlDumpDirs(inputRoot, outDir = 'reports/url_dump_merged') {
  const root = path.resolve(process.cwd(), inputRoot);
  const targetOut = path.resolve(process.cwd(), outDir);
  fs.mkdirSync(targetOut, { recursive: true });

  const records = [];
  const allStats = [];

  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile() && ent.name === 'all_lab_urls_grouped.json') {
        try {
          const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
          if (Array.isArray(parsed.stats)) allStats.push(...parsed.stats);
          for (const [fam, cats] of Object.entries(parsed.grouped || {})) {
            for (const [cat, items] of Object.entries(cats || {})) {
              for (const it of items || []) {
                records.push({
                  url: it.url,
                  category: cat,
                  family: fam,
                  componentId: (it.components || [])[0] || fam,
                  filePath: (it.files || [])[0] || '',
                });
              }
            }
          }
        } catch {
          // ignore malformed partial
        }
      }
    }
  }

  walk(root);
  const { flatUrls, grouped } = mergeUrlRecords(records);

  fs.writeFileSync(path.join(targetOut, 'all_lab_urls.txt'), flatUrls.join('\n') + (flatUrls.length ? '\n' : ''), 'utf8');
  fs.writeFileSync(
    path.join(targetOut, 'all_lab_urls_grouped.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), totalUniqueUrls: flatUrls.length, stats: allStats, grouped }, null, 2),
    'utf8'
  );

  return { outDir: targetOut, totalUniqueUrls: flatUrls.length, statsCount: allStats.length };
}
