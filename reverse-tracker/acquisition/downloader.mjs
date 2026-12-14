/**
 * Secure Downloader (Section 5)
 * Content-addressed dedup, allowlist enforcement, timeout & retry guards.
 */

import { assertUrlAllowed, fetchAllowed } from '../registry/allowlist.mjs';
import { verifyChecksum, computeSha256 } from './integrity.mjs';

const DEFAULT_TIMEOUT_MS = 60000; // 60 seconds
const DEFAULT_MAX_SIZE_BYTES = 1024 * 1024 * 1024; // 1GB
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// In-memory content-addressed cache (hash -> buffer)
const DEDUP_CACHE = new Map();

/**
 * Download an artifact with security, verification, and dedup.
 *
 * @param {Object} artifact { url, checksum, checksumUrl, target }
 * @param {Object} options { timeoutMs, maxSizeBytes, maxRetries }
 * @returns {Promise<Object>} { buffer, sha256, size, target, url, cached }
 */
export async function downloadArtifact(artifact, options = {}) {
  const { url, checksum, checksumUrl, target } = artifact;
  assertUrlAllowed(url);
  if (checksumUrl) assertUrlAllowed(checksumUrl);

  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxSizeBytes = options.maxSizeBytes || DEFAULT_MAX_SIZE_BYTES;
  const maxRetries = options.maxRetries || 2;

  // Build dates and commit IDs identify releases but cannot authenticate bytes.
  let expectedChecksum = /^(build|commit):/.test(checksum) ? null : checksum;
  let lastError = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      if (!expectedChecksum && checksumUrl) {
        const sidecar = await fetchAllowed(checksumUrl, {
          headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000),
        });
        if (!sidecar.ok) throw new Error(`Checksum HTTP ${sidecar.status}`);
        const digest = (await sidecar.text()).trim().split(/\s+/)[0];
        if (!/^[a-f0-9]{64}$/i.test(digest)) throw new Error('Invalid SHA-256 sidecar');
        expectedChecksum = digest;
      }
      const res = await fetchAllowed(url, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        // npm registry metadata often updates 1-10 minutes before edge CDN nodes replicate the .tgz tarball.
        const isTransientNpm404 = res.status === 404 && url.includes('registry.npmjs.org');
        if (!isTransientNpm404 && ![408, 429].includes(res.status) && res.status >= 400 && res.status < 500) {
          throw new Error(`HTTP ${res.status} client error downloading ${url}`);
        }
        throw new Error(`HTTP ${res.status} ${isTransientNpm404 ? 'transient npm CDN error' : 'server error'} downloading ${url}`);
      }

      // Check Content-Length header against max size
      const cl = res.headers.get('content-length');
      if (cl && parseInt(cl, 10) > maxSizeBytes) {
        throw new Error(`Artifact exceeds max size limit: ${cl} > ${maxSizeBytes} bytes`);
      }

      if (/^text\/html/i.test(res.headers.get('content-type') || '')) {
        throw new Error('Download returned a web page instead of an application');
      }
      const arrayBuffer = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      if (buffer.length > maxSizeBytes) {
        throw new Error(`Downloaded bytes exceed max limit: ${buffer.length} > ${maxSizeBytes}`);
      }

      const sha256 = computeSha256(buffer);

      // Verify checksum if available
      if (expectedChecksum) {
        const check = verifyChecksum(buffer, expectedChecksum);
        if (!check.verified) throw new Error('Unsupported publisher digest');
        if (!check.matched) {
          throw new Error(`Checksum mismatch! Expected: ${check.expected}, Got: ${check.computed}`);
        }
      }

      // Dedup check: store sha256 hash in set (avoid storing entire buffer in memory)
      const isCached = DEDUP_CACHE.has(sha256);
      if (!isCached) {
        DEDUP_CACHE.set(sha256, { size: buffer.length, timestamp: Date.now() });
      }

      return {
        buffer,
        sha256,
        size: buffer.length,
        target,
        url,
        format: artifact.format || artifact.type || 'binary',
        cached: isCached,
        verified: Boolean(expectedChecksum),
      };
    } catch (err) {
      lastError = err;
      if (err.message.includes('client error') || err.message.includes('Checksum mismatch')) {
        // Do not retry permanent errors
        break;
      }
      if (attempt < maxRetries) {
        const backoff = 1000 * Math.pow(2, attempt - 1) + Math.random() * 500;
        await new Promise((r) => setTimeout(r, backoff));
      }
    }
  }

  throw new Error(`Failed to download ${url}: ${lastError?.message}`);
}
