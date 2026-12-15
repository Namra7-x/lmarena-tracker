#!/usr/bin/env node
/**
 * Early Feature & Major Signal Finder — Unified CLI Runner
 *
 * The heavy lifting lives in pipeline/detect.mjs and pipeline/scan.mjs. This
 * file is intentionally thin so the workflow commands stay stable.
 */

import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { needsMac } from './pipeline/targets.mjs';
import { FAMILIES, COMPONENTS } from './registry/components.mjs';
import { detectChanges } from './pipeline/detect.mjs';
import { performScan } from './pipeline/scan.mjs';

function requireFamily(id) {
  if (id && !Object.hasOwn(FAMILIES, id)) throw new Error('Invalid tracker family');
}

function prepareHistory(id) {
  if (!Object.hasOwn(COMPONENTS, id)) throw new Error('Invalid component');
  if (process.env.TRACKER_SPARSE_STATE === 'true') {
    // Actions initially downloads compact metadata only. Materialize just
    // the archive required for this scan, and abort if Git cannot read it.
    execFileSync('git', ['sparse-checkout', 'add', `/${id}_master.json.gz`], {
      cwd: process.env.STATE_DIR || 'state', stdio: 'inherit',
    });
  }
}

function onError(component, error) {
  console.error(`Tracker failed for ${component}: ${error.message}`);
  if (process.env.GITHUB_ACTIONS === 'true') {
    // Report the stage and HTTP status without copying signed URLs, bot
    // errors, or publisher-controlled text into workflow commands.
    const http = /HTTP (\d{3})/.exec(error.message)?.[1];
    const detail = error.actionSummary || (http ? 'Request failed with HTTP ' + http :
      /timed? ?out|timeout/i.test(error.message) ? 'Publisher request timed out.' :
      /Telegram|Immediate alert/.test(error.message) ? 'Check the Telegram destination and bot configuration.' :
      /State checkpoint/.test(error.message) ? 'Failed to save delivery state.' : 'Inspect source and extraction diagnostics.');
    console.error(`::error::${component} failed. ${detail}`);
  }
  process.exitCode = 1;
}

function checkResult(result) {
  if (result.pendingDelivery || result.coverageState && result.coverageState !== 'COMPLETE') {
    const err = new Error(result.pendingDelivery?.status || result.coverageState);
    const { coverage, delivery } = result;
    const attempts = coverage.attempts.join(' ');
    const codes = [...new Set(attempts.match(/HTTP \d{3}/g) || [])];
    const reason = /checksum mismatch/i.test(attempts) ? 'Publisher checksum mismatch.' :
      /no matching native/i.test(attempts) ? 'Native executable missing.' :
      !coverage.downloadedArtifacts ? 'Download failed.' : 'Extraction incomplete.';
    err.actionSummary = coverage.coverageState !== 'COMPLETE'
      ? [reason, ...codes, coverage.analyzedFiles + ' files analyzed. Previous comparison retained.'].join(' ')
      : delivery.failedFiles.length ? 'Telegram upload failed. Saved successful receipts.' : 'Telegram summary failed.';
    onError(result.candidate.componentId, err);
  }
}

async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Number.parseInt(String(concurrency || 1), 10) || 1);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

function parseOption(args, name) {
  const prefix = `--${name}=`;
  return args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) || null;
}

async function handleDetect(familyId = null) {
  requireFamily(familyId);
  return detectChanges(familyId, { onError });
}

async function handleScan(componentId, options = {}) {
  prepareHistory(componentId);
  const result = await performScan(componentId, options);
  checkResult(result);
  return result;
}

