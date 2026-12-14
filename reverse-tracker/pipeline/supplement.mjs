// A one-document correction for a completed report whose older comparison
// target was unknown. Never replace the saved comparison or re-alert.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { COMPONENTS } from '../registry/components.mjs';
import { loadComponentState, loadMasterState, saveComponentState } from '../state/store.mjs';
import { checkpointState } from '../state/checkpoint.mjs';
import { TelegramClient } from '../telegram/client.mjs';
import { publicUpdates } from '../sources/public-updates.mjs';
import { releaseBrief } from '../reports/brief.mjs';

export async function supplementReports({ stateDir, reportsDir, request, prepareHistory, telegramClient,
  fetchUpdates = publicUpdates }) {
  if (!/^[a-f0-9]{40} [A-Z]{2}-\d{8}-\d{3,}(?:,[A-Z]{2}-\d{8}-\d{3,})*$/.test(request || '')) {
    throw new Error('Expected previous state SHA followed by scan IDs');
  }
  const [ref, scans] = request.split(' ');
  const git = args => execFileSync('git', args, { cwd: stateDir, maxBuffer: 96 * 1024 ** 2, timeout: 90000 });
  git(['fetch', '--depth=1', '--filter=blob:none', 'origin', ref]);
  for (const scanId of new Set(scans.split(','))) {
    const id = Object.keys(COMPONENTS).find(key => loadComponentState(stateDir, key)?.releaseHistory?.[0]?.scanId === scanId);
    if (!id) throw new Error('No matching current release for ' + scanId);
    const state = loadComponentState(stateDir, id);
    const [release, previous] = state.releaseHistory;
    const record = state.deliveryLedger?.find(r => r.scanId === scanId && r.version === release.version);
    if (!release.comparisonNote || !release.deliveredAt || state.pendingDelivery || record?.status !== 'DELIVERED' ||
        record.coverageState !== 'COMPLETE' || !previous?.scanId || !record.deliveredFiles?.length) {
      throw new Error('Expected a completed baseline report');
    }
    if (record.deliveredFiles.includes('changes.txt')) continue;
    prepareHistory(id);
    const master = loadMasterState(stateDir, id);
    const before = JSON.parse(gunzipSync(git(['show', ref + ':' + id + '_master.json.gz'])));
    if (master.releaseHistory[0]?.scanId !== scanId || before.releaseHistory[0]?.scanId !== previous.scanId ||
        before.releaseHistory[0]?.version !== previous.version || !before.lastVersionStrings?.length ||
        master.lastVersionStrings?.length !== release.stringCount) throw new Error('Mismatched comparison archives');
    const updates = await fetchUpdates(id, previous.version, release.version);
    const brief = releaseBrief({ current: master.lastVersionStrings, previous: before.lastVersionStrings,
      inventory: master.inventory, note: release.comparisonNote, updates });
    if (!updates && !brief.samples.length) throw new Error('No useful supplement for ' + scanId);
    const comp = COMPONENTS[id];
    const title = comp.name + ' · ' + previous.version + ' → ' + release.version;
    const folder = path.join(reportsDir, scanId);
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'changes.txt');
    fs.writeFileSync(file, title + '\n' + release.target + ' · ' + scanId + '\n\n' + brief.text);
    const lines = updates?.lines || brief.samples;
    const caption = ['📎 Report update · ' + title, '', updates?.title || brief.label,
      ...lines.slice(0, 2).map(line => '• ' + line.slice(0, 180)), '',
      'The older scan lacked platform details. These clues don’t confirm a rollout.', brief.stats].join('\n');
    const tg = telegramClient || new TelegramClient(null, null, comp.family, id);
    if (!telegramClient && !tg.isConfigured()) throw new Error('Telegram is not configured');
    const result = await tg.sendDocument(file, caption, { topicId: tg.getTopicId(comp.family, id) });
    if (!result?.ok || !result.result?.message_id) throw new Error('Telegram did not confirm ' + scanId);
    record.deliveredFiles.push('changes.txt');
    record.supplementMessageId = result.result.message_id;
    saveComponentState(stateDir, id, state);
    checkpointState(stateDir, comp.family, 'Supplemented ' + scanId);
  }
}
