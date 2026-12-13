import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { detectChanges } from '../reverse-tracker/pipeline/detect.mjs';
import { performScan, selectArtifacts } from '../reverse-tracker/pipeline/scan.mjs';
import { loadComponentState } from '../reverse-tracker/state/store.mjs';

// These tests intentionally inject a downloader/extractor so they never touch
// the network. The checkpoint helper is a no-op outside Actions anyway.
process.env.DISABLE_STATE_CHECKPOINT = 'true';

const COMPONENT = 'codex-cli';

function makeCandidate(version) {
  return {
    componentId: COMPONENT,
    family: 'openai',
    version,
    stableVersion: version,
    versionScheme: 'semver',
    releaseId: `@openai/codex@${version}`,
    channel: 'stable',
    artifacts: [
      {
        target: 'all',
        url: `https://registry.npmjs.org/@openai/codex/-/codex-${version}.tgz`,
        format: 'tgz',
        type: 'tarball',
      },
    ],
    metadata: { npmPublished: '2026-11-16T00:00:00.000Z' },
  };
}

function makeExtractor({ withFlag = false } = {}) {
  return () => {
    const lines = [
      '{"model":"gpt-5-preview","input_price":2.5,"output_price":10,"context_window":200000}',
    ];
    if (withFlag) lines.push('enable_agentic_flow');
    return {
      files: [
        {
          path: 'package/catalog.json',
          buffer: Buffer.from(lines.join('\n'), 'utf8'),
          priority: 1,
        },
      ],
      status: {
        coverageState: 'COMPLETE',
        analyzers: {
          sevenZip: 'skipped',
          asar: 'skipped',
          tar: 'completed',
          zip: 'skipped',
        },
        error: null,
      },
    };
  };
}

function makeDownloader() {
  return async (artifact) => ({
    buffer: Buffer.from('fake artifact', 'utf8'),
    size: 13,
    sha256: 'a'.repeat(64),
    target: artifact.target,
    url: artifact.url,
    format: artifact.format,
  });
}

class FakeTelegram {
  constructor() {
    this.messages = [];
    this.documents = [];
    this.failDocuments = new Set();
  }

  getTopicId() {
    return undefined;
  }

  async sendMessage(text, options = {}) {
    this.messages.push({ text, options });
    return { ok: true, result: { message_id: this.messages.length } };
  }

  async sendDocument(filePath, caption = '') {
    const name = path.basename(filePath);
    if (this.failDocuments.has(name)) {
      return { ok: false, error: 'forced upload failure' };
    }
    this.documents.push({ name, filePath, caption });
    return { ok: true, result: { message_id: this.documents.length } };
  }
}

function makeTempDirs(label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `tracker-pipeline-${label}-`));
  return {
    root,
    stateDir: path.join(root, 'state'),
    reportsDir: path.join(root, 'reports'),
  };
}

async function initBaseline(stateDir, version = '0.1.0') {
  return detectChanges(null, {
    stateDir,
    components: [COMPONENT],
    fetcher: async () => makeCandidate(version),
  });
}

function cleanup(root) {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    // Best-effort test cleanup.
  }
}