async function handleTestRun(familyId = null, specificCompId = null, options = {}) {
  console.log(`\n🧪 [Test Run] One-time pipeline test (Family: ${familyId || 'ALL'})...`);
  requireFamily(familyId);
  const componentsToTest = specificCompId
    ? [specificCompId]
    : familyId
      ? (FAMILIES[familyId]?.components || [])
      : Object.keys(COMPONENTS);

  console.log(`📋 Components queued (${componentsToTest.length}): ${componentsToTest.join(', ')}`);

  const results = [];
  for (const compId of componentsToTest) {
    try {
      console.log(`\n--- [Test Run] Scanning ${compId} ---`);
      const scanRes = await handleScan(compId, {
        force: true,
        isTestRun: true,
        bypassDedup: Boolean(options.bypassDedup),
      });
      results.push({ componentId: compId, scanId: scanRes.scanId, coverage: scanRes.coverageState });
    } catch (err) {
      console.error(`✗ [Test Run Error] Failed testing ${compId}: ${err.message}`);
      process.exitCode = 1;
      results.push({ componentId: compId, success: false, error: err.message });
    }
  }

  console.log(`\n🎉 [Test Run] Completed for ${familyId || 'ALL'}.`);
  return results;
}

function printChanges(changes) {
  if (changes.length === 0) {
    console.log(process.exitCode ? 'No changes from responding sources. Some checks failed.' : 'All components up-to-date.');
    return;
  }

  console.log(`\nFound ${changes.length} changed component(s):`);
  for (const change of changes) {
    const suffix = change.resume ? ' (resume delivery)' : '';
    console.log(
      `  • ${change.componentId}: ${change.baseline?.version || 'none'} -> ${change.candidate.version}${suffix}`,
    );
  }
}

const args = process.argv.slice(2);
const command = args[0] || 'detect';

