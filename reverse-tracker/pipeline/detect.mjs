/**
 * Change detection stage.
 *
 * Keeps the original workflow behavior (no files unless a real release changed)
 * while fixing three bugs:
 *  1. ETag/header flaps are not releases.
 *  2. A version that was alerted but not delivered is resumed, never skipped.
 *  3. The automatic "one-time test" queue was removed; manual test-run is the
 *     only way to force a test message.
 */

import path from 'node:path';
import { FAMILIES, COMPONENTS, generateScanId } from '../registry/components.mjs';
import { discoverComponent } from '../sources/index.mjs';
import { classifyChange, CHANGE_TYPE } from '../fingerprint/classifier.mjs';
import { computeIdentityFingerprint } from '../fingerprint/identity.mjs';
import { loadComponentState, saveComponentState } from '../state/store.mjs';
import {
  computeReleaseKey,
  encodeStringSet,
  encodeUrlSet,
  decodeStringSet,
} from '../state/baseline.mjs';

const STATE_DIR = process.env.STATE_DIR || path.resolve(process.cwd(), 'state');

function migrateLegacyBaseline(baseline) {
  if (!baseline) return { state: baseline, changed: false };
  let changed = false;
  const next = { ...baseline };

  // Current scans intentionally keep large sets exclusively in the master archive.
  if (next.schemaVersion === 2 && next.scannedVersion && !next.stringBaseline) {
    return { state: baseline, changed: false };
  }
  if (!next.stringBaseline) {
    next.stringBaseline = encodeStringSet(next.historicalSeenHashes || []);
    next.stringHistory = encodeStringSet(next.historicalSeenHashes || []);
    changed = true;
  }
  if (!next.stringHistory) {
    next.stringHistory = encodeStringSet(decodeStringSet(next.stringBaseline, []));
    changed = true;
  }
  if (!next.urlBaseline) {
    next.urlBaseline = encodeUrlSet(next.historicalSeenUrls || []);
    next.urlHistory = encodeUrlSet(next.historicalSeenUrls || []);
    changed = true;
  }
  if (!next.urlHistory) {
    next.urlHistory = encodeUrlSet(next.historicalSeenUrls || []);
    changed = true;
  }
  if (next.schemaVersion !== 2) {
    next.schemaVersion = 2;
    changed = true;
  }
  if (next.deliveredVersion === undefined && next.alertedVersion && next.version === next.alertedVersion) {
    next.deliveredVersion = next.version;
    changed = true;
  }
  return { state: next, changed };
}

function initializeBaseline(componentId, candidate) {
  const identityFingerprint = computeIdentityFingerprint(candidate);
  return {
    schemaVersion: 2,
    componentId,
    version: candidate.version,
    observedVersion: candidate.version,
    scannedVersion: null,
    deliveredVersion: null,
    alertedVersion: null,
    releaseId: candidate.releaseId,
    releaseKey: computeReleaseKey(componentId, candidate),
    channel: candidate.channel || 'stable',
    versionScheme: candidate.versionScheme || null,
    identityFingerprint,
    diagnosticFingerprint: null,
    scanId: generateScanId(componentId),
    coverageState: 'BASELINE_ONLY',
    lastSuccessfulScan: null,
    lastFailureTime: null,
    lastDeliveryStatus: null,
    lastTestAlertVersion: null,
    analyzerStatus: null,
    pendingDelivery: null,
    deliveryLedger: [],
    releaseHistory: [],
    hotSignals: [],
    recentSignals: [],
    historicalSeenHashes: [],
    historicalSeenUrls: [],
    stringBaseline: encodeStringSet([]),
    stringHistory: encodeStringSet([]),
    urlBaseline: encodeUrlSet([]),
    urlHistory: encodeUrlSet([]),
    lastCoverageGaps: [],
  };
}

function silentSyncBaseline(stateDir, componentId, baseline, candidate, classification) {
  return saveComponentState(stateDir, componentId, {
    ...baseline,
    schemaVersion: 2,
    version: candidate.version,
    observedVersion: candidate.version,
    scannedVersion: baseline.scannedVersion || null,
    deliveredVersion: baseline.deliveredVersion || null,
    alertedVersion: baseline.alertedVersion || null,
    releaseId: candidate.releaseId,
    releaseKey: computeReleaseKey(componentId, candidate),
    channel: candidate.channel || baseline.channel || 'stable',
    versionScheme: candidate.versionScheme || baseline.versionScheme || null,
    identityFingerprint: classification.identityFingerprint,
    diagnosticFingerprint: classification.diagnosticFingerprint,
  });
}

