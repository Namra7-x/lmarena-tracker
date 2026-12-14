// Restore missing documents from one archived, previously announced release.
// Never run discovery, change the comparison baseline or send a new alert.
import fs from 'node:fs';
import path from 'node:path';
import { COMPONENTS } from '../registry/components.mjs';
import { loadComponentState, saveComponentState } from '../state/store.mjs';
import { checkpointState } from '../state/checkpoint.mjs';
import { TelegramClient } from '../telegram/client.mjs';
import { telegramReports } from '../telegram/reports.mjs';
import { sendReportFile } from './scan.mjs';

export async function recoverReports({ stateDir, archiveDir, scanId, telegramClient }) {
  if (!/^[A-Z]{2}-\d{8}-\d{3,}$/.test(scanId)) throw new Error('Invalid recovery scan ID');
  const directory = path.join(archiveDir, scanId);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
  const { componentId, version, artifactSha256 } = manifest;
  if (!Object.hasOwn(COMPONENTS, componentId) || manifest.scanId !== scanId) {
    throw new Error('Unexpected report manifest');
  }
  const comp = COMPONENTS[componentId];
  const state = loadComponentState(stateDir, componentId);
  const record = state?.deliveryLedger?.find(r => r.scanId === scanId && r.version === version);
  const release = state?.releaseHistory?.find(r => r.scanId === scanId && r.version === version);
  if (record?.status !== 'DELIVERED' || record.coverageState !== 'COMPLETE' ||
      !artifactSha256 || release?.artifactSha256 !== artifactSha256 || !release.deliveredAt) {
    throw new Error('Archive does not match a completed release in the delivery ledger');
  }

  const files = telegramReports(directory);
  const tg = telegramClient || new TelegramClient(null, null, comp.family, componentId);
  if (!telegramClient && !tg.isConfigured()) throw new Error('Telegram is not configured');
  const topicId = tg.getTopicId(comp.family, componentId);
  const delivery = { deliveredFiles: [], failedFiles: [] };
  for (const file of files) {
    const name = path.basename(file);
    const receipts = record.deliveredFiles || [];
    if (receipts.includes(name) || (name === 'strings.txt' && receipts.includes('strings.txt.gz'))) continue;
    await sendReportFile({ tg, file, componentName: comp.name, version, topicId, delivery });
    if (delivery.failedFiles.length) throw new Error('Failed to restore ' + name);
    record.deliveredFiles = [...receipts, name];
    record.lastRecoveredAt = new Date().toISOString();
    saveComponentState(stateDir, componentId, state);
    checkpointState(stateDir, comp.family, 'Restored ' + scanId + ' ' + name);
  }
  return delivery.deliveredFiles.map(file => file.name);
}
