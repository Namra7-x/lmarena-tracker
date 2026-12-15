/**
 * Deep scan, exact diff, report generation, and delivery pipeline.
 *
 * Invariants:
 *  - The immediate version-change Telegram message is sent first.
 *  - A delivery ledger/checkpoint is written immediately after that message,
 *    so a killed job resumes instead of sending the same alert again.
 *  - Baseline state only advances after a complete, fully delivered scan.
 *  - Send each report separately and checkpoint every successful upload.
 */

import { rankedArtifacts } from './targets.mjs';
export { selectArtifacts } from './targets.mjs';
import { catalogFindings } from '../extraction/catalog.mjs';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ALL_PRODUCTS, generateScanId } from '../registry/components.mjs';
import { discoverComponent } from '../sources/index.mjs';
import { computeIdentityFingerprint } from '../fingerprint/identity.mjs';
import {
  loadComponentState,
  saveComponentState,
  loadMasterState,
  saveMasterState,
  appendDeliveryLedger,
} from '../state/store.mjs';
import {
  decodeStringSet,
  decodeUrlSet,
  stringHistoryFromState,
  urlHistoryFromState,
  computeReleaseKey,
  diffStringSets,
  mergeStringSets,
} from '../state/baseline.mjs';
import { checkpointState } from '../state/checkpoint.mjs';
import { downloadArtifact } from '../acquisition/downloader.mjs';
import { matchesNativeExecutable } from '../extraction/archive.mjs';
import { appleMessages, mainBundleLabel, decodeResource, releaseMetadata, resourceBudget } from '../extraction/resources.mjs';
import { extractArtifact } from '../extraction/dispatcher.mjs';
import { extractStrings } from '../extraction/strings.mjs';
import { extractApplicationUrls } from '../extraction/urls.mjs';
import { extractSignalsFromAst } from '../extraction/ast.mjs';
import { extractGoMetadata, isGoBinary, parseGoSignals } from '../extraction/go.mjs';
import { extractSourceMapMetadata, extractInlineSourceMaps } from '../extraction/sourcemap.mjs';
import { matchSignalsInText, extractJsonPricingFindings, isValidModelIdentifier, isValidFeatureFlag, isValidAgentTool, isDarkUiNoise, CATEGORIES } from '../finder/rules.mjs';
import { evaluateNoise, isHumanReadableString, isThirdPartyPath } from '../finder/noise.mjs';
import { detectPlatformAsymmetry } from '../finder/asymmetry.mjs';
import { scoreFinding, sortFindings, deduplicateAndClusterFindings } from '../finder/scorer.mjs';
import { interfaceStrings } from '../extraction/interface.mjs';
import { releaseBrief } from '../reports/brief.mjs';
import { CHANGELOGS } from '../sources/changelogs.mjs';
import { publicUpdates } from '../sources/public-updates.mjs';
import { compareFiles } from '../diff/files.mjs';
import { computeExactDiff } from '../diff/engine.mjs';
import { generateReportBundle } from '../reports/bundle.mjs';
import { TelegramClient } from '../telegram/client.mjs';
import { supportedReference, selectHighlights } from '../reports/highlights.mjs';
import { formatImmediateAlert, formatCompletionMessage, platformName } from '../telegram/formatter.mjs';

const STATE_DIR = process.env.STATE_DIR || path.resolve(process.cwd(), 'state');
const REPORTS_DIR = process.env.REPORTS_DIR || path.resolve(process.cwd(), 'reports');
const DOWNLOAD_TIMEOUT_MS = Number.parseInt(process.env.DOWNLOAD_TIMEOUT_MS || '300000', 10);
const MAX_ARTIFACT_BYTES = Number.parseInt(process.env.MAX_ARTIFACT_BYTES || String(1536 * 1024 * 1024), 10);
const MAX_STRING_LENGTH = 4000;

function sleep(ms) {
  if (
    process.env.NODE_ENV === 'test' ||
    process.env.FAST_TIMERS === 'true' ||
    process.env.DISABLE_STATE_CHECKPOINT === 'true'
  ) {
    return new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5)));
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function platformFromTarget(target) {
  const value = String(target || '').toLowerCase();
  if (value.includes('darwin') || value.includes('mac')) return 'darwin';
  if (value.includes('win32') || value.includes('windows')) return 'win32';
  if (value === 'chrome') return 'chrome';
  if (value.includes('linux')) return 'linux';
  return 'all';
}

/**
 * Pick the next scan sequence for today. Two scans of the same component on
 * the same day (for example a retry followed by a new release) must not
 * overwrite each other's report directory.
 */
function nextScanId(componentId, baseline) {
  const now = new Date();
  const datePart = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  const used = [
    baseline?.pendingDelivery?.scanId,
    ...(baseline?.releaseHistory || []).map((entry) => entry.scanId),
    ...(baseline?.deliveryLedger || []).map((entry) => entry.scanId),
  ].filter(Boolean);
  let maxSequence = 0;
  for (const scanId of used) {
    const match = String(scanId).match(new RegExp(`-${datePart}-(\\d+)$`));
    if (match) maxSequence = Math.max(maxSequence, Number.parseInt(match[1], 10));
  }
  return generateScanId(componentId, now, maxSequence + 1);
}

function mergeAnalyzerStatus(target, source) {
  if (!source) return;
  for (const [name, value] of Object.entries(source)) {
    if (!value || value === 'skipped') {
      if (!target[name] || target[name] === 'skipped') target[name] = value || 'skipped';
      continue;
    }
    if (value === 'failed') {
      target[name] = target[name] === 'completed' ? 'completed' : 'failed';
    } else {
      target[name] = 'completed';
    }
  }
}

function makeStringCollector() {
  const allStrings = new Set();
  const stringMeta = new Map();
  const sourceMapStrings = new Set();

  function add(value, platform = 'all', filePath = '', source = 'text', isSourceMap = false) {
    if (typeof value !== 'string') return;
    const clean = value.trim();
    if (clean.length < 4 || clean.length > MAX_STRING_LENGTH) return;
    if (!/[a-zA-Z0-9\p{L}\p{N}]/u.test(clean)) return;

    allStrings.add(clean);
    if (!stringMeta.has(clean)) {
      stringMeta.set(clean, {
        platforms: new Set(),
        filePaths: new Set(),
        source,
      });
    }
    const meta = stringMeta.get(clean);
    if (platform) meta.platforms.add(platform);
    if (filePath) meta.filePaths.add(filePath);
    if (isSourceMap) sourceMapStrings.add(clean);
  }

  return { allStrings, stringMeta, sourceMapStrings, add };
}

function hasOverlongLine(text) {
  return String(text || '').split(/\r?\n/).some((line) => line.length > MAX_STRING_LENGTH);
}

function addTextLines(collector, text, platform, filePath, source = 'text', isSourceMap = false) {
  if (!text) return;
  const lines = String(text).split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length >= 4 && trimmed.length <= MAX_STRING_LENGTH) {
      collector.add(trimmed, platform, filePath, source, isSourceMap);
    }
  }
}

/**
 * Minified bundles and inline source maps often contain a single line much
 * longer than the readable-string cap. Line scanning alone would silently lose
 * all model IDs, flags, and human copy in that line, so fall back to the
 * multi-encoding string scanner for those files only.
 */
function addStringsFromOverlongText(collector, text, buffer, platform, filePath, source = 'text') {
  if (!text || !hasOverlongLine(text)) return;
  for (const item of extractStrings(buffer, { includeUnicode: true, maxLength: MAX_STRING_LENGTH, unpackGlued: false, machoAware: false })) {
    if (item.value.length >= 4 && item.value.length <= MAX_STRING_LENGTH) {
      collector.add(item.value, platform, filePath, source);
    }
  }
}

