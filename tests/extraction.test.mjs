import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { extractTar, extractZip, isSafeRelativePath } from '../reverse-tracker/extraction/archive.mjs';
import { extractAsar, isAsar } from '../reverse-tracker/extraction/asar.mjs';
import { extractBunFs, isBunExecutable } from '../reverse-tracker/extraction/bunfs.mjs';
import { extractSourceMap } from '../reverse-tracker/extraction/sourcemap.mjs';
import { fetchCodexCli } from '../reverse-tracker/sources/openai.mjs';
import { fetchClaudeCode } from '../reverse-tracker/sources/anthropic.mjs';
import { fetchOpenCodeCli } from '../reverse-tracker/sources/other.mjs';
import { generateInsidersCandidates, fetchAntigravityInsiders } from '../reverse-tracker/sources/google.mjs';
import { matchSignalsInText } from '../reverse-tracker/finder/rules.mjs';
import { scoreFinding, TIERS } from '../reverse-tracker/finder/scorer.mjs';
import { isRelevantLabUrl, mergeUrlRecords } from '../reverse-tracker/pipeline/dump_urls.mjs';

test('isSafeRelativePath prevents path traversal (zip-slip)', () => {
  assert.equal(isSafeRelativePath('package.json'), true);
  assert.equal(isSafeRelativePath('dist/index.js'), true);
  assert.equal(isSafeRelativePath('../evil.js'), false);
  assert.equal(isSafeRelativePath('foo/../../evil.js'), false);
  assert.equal(isSafeRelativePath('/etc/passwd'), false);
  assert.equal(isSafeRelativePath('C:\\Windows\\System32'), false);
});

test('extractTar unpacks a valid tar.gz buffer safely', () => {
  // Construct a minimal in-memory TAR header (512 bytes) + 512 bytes data + 1024 zero bytes
  const tarBuf = Buffer.alloc(2048, 0);

  // Filename at 0..100
  tarBuf.write('test-file.txt', 0, 'utf8');
  // File size at 124..136 (octal string: 11 bytes = "00000000013 ")
  tarBuf.write('00000000013 ', 124, 'ascii');
  // Type flag at 156 ('0' for regular file)
  tarBuf.write('0', 156, 'ascii');

  // File content at 512..523
  tarBuf.write('Hello World', 512, 'utf8');

  // Gzip the tar buffer
  const gzipped = zlib.gzipSync(tarBuf);

  const files = extractTar(gzipped);
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'test-file.txt');
  assert.equal(files[0].buffer.toString('utf8'), 'Hello World');
});

test('extractAsar parses Electron ASAR header and extracts file contents', () => {
  const file1Content = Buffer.from('console.log("hello asar");', 'utf8');

  // Create ASAR header JSON
  const headerJson = JSON.stringify({
    files: {
      'index.js': {
        size: file1Content.length,
        offset: '0',
      },
    },
  });
  const headerJsonBuf = Buffer.from(headerJson, 'utf8');

  // ASAR Header: 16 bytes prefix
  const asarBuf = Buffer.alloc(16 + headerJsonBuf.length + file1Content.length);
  asarBuf.writeUInt32LE(4, 0);
  asarBuf.writeUInt32LE(headerJsonBuf.length + 8, 4);
  asarBuf.writeUInt32LE(headerJsonBuf.length + 4, 8);
  asarBuf.writeUInt32LE(headerJsonBuf.length, 12);

  headerJsonBuf.copy(asarBuf, 16);
  file1Content.copy(asarBuf, 16 + headerJsonBuf.length);

  assert.equal(isAsar(asarBuf), true);

  const extracted = extractAsar(asarBuf);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].path, 'index.js');
  assert.equal(extracted[0].buffer.toString('utf8'), 'console.log("hello asar");');
});

test('extractSourceMap parses sourcesContent and filters third party paths', () => {
  const mapJson = JSON.stringify({
    version: 3,
    sources: [
      'webpack:///src/features/super-agent.ts',
      'webpack:///node_modules/lodash/lodash.js',
    ],
    sourcesContent: [
      'export const superAgent = "active";',
      'function lodash() {}',
    ],
  });

  const sources = extractSourceMap(mapJson);
  assert.equal(sources.length, 2);

  const firstParty = sources.find((s) => s.path.includes('super-agent'));
  assert.ok(firstParty);
  assert.equal(firstParty.isFirstParty, true);
  assert.equal(firstParty.content, 'export const superAgent = "active";');

  const thirdParty = sources.find((s) => s.path.includes('lodash'));
  assert.ok(thirdParty);
  assert.equal(thirdParty.isFirstParty, false);
});

