#!/usr/bin/env node
/**
 * Qwen Cloud Signal Tracker — Main Entrypoint
 * Discovers models, pricing updates, and rate limits across Qwen Cloud & Alibaba Bailian SFM.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fetchAllModels } from './gateway.mjs';
import { enrichModels } from './markdown.mjs';
import { diffQwenState, hasEvents } from './diff.mjs';
import { collectAllPreleakSources, diffPreleakState } from './preleak.mjs';
import {
  buildNewModelEmbed,
  buildPriceChangeEmbed,
  buildContextChangeEmbed,
  buildRemovedModelEmbed,
  buildPreleakEmbeds,
  sendDiscordEmbeds,
} from './discord.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_FILE = path.join(__dirname, 'api_snapshot.json');
const PRELEAK_SNAPSHOT_FILE = path.join(__dirname, 'preleak_snapshot.json');

function loadJsonFile(filePath, label) {
  if (fs.existsSync(filePath)) {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      console.warn(`[API Tracker] Failed to parse ${label}, resetting baseline:`, err.message);
      return null;
    }
  }
  return null;
}

function saveJsonFile(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function runQwenTrack(isForceAlert, cliWebhook) {
  const startTime = Date.now();
  console.log(`[Qwen Tracker] Starting scan (mode: ${isForceAlert ? 'LIVE FORCE ALERT' : 'WATCHDOG'})...`);

  const previousSnapshot = loadJsonFile(SNAPSHOT_FILE, 'api_snapshot.json');
  const isFirstRun = !previousSnapshot;

  let gatewayResult;
  try {
    gatewayResult = await fetchAllModels();
  } catch (err) {
    console.warn(`[Qwen Tracker] Gateway query failed: ${err.message}. Safely skipping this cycle.`);
    return { ok: false, error: err.message };
  }

  const { models, totalGroups, totalModels } = gatewayResult;
  console.log(`[Qwen Gateway] Discovered ${totalModels} models across ${totalGroups} model groups.`);

  const prevCount = previousSnapshot?.models ? Object.keys(previousSnapshot.models).length : 0;
  if (!isFirstRun && !isForceAlert && prevCount > 50 && models.size < Math.floor(prevCount * 0.5)) {
    console.warn(
      `[Qwen Tracker] Partial/degraded gateway response (${models.size} vs ${prevCount} baseline). Skipping diff to prevent false alerts.`
    );
    return { ok: false, degraded: true, count: models.size };
  }

  await enrichModels(models, previousSnapshot, 10);

  const currentSnapshotData = {
    totalGroups,
    totalModels: models.size,
    lastUpdated: new Date().toISOString(),
    models: Object.fromEntries(models),
  };

  if (isForceAlert) {
    console.log('[Qwen Tracker] 🚀 FORCE_ALERT: Generating live test card for flagship model...');
    const sampleModel =
      models.get('qwen3.8-max') ||
      models.get('qwen3.8-flash') ||
      models.values().next().value;

    if (sampleModel) {
      await sendDiscordEmbeds([buildNewModelEmbed(sampleModel)], cliWebhook);
    }
    return { ok: true, isForceAlert: true };
  }

  if (isFirstRun) {
    saveJsonFile(SNAPSHOT_FILE, currentSnapshotData);
    console.log(`[Qwen Tracker] Baseline established with ${models.size} models.`);
    return { ok: true, isFirstRun: true, count: models.size };
  }

  const events = diffQwenState(models, previousSnapshot);
  if (!hasEvents(events)) {
    console.log(
      `[Qwen Tracker] 0 changes detected across ${models.size} models. (took ${((Date.now() - startTime) / 1000).toFixed(2)}s). Snapshot untouched.`
    );
    return { ok: true, eventsCount: 0 };
  }

  const embedsToSend = [];
  for (const model of events.added) embedsToSend.push(buildNewModelEmbed(model));
  for (const change of events.priceChanges) embedsToSend.push(buildPriceChangeEmbed(change));
  for (const change of events.contextChanges) embedsToSend.push(buildContextChangeEmbed(change));
  for (const model of events.removed) embedsToSend.push(buildRemovedModelEmbed(model));

  if (embedsToSend.length > 0) {
    await sendDiscordEmbeds(embedsToSend, cliWebhook);
  }

  saveJsonFile(SNAPSHOT_FILE, currentSnapshotData);
  console.log(`[Qwen Tracker] Snapshot updated with ${embedsToSend.length} event(s).`);
  return { ok: true, eventsCount: embedsToSend.length, events };
}

function unionSorted(prevArr = [], currArr = []) {
  return Array.from(new Set([...(prevArr || []), ...(currArr || [])])).sort();
}

function mergeMonotonicSection(prev, curr, arrayFields) {
  if (!prev) return curr;
  if (!curr) return prev;
  const out = { ...curr };
  for (const f of arrayFields) {
    if (Array.isArray(prev[f]) || Array.isArray(curr[f])) {
      out[f] = unionSorted(prev[f], curr[f]);
    }
  }
  return out;
}

async function runPreleakTrack(cliWebhook) {
  const startTime = Date.now();
  const previous = loadJsonFile(PRELEAK_SNAPSHOT_FILE, 'preleak_snapshot.json') || {};
  const { state: fetched, errors } = await collectAllPreleakSources(previous);

  if (errors.length > 0) {
    console.warn(`[Pre-Leak Tracker] Source warnings: ${errors.join(' | ')}`);
  }

  // Merge fetched sources monotonically onto previous so transient chunk timeouts
  // or CDN replica shifts can NEVER shrink seen sets or trigger repeat spam.
  const merged = { ...previous };
  delete merged.llmsTxt;
  delete merged.anthropicFlags;
  delete merged.geminiV1Alpha;

  let newlyBaselined = 0;

  for (const [key, val] of Object.entries(fetched)) {
    if (key === 'statusComponents' || key === 'discovery' || key === 'chineseLabs') {
      const prevSub = previous[key] || {};
      const nextSub = { ...prevSub };
      for (const [subKey, subVal] of Object.entries(val || {})) {
        if (!prevSub[subKey]) newlyBaselined++;
        if (key === 'chineseLabs') {
          nextSub[subKey] = mergeMonotonicSection(prevSub[subKey], subVal, ['tokens']);
        } else if (key === 'discovery') {
          nextSub[subKey] = mergeMonotonicSection(prevSub[subKey], subVal, [
            'methods',
            'schemas',
            'schemaFields',
            'enums',
          ]);
        } else {
          nextSub[subKey] = unionSorted(prevSub[subKey], subVal);
        }
      }
      merged[key] = nextSub;
    } else {
      if (!previous[key]) newlyBaselined++;
      if (key === 'openaiStatsig') {
        merged[key] = mergeMonotonicSection(previous[key], val, [
          'groupNames',
          'explicitParams',
          'valueKeys',
          'modelRefs',
        ]);
      } else if (key === 'chatgptChunks') {
        merged[key] = mergeMonotonicSection(previous[key], val, ['codexEnums', 'modelSlugs']);
      } else if (key === 'anthropicDeep') {
        merged[key] = {
          ...(val || {}),
          flags: { ...(previous[key]?.flags || {}), ...(val?.flags || {}) },
          mappings: unionSorted(previous[key]?.mappings, val?.mappings),
          slugs: unionSorted(previous[key]?.slugs, val?.slugs),
        };
      } else if (key === 'platformClaude') {
        merged[key] = mergeMonotonicSection(previous[key], val, ['keys']);
      } else if (key === 'aiStudioBundle') {
        merged[key] = mergeMonotonicSection(previous[key], val, ['models']);
      } else if (key === 'aiStudioOpenApi') {
        merged[key] = mergeMonotonicSection(previous[key], val, ['paths', 'schemas', 'enums']);
      } else if (key === 'higgsfield') {
        if (!previous[key]?.enumModels || !previous[key]?.featureFlags) newlyBaselined++;
        merged[key] = {
          ...mergeMonotonicSection(previous[key], val, [
            'keys',
            'staticMedia',
            'modelTokens',
            'enumModels',
            'modelTitles',
          ]),
          featureFlags: { ...(previous[key]?.featureFlags || {}), ...(val?.featureFlags || {}) },
        };
      } else if (key === 'flowith') {
        merged[key] = {
          ...mergeMonotonicSection(previous[key], val, ['jsModels', 'sitemapModels']),
          devModels: { ...(previous[key]?.devModels || {}), ...(val?.devModels || {}) },
          prodModels: { ...(previous[key]?.prodModels || {}), ...(val?.prodModels || {}) },
        };
      } else if (key === 'perplexity') {
        if (!previous[key]?.models) newlyBaselined++;
        merged[key] = {
          ...mergeMonotonicSection(previous[key], val, ['compareModels']),
          models: { ...(previous[key]?.models || {}), ...(val?.models || {}) },
          defaultModels: { ...(previous[key]?.defaultModels || {}), ...(val?.defaultModels || {}) },
        };
      } else if (key === 'fal') {
        if (!previous[key]?.models) newlyBaselined++;
        merged[key] = {
          models: { ...(previous[key]?.models || {}), ...(val?.models || {}) },
        };
      } else if (key === 'arenaCatalog') {
        merged[key] = {
          catalogModels: { ...(previous[key]?.catalogModels || {}), ...(val?.catalogModels || {}) },
          platformModels: { ...(previous[key]?.platformModels || {}), ...(val?.platformModels || {}) },
          previewModels: { ...(previous[key]?.previewModels || {}), ...(val?.previewModels || {}) },
        };
      } else if (key === 'opencodeModels' || key === 'kimiApi') {
        merged[key] = {
          models: { ...(previous[key]?.models || {}), ...(val?.models || {}) },
        };
      } else if (key === 'claudeBootstrap') {
        merged[key] = {
          features: { ...(previous[key]?.features || {}), ...(val?.features || {}) },
          statsigKeys: unionSorted(previous[key]?.statsigKeys, val?.statsigKeys),
        };
      } else if (key === 'higgsfieldApi') {
        merged[key] = {
          jobTypes: { ...(previous[key]?.jobTypes || {}), ...(val?.jobTypes || {}) },
          costTables: { ...(previous[key]?.costTables || {}), ...(val?.costTables || {}) },
          promoDates: { ...(previous[key]?.promoDates || {}), ...(val?.promoDates || {}) },
          noticeTitles: unionSorted(previous[key]?.noticeTitles, val?.noticeTitles),
          privateRoutes: unionSorted(previous[key]?.privateRoutes, val?.privateRoutes),
          planHeadlines: unionSorted(previous[key]?.planHeadlines, val?.planHeadlines),
        };
      } else if (key === 'zaiApi') {
        merged[key] = {
          ...(val || {}),
          features: { ...(previous[key]?.features || {}), ...(val?.features || {}) },
          opModels: unionSorted(previous[key]?.opModels, val?.opModels),
        };
      } else if (key === 'volcengineConfig') {
        merged[key] = mergeMonotonicSection(previous[key], val, ['modelRefs', 'paths']);
      } else if (key === 'openaiAdsStaging') {
        merged[key] = mergeMonotonicSection(previous[key], val, ['routes']);
      } else if (key === 'frontierBenchmarks') {
        merged[key] = {
          epochModels: { ...(previous[key]?.epochModels || {}), ...(val?.epochModels || {}) },
          epochBenchmarks: unionSorted(previous[key]?.epochBenchmarks, val?.epochBenchmarks),
          cognitionModels: unionSorted(previous[key]?.cognitionModels, val?.cognitionModels),
        };
      } else if (key === 'antigravityUpdater') {
        merged[key] = {
          ...(val || {}),
          releaseVersions: unionSorted(previous[key]?.releaseVersions, val?.releaseVersions),
        };
      } else if (key === 'deepseekDocs' || key === 'claudeDocsIndex') {
        merged[key] = {
          docs: { ...(previous[key]?.docs || {}), ...(val?.docs || {}) },
        };
      } else if (key === 'perplexityCdnFlags') {
        merged[key] = {
          ...(val || {}),
          flags: { ...(previous[key]?.flags || {}), ...(val?.flags || {}) },
        };
      } else if (key === 'antigravityReleases') {
        merged[key] = {
          latestByProduct: { ...(previous[key]?.latestByProduct || {}), ...(val?.latestByProduct || {}) },
          releaseEntries: unionSorted(previous[key]?.releaseEntries, val?.releaseEntries),
          hubVersions: unionSorted(previous[key]?.hubVersions, val?.hubVersions),
          marketplacePlugins: unionSorted(previous[key]?.marketplacePlugins, val?.marketplacePlugins),
        };
      } else if (key === 'devinFrontier') {
        merged[key] = mergeMonotonicSection(previous[key], val, ['models', 'launchFiles']);
      } else {
        merged[key] = val;
      }
    }
  }

  const events = diffPreleakState(merged, previous);

  if (events.length > 0) {
    console.log(`[Pre-Leak Tracker] 🚨 ${events.length} genuine delta(s) detected!`);
    const embeds = buildPreleakEmbeds(events);
    await sendDiscordEmbeds(embeds, cliWebhook);
    saveJsonFile(PRELEAK_SNAPSHOT_FILE, merged);
  } else if (newlyBaselined > 0 || !fs.existsSync(PRELEAK_SNAPSHOT_FILE) || 'llmsTxt' in previous) {
    saveJsonFile(PRELEAK_SNAPSHOT_FILE, merged);
    console.log(
      `[Pre-Leak Tracker] Baseline saved (${newlyBaselined} new source(s), took ${((Date.now() - startTime) / 1000).toFixed(2)}s).`
    );
  } else {
    console.log(
      `[Pre-Leak Tracker] 0 changes detected across ${Object.keys(fetched).length} sources. (took ${((Date.now() - startTime) / 1000).toFixed(2)}s).`
    );
  }

  return { ok: true, eventsCount: events.length, newlyBaselined, errors };
}

/**
 * Main execution function.
 */