function processSourceMapBuffer(collector, buffer, filePath, platform, analyzerStatus) {
  if (!buffer) return;
  try {
    const meta = extractSourceMapMetadata(buffer);
    analyzerStatus.sourceMap = 'completed';
    for (const name of meta.names || []) collector.add(name, platform, filePath, 'sourcemap', true);
    for (const file of meta.files || []) {
      addTextLines(collector, file.content, platform, file.path || filePath, 'sourcemap', true);
      if (file.content) {
        addStringsFromOverlongText(
          collector,
          file.content,
          Buffer.from(file.content, 'utf8'),
          platform,
          file.path || filePath,
          'sourcemap',
        );
      }
    }
    return meta;
  } catch {
    analyzerStatus.sourceMap = 'failed';
    return null;
  }
}

function processInlineSourceMaps(collector, buffer, filePath, platform, analyzerStatus) {
  if (!buffer) return;
  try {
    const files = extractInlineSourceMaps(buffer);
    if (files.length > 0) {
      analyzerStatus.sourceMap = 'completed';
      for (const file of files) {
        addTextLines(collector, file.content, platform, file.path || filePath, 'sourcemap', true);
      }
    }
  } catch {
    analyzerStatus.sourceMap = 'failed';
  }
}

function dedupeRawFindings(findings) {
  const map = new Map();
  for (const finding of findings || []) {
    if (!finding || !finding.category || !finding.value) continue;
    const value = String(finding.value).trim();
    if (!value) continue;
    const key = `${finding.category}:${value.toLowerCase()}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        ...finding,
        value,
        platforms: Array.from(new Set(finding.platforms || [])),
        filePaths: [...new Set([...(finding.filePaths || []), finding.filePath].filter(Boolean))],
        contexts: finding.context ? [finding.context] : [],
      });
      continue;
    }
    for (const file of finding.filePaths || [finding.filePath]) {
      if (file && !existing.filePaths.includes(file)) existing.filePaths.push(file);
    }
    existing.platforms = Array.from(new Set([...(existing.platforms || []), ...(finding.platforms || [])]));
    if (finding.context && !existing.contexts.includes(finding.context)) {
      existing.contexts.push(finding.context);
      existing.contexts = existing.contexts.slice(0, 5);
    }
    if (!existing.filePath && finding.filePath) existing.filePath = finding.filePath;
    if (finding.sourceMapAgreement) existing.sourceMapAgreement = true;
    if (finding.related) existing.related = { ...(existing.related || {}), ...finding.related };
  }
  return Array.from(map.values());
}

function buildCoverage({ selectedArtifacts, acquired, extractionGaps, platformsWithFiles, analyzedFileCount, stringCount, analyzerStatus }) {
  const expectedArtifacts = selectedArtifacts.length;
  const downloadedArtifacts = acquired.length;
  const expectedPlatforms = new Set(selectedArtifacts.map((artifact) => platformFromTarget(artifact.target)));
  const macOk = !expectedPlatforms.has('darwin') || platformsWithFiles.has('darwin');
  const winOk = !expectedPlatforms.has('win32') || platformsWithFiles.has('win32');
  const linuxOk = !expectedPlatforms.has('linux') || platformsWithFiles.has('linux');

  let coverageState;
  if (downloadedArtifacts === 0) {
    coverageState = 'FAILED';
  } else if (
    downloadedArtifacts < expectedArtifacts ||
    extractionGaps.length > 0 ||
    analyzedFileCount === 0 ||
    analyzerStatus.sevenZip === 'failed'
  ) {
    coverageState = 'PARTIAL';
  } else {
    coverageState = 'COMPLETE';
  }

  const percentage = expectedArtifacts > 0
    ? Math.round((downloadedArtifacts / expectedArtifacts) * 100)
    : 0;

  return {
    coverageState,
    state: coverageState,
    percentage,
    expectedArtifacts,
    downloadedArtifacts,
    failedArtifacts: expectedArtifacts - downloadedArtifacts,
    analyzedFiles: analyzedFileCount,
    expectedPlatforms: Array.from(expectedPlatforms),
    macOk,
    winOk,
    linuxOk,
    extractionGaps,
  };
}

export async function sendReportFile({ tg, file, componentName, version, topicId, delivery }) {
  const name = path.basename(file);
  const label = {
    'changes.txt': 'Release highlights', 'leaks.txt': 'Product references', 'diff.txt': 'File comparison',
    'strings.txt': 'Build text', 'urls.txt': 'Link inventory', 'models-and-pricing.txt': 'Models and pricing',
    'scan-summary.txt': 'Scan summary',
  }[name.replace(/\.part-\d+|\.gz$/g, '')] || name;
  let sent = false;
  let lastError = null;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await tg.sendDocument(file, `${label} · ${componentName} ${version}`, { topicId, silent: true });
      if (res?.ok === true) {
        sent = true;
        break;
      }
      lastError = res?.error || 'Telegram rejected document';
    } catch (err) {
      lastError = err.message;
    }
    await sleep(500 * attempt);
  }

  if (sent) {
    delivery.deliveredFiles.push({ name, path: file });
    console.log(`   ✓ Uploaded ${name}`);
  } else {
    delivery.failedFiles.push({ name, path: file, error: lastError });
    console.warn(`   ✗ Upload failed for ${name}: ${lastError}`);
  }
  await sleep(350);
}

export function comparisonNote(previousTarget, target, previousCount, count) {
  if (!previousCount) return 'The previous scan had no usable text. Comparisons start with this build.';
  if (!previousTarget) return 'Saved a baseline. The previous platform was unknown.';
  if (previousTarget !== target) {
    const platform = platformName(previousTarget);
    const reason = platform && platform !== platformName(target)
      ? 'The previous scan used ' + platform + '.' : 'The build target changed.';
    return reason + ' Comparisons start with this build.';
  }
  // A major extraction change makes the two text inventories incomparable.
  if (Math.max(count, previousCount) >= 10000 && Math.max(count, previousCount) > Math.min(count, previousCount) * 5) {
    return 'Saved a baseline. The amount of readable text changed too much to compare reliably.';
  }
  return null;
}

/**
 * Perform a full scan for one component. This function is safe to call for a
 * real version change, a resume, or a manual test run.
 */
export async function performScan(componentId, options = {}) {
  const comp = ALL_PRODUCTS[componentId];
  if (!comp) throw new Error(`Unknown component ${componentId}`);

  const isTestRun = Boolean(options.isTestRun || options.force);
  const stateDir = options.stateDir || STATE_DIR;
  const reportsDir = options.reportsDir || REPORTS_DIR;
  const scanStartTime = performance.now();
  const download = options.downloadArtifact || downloadArtifact;
  const extract = options.extractArtifact || extractArtifact;

  let baseline = loadComponentState(stateDir, componentId) || {};
  const candidate = options.candidate || await discoverComponent(componentId);
  if (!candidate?.version) throw new Error(`No version discovered for ${componentId}`);
  if (!Array.isArray(candidate.artifacts) || candidate.artifacts.length === 0) {
    throw new Error(`No downloadable artifacts discovered for ${componentId} ${candidate.version}`);
  }

  const masterState = loadMasterState(stateDir, componentId);
  const releaseKey = computeReleaseKey(componentId, candidate);
  const pending = isTestRun ? null : baseline.pendingDelivery;
  const samePending = Boolean(
    pending &&
    (pending.releaseKey === releaseKey || pending.version === candidate.version) &&
    pending.status !== 'DELIVERED' &&
    pending.alertSent !== false
  );
  const scanId = samePending && pending.scanId ? pending.scanId : nextScanId(componentId, baseline);
  const alreadyAlerted =
    baseline.alertedVersion === candidate.version ||
    baseline.version === candidate.version ||
    baseline.deliveredVersion === candidate.version ||
    samePending;

  if (
    isTestRun &&
    baseline.lastTestAlertVersion === candidate.version &&
    !samePending &&
    !options.bypassDedup
  ) {
    console.log(`ℹ️ [Test Run] ${componentId} already tested on ${candidate.version}. Skipping duplicate test.`);
    return { scanId: baseline.scanId, skipped: true, reason: 'ALREADY_TESTED' };
  }

  const tg = options.telegramClient || new TelegramClient(null, null, comp.family, componentId);
  const topicId = typeof tg.getTopicId === 'function' ? tg.getTopicId(comp.family, componentId) : undefined;

  const baselineOnly = Boolean(options.baselineOnly);
  if (!baselineOnly && process.env.GITHUB_ACTIONS === 'true' && !options.telegramClient && !tg.isConfigured()) {
    throw new Error(`Telegram delivery is not configured for ${componentId}`);
  }
  const skipAlert = baselineOnly || Boolean(options.skipAlert);
  const ranked = rankedArtifacts(candidate, comp);
  // Keep the last CPU for a comparable scan when several builds are ready.
  const preferredTarget = (samePending && pending.target) || baseline.analyzedTarget;
  if (preferredTarget) {
    ranked.sort((a, b) => Number(b.target === preferredTarget) - Number(a.target === preferredTarget));
  }
  if (!ranked.length) throw new Error('No compatible build for this version');
  const shouldAlert = skipAlert
    ? false
    : isTestRun
      ? (baseline.lastTestAlertVersion !== candidate.version || options.bypassDedup)
      : !alreadyAlerted;

  let alertSent = false;
  let alertMessageId = samePending ? pending.alertMessageId || null : null;

  // STEP 1: immediate alert, always before downloading.
  if (shouldAlert) {
    console.log(`📡 Sending immediate alert for ${componentId} ${baseline.version || 'none'} -> ${candidate.version}...`);
    const alertText = formatImmediateAlert({
      componentName: comp.name,
      oldVersion: baseline.version || 'none',
      newVersion: candidate.version,
      targets: [ranked[0].target],
      isTestRun,
    });

    const alertRes = await tg.sendMessage(alertText, { topicId });
    if (alertRes?.ok === true) {
      alertSent = true;
      alertMessageId = alertRes.result?.message_id || null;
      console.log(`   ✓ Immediate alert sent (message ${alertMessageId || 'unknown'}).`);
    } else {
      throw new Error(`Immediate alert failed: ${alertRes?.error || 'unknown Telegram error'}`);
    }

    // Checkpoint immediately. This is the line that prevents duplicate alerts
    // when the job dies during a large download or extraction.
    const alertCheckpoint = {
      ...baseline,
      schemaVersion: 2,
      observedVersion: candidate.version,
      coverageState: baseline.coverageState || 'BASELINE_ONLY',
      alertedVersion: alertSent ? candidate.version : baseline.alertedVersion || null,
      lastTestAlertVersion: isTestRun && alertSent ? candidate.version : baseline.lastTestAlertVersion || null,
      pendingDelivery: {
        scanId,
        version: candidate.version,
        releaseKey,
        status: 'ALERTED',
        alertSent,
        alertMessageId,
        expectedFiles: [],
        deliveredFiles: [],
        failedFiles: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      lastDeliveryStatus: alertSent ? 'ALERT_SENT' : 'ALERT_FAILED',
    };
    if (!isTestRun) {
      saveComponentState(stateDir, componentId, alertCheckpoint);
      checkpointState(stateDir, comp.family, `Alert sent for ${componentId} ${candidate.version}`);
    }
    baseline = alertCheckpoint;
  } else {
    console.log(`ℹ️ No new alert for ${componentId} (${candidate.version}).`);
  }

  // STEP 2: acquisition and extraction.
  const selectedArtifacts = [];
  const attempts = [];
  // A second CPU architecture can still be available during staggered uploads.
  const alternatives = ranked;
  let collector = makeStringCollector();
  const allExtractedUrls = new Map();
  const directFindings = [];
  const unknownCandidates = [];
  const acquired = [];
  const extractionGaps = [];
  const platformsWithFiles = new Set();
  let analyzedFileCount = 0;
  const analyzerStatus = {
    acornAst: 'skipped',
    goReSym: 'skipped',
    sourceMap: 'skipped',
    sevenZip: 'skipped',
    asar: 'skipped',
    tar: 'skipped',
    zip: 'skipped',
    multiEncodingScanner: 'skipped',
  };
  let binaryFilesScanned = 0;
  const filesByDigest = new Map();
  const aliases = new Map();
  const inventory = [];
  const interfaceText = new Set();
  let ignoredFiles = 0;
  let resources = resourceBudget();

  for (const artifact of alternatives) {
    selectedArtifacts.push(artifact);
    let extractCleanup = null;
    try {
      console.log(`   Downloading ${artifact.target} (${artifact.format})...`);
      const dl = await download(artifact, {
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        maxSizeBytes: MAX_ARTIFACT_BYTES,
        maxRetries: 3,
      });
      dl.sha256 = dl.sha256 || crypto.createHash('sha256').update(dl.buffer).digest('hex');
      acquired.push({
        target: artifact.target,
        verified: dl.verified === true,
        format: dl.format,
        size: dl.size ?? dl.buffer?.length,
        sha256: dl.sha256,
        url: dl.url,
      });

      console.log(`   Extracting ${artifact.target}...`);
      const extractResult = extract(dl.buffer, artifact.format, artifact.target, artifact.url, { streamFromDisk: true });
      const { files, status: extractStatus } = extractResult;
      extractCleanup = typeof extractResult.cleanup === 'function' ? extractResult.cleanup : null;
      dl.buffer = null; // Release downloaded compressed artifact buffer immediately to avoid runner OOM
      if (extractStatus?.analyzers) mergeAnalyzerStatus(analyzerStatus, extractStatus.analyzers);
      if (['PARTIAL', 'FAILED'].includes(extractStatus?.coverageState)) {
        extractionGaps.push(`${artifact.target}: extraction partial${extractStatus.error ? ` (${extractStatus.error})` : ''}`);
      }
      if (!files || files.length === 0) {
        extractionGaps.push(`${artifact.target}: no analyzable files extracted`);
      }

      if (extractionGaps.length) throw new Error(extractionGaps.pop());
      const platform = platformFromTarget(artifact.target);
      let nativePayload = false;

      resources = resourceBudget();
      const work = [...files];
      for (const file of work) {
        let fileBuf = file?.buffer || null;
        if (!fileBuf && file?.fullPath && fs.existsSync(file.fullPath)) {
          try {
            fileBuf = fs.readFileSync(file.fullPath);
          } catch {
            extractionGaps.push(`Unreadable file: ${file.path}`);
            continue;
          }
        }
        if (!fileBuf || fileBuf.length === 0) continue;

        if (artifact.nativePackage && matchesNativeExecutable(fileBuf, artifact.target)) {
          nativePayload = true;
          file.priority = 2;
        }
        const lowerPath = String(file.path || '').toLowerCase();
        const isChromiumFrameworkBin = (
          lowerPath.includes('_codesignature/') ||
          /\.(?:css|scss|less|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|car|icns)$/i.test(lowerPath) ||
          lowerPath.includes('electron framework.framework') ||
          lowerPath.includes('squirrel.framework') ||
          lowerPath.includes('mantle.framework') ||
          lowerPath.includes('reactiveobjc.framework') ||
          lowerPath.includes('libffmpeg') ||
          lowerPath.includes('libglesv2') ||
          lowerPath.includes('vk_swiftshader') ||
          lowerPath.endsWith('icudtl.dat') ||
          lowerPath.endsWith('v8_context_snapshot.bin')
        );
        if (isChromiumFrameworkBin) {
          ignoredFiles++;
          fileBuf = null;
          continue;
        }

        const digest = crypto.createHash('sha256').update(fileBuf).digest('hex');
        inventory.push({ path: file.path, bytes: fileBuf.length, sha256: digest, target: artifact.target });
        if (lowerPath.endsWith('.strings')) {
          if (!isThirdPartyPath(file.path)) appleMessages(file.path, fileBuf, resources, interfaceText);
          continue;
        }
        const key = [digest, file.priority, path.extname(lowerPath), isThirdPartyPath(file.path)].join(':');
        const original = filesByDigest.get(key);
        if (original) {
          aliases.get(original).push(file.path);
          continue;
        }
        aliases.set(file.path, []);
        filesByDigest.set(key, file.path);
        platformsWithFiles.add(platform);
        analyzedFileCount++;

        const decoded = decodeResource(file.path, fileBuf, resources);
        if (decoded) {
          work.push(decoded);
          continue;
        }
        const label = releaseMetadata(file.path, fileBuf, resources);
        if (label) inventory.at(-1).label = label;
        if (fileBuf.subarray(0, 8).toString() === 'bplist00') continue;

        // URL / endpoint scanner works on text and binary buffers.
        try {
          const fileUrls = extractApplicationUrls(fileBuf);
          for (const item of fileUrls) {
            if (!item?.url) continue;
            const existing = allExtractedUrls.get(item.url);
            if (!existing) {
              allExtractedUrls.set(item.url, { ...item, platforms: [platform] });
            } else {
              existing.platforms = Array.from(new Set([...existing.platforms, platform]));
            }
          }
        } catch {
          // URL extraction is best-effort per file.
        }

        // Text/config files: keep every line, including minified JSON tables.
        if (file.priority === 1) {
          const text = fileBuf.toString('utf8');
          addTextLines(collector, text, platform, file.path, 'text');
          addStringsFromOverlongText(collector, text, fileBuf, platform, file.path, 'text');
          if (/\.json$/i.test(file.path)) {
            if (!isThirdPartyPath(file.path)) interfaceStrings(file.path, text, interfaceText);
            const catalog = isThirdPartyPath(file.path) ? [] : catalogFindings(text, file.path);
            for (const finding of [...catalog, ...extractJsonPricingFindings(text, file.path, 'json')]) {
              finding.platforms = [platform];
              finding.artifactSha256 = dl.sha256;
              directFindings.push(finding);
              collector.add(finding.value, platform, file.path, 'ast');
            }
          }
        }

        // Binary / executable files: Mach-O section-aware multi-encoding string scanner.
        if (file.priority === 2) {
          binaryFilesScanned++;
          for (const s of extractStrings(fileBuf, { includeUnicode: true, maxLength: MAX_STRING_LENGTH })) {
            if (isHumanReadableString(s.value)) {
              collector.add(s.value, platform, file.path, 'binary');
            }
          }
        }

        // Source maps: sourcesContent is high-value reverse-engineering input
        if (file.path.endsWith('.map')) {
          processSourceMapBuffer(collector, fileBuf, file.path, platform, analyzerStatus);
        } else if (fileBuf.includes('sourceMappingURL=')) {
          processInlineSourceMaps(collector, fileBuf, file.path, platform, analyzerStatus);
        }

        // JavaScript AST (skip third-party node_modules AST churn for speed & precision; text strings are still collected)
        if (/\.(?:[cm]?js|[jt]sx?)$/i.test(file.path) && !isThirdPartyPath(file.path)) {
          try {
            const jsCode = fileBuf.toString('utf8');
            const extracted = extractSignalsFromAst(jsCode, file.path);
            for (const value of extracted.interfaceText || []) {
              if (interfaceText.size >= 100000) break;
              interfaceText.add(value);
            }
            const parser = extracted.parser || 'failed';
            resources.parsers[parser]++;
            if (parser === 'babel') analyzerStatus.babelAst = 'completed';
            if (parser === 'acorn') analyzerStatus.acornAst = 'completed';
            for (const finding of extracted || []) {
              finding.platforms = Array.from(new Set([...(finding.platforms || []), platform]));
              finding.filePath = finding.filePath || file.path;
              finding.artifactSha256 = dl.sha256;
              directFindings.push(finding);
              collector.add(finding.value, platform, file.path, 'ast');
            }
            for (const unknown of extracted?.unknownCandidates || []) {
              unknown.platforms = Array.from(new Set([...(unknown.platforms || []), platform]));
              unknown.artifactSha256 = dl.sha256;
              unknownCandidates.push(unknown);
            }
          } catch {
            resources.parsers.failed++;
          }
        }

        // Go binaries (strictly gated behind binary priority to avoid testing text/JS files)
        if (file.priority === 2 && isGoBinary(fileBuf)) {
          let tmpGoPath = null;
          try {
            tmpGoPath = path.join(os.tmpdir(), `temp-go-${Date.now()}-${path.basename(file.path) || 'bin'}`);
            fs.writeFileSync(tmpGoPath, fileBuf);
            const goMeta = extractGoMetadata(tmpGoPath);
            if (goMeta.status === 'completed') {
              analyzerStatus.goReSym = 'completed';
              for (const value of goMeta.strings || []) {
                if (value && value.length >= 4 && value.length <= MAX_STRING_LENGTH) {
                  collector.add(value, platform, file.path, 'goresym');
                }
              }
              for (const finding of parseGoSignals(goMeta, file.path)) {
                finding.platforms = Array.from(new Set([...(finding.platforms || []), platform]));
                finding.filePath = finding.filePath || file.path;
                finding.artifactSha256 = dl.sha256;
                directFindings.push(finding);
              }
            } else if (goMeta.status === 'failed') {
              analyzerStatus.goReSym = 'failed';
            }
          } catch {
            analyzerStatus.goReSym = 'failed';
          } finally {
            if (tmpGoPath) {
              try { fs.unlinkSync(tmpGoPath); } catch {}
            }
          }
        }

        // Release per-file buffer immediately after scanning
        fileBuf = null;
        if (file.lazyDisk) file.buffer = null;
      }
      if (extractionGaps.length) throw new Error(extractionGaps.pop());
      if (artifact.nativePackage && !nativePayload) {
        throw new Error('No matching native executable in ' + artifact.nativePackage);
      }
      if (!directFindings.length && !Array.from(collector.allStrings).some(value =>
          isHumanReadableString(value) && !evaluateNoise(value).isNoise)) {
        throw new Error('No usable product data in extracted files');
      }
      break;
    } catch (err) {
      const reason = err.message.startsWith(`${artifact.target}:`) ? err.message : `${artifact.target}: ${err.message}`;
      console.warn(reason);
      attempts.push(reason);
      // Never merge half-analyzed data with another platform's history.
      if (artifact === alternatives.at(-1)) {
        extractionGaps.push(reason);
        break;
      }
      selectedArtifacts.length = acquired.length = extractionGaps.length = 0;
      directFindings.length = unknownCandidates.length = inventory.length = 0;
      analyzedFileCount = binaryFilesScanned = ignoredFiles = 0;
      collector = makeStringCollector();
      for (const index of [interfaceText, filesByDigest, aliases, platformsWithFiles, allExtractedUrls]) index.clear();
      for (const name of Object.keys(analyzerStatus)) analyzerStatus[name] = 'skipped';
    } finally {
      if (extractCleanup) extractCleanup();
    }
  }

  const allExtractedStringCount = collector.allStrings.size;
  console.log(`   Total distinct strings extracted: ${allExtractedStringCount}`);

  // STEP 3: clean current set. Noise filtering happens before diff/reporting so
  // the baseline stays compact and the strings report is genuinely readable.
  const currentCleanStrings = [];
  for (const value of collector.allStrings) {
    if (!isHumanReadableString(value)) continue;
    if (evaluateNoise(value).isNoise) continue;
    currentCleanStrings.push(value);
  }
  currentCleanStrings.sort();


  const rawMasterSignals = masterState?.knownSignals || {};
  // Purge stale polluted findings stored in legacy state/all baselines before diffing.
  const isPlausibleStoredSignal = (f) => {
    if (!f || !f.value || !f.category) return false;
    if (String(f.filePath || '').toLowerCase().includes('_codesignature/')) return false;
    if (evaluateNoise(f.value).isNoise) return false;
    if (f.category === CATEGORIES.MODEL_ID && !isValidModelIdentifier(f.value, { isStructuralCatalog: f.discoveryMethod === 'json_model_catalog' || f.discoveryMethod?.startsWith('ast_') })) {
      return false;
    }
    if ((f.category === CATEGORIES.FEATURE_FLAG || f.category === CATEGORIES.EXPERIMENT) && !isValidFeatureFlag(f.value)) {
      return false;
    }
    if (f.category === CATEGORIES.AGENT_MODE && !isValidAgentTool(f.value)) {
      return false;
    }
    if (f.category === CATEGORIES.HIDDEN_COMMAND && (!/^[a-z0-9_-]{2,55}$/i.test(f.value.trim()) || /^[A-Z0-9_]+$/.test(f.value.trim()))) {
      return false;
    }
    if (f.category === CATEGORIES.UI_STRING && isDarkUiNoise(f.value)) {
      return false;
    }
    return true;
  };
  const masterSignals = {};
  for (const [k, v] of Object.entries(rawMasterSignals)) {
    if (isPlausibleStoredSignal(v)) masterSignals[k] = v;
  }

  const previousStrings = masterState.lastVersionStrings ?? decodeStringSet(baseline.stringBaseline);
  const previousTarget = masterState.inventory?.[0]?.target || baseline.analyzedTarget;
  const target = selectedArtifacts[0]?.target;
  const upgradingGoogleMac = ['antigravity-desktop', 'gemini-desktop'].includes(componentId) &&
    target?.startsWith('darwin-') && previousStrings.length && !baseline.macResourcesRead;
  const note = comparisonNote(previousTarget, target, previousStrings.length, currentCleanStrings.length) ||
    (upgradingGoogleMac ? 'Mac resource coverage expanded. Comparisons start with this build.' : null) ||
    (baseline.analyzerStatus?.asar === 'completed' && !baseline.alignedAsar
      ? 'Electron archive alignment changed. Text differences may reflect improved extraction.' : null);
  if (note) console.log('Comparison skipped:', note);
  const stringHistory = mergeStringSets(
    stringHistoryFromState(baseline, baseline.historicalSeenHashes || []),
    masterState.knownStrings || [],
  );
  const stringDiff = diffStringSets(note ? currentCleanStrings : previousStrings, currentCleanStrings, note ? [] : stringHistory);
  console.log(`   Clean strings: ${stringDiff.counts.current} (${stringDiff.counts.added} new, ${stringDiff.counts.removed} removed, ${stringDiff.counts.reintroduced} reintroduced)`);

  // URL delta.
  const currentUrls = Array.from(allExtractedUrls.values());
  const currentUrlValues = currentUrls.map((item) => item.url);
  const previousUrls = masterState.lastVersionUrls ?? decodeUrlSet(baseline.urlBaseline);
  const urlHistory = mergeStringSets(
    urlHistoryFromState(baseline, previousUrls),
    masterState.knownUrls || [],
  );
  const urlDiff = diffStringSets(note ? currentUrlValues : previousUrls, currentUrlValues, note ? [] : urlHistory);
  const addedUrlSet = new Set(urlDiff.added);
  const newUrls = currentUrls.filter((item) => addedUrlSet.has(item.url));
  console.log(`   Endpoints discovered: ${currentUrls.length} (${newUrls.length} new)`);

  const artifactSha256 = acquired.length > 0
    ? crypto.createHash('sha256').update(acquired.map((artifact) => artifact.sha256).sort().join(',')).digest('hex')
    : null;
  const fileDiff = note ? null : compareFiles(masterState.inventory, inventory);
  const identicalBuild = Boolean(!note && artifactSha256 && artifactSha256 === baseline.releaseHistory?.[0]?.artifactSha256 &&
    ((!stringDiff.added.length && !stringDiff.removed.length && !stringDiff.reintroduced.length) ||
      (fileDiff && !fileDiff.changed.length && !fileDiff.added.length && !fileDiff.removed.length)));

  // STEP 4: Delta-First signal matching.
  const stringsToScan = (note || (isTestRun && stringDiff.added.length === 0) || options.fullScan)
    ? currentCleanStrings
    : [...stringDiff.added, ...stringDiff.reintroduced];

  const textFindings = [];
  for (const value of stringsToScan) {
    if (value.length > MAX_STRING_LENGTH) continue;
    const meta = collector.stringMeta.get(value);
    const platform = meta?.platforms?.values().next().value || 'all';
    const filePath = meta?.filePaths?.values().next().value || '';
    const matches = matchSignalsInText(value, filePath, 'string');
    for (const match of matches) {
      match.sourceText = value;
      match.binaryFragment = meta?.source === 'binary' && value.length > 160 && value !== match.value;
      match.filePaths = Array.from(meta?.filePaths || []);
      match.platforms = Array.from(meta?.platforms || [platform]);
      if (collector.sourceMapStrings.has(value)) match.sourceMapAgreement = true;
      textFindings.push(match);
    }
  }

  // Load and re-validate previous baseline signals (automatically strips historical noise)
  const activeKeys = masterState.activeKeys;
  const previousFindings = note ? [] : dedupeRawFindings(Array.isArray(activeKeys)
    ? activeKeys.map(key => masterSignals[key]).filter(Boolean) : [
    ...Object.values(masterSignals).filter(f => !f.lastSeenVersion || f.lastSeenVersion === baseline.version),
    ...(baseline.recentSignals || []),
    ...(baseline.hotSignals || []),
    ...(baseline.knownSignals ? Object.values(baseline.knownSignals) : []),
  ]).filter(isPlausibleStoredSignal);

  // Track historical finding keys (normalized lowercase)
  const historicalFindingValues = new Set([
    ...Object.keys(rawMasterSignals),
    ...stringHistory,
    ...previousFindings.map((f) => `${String(f.category || '').toLowerCase()}:${String(f.value || '').toLowerCase()}`),
    ...previousFindings.map((f) => String(f.value || '').toLowerCase()),
  ]);

  // Identify previously known signals that remain genuinely active in the current release
  const currentStringLookup = new Set(currentCleanStrings);
  const currentLowerLookup = new Set(currentCleanStrings.map((s) => s.toLowerCase()));
  const directKeyLookup = new Set(
    [...textFindings, ...directFindings].map((f) => `${String(f.category || '').toLowerCase()}:${String(f.value || '').toLowerCase()}`)
  );

  const activePreviousFindings = [];
  for (const prev of previousFindings) {
    const prevKey = `${String(prev.category || '').toLowerCase()}:${String(prev.value || '').toLowerCase()}`;
    const prevValLower = String(prev.value || '').toLowerCase();
    const isStillActive = (
      identicalBuild || (prev.sourceText && currentStringLookup.has(prev.sourceText)) ||
      directKeyLookup.has(prevKey) ||
      currentStringLookup.has(prev.value) ||
      currentLowerLookup.has(prevValLower) ||
      (prev.context && (currentStringLookup.has(prev.context) || currentLowerLookup.has(String(prev.context).toLowerCase())))
    );
    if (isStillActive) {
      if (!directKeyLookup.has(prevKey)) {
        const meta = collector.stringMeta.get(prev.sourceText) || collector.stringMeta.get(prev.value) || collector.stringMeta.get(prev.context);
        activePreviousFindings.push({ ...prev, filePath: meta?.filePaths.values().next().value,
          filePaths: [...(meta?.filePaths || [])], platforms: [...(meta?.platforms || [])] });
      }
    }
  }

  // Identical bytes cannot constitute a product change even if a parser
  // upgrade now recognizes additional names. Keep those for future history.
  const allCandidateFindings = dedupeRawFindings(identicalBuild
    ? [...previousFindings, ...directFindings, ...textFindings]
    : [...directFindings, ...textFindings, ...activePreviousFindings]);
  for (const f of allCandidateFindings) {
    if (f.category === CATEGORIES.PRICING && f.related?.model && f.related.model !== 'unknown') {
      f.model ??= f.related.model;
      f.inputPrice ??= f.related.inputPrice;
      f.outputPrice ??= f.related.outputPrice;
    }
    f.independentFiles = f.filePaths.length;
    f.filePaths = [...new Set(f.filePaths.flatMap(file => [file, ...(aliases.get(file) || [])]))].sort();
  }
  const diffResults = computeExactDiff(note || identicalBuild ? allCandidateFindings : previousFindings, allCandidateFindings, historicalFindingValues);
  const allFindings = allCandidateFindings;

  // STEP 5: score, rank, deduplicate, and cluster related findings.
  const keyOf = (finding) => `${String(finding.category || '').toLowerCase()}:${String(finding.value || '').toLowerCase()}`;
  const newKeySet = new Set(diffResults.newFindings.map(keyOf));
  const changedKeySet = new Set(diffResults.changedFindings.map(keyOf));
  const persistentKeySet = new Set(diffResults.persistentFindings.map(keyOf));
  const reintroducedKeySet = new Set(diffResults.reintroducedFindings.map(keyOf));

  const scoredFindings = allFindings.map((finding) => {
    const key = keyOf(finding);
    const valLower = String(finding.value || '').toLowerCase();
    const isMasterKnown = Boolean(masterSignals[key] || masterSignals[valLower]);
    const diffStatus = note ? 'BASELINE' : newKeySet.has(key)
      ? 'NEW'
      : changedKeySet.has(key)
        ? 'CHANGED'
        : persistentKeySet.has(key)
          ? 'PERSISTENT'
          : reintroducedKeySet.has(key)
            ? 'REINTRODUCED'
            : isMasterKnown
              ? 'PERSISTENT'
              : 'NEW';
    return {
      ...scoreFinding(finding, {
        isNewInDiff: diffStatus === 'NEW' || diffStatus === 'CHANGED',
        isFirstEverSeen: !historicalFindingValues.has(valLower) && !historicalFindingValues.has(key) && !isMasterKnown,
      }),
      diffStatus,
      reviewOnly: !supportedReference(finding),
    };
  });
  const sortedScored = sortFindings(scoredFindings);
  const dedupedFindings = deduplicateAndClusterFindings(sortedScored);

  const highlights = selectHighlights(dedupedFindings, diffResults.changedFindings);
  const majorSignals = highlights.filter(f => f.isMajorEarlySignal);

  // Platform asymmetry from the actual per-platform findings.
  const macFindings = allFindings.filter((finding) => (finding.platforms || []).includes('darwin'));
  const winFindings = allFindings.filter((finding) => (finding.platforms || []).includes('win32'));
  const platformAsymmetry = platformsWithFiles.has('darwin') && platformsWithFiles.has('win32')
    ? detectPlatformAsymmetry(macFindings, winFindings) : {};

  // STEP 6: coverage. A successful HTTP download is not complete coverage.
  analyzerStatus.multiEncodingScanner = binaryFilesScanned > 0 ? 'completed' : 'skipped';
  const coverage = buildCoverage({
    selectedArtifacts,
    acquired,
    extractionGaps,
    platformsWithFiles,
    analyzedFileCount,
    stringCount: currentCleanStrings.length,
    analyzerStatus,
  });

  coverage.availableTargets = candidate.artifacts.map(a => a.target);
  coverage.selectedTargets = selectedArtifacts.map(a => a.target);
  coverage.attempts = attempts;
  coverage.ignoredFiles = ignoredFiles;
  coverage.resources = resources;
  coverage.duplicateFiles = inventory.length - analyzedFileCount;
  if (!currentCleanStrings.length && !directFindings.length) {
    extractionGaps.push('No usable strings or structured product data');
    if (coverage.coverageState === 'COMPLETE') coverage.state = coverage.coverageState = 'PARTIAL';
  }
  if (coverage.coverageState !== 'COMPLETE') coverage.percentage = 0;
  coverage.comparisonNote = coverage.coverageState === 'COMPLETE' ? note : 'Incomplete scan. Previous baseline retained.';

  // STEP 7: reports.
  const executionTimeMs = Math.round(performance.now() - scanStartTime);
  const heapUsage = process.memoryUsage();
  const totalExtractedBytes = acquired.reduce((sum, artifact) => sum + (artifact.size || 0), 0);
  const benchmark = {
    executionTimeMs,
    peakMemoryMb: Math.round(heapUsage.heapUsed / 1024 / 1024),
    rssMemoryMb: Math.round(heapUsage.rss / 1024 / 1024),
    totalExtractedBytes,
    totalExtractedStrings: allExtractedStringCount,
    newCleanStringsCount: stringDiff.counts.added,
    endpointsCount: currentUrls.length,
    timestamp: new Date().toISOString(),
  };

  const scanReportsDir = path.join(reportsDir, scanId);
  const updates = !baselineOnly && !isTestRun && coverage.coverageState === 'COMPLETE' &&
    (options.fetchUpdates || process.env.GITHUB_ACTIONS === 'true')
    ? await (options.fetchUpdates || publicUpdates)(componentId, baseline.version, candidate.version) : null;
  const brief = releaseBrief({ current: currentCleanStrings, previous: previousStrings, note, stringDiff,
    history: stringHistory, interfaceText, priorInterface: masterState.interfaceHistory,
    preferLabels: analyzerStatus.asar === 'completed' && target?.startsWith('win32-'),
    metadata: collector.stringMeta, updates, identicalBuild, allowSamples: !note || !previousStrings.length });
  if (candidate.version.startsWith('build-') || componentId === 'cursor-desktop') {
    const windowsVersion = selectedArtifacts[0]?.productVersion;
    brief.bundle = componentId === 'gemini-desktop' && windowsVersion
      ? 'Gemini ' + windowsVersion : mainBundleLabel(inventory);
    if (brief.bundle) brief.text = 'App version · ' + brief.bundle + '\n\n' + brief.text;
  }
  const reportBundle = generateReportBundle(scanReportsDir, {
    scanId,
    componentId,
    family: comp.family,
    version: candidate.version,
    oldVersion: baseline.version || 'unknown',
    versionScheme: candidate.versionScheme || null,
    isTestRun,
    diffResults,
    stringDiff,
    scoredFindings: dedupedFindings,
    highlights,
    componentName: comp.name,
    candidates: allFindings,
    urlsInventory: currentUrls,
    newUrls,
    platformAsymmetry,
    coverage,
    totalExtractedStrings: allExtractedStringCount,
    inventory,
    fileDiff, brief,
    artifactInventory: acquired.map((artifact) => ({
      target: artifact.target,
      verified: artifact.verified,
      format: artifact.format || '',
      size: artifact.size,
      sha256: artifact.sha256,
      url: artifact.url,
    })),
    unknownCandidates,
    artifactSha256,
    analyzerStatus,
    benchmark,
  });

  console.log(`\n📊 Count Check Result:\n${reportBundle.countCheck.text}`);

  // STEP 8: Only publish complete representative builds.
  // Incomplete scans keep the alert ID for the next tick.
  const delivery = {
    status: 'PENDING',
    deliveredFiles: [],
    failedFiles: [],
    completionSent: false,
    completionError: null,
  };
  if (reportBundle.reportFiles.length < 6 || !reportBundle.countCheck.passed) {
    throw new Error('Report bundle is incomplete or inconsistent');
  }
  const message = {
    componentName: comp.name, oldVersion: baseline.version, newVersion: candidate.version,
    coverage, highlights, brief, isTestRun, fileCount: reportBundle.reportFiles.length,
  };
  const quietRebuild = !baselineOnly && !isTestRun && !alertMessageId && !highlights.length &&
    baseline.version === candidate.version && coverage.coverageState === 'COMPLETE';
  if (quietRebuild) {
    delivery.status = 'UNCHANGED';
  } else if (baselineOnly) {
    delivery.status = 'BASELINE';
  } else if (coverage.coverageState !== 'COMPLETE') {
    delivery.status = 'DOWNLOAD_FAILED';
    console.warn(`⚠️ Skipping Telegram delivery for ${componentId} (${candidate.version}): incomplete build (will retry next run).`);
  } else {
    const receipts = new Set(samePending && pending.artifactSha256 === artifactSha256
      ? pending.deliveredFiles : []);
    delivery.deliveredFiles = reportBundle.reportFiles.filter(file => receipts.has(path.basename(file)))
      .map(file => ({ name: path.basename(file), path: file }));
    const remaining = reportBundle.reportFiles.filter(file => !receipts.has(path.basename(file)));
    for (const file of remaining) {
      await sendReportFile({ tg, file, componentName: comp.name, version: candidate.version, topicId, delivery });
      if (delivery.failedFiles.length) break;
      if (isTestRun) continue;
      saveComponentState(stateDir, componentId, {
        ...baseline,
        pendingDelivery: {
          scanId, version: candidate.version, releaseKey, artifactSha256,
          target, status: 'UPLOADING', alertSent: true, alertMessageId, completionSent: false,
          deliveredFiles: delivery.deliveredFiles.map(item => item.name),
          failedFiles: delivery.failedFiles.map(item => item.name),
        },
      });
      checkpointState(stateDir, comp.family, `Receipt ${scanId} ${delivery.deliveredFiles.length}`);
    }

    delivery.status = delivery.failedFiles.length === 0 ? 'DELIVERED' : 'PARTIAL';
    const completionText = formatCompletionMessage(message);
    let completionError = null;
    for (let attempt = 1; attempt <= 3 && !delivery.failedFiles.length; attempt++) {
      try {
        let completionRes = alertMessageId && tg.editMessageText
          ? await tg.editMessageText(alertMessageId, completionText)
          : await tg.sendMessage(completionText, { topicId });
        // Only replace a deleted or permanently uneditable alert. A transient
        // edit error must keep the original message ID for the next attempt.
        if (/message to edit not found|message can.t be edited/i.test(completionRes?.error)) {
          completionRes = await tg.sendMessage(completionText, { topicId });
        }
        if (completionRes?.ok === true || /message is not modified/i.test(completionRes?.error)) {
          completionError = null;
          delivery.completionSent = true;
          break;
        }
        completionError = completionRes?.error || 'Telegram rejected completion message';
      } catch (err) {
        completionError = err.message;
      }
      await sleep(750 * attempt);
    }
    delivery.completionError = completionError;
    if (!delivery.failedFiles.length && !delivery.completionSent) {
      delivery.status = 'COMPLETION_FAILED';
      console.warn(`Could not send completion message: ${completionError}`);
    }
  }

  if (!baselineOnly && alertMessageId && tg.editMessageText &&
      (delivery.status === 'DOWNLOAD_FAILED' || delivery.failedFiles.length)) {
    try {
      await tg.editMessageText(alertMessageId, formatCompletionMessage({ ...message, retrying: true }));
    } catch (err) {
      console.warn('Could not update retry status:', err.message);
    }
  }
  // STEP 9: Bootstrap silently or advance after complete delivery.
  const allFilesDelivered = baselineOnly || quietRebuild || delivery.deliveredFiles.length === reportBundle.reportFiles.length;
  const canAdvance = (
    coverage.coverageState === 'COMPLETE' &&
    allFilesDelivered &&
    (baselineOnly || quietRebuild || delivery.completionSent) &&
    (alertSent || alreadyAlerted || skipAlert)
  );

  const scannedAt = new Date().toISOString();
  const extractionIdentity = computeIdentityFingerprint(candidate);
  const repeatedExtraction = samePending && pending.extractionIdentity === extractionIdentity &&
    pending.failedArtifact === artifactSha256;
  const failures = repeatedExtraction ? (pending.extractionFailures || 0) + 1 : 1;
  const pendingDelivery = canAdvance || baselineOnly ? null : {
    ...(artifactSha256 && coverage.coverageState !== 'COMPLETE' ? {
      extractionIdentity, failedArtifact: artifactSha256, extractionFailures: failures,
      retryAfter: failures < 2 ? null :
        new Date(Date.parse(scannedAt) + Math.min(30, 5 * 2 ** (failures - 2)) * 60000).toISOString(),
    } : {}),
    target,
    artifactSha256: coverage.coverageState !== 'COMPLETE' && samePending ? pending.artifactSha256 : artifactSha256,
    scanId,
    version: candidate.version,
    releaseKey,
    status: coverage.coverageState !== 'COMPLETE'
      ? 'PARTIAL'
      : (delivery.failedFiles.length ? 'DELIVERY_FAILED' : 'COMPLETION_FAILED'),
    alertSent: alertSent || alreadyAlerted || skipAlert,
    alertMessageId,
    expectedFiles: reportBundle.reportFiles.map((file) => path.basename(file)),
    deliveredFiles: coverage.coverageState !== 'COMPLETE' && samePending
      ? pending.deliveredFiles : delivery.deliveredFiles.map((item) => item.name),
    failedFiles: delivery.failedFiles.map((item) => item.name),
    coverageState: coverage.coverageState,
    createdAt: pending?.createdAt || scannedAt,
    updatedAt: scannedAt,
  };

  // Keep all historical keys separate from the immediately preceding inventory.
  const updatedKnownSignals = { ...rawMasterSignals };
  const nextActiveKeys = [];
  for (const f of dedupedFindings) {
    if (f.category && f.value && f.score > 0 && f.status !== 'rejected') {
      const k = `${f.category}:${f.value.toLowerCase()}`;
      nextActiveKeys.push(k);
      updatedKnownSignals[k] = {
        defaultEnabled: f.defaultEnabled,
        gateFunction: f.related?.function ?? f.gateFunction,
        rolloutPercentage: f.related?.rolloutPercentage ?? f.rolloutPercentage,
        model: f.model,
        binaryFragment: f.binaryFragment,
        sourceText: f.sourceText,
        category: f.category,
        value: f.value,
        inputPrice: f.inputPrice ?? f.related?.inputPrice,
        outputPrice: f.outputPrice ?? f.related?.outputPrice,
        score: f.score,
        tier: f.tier,
        activationStatus: f.activationStatus,
        filePath: f.filePath,
        context: typeof f.context === 'string' ? f.context.slice(0, 300) : '',
        url: f.url || null,
        discoveryMethod: f.discoveryMethod || null,
        firstSeenVersion: updatedKnownSignals[k]?.firstSeenVersion || candidate.version,
        lastSeenVersion: candidate.version,
        modifiedAt: scannedAt,
      };
    }
  }

  const releaseHistory = canAdvance
    ? [{
        version: candidate.version,
        releaseKey,
        scanId,
        scannedAt,
        deliveredAt: baselineOnly || quietRebuild ? null : scannedAt,
        awaitingNotes: Boolean(!baselineOnly && !quietRebuild && !updates && !isTestRun &&
          Object.hasOwn(CHANGELOGS, componentId) && candidate.version !== baseline.version),
        artifactSha256,
        target, comparisonNote: note,
        stringCount: stringDiff.counts.current,
        urlCount: currentUrls.length,
      }, ...(baseline.releaseHistory || [])].slice(0, 100)
    : (baseline.releaseHistory || []);

  // Store compact entries in <componentId>.json while keeping
  // complete string baselines, URL history, and signal archive inside gzipped _master.json.gz.
  const shrinkForState = (sig) => ({
    category: sig.category,
    value: sig.value,
    score: sig.score,
    tier: sig.tier,
    activationStatus: sig.activationStatus,
    diffStatus: sig.diffStatus,
    filePath: sig.filePath || '',
    discoveryMethod: sig.discoveryMethod || null,
    isMajorEarlySignal: Boolean(sig.isMajorEarlySignal),
    platforms: sig.platforms || [],
  });
  const compactRecentSignals = dedupedFindings
    .filter((f) => f.score > 0 && f.status !== 'rejected')
    .slice(0, 500)
    .map(shrinkForState);
  const compactHotSignals = majorSignals.slice(0, 100).map(shrinkForState);

  const nextState = {
    ...baseline,
    schemaVersion: 2,
    componentId,
    version: canAdvance ? candidate.version : (baseline.version || candidate.version),
    observedVersion: candidate.version,
    scannedVersion: canAdvance ? candidate.version : baseline.scannedVersion,
    availableTargets: canAdvance ? coverage.availableTargets : baseline.availableTargets,
    ...(comp.type === 'extension' && canAdvance ? { extensionManifest: candidate.extensionManifest } : {}),
    macResourcesRead: canAdvance ? target?.startsWith('darwin-') : baseline.macResourcesRead,
    checkedInstaller: canAdvance || baseline.checkedInstaller,
    alignedAsar: canAdvance ? analyzerStatus.asar === 'completed' : baseline.alignedAsar,
    analyzedTarget: canAdvance ? selectedArtifacts[0].target : baseline.analyzedTarget,
    analyzedChecksum: canAdvance ? selectedArtifacts[0].checksum : baseline.analyzedChecksum,
    deliveredVersion: canAdvance && !baselineOnly ? candidate.version : (baseline.deliveredVersion || null),
    alertedVersion: baselineOnly ? null : (alertSent || alreadyAlerted) ? candidate.version : (baseline.alertedVersion || null),
    releaseId: canAdvance ? candidate.releaseId : (baseline.releaseId || candidate.releaseId),
    releaseKey: canAdvance ? releaseKey : (baseline.releaseKey || releaseKey),
    channel: candidate.channel || baseline.channel || 'stable',
    versionScheme: candidate.versionScheme || baseline.versionScheme || null,
    identityFingerprint: canAdvance
      ? (candidate.identityFingerprint || computeIdentityFingerprint(candidate))
      : (baseline.identityFingerprint || computeIdentityFingerprint(candidate)),
    diagnosticFingerprint: null,
    scanId,
    coverageState: coverage.coverageState,
    analyzerStatus,
    lastSuccessfulScan: canAdvance ? scannedAt : (baseline.lastSuccessfulScan || null),
    lastFailureTime: canAdvance ? null : scannedAt,
    lastDeliveryStatus: baselineOnly ? (canAdvance ? 'BASELINE' : 'BASELINE_INCOMPLETE') : canAdvance ? delivery.status : pendingDelivery?.status || 'FAILED',
    lastTestAlertVersion: isTestRun && (alertSent || alreadyAlerted)
      ? candidate.version
      : (baseline.lastTestAlertVersion || null),
    pendingDelivery,
    deliveryLedger: baselineOnly ? baseline.deliveryLedger : appendDeliveryLedger(baseline, {
      scanId,
      version: candidate.version,
      status: pendingDelivery?.status || delivery.status,
      coverageState: coverage.coverageState,
      deliveredFiles: pendingDelivery?.deliveredFiles || delivery.deliveredFiles.map(item => item.name),
      failedFiles: pendingDelivery?.failedFiles || [],
      at: scannedAt,
    }),
    releaseHistory,
    hotSignals: canAdvance ? compactHotSignals : (baseline.hotSignals || []).filter(isPlausibleStoredSignal).slice(0, 100).map(shrinkForState),
    recentSignals: canAdvance ? compactRecentSignals : (baseline.recentSignals || []).filter(isPlausibleStoredSignal).slice(0, 500).map(shrinkForState),
    knownSignals: {},
    historicalSeenHashes: [],
    historicalSeenUrls: [],
    stringBaseline: null,
    stringHistory: null,
    urlBaseline: null,
    urlHistory: null,
    lastCoverageGaps: coverage.extractionGaps,
    benchmark: { executionTimeMs, peakMemoryMb: benchmark.peakMemoryMb },
  };

  if (canAdvance && !isTestRun) {
    masterState.interfaceHistory = [...new Set([...(masterState.interfaceHistory || []), ...interfaceText])];
    masterState.inventory = inventory;
    masterState.activeKeys = nextActiveKeys;
    masterState.knownSignals = updatedKnownSignals;
    masterState.lastVersionStrings = currentCleanStrings;
    masterState.knownStrings = mergeStringSets(masterState.knownStrings || [], currentCleanStrings);
    masterState.lastVersionUrls = currentUrlValues;
    masterState.knownUrls = mergeStringSets(masterState.knownUrls || [], currentUrlValues);
    masterState.releaseHistory = [
      {
        version: candidate.version,
        releaseKey,
        scanId,
        scannedAt,
        newCount: diffResults.newFindings.length,
        changedCount: diffResults.changedFindings.length,
      },
      ...(masterState.releaseHistory || []),
    ].slice(0, 100);
    saveMasterState(stateDir, componentId, masterState);
  }
  if (!isTestRun) {
    saveComponentState(stateDir, componentId, nextState);
    checkpointState(stateDir, comp.family, `Scan ${scanId} ${canAdvance ? 'delivered' : 'pending'}`);
  }

  if (isTestRun) {
    console.log('Test scan complete. Production history unchanged.');
  } else if (canAdvance) {
    console.log(`✅ Deep scan complete for ${componentId} (${scanId}). Baseline advanced (COMPLETE).`);
  } else {
    console.warn(`⚠️ Scan for ${componentId} did not advance baseline: coverage=${coverage.coverageState}, filesFailed=${delivery.failedFiles.length}, completion=${delivery.completionSent}.`);
  }

  return {
    scanId,
    candidate,
    diffResults,
    stringDiff,
    reportBundle,
    coverage,
    coverageState: coverage.coverageState,
    analyzerStatus,
    delivery,
    pendingDelivery,
    executionTimeMs,
  };
}

export { STATE_DIR, REPORTS_DIR };