async function main() {
  if (command === 'audit-sources') {
    const { auditSources } = await import('./sources/audit.mjs');
    return auditSources(process.env.STATE_DIR);
  }

  if (command === 'supplement-reports') {
    const { supplementReports } = await import('./pipeline/supplement.mjs');
    return supplementReports({ stateDir: process.env.STATE_DIR, reportsDir: process.env.REPORTS_DIR,
      request: process.env.SUPPLEMENT, prepareHistory });
  }

  if (command === 'recover-reports') {
    const { recoverReports } = await import('./pipeline/recover.mjs');
    const files = await recoverReports({
      stateDir: process.env.STATE_DIR || 'state',
      archiveDir: process.env.RECOVERY_DIR,
      scanId: process.env.RECOVERY_SCAN,
    });
    console.log('Restored ' + files.length + ' Telegram documents.');
    return;
  }

  if (command === 'detect') {
    const familyArg = parseOption(args, 'family') || args[1] || null;
    const changes = await handleDetect(familyArg);
    printChanges(changes);
    return;
  }

  if (command === 'scan') {
    const compId = parseOption(args, 'component') || args[1] || 'codex-cli';
    const forceFlag = args.includes('--force') || args.includes('--test-run');
    // A manual scan/test is an explicit request to send again. Do not let the
    // previous test-run dedup guard silently turn it into a no-op.
    const bypassDedup = args.includes('--bypass-dedup') || forceFlag;
    const result = await handleScan(compId, {
      force: forceFlag,
      isTestRun: forceFlag,
      bypassDedup,
    });
    console.log(`Scan ${result.scanId} finished with coverage ${result.coverageState}.`);
    return;
  }

  if (command === 'test-run') {
    const familyArg = parseOption(args, 'family');
    const compArg = parseOption(args, 'component');
    const bypassDedup = args.includes('--bypass-dedup');
    await handleTestRun(familyArg, compArg, { bypassDedup });
    return;
  }

  if (command === 'run') {
    const familyArg = parseOption(args, 'family');
    const componentsArg = parseOption(args, 'components');
    const deferApfsDmg = args.includes('--defer-apfs-dmg');
    const deferredToMac = c => needsMac(c.candidate, COMPONENTS[c.componentId]);
    const explicitComponents = componentsArg
      ? componentsArg.split(',').map((s) => s.trim()).filter(Boolean)
      : null;
    const isForcedTest = args.includes('--test-run') || args.includes('--force') || process.env.FORCE_TEST_RUN === 'true';

    if (isForcedTest) {
      console.log(`🧪 Forced test run requested for family: ${familyArg || 'ALL'}...`);
      await handleTestRun(familyArg, null, { bypassDedup: true });
      return;
    }

    requireFamily(familyArg);
    if (deferApfsDmg && !familyArg && !explicitComponents && process.env.GITHUB_ACTIONS === 'true') {
      const { retireGeminiUpdater } = await import('./pipeline/gemini-recovery.mjs');
      try { await retireGeminiUpdater(process.env.STATE_DIR || 'state'); }
      catch (err) { onError('gemini-desktop', err); }
    }
    const automatic = ['repository_dispatch', 'schedule'].includes(process.env.GITHUB_EVENT_NAME);
    const changes = await detectChanges(familyArg, {
      components: explicitComponents, migrateTargets: true, automatic, onError,
    });
    printChanges(changes);
    if (deferApfsDmg && !familyArg && !explicitComponents && !changes.length && new Date().getUTCMinutes() % 15 === 0) {
      const { checkLateNotes } = await import('./pipeline/late-notes.mjs');
      await checkLateNotes();
    }

    let runnableChanges = changes;
    if (deferApfsDmg) {
      const deferred = changes
        .filter((c) => deferredToMac(c))
        .map((c) => c.componentId);
      runnableChanges = changes.filter((c) => !deferredToMac(c));
      if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(
          process.env.GITHUB_OUTPUT,
          `needs_macos=${deferred.length > 0 ? 'true' : 'false'}\nmacos_components=${deferred.join(',')}\n`,
          'utf8',
        );
      }
      if (deferred.length > 0) {
        console.log(`\n🍎 Deferring APFS DMG component(s) to macOS runner: ${deferred.join(', ')}`);
      }
    }

    const scanConcurrency = Number.parseInt(process.env.SCAN_CONCURRENCY || '2', 10);
    await runWithConcurrency(runnableChanges, scanConcurrency, async (change) => {
      try {
        await handleScan(change.componentId, {
          candidate: change.candidate,
          isTestRun: false,
          baselineOnly: change.baselineOnly,
          skipAlert: Boolean(change.skipAlert),
        });
      } catch (scanErr) {
        onError(change.componentId, scanErr);
      }
    });
    return;
  }

  if (command === 'sdk' || command === 'sdk:scan') {
    const { runSdkTracker } = await import('./sdk/tracker.mjs');
    const forceFlag = args.includes('--force') || args.includes('--force-alert') || args.includes('--test-run');
    await runSdkTracker({ forceAlert: forceFlag });
    return;
  }

  if (command === 'dump-urls') {
    const { runUrlDump } = await import('./pipeline/dump_urls.mjs');
    const familyArg = parseOption(args, 'family') || null;
    const outArg = parseOption(args, 'out') || 'reports/url_dump';
    const includeDmg = args.includes('--include-dmg');
    const res = await runUrlDump({ family: familyArg, outDir: outArg, includeDmg });
    console.log(`\n🎉 [Dump URLs] Saved ${res.totalUniqueUrls} unique URLs to ${res.outDir}`);
    return;
  }

  if (command === 'merge-urls') {
    const { mergeUrlDumpDirs } = await import('./pipeline/dump_urls.mjs');
    const inArg = parseOption(args, 'in') || 'reports/partial_dumps';
    const outArg = parseOption(args, 'out') || 'urls_dump';
    const res = mergeUrlDumpDirs(inArg, outArg);
    console.log(`\n🎉 [Merge URLs] Merged ${res.totalUniqueUrls} unique URLs to ${res.outDir}`);
    return;
  }

  console.log(
    `Unknown command: ${command}. Usage: node cli.mjs [detect|scan|run|test-run|audit-sources|recover-reports|sdk|dump-urls|merge-urls] [--family=<id>] [--component=<id>] [--force]`,
  );
}

main().catch((err) => {
  console.error('Fatal CLI Error:', err);
  process.exit(1);
});