test('scan delivers the fixed six-file bundle, advances state, and does not re-alert', async () => {
  const { root, stateDir, reportsDir } = makeTempDirs('happy');
  try {
    await initBaseline(stateDir, '0.1.0');
    const tg = new FakeTelegram();
    const result = await performScan(COMPONENT, {
      candidate: makeCandidate('0.2.0'),
      stateDir,
      reportsDir,
      telegramClient: tg,
      downloadArtifact: makeDownloader(),
      extractArtifact: makeExtractor(),
    });

    assert.equal(result.coverageState, 'COMPLETE');
    assert.equal(result.delivery.status, 'DELIVERED');
    assert.equal(result.pendingDelivery, null);
    assert.equal(tg.documents.length, 6, 'fixed six-file report bundle');
    assert.deepEqual(
      tg.documents.map((doc) => doc.name).sort(),
      [
        'diff.txt',
        'leaks.txt',
        'models-and-pricing.txt',
        'scan-summary.txt',
        'strings.txt',
        'urls.txt',
      ].sort(),
    );

    const state = loadComponentState(stateDir, COMPONENT);
    assert.equal(state.version, '0.2.0');
    assert.equal(state.deliveredVersion, '0.2.0');
    assert.equal(state.pendingDelivery, null);
    assert.equal(state.coverageState, 'COMPLETE');

    const alerts = tg.messages.filter((m) => m.text.includes('Version Change'));
    assert.equal(alerts.length, 1, 'one immediate alert');

    const changes = await detectChanges(null, {
      stateDir,
      components: [COMPONENT],
      fetcher: async () => makeCandidate('0.2.0'),
    });
    assert.equal(changes.length, 0, 'same release must not re-alert');
    assert.equal(
      tg.messages.filter((m) => m.text.includes('Version Change')).length,
      1,
    );
  } finally {
    cleanup(root);
  }
});

test('completion and leaks.txt suppress persistent signals and emit NEW leaks only', async () => {
  const { root, stateDir, reportsDir } = makeTempDirs('diff');
  try {
    await initBaseline(stateDir, '0.1.0');
    const first = new FakeTelegram();
    await performScan(COMPONENT, {
      candidate: makeCandidate('0.1.0'),
      stateDir,
      reportsDir,
      telegramClient: first,
      downloadArtifact: makeDownloader(),
      extractArtifact: makeExtractor(),
      baselineOnly: true,
    });

    const second = new FakeTelegram();
    const result = await performScan(COMPONENT, {
      candidate: makeCandidate('0.2.0'),
      stateDir,
      reportsDir,
      telegramClient: second,
      downloadArtifact: makeDownloader(),
      extractArtifact: makeExtractor({ withFlag: true }),
    });

    const completion = second.messages.find((m) => m.text.includes('ANALYSIS COMPLETE'));
    assert.ok(completion, 'completion message delivered');
    assert.ok(
      !completion.text.includes('gpt-5-preview'),
      'persistent model must not be re-alerted',
    );
    assert.ok(
      completion.text.includes('enable_agentic_flow'),
      'new feature signal is reported',
    );

    const leaksPath = result.reportBundle.telegramFiles.find((file) => file.endsWith('leaks.txt'));
    const leaks = fs.readFileSync(leaksPath, 'utf8');
    assert.ok(!leaks.includes('gpt-5-preview'), 'old persistent model must not appear in clean new-only leaks.txt');
    assert.match(leaks, /\[NEW\][\s\S]{0,300}Finding:\s+enable_agentic_flow/);
    assert.ok(leaks.includes('[NEW]'), 'new signals are labelled');
  } finally {
    cleanup(root);
  }
});

test('failed document upload pauses advancement and retries without a second alert', async () => {
  const { root, stateDir, reportsDir } = makeTempDirs('retry');
  try {
    await initBaseline(stateDir, '0.1.0');
    const tg = new FakeTelegram();
    tg.failDocuments.add('leaks.txt');

    const first = await performScan(COMPONENT, {
      candidate: makeCandidate('0.2.0'),
      stateDir,
      reportsDir,
      telegramClient: tg,
      downloadArtifact: makeDownloader(),
      extractArtifact: makeExtractor(),
    });
    assert.equal(first.coverageState, 'COMPLETE');
    assert.equal(first.delivery.status, 'PARTIAL');
    assert.ok(first.pendingDelivery);
    assert.equal(first.pendingDelivery.status, 'DELIVERY_FAILED');

    let state = loadComponentState(stateDir, COMPONENT);
    assert.equal(state.version, '0.1.0', 'baseline did not advance on delivery failure');
    assert.equal(state.alertedVersion, '0.2.0');
    assert.equal(state.pendingDelivery.status, 'DELIVERY_FAILED');
    assert.equal(
      tg.messages.filter((m) => m.text.includes('Version Change')).length,
      1,
    );

    tg.failDocuments.clear();
    const second = await performScan(COMPONENT, {
      candidate: makeCandidate('0.2.0'),
      stateDir,
      reportsDir,
      telegramClient: tg,
      downloadArtifact: makeDownloader(),
      extractArtifact: makeExtractor(),
    });
    assert.equal(second.delivery.status, 'DELIVERED');
    assert.equal(tg.documents.length, 6, 'only the missing file should be retried');
    assert.equal(second.pendingDelivery, null);
    assert.equal(
      tg.messages.filter((m) => m.text.includes('Version Change')).length,
      1,
      'resume must not re-send the immediate alert',
    );

    state = loadComponentState(stateDir, COMPONENT);
    assert.equal(state.version, '0.2.0');
    assert.equal(state.deliveredVersion, '0.2.0');
    assert.equal(state.pendingDelivery, null);
  } finally {
    cleanup(root);
  }
});

