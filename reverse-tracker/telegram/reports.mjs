import fs from 'node:fs';
import path from 'node:path';
import { TELEGRAM_DOCUMENT_LIMIT } from './client.mjs';

// Keep parts independently readable and stable across retries.
function splitReport(file, size, limit) {
  const parts = [];
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(limit);
    let offset = 0;
    while (offset < size) {
      let end = fs.readSync(fd, buf, 0, Math.min(limit, size - offset), offset);
      if (offset + end < size) {
        const newline = buf.lastIndexOf(10, end - 1);
        if (newline >= 0) end = newline + 1;
        else {
          // Leave the last code point for the next part, even if it is complete.
          end--;
          while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
        }
      }
      if (end <= 0) throw new Error('Cannot split Telegram report ' + path.basename(file));
      const part = file.slice(0, -4) + '.part-' + String(parts.length + 1).padStart(3, '0') + '.txt';
      fs.writeFileSync(part, buf.subarray(0, end));
      parts.push(part);
      offset += end;
    }
  } finally {
    fs.closeSync(fd);
  }
  return parts;
}

// Use the same allowlist for live scans and archived delivery recovery.
export function telegramReports(directory, limit = TELEGRAM_DOCUMENT_LIMIT) {
  const names = ['leaks.txt', 'diff.txt', 'strings.txt', 'urls.txt', 'models-and-pricing.txt', 'scan-summary.txt'];
  if (fs.existsSync(path.join(directory, 'changes.txt'))) names.unshift('changes.txt');
  return names.flatMap(name => {
    const file = path.join(directory, name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || !stat.size) throw new Error('Invalid Telegram report ' + name);
    if (stat.size <= limit) return [file];
    if (name === 'strings.txt' && fs.existsSync(file + '.gz')) {
      const gz = fs.lstatSync(file + '.gz');
      if (gz.isFile() && gz.size && gz.size <= limit) return [file + '.gz'];
    }
    return splitReport(file, stat.size, limit);
  });
}
