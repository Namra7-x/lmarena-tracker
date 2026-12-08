/**
 * Bun Single-File Executable (BunFS) Embedded JS Extractor
 * Extracts embedded JavaScript / JSON bundles from Bun-compiled binaries
 * (e.g. Claude Code, OpenCode) without executing the binary.
 */

const BUN_TRAILER = Buffer.from('\n---- Bun! ----\n');
const BUNFS_MARKER = Buffer.from('/$bunfs/');
const NODE_SEA_MARKER = Buffer.from('NODE_SEA_BLOB');
const MAX_CHUNKS = 200;
const MAX_CHUNK_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;

export function isBunExecutable(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 64) return false;
  return buffer.includes(BUN_TRAILER) || buffer.includes(BUNFS_MARKER) || buffer.includes(NODE_SEA_MARKER);
}

/**
 * Extract embedded JS/JSON module payloads from a Bun single-file or Node SEA binary.
 * Returns virtual file descriptors compatible with dispatcher.mjs.
 */
export function extractBunFs(buffer, basePath = 'binary') {
  if (!isBunExecutable(buffer)) return [];

  const files = [];
  const seenOffsets = new Set();
  let totalBytes = 0;

  // Locate BunFS (`// @bun`, `/$bunfs/`) or Node SEA / JS module headers inside binary
  const markers = [
    Buffer.from('// @bun'),
    Buffer.from('//$bunfs/'),
    Buffer.from('/$bunfs/root/'),
    Buffer.from('"use strict";'),
    Buffer.from("'use strict';"),
  ];

  for (const marker of markers) {
    let idx = 0;
    while (files.length < MAX_CHUNKS && totalBytes < MAX_TOTAL_BYTES) {
      const hit = buffer.indexOf(marker, idx);
      if (hit === -1) break;
      idx = hit + marker.length;

      // Snap backward slightly only if inside a `// @bun` header, else start at hit
      const start = hit;
      if (seenOffsets.has(start)) continue;

      // Walk forward until sustained non-UTF8/binary control bytes (excluding \t, \n, \r)
      let end = start;
      let badRun = 0;
      const limit = Math.min(buffer.length, start + MAX_CHUNK_BYTES);
      while (end < limit) {
        const b = buffer[end];
        const printableAsciiOrWs = (b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d;
        const utf8LeadOrCont = b >= 0x80;
        if (printableAsciiOrWs || utf8LeadOrCont) {
          badRun = 0;
        } else {
          badRun++;
          if (badRun >= 4) {
            end -= 3;
            break;
          }
        }
        end++;
      }

      const len = end - start;
      if (len >= 256) {
        seenOffsets.add(start);
        const slice = buffer.subarray(start, end);
        // Only keep slices that look like JS code or JSON rather than random symbol tables
        const head = slice.subarray(0, Math.min(2048, slice.length)).toString('utf8');
        if (/(?:function|const |let |var |import |export |=>|module\.exports|"version")/.test(head)) {
          totalBytes += len;
          const isJson = head.trimStart().startsWith('{') && !head.includes('function');
          files.push({
            path: `${basePath}/bunfs-module-${files.length}.${isJson ? 'json' : 'js'}`,
            buffer: Buffer.from(slice),
            size: len,
            priority: 1,
          });
        }
      }
      idx = Math.max(idx, end);
    }
  }

  return files;
}