test('failed acquisition keeps the alert checkpoint and resumes without alerting again', async () => {
  const { root, stateDir, reportsDir } = makeTempDirs('resume');
  try {
    await initBaseline(stateDir, '0.1.0');
    const tg = new FakeTelegram();
    let failDownload = true;
    const downloader = async (artifact) => {
      if (failDownload) throw new Error('simulated CDN failure');
      return makeDownloader()(artifact);
    };

    const first = await performScan(COMPONENT, {
      candidate: makeCandidate('0.2.0'),
      stateDir,
      reportsDir,
      telegramClient: tg,
      downloadArtifact: downloader,
      extractArtifact: makeExtractor(),
    });
    assert.equal(first.coverageState, 'FAILED');
    assert.ok(first.pendingDelivery);
    assert.equal(first.pendingDelivery.status, 'PARTIAL');
    assert.equal(tg.documents.length, 0, 'empty reports must NOT spam Telegram when download fails');
    assert.equal(
      tg.messages.filter((m) => m.text.includes('Version Change')).length,
      1,
    );

    const changes = await detectChanges(null, {
      stateDir,
      components: [COMPONENT],
      fetcher: async () => makeCandidate('0.2.0'),
    });
    assert.equal(changes.length, 1);
    assert.equal(changes[0].resume, true);

    failDownload = false;
    const second = await performScan(COMPONENT, {
      candidate: makeCandidate('0.2.0'),
      stateDir,
      reportsDir,
      telegramClient: tg,
      downloadArtifact: downloader,
      extractArtifact: makeExtractor(),
    });
    assert.equal(second.coverageState, 'COMPLETE');
    assert.equal(second.pendingDelivery, null);
    assert.equal(
      tg.messages.filter((m) => m.text.includes('Version Change')).length,
      1,
      'resume must reuse the existing alert checkpoint',
    );

    const state = loadComponentState(stateDir, COMPONENT);
    assert.equal(state.version, '0.2.0');
    assert.equal(state.deliveredVersion, '0.2.0');
  } finally {
    cleanup(root);
  }
});

