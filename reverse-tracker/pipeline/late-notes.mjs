import fs from 'node:fs';
import path from 'node:path';
import { COMPONENTS } from '../registry/components.mjs';
import { loadComponentState, saveComponentState } from '../state/store.mjs';
import { checkpointState } from '../state/checkpoint.mjs';
import { CHANGELOGS, publisherNotes } from '../sources/changelogs.mjs';
import { TelegramClient } from '../telegram/client.mjs';

// Recheck only versions whose original delivery predates the publisher's notes.
// The scheduled writer already serializes changes to state/all.
export async function checkLateNotes({ stateDir = process.env.STATE_DIR || 'state',
  reportsDir = process.env.REPORTS_DIR || 'reports', now = Date.now(),
  fetchNotes = publisherNotes, telegramClient } = {}) {
  for (const id of Object.keys(CHANGELOGS)) {
    const state = loadComponentState(stateDir, id);
    if (!state || state.pendingDelivery) continue;
    const pending = state.releaseHistory?.filter(r => r.awaitingNotes && r.deliveredAt && !r.notesMessageId &&
      /^\d+\.\d+\.\d+$/.test(r.version) && now - Date.parse(r.deliveredAt) < 7 * 86400000);
    if (!pending?.length) continue;
    const comp = COMPONENTS[id];
    const tg = telegramClient || new TelegramClient(null, null, comp.family, id);
    if (!telegramClient && !tg.isConfigured()) continue;
    // Bound work even when an old release never receives notes.
    const item = pending[Math.floor(now / 900000) % pending.length];
    try {
      const notes = await fetchNotes(id, item.version);
      if (!notes?.lines?.length) continue;
      const title = comp.name + ' · ' + item.version + ' · ' + notes.title;
      const lines = notes.lines.map(s => '• ' + s);
      fs.mkdirSync(reportsDir, { recursive: true });
      const file = path.join(reportsDir, id + '-' + item.version + '-notes.txt');
      fs.writeFileSync(file, [title, '', ...lines, '', notes.source, ''].join('\n'));
      const caption = [title, '', ...lines.slice(0, 2).map(s => s.length > 210 ? s.slice(0, 209) + '…' : s)].join('\n');
      const result = await tg.sendDocument(file, caption, { topicId: tg.getTopicId(comp.family, id) });
      if (!result?.ok || !result.result?.message_id) throw new Error('Telegram delivery unconfirmed');
      for (const release of pending.filter(r => r.version === item.version)) {
        release.notesMessageId = result.result.message_id;
        release.awaitingNotes = false;
      }
    } catch (err) {
      console.warn('Release notes deferred for ' + id + ' ' + item.version + ': ' + err.message);
      continue;
    }
    saveComponentState(stateDir, id, state);
    checkpointState(stateDir, comp.family, 'Delivered notes for ' + id + ' ' + item.version);
  }
}