export async function detectChanges(familyId = null, options = {}) {
  const stateDir = options.stateDir || STATE_DIR;
  const fetcher = options.fetcher || discoverComponent;
  const componentsToCheck = options.components || (familyId
    ? FAMILIES[familyId]?.components || []
    : Object.keys(COMPONENTS));

  console.log(`\n🔍 [Detect] Checking components for family: ${familyId || 'ALL'}`);
  if (!componentsToCheck.length || componentsToCheck.some(id => !Object.hasOwn(COMPONENTS, id))) {
    throw new Error('Unknown tracker family or component');
  }
  const changes = [];
  const firstRuns = [];
  const migrations = [];

  await Promise.all(componentsToCheck.map(async (compId) => {
    try {
      const loaded = loadComponentState(stateDir, compId);
      const migration = migrateLegacyBaseline(loaded);
      let baseline = migration.state;
      if (baseline && migration.changed) {
        saveComponentState(stateDir, compId, baseline);
      }

      const candidate = await fetcher(compId, { baseline });
      if (!candidate || !candidate.version) {
        throw new Error('Discovery returned no version');
      }

      if (candidate.pendingPublication) {
        console.log('::notice::' + compId + ' ' + candidate.version + ' is publishing native packages. Retrying next tick.');
        return;
      }
      const classification = classifyChange(baseline, candidate);
      const releaseKey = computeReleaseKey(compId, candidate);
      const pending = baseline?.pendingDelivery;
      const pendingResume = Boolean(
        pending &&
        (pending.releaseKey === releaseKey || pending.version === candidate.version) &&
        pending.status !== 'DELIVERED' &&
        pending.alertSent !== false
      );
      const legacyResume = Boolean(
        baseline?.alertedVersion === candidate.version &&
        baseline?.deliveredVersion !== candidate.version
      );
      const queue = (extra = {}) => changes.push({
        componentId: compId, family: COMPONENTS[compId].family, candidate, baseline, classification, ...extra,
      });
      // Keep polling the publisher every minute. Only defer the expensive
      // re-extraction of the same repeatedly failing package.
      if (options.automatic && pendingResume && pending.status === 'PARTIAL' &&
          pending.releaseKey === releaseKey && pending.extractionIdentity === computeIdentityFingerprint(candidate) &&
          Date.parse(pending.retryAfter) > Date.now()) {
        console.warn('::warning::' + compId + ' extraction still pending. Retrying after ' + pending.retryAfter);
        return;
      }
      if (pendingResume || legacyResume) {
        queue({ resume: true, skipAlert: true });
        return;
      }

      if (classification.changeType === CHANGE_TYPE.FIRST_RUN) {
        baseline = initializeBaseline(compId, candidate);
        saveComponentState(stateDir, compId, baseline);
        firstRuns.push({ componentId: compId, version: candidate.version });
      }
      // Bootstrap a real inventory without announcing all historical content.
      if (baseline?.version === candidate.version && !pending &&
          ['BASELINE_ONLY', 'PARTIAL', 'FAILED'].includes(baseline.coverageState)) {
        queue({ baselineOnly: true, skipAlert: true });
        return;
      }

      const refreshAsar = baseline?.analyzerStatus?.asar === 'completed' &&
        !baseline.alignedAsar && candidate.releaseId === baseline.releaseId;
      const refreshInstaller = compId === 'antigravity-insiders' && baseline?.analyzedTarget === 'win32-x64' &&
        baseline.releaseHistory?.[0]?.stringCount < 5000 && !baseline.checkedInstaller;
      // New Mac readers would otherwise make old labels and bundled helper
      // strings look like additions in the next Google release.
      const refreshMacResources = ['antigravity-desktop', 'gemini-desktop'].includes(compId) &&
        baseline?.analyzedTarget?.startsWith('darwin-') && !baseline.macResourcesRead &&
        baseline.releaseId === candidate.releaseId;
      if (options.migrateTargets && (!baseline?.analyzedTarget || refreshAsar || refreshInstaller || refreshMacResources) && baseline?.scannedVersion === candidate.version &&
          baseline.version === candidate.version && !pending && baseline.coverageState === 'COMPLETE') {
        migrations.push({ componentId: compId, family: COMPONENTS[compId].family, candidate, baseline, classification,
          baselineOnly: true, skipAlert: true });
        return;
      }

      // Rebuild known Linux and wrapper baselines silently, once per product.
      if (baseline?.version === candidate.version && !pending &&
          (/^(linux-|all$)/.test(baseline.analyzedTarget) ||
           (compId === 'antigravity-desktop' && !COMPONENTS[compId].primaryTargets.includes(baseline.analyzedTarget)))) {
        queue({ baselineOnly: true, skipAlert: true });
        return;
      }

      if (compId === 'antigravity-desktop' && baseline?.version === candidate.version) {
        if (baseline.releaseId !== candidate.releaseId) {
          // A new execution can replace an installer under the same version.
          // Do not replay an older execution during CDN propagation.
          if (!baseline.releaseHistory?.some(entry => entry.releaseKey === releaseKey)) {
            queue({ skipAlert: true, rebuild: true });
          }
          return;
        }
      }

      // Compare publisher digests for the previously analyzed target only.
      // Ignore signed URL churn, replica headers and unrelated CPU builds.
      const digest = candidate.artifacts?.find(a => a.target === baseline?.analyzedTarget)?.checksum;
      // npm SRI and GitHub SHA-256 cannot be compared with each other.
      const scheme = value => /^(sha(?:256|512)[:-])/i.exec(value)?.[1] ||
        (/^(?:[a-f0-9]{64}|[a-f0-9]{128})$/i.test(value) ? value.length : null);
      if (baseline?.version === candidate.version && scheme(digest) &&
          scheme(digest) === scheme(baseline.analyzedChecksum) &&
          digest !== baseline.analyzedChecksum) {
        queue({ skipAlert: true, rebuild: true });
        return;
      }

      if (classification.changeType === CHANGE_TYPE.NO_CHANGE || classification.changeType === CHANGE_TYPE.DIAGNOSTIC_DRIFT) {
        console.log(`  ✓ ${compId}: Unchanged (${candidate.version})${classification.changeType === CHANGE_TYPE.DIAGNOSTIC_DRIFT ? ` · ${classification.reason}` : ''}`);
        // Never rewrite state files solely for volatile diagnostic header drift;
        // avoids committing multi-MB JSON files to state/all every 1 minute.
        return;
      }

      if (baseline?.alertedVersion === candidate.version) {
        if (
          baseline.deliveredVersion === candidate.version ||
          (baseline.version === candidate.version && !pending)
        ) {
          console.log(`  ℹ️ ${compId}: Version ${candidate.version} already delivered. Syncing identity silently.`);
          silentSyncBaseline(stateDir, compId, baseline, candidate, classification);
        } else {
          console.log(`  ↻ ${compId}: Version ${candidate.version} was alerted but not delivered. Resuming.`);
          changes.push({
            componentId: compId,
            family: COMPONENTS[compId].family,
            candidate,
            baseline,
            classification,
            resume: true,
            skipAlert: true,
          });
        }
        return;
      }

      // A same-version artifact/commit flap is a CDN/replica change, not a new
      // release. Do not alert or rescan; just move the identity forward.
      if (
        classification.changeType === CHANGE_TYPE.BYTE_CHANGE &&
        baseline &&
        baseline.version === candidate.version
      ) {
        console.log(`  🔄 ${compId}: Same version ${candidate.version} with changed artifact identity; syncing silently.`);
        silentSyncBaseline(stateDir, compId, baseline, candidate, classification);
        return;
      }

      console.log(`  🚨 ${compId}: ${classification.changeType} -> ${classification.reason}`);
      changes.push({
        componentId: compId,
        family: COMPONENTS[compId].family,
        candidate,
        baseline,
        classification,
        resume: false,
      });
    } catch (err) {
      options.onError?.(compId, err);
      console.error(`  ✗ Error checking ${compId}: ${err.message}`);
    }
  }));

  if (firstRuns.length > 0) {
    console.log(`📡 Baseline requested silently for ${firstRuns.length} component(s). Zero messages sent.`);
  }

  // Avoid a burst of large downloads or delaying an actual release.
  if (!changes.length && migrations.length) return migrations.slice(0, 1);
  return changes;
}

export { STATE_DIR };