test('selectArtifacts prioritizes fast Ubuntu desktop builds over DMG and darwin-arm64 for CLIs', () => {
  const desktopCandidate = {
    artifacts: [
      { target: 'darwin-arm64', url: 'https://example.com/Devin-darwin-arm64.dmg' },
      { target: 'darwin-x64', url: 'https://example.com/Devin-darwin-x64.dmg' },
      { target: 'win32-x64', url: 'https://example.com/DevinSetup-x64.exe' },
      { target: 'win32-arm64', url: 'https://example.com/DevinSetup-arm64.exe' },
      { target: 'linux-x64', url: 'https://example.com/Devin-linux-x64.tar.gz' },
    ],
  };
  const selectedDesktop = selectArtifacts(desktopCandidate, { type: 'desktop' });
  assert.equal(selectedDesktop.length, 1);
  assert.equal(selectedDesktop[0].target, 'linux-x64');

  const dmgOnlyDesktop = {
    artifacts: [{ target: 'darwin-universal', url: 'https://example.com/Codex.dmg' }],
  };
  assert.equal(selectArtifacts(dmgOnlyDesktop, { type: 'desktop' })[0].target, 'darwin-universal');

  const cliCandidate = {
    artifacts: [
      { target: 'darwin-arm64', url: 'https://example.com/cli-darwin-arm64' },
      { target: 'darwin-x64', url: 'https://example.com/cli-darwin-x64' },
      { target: 'win32-x64', url: 'https://example.com/cli-win32-x64.exe' },
      { target: 'linux-x64', url: 'https://example.com/cli-linux-x64' },
      { target: 'linux-arm64', url: 'https://example.com/cli-linux-arm64' },
    ],
  };
  const selectedCli = selectArtifacts(cliCandidate, { type: 'cli' });
  assert.equal(selectedCli.length, 1);
  assert.equal(selectedCli[0].target, 'darwin-arm64');

  const universalCandidate = {
    artifacts: [
      { target: 'all', url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.1.0.tgz' },
    ],
  };
  const selectedUniversal = selectArtifacts(universalCandidate, { type: 'cli' });
  assert.equal(selectedUniversal.length, 1);
  assert.equal(selectedUniversal[0].target, 'all');
});

test('baseline, unfamiliar catalogs, moved files, removal and return stay distinct', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('catalog');
  t.after(() => cleanup(root));
  const tg = new FakeTelegram();
  const name = 'Moonflower Q';
  const run = (version, paths, options = {}) => performScan(COMPONENT, {
    stateDir, reportsDir, candidate: makeCandidate(version), telegramClient: tg,
    downloadArtifact: makeDownloader(),
    extractArtifact: () => ({
      files: ['metadata.json', ...paths].map((file, i) => ({
        path: file, priority: 1,
        buffer: Buffer.from(JSON.stringify(i ? { models: [{ id: name }] } : { displayName: 'Example app', version })),
      })),
      status: { coverageState: 'COMPLETE' },
    }),
    ...options,
  });
  const [initial] = await initBaseline(stateDir);
  assert.ok(initial.baselineOnly);
  await run('0.1.0', [], { baselineOnly: true });
  assert.equal(tg.messages.length + tg.documents.length, 0);
  const first = await run('0.2.0', ['a.json', 'b.json']);
  assert.equal(first.coverage.duplicateFiles, 1);
  const report = fs.readFileSync(path.join(reportsDir, first.scanId, 'leaks.txt'), 'utf8');
  assert.match(report, /Moonflower Q/);
  assert.match(report, /File: +a.json/);
  assert.match(report, /File: +b.json/);
  assert.equal(first.reportBundle.leaksCount, 1);
  const moved = await run('0.3.0', ['elsewhere.json']);
  assert.equal(moved.reportBundle.leaksCount, 0);
  assert.ok(moved.diffResults.persistentFindings.some(f => f.value === name));
  const removed = await run('0.4.0', []);
  assert.ok(removed.diffResults.removedFindings.some(f => f.value === name));
  const returned = await run('0.5.0', ['catalog.json']);
  assert.ok(returned.diffResults.reintroducedFindings.some(f => f.value === name));
  assert.equal(returned.reportBundle.leaksCount, 0);
  const before = fs.readdirSync(stateDir).map(f => fs.readFileSync(path.join(stateDir, f)));
  const manual = await run('0.5.0', ['catalog.json'], { isTestRun: true, bypassDedup: true });
  assert.equal(manual.reportBundle.leaksCount, 0);
  assert.equal(manual.diffResults.removedFindings.length, 0);
  assert.deepEqual(fs.readdirSync(stateDir).map(f => fs.readFileSync(path.join(stateDir, f))), before);
});