export async function runTracker(options = {}) {
  const isForceAlert =
    options.forceAlert ||
    process.env.FORCE_ALERT === '1' ||
    process.argv.includes('--force-alert') ||
    process.argv.includes('--test-webhook');

  const webhookArgIdx = process.argv.findIndex((a) => a === '--test-webhook' || a === '--webhook');
  const cliWebhook = webhookArgIdx !== -1 ? process.argv[webhookArgIdx + 1] : null;

  const [qwenRes, preleakRes] = await Promise.allSettled([
    runQwenTrack(isForceAlert, cliWebhook),
    runPreleakTrack(cliWebhook),
  ]);

  const qwen = qwenRes.status === 'fulfilled' ? qwenRes.value : { ok: false, error: qwenRes.reason?.message };
  const preleak = preleakRes.status === 'fulfilled' ? preleakRes.value : { ok: false, error: preleakRes.reason?.message };

  return {
    ok: Boolean(qwen.ok || preleak.ok),
    eventsCount: (qwen.eventsCount || 0) + (preleak.eventsCount || 0),
    qwen,
    preleak,
  };
}

// Direct CLI execution
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runTracker().catch((err) => {
    console.warn('[Qwen Tracker] Unexpected execution error:', err.message);
    // Graceful exit ensures scheduled GitHub Action never fails on transient network drops
    process.exit(0);
  });
}
