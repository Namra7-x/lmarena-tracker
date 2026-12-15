import { loadComponentState, saveComponentState } from '../state/store.mjs';
import { checkpointState } from '../state/checkpoint.mjs';
import { TelegramClient } from '../telegram/client.mjs';

// The combined artifact digest recorded for the verified updater-only EXE.
// Limit the one-time correction to this exact failed scan, with no uploads.
const updaterDigest = 'dd7aa19d4ef7f5d12ebf764fa9f2bb05079bf14adac57d0160151b50138565c3';

export async function retireGeminiUpdater(stateDir, client) {
  const id = 'gemini-desktop';
  const state = loadComponentState(stateDir, id);
  const pending = state?.pendingDelivery;
  const prior = state?.releaseHistory?.[0];
  if (pending?.artifactSha256 !== updaterDigest || pending.status !== 'PARTIAL' ||
      pending.target !== 'win32-x64' || pending.deliveredFiles?.length !== 0 ||
      !prior?.scanId || prior.version !== state.scannedVersion || prior.version !== state.version ||
      prior.version === pending.version || !state.lastSuccessfulScan) return false;

  let corrected = false;
  if (pending.alertMessageId) {
    const tg = client || new TelegramClient(null, null, 'google', id);
    if (!client && !tg.isConfigured()) throw new Error('Telegram unavailable for Gemini correction');
    const response = await tg.editMessageText(pending.alertMessageId,
      '<b>Gemini Desktop · Windows</b>\nCorrection · The download was Google’s updater. It did not establish a new Gemini release.');
    corrected = response?.ok || /message is not modified/i.test(response?.error);
    if (!corrected && !/message to edit not found|message can.t be edited/i.test(response?.error)) {
      throw new Error('Telegram Gemini correction failed');
    }
  }

  // Restore only the last completed release. Never advance to the wrapper,
  // fabricate receipts, or modify the master archive.
  const entry = { scanId: pending.scanId, version: pending.version, status: 'UPDATER_ONLY',
    deliveredFiles: [], alertCorrected: Boolean(corrected), at: new Date().toISOString() };
  saveComponentState(stateDir, id, {
    ...state, pendingDelivery: null, observedVersion: prior.version,
    alertedVersion: state.deliveredVersion, coverageState: 'COMPLETE', scanId: prior.scanId,
    lastDeliveryStatus: prior.deliveredAt ? 'DELIVERED' : 'BASELINE',
    lastCoverageGaps: [], lastFailureTime: null, analyzerStatus: null, benchmark: null,
    deliveryLedger: [entry, ...(state.deliveryLedger || []).filter(r => r.scanId !== pending.scanId)],
  });
  checkpointState(stateDir, 'google', 'Retired updater-only Gemini alert');
  console.log('Retired Gemini updater-only retry. Retained the last app baseline.');
  return true;
}