test('a failed package falls back to a clean build and records actual coverage', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('alt');
  t.after(() => cleanup(root));
  const candidate = makeCandidate('1.0.0');
  candidate.artifacts = ['darwin-arm64', 'linux-x64'].map(target => ({
    target, url: 'https://example.com/' + target + '.tgz', format: 'tgz',
  }));
  const tg = new FakeTelegram();
  const result = await performScan(COMPONENT, {
    stateDir, reportsDir, candidate, telegramClient: tg,
    downloadArtifact: makeDownloader(),
    extractArtifact: (data, fmt, target) => target === 'darwin-arm64'
      ? { status: { coverageState: 'PARTIAL', error: 'fixture error', analyzers: { sevenZip: 'failed' } },
          files: [{ path: 'bad.json', buffer: Buffer.from('enable_wrong_feature'), priority: 1 }] }
      : makeExtractor()(),
  });
  assert.equal(result.coverageState, 'COMPLETE');
  assert.deepEqual(result.coverage.selectedTargets, ['linux-x64']);
  assert.equal(result.coverage.attempts.length, 1);
  assert.ok(!result.stringDiff.added.includes('enable_wrong_feature'));
  assert.equal(tg.documents.length, 6);
  const summary = fs.readFileSync(path.join(reportsDir, result.scanId, 'scan-summary.txt'), 'utf8');
  assert.match(summary, /Fallback reason: .*fixture error/);
  assert.match(summary, /Selected: +linux-x64/);
});

test('partial extraction sends no files and remains retryable', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('partial');
  t.after(() => cleanup(root));
  const tg = new FakeTelegram();
  await initBaseline(stateDir);
  const candidate = makeCandidate('0.2.0');
  for (let i = 0; i < 3; i++) {
    const result = await performScan(COMPONENT, {
      stateDir, reportsDir, candidate, telegramClient: tg, downloadArtifact: makeDownloader(),
      extractArtifact: () => ({ files: [], status: { coverageState: 'PARTIAL' } }),
    });
    assert.equal(result.coverage.percentage, 0);
    assert.equal(tg.documents.length, 0);
    const [next] = await detectChanges(null, { stateDir, components: [COMPONENT], fetcher: async () => candidate });
    assert.equal(next.resume, true);
  }
  assert.equal(tg.messages.length, 1);
  assert.equal(loadComponentState(stateDir, COMPONENT).version, '0.1.0');
});

test('an isolated source error is surfaced while other releases remain runnable', async t => {
  const { root, stateDir } = makeTempDirs('discovery');
  t.after(() => cleanup(root));
  const errors = [];
  const changes = await detectChanges(null, {
    stateDir, components: [COMPONENT, 'cursor-cli'],
    fetcher: async id => {
      if (id !== COMPONENT) throw new Error('source unavailable');
      return makeCandidate('0.1.0');
    },
    onError: id => errors.push(id),
  });
  assert.deepEqual(errors, ['cursor-cli']);
  assert.equal(changes[0].componentId, COMPONENT);
});

test('an installer with only empty setup resources falls back without leaking stale evidence', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('setup-only');
  t.after(() => cleanup(root));
  const candidate = makeCandidate('2.0.0');
  candidate.artifacts = ['darwin-arm64', 'linux-x64'].map(target => ({
    target, url: 'https://example.com/' + target + '.tgz', format: 'tgz',
  }));
  const result = await performScan(COMPONENT, {
    stateDir, reportsDir, candidate, baselineOnly: true, telegramClient: {},
    downloadArtifact: makeDownloader(),
    extractArtifact: (_, __, os) => os === 'darwin-arm64'
      ? { files: [{ path: 'setup.dat', priority: 3, buffer: Buffer.from('installer only') }], status: { coverageState: 'COMPLETE' } }
      : makeExtractor()(),
  });
  assert.equal(result.coverageState, 'COMPLETE');
  assert.deepEqual(result.coverage.selectedTargets, ['linux-x64']);
  assert.equal(result.coverage.analyzedFiles, 1);
  assert.equal(result.coverage.attempts.length, 1);
  assert.doesNotMatch(fs.readFileSync(path.join(reportsDir, result.scanId, 'file-inventory.jsonl'), 'utf8'), /setup.dat/);
});