test('extractBunFs carves embedded JS modules from Bun single-file binaries', () => {
  const padding = Buffer.alloc(64, 0);
  const jsPayload = Buffer.from(
    '// @bun\n' +
      'const secretModels = ["claude-fable-5-2", "claude-opus-5-5"];\n' +
      'export function getModels() { return secretModels; }\n'.padEnd(320, ' '),
    'utf8'
  );
  const trailer = Buffer.from('\n---- Bun! ----\n', 'utf8');
  const bin = Buffer.concat([padding, jsPayload, Buffer.alloc(16, 0), trailer]);

  assert.equal(isBunExecutable(bin), true);
  const files = extractBunFs(bin, 'claude');
  assert.equal(files.length, 1);
  assert.equal(files[0].priority, 1);
  assert.ok(files[0].path.endsWith('.js'));
  assert.ok(files[0].buffer.toString('utf8').includes('claude-fable-5-2'));
});

test('CLI source adapters resolve early channels and optionalDependencies native binaries', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u === 'https://registry.npmjs.org/@openai/codex') {
        return new Response(
          JSON.stringify({
            'dist-tags': { latest: '0.174.0', alpha: '0.176.0-alpha.39' },
            versions: {
              '0.176.0-alpha.39': {
                dist: { tarball: 'https://registry.npmjs.org/@openai/codex/-/codex-0.176.0-alpha.39.tgz' },
                optionalDependencies: {
                  '@openai/codex-darwin-arm64': 'npm:@openai/codex@0.176.0-alpha.39-darwin-arm64',
                },
              },
              '0.176.0-alpha.39-darwin-arm64': {
                dist: { tarball: 'https://registry.npmjs.org/@openai/codex/-/codex-0.176.0-alpha.39-darwin-arm64.tgz', integrity: 'sha512-abc' },
              },
            },
          }),
          { status: 200 }
        );
      }
      if (u === 'https://downloads.claude.ai/claude-code-releases/latest') {
        return new Response('2.1.339\n', { status: 200 });
      }
      if (u === 'https://registry.npmjs.org/@anthropic-ai/claude-code') {
        return new Response(
          JSON.stringify({ 'dist-tags': { latest: '2.1.337', next: '2.1.339' }, versions: {} }),
          { status: 200 }
        );
      }
      if (u === 'https://downloads.claude.ai/claude-code-releases/2.1.339/manifest.json') {
        return new Response(
          JSON.stringify({ platforms: { 'darwin-arm64': { checksum: 'deadbeef' } } }),
          { status: 200 }
        );
      }
      if (u === 'https://registry.npmjs.org/@opencode/cli') {
        return new Response(
          JSON.stringify({
            'dist-tags': { latest: '2.4.5' },
            versions: { '2.4.5': { dist: { tarball: 'https://registry.npmjs.org/@opencode/cli/-/cli-2.4.5.tgz' } } },
          }),
          { status: 200 }
        );
      }
      if (u === 'https://registry.npmjs.org/@opencode/cli-darwin-arm64/2.4.5') {
        return new Response(
          JSON.stringify({
            version: '2.4.5', dist: { integrity: 'sha512-abc', tarball: 'https://registry.npmjs.org/@opencode/cli-darwin-arm64/-/cli-darwin-arm64-2.4.5.tgz' },
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const codex = await fetchCodexCli();
    assert.equal(codex.version, '0.176.0-alpha.39');
    assert.equal(codex.channel, 'alpha');
    assert.equal(codex.artifacts[0].target, 'darwin-arm64');
    assert.ok(codex.artifacts[0].url.includes('darwin-arm64.tgz'));

    const claude = await fetchClaudeCode();
    assert.equal(claude.version, '2.1.339');
    assert.equal(claude.artifacts[0].target, 'darwin-arm64');
    assert.ok(claude.artifacts[0].url.includes('2.1.339/darwin-arm64/claude'));

    const opencode = await fetchOpenCodeCli();
    assert.equal(opencode.version, '2.4.5');
    assert.equal(opencode.artifacts[0].target, 'darwin-arm64');
    assert.ok(opencode.artifacts[0].url.includes('cli-darwin-arm64'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('context_model_slot promotes unknown codenames out of WEAK SIGNAL without hardcoded prefixes', () => {
  const hits = matchSignalsInText('const cfg = { default_model: "strawberry-9" };', 'cli.js', 'js');
  const found = hits.find((h) => h.value === 'strawberry-9');
  assert.ok(found);
  assert.equal(found.discoveryMethod, 'context_model_slot');

  const scored = scoreFinding(found, { isNewInDiff: true, isFirstEverSeen: true });
  assert.notEqual(scored.tier, TIERS.WEAK_SIGNAL);
  assert.notEqual(scored.tier, TIERS.HIDDEN);
});

test('extractBunFs also extracts Node SEA embedded JS payloads', () => {
  const seaHeader = Buffer.from('NODE_SEA_BLOB\0\0\0', 'utf8');
  const seaJs = Buffer.from(
    '"use strict";\nconst seaModels = ["gpt-6-orion", "claude-fable-5-2"];\nexport const api = "/v1/responses";\n'.padEnd(320, ' '),
    'utf8'
  );
  const bin = Buffer.concat([Buffer.alloc(32, 0), seaHeader, seaJs, Buffer.alloc(16, 0)]);
  assert.equal(isBunExecutable(bin), true);
  const files = extractBunFs(bin, 'node-sea-cli');
  assert.equal(files.length, 1);
  assert.ok(files[0].buffer.toString('utf8').includes('gpt-6-orion'));
});

test('generateInsidersCandidates & fetchAntigravityInsiders resolve newest GCS Insiders build', async () => {
  const cands = generateInsidersCandidates(new Date('2026-12-08T12:00:00Z'), '1.0.20261206010054');
  assert.ok(cands.includes('1.0.20261207010045'));
  assert.ok(!cands.includes('1.0.20261206010054'));

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('1.0.20261207010045')) {
        return new Response(null, { status: 200, headers: { 'content-length': '174492688' } });
      }
      return new Response(null, { status: 404 });
    };
    const res = await fetchAntigravityInsiders(new Date('2026-12-08T12:00:00Z'));
    assert.equal(res.componentId, 'antigravity-insiders');
    assert.equal(res.family, 'google');
    assert.equal(res.version, '1.0.20261207010045');
    assert.ok(res.artifacts.some((a) => a.target === 'darwin-arm64' && a.format === 'zip'));
    assert.ok(res.artifacts.some((a) => a.target === 'win32-x64' && a.format === 'exe'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('extractTar preserves extensionless native binaries under package/vendor/', () => {
  const makeTarEntry = (name, buf) => {
    const header = Buffer.alloc(512, 0);
    header.write(name, 0, 'utf8');
    header.write(buf.length.toString(8).padStart(11, '0') + ' ', 124, 'ascii');
    header.write('0', 156, 'ascii');
    const pad = Buffer.alloc((512 - (buf.length % 512)) % 512, 0);
    return Buffer.concat([header, buf, pad]);
  };
  const fakeMachO = Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), Buffer.from('gpt-6-astra-codex-test')]);
  const tar = Buffer.concat([
    makeTarEntry('package/package.json', Buffer.from('{"name":"@openai/codex"}')),
    makeTarEntry('package/vendor/aarch64-apple-darwin/codex/codex', fakeMachO),
    Buffer.alloc(1024, 0),
  ]);
  const files = extractTar(zlib.gzipSync(tar));
  assert.ok(files.some((f) => f.path === 'package/vendor/aarch64-apple-darwin/codex/codex'));
});

test('dump_urls filters noise and merges/groups lab URLs cleanly', () => {
  assert.equal(isRelevantLabUrl('https://api.openai.com/v1/responses'), true);
  assert.equal(isRelevantLabUrl('https://www.w3.org/2000/svg'), false);
  assert.equal(isRelevantLabUrl('https://example.com/logo.png'), false);
  assert.equal(isRelevantLabUrl('http://localhost:3000/api'), false);

  const merged = mergeUrlRecords([
    {
      url: 'https://api.openai.com/v1/responses',
      family: 'openai',
      source: 'codex-cli',
      file: 'dist/cli.js',
      version: '0.1.0',
    },
    {
      url: 'https://api.openai.com/v1/responses',
      family: 'openai',
      source: 'codex-cli',
      file: 'dist/other.js',
      version: '0.1.0',
    },
    {
      url: 'https://claude.ai/api/internal/flags',
      family: 'anthropic',
      source: 'claude-code',
      file: 'cli.js',
      version: '2.0.0',
    },
  ]);

  assert.equal(merged.flatUrls.length, 2);
  assert.ok(merged.flatUrls.includes('https://api.openai.com/v1/responses'));
  assert.ok(merged.flatUrls.includes('https://claude.ai/api/internal/flags'));
  assert.ok(merged.grouped && typeof merged.grouped === 'object');
  assert.ok(merged.grouped.openai);
  assert.ok(merged.grouped.anthropic);
});
