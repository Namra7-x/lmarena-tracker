import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { detectChanges } from '../reverse-tracker/pipeline/detect.mjs';
import { performScan, selectArtifacts, comparisonNote } from '../reverse-tracker/pipeline/scan.mjs';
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
        target: 'darwin-arm64',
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
    if (withFlag) {
      const data = JSON.parse(lines[0]);
      data.features = { enable_agentic_flow: true };
      if (withFlag === 'many') data.models = ['moonflower-preview', 'moonflower-pro', 'moonflower-lite', 'moonflower-mini'];
      lines[0] = JSON.stringify(data);
    }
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
    this.edits = [];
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

  async editMessageText(id, text) {
    this.edits.push({ id, text });
    return { ok: true };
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

test('scan sends six separate reports, edits one message, advances state, and does not re-alert', async () => {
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
    assert.equal(tg.documents.length, 7);
    assert.deepEqual(tg.documents.map(d => d.name), result.reportBundle.reportFiles.map(file => path.basename(file)));
    assert.match(tg.edits[0].text, /7 files attached/);
    assert.equal(tg.messages.length, 1);
    assert.equal(tg.edits.length, 1);
    assert.equal(tg.edits[0].id, 1);
    assert.match(tg.edits[0].text, /previous scan had no usable text/);
    assert.equal(result.diffResults.newFindings.length + result.stringDiff.added.length, 0);
    assert.deepEqual(
      result.reportBundle.reportFiles.map(file => path.basename(file)).sort(),
      [
        'changes.txt',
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

    const alerts = tg.messages.filter((m) => m.text.includes('Checking this build'));
    assert.equal(alerts.length, 1, 'one immediate alert');

    const changes = await detectChanges(null, {
      stateDir,
      components: [COMPONENT],
      fetcher: async () => makeCandidate('0.2.0'),
    });
    assert.equal(changes.length, 0, 'same release must not re-alert');
    assert.equal(
      tg.messages.filter((m) => m.text.includes('Checking this build')).length,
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

    const completion = second.edits[0];
    assert.ok(completion, 'completion message delivered');
    assert.ok(
      !completion.text.includes('gpt-5-preview'),
      'persistent model must not be re-alerted',
    );
    assert.ok(
      completion.text.includes('enable agentic flow · default on'),
      'new feature signal is reported',
    );

    const leaksPath = result.reportBundle.reportFiles.find((file) => file.endsWith('leaks.txt'));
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
    await performScan(COMPONENT, {
      candidate: makeCandidate('0.1.0'), baselineOnly: true, stateDir, reportsDir,
      telegramClient: tg, downloadArtifact: makeDownloader(), extractArtifact: makeExtractor(),
    });
    tg.failDocuments.add('strings.txt');

    const first = await performScan(COMPONENT, {
      candidate: makeCandidate('0.2.0'),
      stateDir,
      reportsDir,
      telegramClient: tg,
      downloadArtifact: makeDownloader(),
      extractArtifact: makeExtractor({ withFlag: 'many' }),
    });
    assert.equal(first.coverageState, 'COMPLETE');
    assert.equal(first.delivery.status, 'PARTIAL');
    assert.deepEqual(first.pendingDelivery.deliveredFiles, ['changes.txt', 'leaks.txt', 'diff.txt']);
    assert.ok(first.pendingDelivery);
    assert.equal(first.pendingDelivery.status, 'DELIVERY_FAILED');

    let state = loadComponentState(stateDir, COMPONENT);
    assert.equal(state.version, '0.1.0', 'baseline did not advance on delivery failure');
    assert.equal(state.alertedVersion, '0.2.0');
    assert.equal(state.pendingDelivery.status, 'DELIVERY_FAILED');
    assert.equal(
      tg.messages.filter((m) => m.text.includes('Checking this build')).length,
      1,
    );

    tg.failDocuments.clear();
    const second = await performScan(COMPONENT, {
      candidate: makeCandidate('0.2.0'),
      stateDir,
      reportsDir,
      telegramClient: tg,
      downloadArtifact: makeDownloader(),
      extractArtifact: makeExtractor({ withFlag: 'many' }),
    });
    assert.equal(second.delivery.status, 'DELIVERED');
    assert.deepEqual(tg.documents.map(doc => doc.name), ['changes.txt', 'leaks.txt', 'diff.txt', 'strings.txt', 'urls.txt', 'models-and-pricing.txt', 'scan-summary.txt']);
    assert.doesNotMatch(fs.readFileSync(tg.documents[0].filePath, 'utf8'), /package\/catalog.json/);
    assert.match(fs.readFileSync(tg.documents[1].filePath, 'utf8'), /package\/catalog.json/);
    assert.match(tg.edits[0].text, /Retrying/);
    assert.match(tg.edits.at(-1).text, /more in changes.txt/);
    assert.equal(tg.edits.at(-1).id, 1);
    assert.equal(second.pendingDelivery, null);
    assert.equal(
      tg.messages.filter((m) => m.text.includes('Checking this build')).length,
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
      tg.messages.filter((m) => m.text.includes('Checking this build')).length,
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
      tg.messages.filter((m) => m.text.includes('Checking this build')).length,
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

test('selectArtifacts selects native Mac builds and excludes Linux and npm launchers', () => {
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
  assert.equal(selectedDesktop[0].target, 'darwin-arm64');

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
  assert.equal(selectedUniversal.length, 0);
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
  candidate.artifacts = ['darwin-arm64', 'win32-x64'].map(target => ({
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
  assert.deepEqual(result.coverage.selectedTargets, ['win32-x64']);
  assert.equal(result.coverage.attempts.length, 1);
  assert.ok(!result.stringDiff.added.includes('enable_wrong_feature'));
  assert.equal(tg.documents.length, 7);
  assert.match(tg.edits[0].text, /Windows/);
  const summary = fs.readFileSync(path.join(reportsDir, result.scanId, 'scan-summary.txt'), 'utf8');
  assert.match(summary, /Fallback reason: .*fixture error/);
  assert.match(summary, /Selected: +win32-x64/);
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
  candidate.artifacts = ['darwin-arm64', 'win32-x64'].map(target => ({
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
  assert.deepEqual(result.coverage.selectedTargets, ['win32-x64']);
  assert.equal(result.coverage.analyzedFiles, 1);
  assert.equal(result.coverage.attempts.length, 1);
  assert.doesNotMatch(fs.readFileSync(path.join(reportsDir, result.scanId, 'file-inventory.jsonl'), 'utf8'), /setup.dat/);
});

test('Google comparison guards cover the observed December inventories', () => {
  const mac = 'darwin-arm64';
  assert.match(comparisonNote(mac, mac, 0, 491785), /no usable text/);
  assert.match(comparisonNote('win32-x64', mac, 2001, 343596), /Windows/);
  assert.match(comparisonNote(mac, mac, 2001, 343596), /too much/);
  assert.equal(comparisonNote(mac, mac, 343596, 350000), null);
});

test('Antigravity Insiders resets across platforms, then reports a genuine default change once', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('insiders');
  t.after(() => cleanup(root));
  const tg = new FakeTelegram();
  const id = 'antigravity-insiders';
  const scan = (version, target, enabled, initial = false) => {
    const candidate = { ...makeCandidate(version), componentId: id, family: 'google' };
    candidate.artifacts[0].target = target;
    return performScan(id, {
      candidate, stateDir, reportsDir, telegramClient: tg, baselineOnly: initial,
      downloadArtifact: makeDownloader(),
      extractArtifact: () => ({
        files: [{ path: 'app/preferences.json', priority: 1, buffer: Buffer.from(JSON.stringify({
          features: { enable_agentic_flow: enabled },
          models: [initial ? 'Aurora Windows' : 'Aurora Mac'],
          website: initial ? 'https://example.org/windows' : 'https://example.org/macos',
          version,
        })) }],
        status: { coverageState: 'COMPLETE' },
      }),
    });
  };
  await scan('1.0.20261207010045', 'win32-x64', true, true);
  const mac = await scan('1.0.20261214010035', 'darwin-arm64', false);
  assert.equal(tg.messages.length, 1);
  assert.equal(tg.edits.length, 1);
  assert.match(tg.edits[0].text, /macOS[\s\S]*14 Dec 2026[\s\S]*Windows/);
  assert.equal(mac.reportBundle.newUrlsCount, 0);
  for (const key of ['newFindings', 'changedFindings', 'removedFindings', 'reintroducedFindings']) {
    assert.deepEqual(mac.diffResults[key], []);
  }
  assert.equal(mac.stringDiff.added.length + mac.stringDiff.removed.length, 0);
  assert.match(fs.readFileSync(path.join(reportsDir, mac.scanId, 'leaks.txt'), 'utf8'), /Windows/);
  const next = await scan('1.0.20261215010035', 'darwin-arm64', true);
  assert.equal(next.coverage.comparisonNote, null);
  assert.match(tg.edits.at(-1).text, /enable agentic flow · default changed to on/);
  assert.doesNotMatch(tg.edits.at(-1).text, /Aurora/);
  await scan('1.0.20261216010035', 'darwin-arm64', true);
  assert.doesNotMatch(tg.edits.at(-1).text, /agentic flow/);
  assert.equal(tg.documents.length, 7 * 3);
});

test('failed final edit resumes on the original message without repeating the document', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('retry-edit');
  t.after(() => cleanup(root));
  const tg = new FakeTelegram();
  const options = { stateDir, reportsDir, telegramClient: tg, downloadArtifact: makeDownloader() };
  await performScan(COMPONENT, {
    ...options, candidate: makeCandidate('0.1.0'), baselineOnly: true, extractArtifact: makeExtractor(),
  });
  const update = () => performScan(COMPONENT, {
    ...options, candidate: makeCandidate('0.2.0'), extractArtifact: makeExtractor({ withFlag: 'many' }),
  });
  tg.editMessageText = async () => ({ ok: false, error: 'network timeout' });
  assert.equal((await update()).pendingDelivery.status, 'COMPLETION_FAILED');
  tg.editMessageText = async id => {
    assert.equal(id, 1);
    return { ok: false, error: 'Bad Request: message is not modified' };
  };
  assert.equal((await update()).pendingDelivery, null);
  assert.equal(tg.messages.length, 1);
  assert.equal(tg.documents.length, 7);
  assert.equal(new Set(tg.documents.map(d => d.name)).size, 7);
});

test('a same-version rebuild without evidence of changes stays quiet', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('quiet');
  t.after(() => cleanup(root));
  const tg = new FakeTelegram();
  const options = { stateDir, reportsDir, telegramClient: tg, downloadArtifact: makeDownloader(),
    extractArtifact: makeExtractor(), candidate: makeCandidate('0.2.0') };
  await performScan(COMPONENT, { ...options, baselineOnly: true });
  const rebuilt = { ...options.candidate, releaseId: 'replacement' };
  const result = await performScan(COMPONENT, { ...options, candidate: rebuilt, skipAlert: true });
  assert.equal(result.delivery.status, 'UNCHANGED');
  assert.equal(tg.messages.length + tg.edits.length + tg.documents.length, 0);
  assert.equal(loadComponentState(stateDir, COMPONENT).releaseId, 'replacement');
});

test('archived delivery restores only missing reports and verifies the original release', async t => {
  const { recoverReports } = await import('../reverse-tracker/pipeline/recover.mjs');
  const { saveComponentState } = await import('../reverse-tracker/state/store.mjs');
  const { root, stateDir, reportsDir } = makeTempDirs('restore');
  t.after(() => cleanup(root));
  const { scanId } = await performScan(COMPONENT, {
    candidate: makeCandidate('3.17.19'), stateDir, reportsDir,
    telegramClient: new FakeTelegram(), downloadArtifact: makeDownloader(), extractArtifact: makeExtractor(),
  });
  const state = loadComponentState(stateDir, COMPONENT);
  state.deliveryLedger[0].deliveredFiles = [];
  saveComponentState(stateDir, COMPONENT, state);
  const tg = new FakeTelegram();
  const restore = () => recoverReports({ stateDir, archiveDir: reportsDir, scanId, telegramClient: tg });
  const manifestFile = path.join(reportsDir, scanId, 'manifest.json');
  const manifest = fs.readFileSync(manifestFile, 'utf8');
  fs.writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(manifest), artifactSha256: 'wrong' }));
  await assert.rejects(restore(), /does not match/);
  assert.equal(tg.documents.length, 0);
  fs.writeFileSync(manifestFile, manifest);
  tg.failDocuments.add('urls.txt');
  await assert.rejects(restore(), /Failed to restore urls.txt/);
  assert.deepEqual(tg.documents.map(d => d.name), ['changes.txt', 'leaks.txt', 'diff.txt', 'strings.txt']);
  tg.failDocuments.clear();
  assert.deepEqual(await restore(), ['urls.txt', 'models-and-pricing.txt', 'scan-summary.txt']);
  assert.deepEqual(await restore(), []);
  assert.equal(tg.documents.length, 7);
  assert.equal(tg.messages.length + tg.edits.length, 0);
  const restored = loadComponentState(stateDir, COMPONENT);
  assert.deepEqual(restored.releaseHistory, state.releaseHistory);
  assert.deepEqual(restored.deliveryLedger[0].deliveredFiles, tg.documents.map(d => d.name));
});

test('large reports remain separate, complete UTF-8 documents within the upload limit', async t => {
  const { telegramReports } = await import('../reverse-tracker/telegram/reports.mjs');
  const { root } = makeTempDirs('parts');
  t.after(() => cleanup(root));
  const content = 'Line one\n' + 'é🙂'.repeat(30);
  for (const name of ['leaks', 'diff', 'urls', 'models-and-pricing', 'scan-summary', 'strings']) {
    fs.writeFileSync(path.join(root, name + '.txt'), name === 'diff' ? content : 'ordinary text');
  }
  const files = telegramReports(root, 32);
  assert.ok(files.length > 6);
  assert.ok(files.every(f => fs.statSync(f).size <= 32));
  assert.equal(files.filter(f => f.includes('diff.part-')).map(f => fs.readFileSync(f, 'utf8')).join(''), content);
});

test('a metadata-only npm archive cannot replace the native CLI baseline', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('native-package');
  t.after(() => cleanup(root));
  const candidate = makeCandidate('3.0.0');
  candidate.artifacts[0].nativePackage = '@openai/codex';
  const result = await performScan(COMPONENT, {
    stateDir, reportsDir, candidate, baselineOnly: true, telegramClient: {},
    downloadArtifact: makeDownloader(), extractArtifact: makeExtractor(),
  });
  assert.equal(result.coverageState, 'PARTIAL');
  assert.match(result.coverage.attempts[0], /No matching native executable/);
  assert.equal(loadComponentState(stateDir, COMPONENT).lastSuccessfulScan, null);
});

test('compressed release notes and repeated links survive a complete seven-document delivery', async t => {
  const { gzipSync } = await import('node:zlib');
  const { root, stateDir, reportsDir } = makeTempDirs('resource-release');
  t.after(() => cleanup(root));
  const tg = new FakeTelegram();
  const result = await performScan(COMPONENT, {
    candidate: makeCandidate('3.1.0'), stateDir, reportsDir, telegramClient: tg,
    downloadArtifact: makeDownloader(), extractArtifact: () => ({
      status: { coverageState: 'COMPLETE', analyzers: {} },
      files: [
        { path: 'first.txt', priority: 1, buffer: Buffer.from('https://openai.com/news') },
        { path: 'second.txt', priority: 1, buffer: Buffer.from('https://openai.com/news\nhttps://openai.com/releases') },
        { path: 'notes.txt.gz', priority: 3, buffer: gzipSync('Select a new layout for your workspace.') },
        { path: 'broken.json.gz', priority: 3, buffer: Buffer.from('bad') },
      ],
    }),
  });
  assert.equal(result.delivery.status, 'DELIVERED');
  assert.equal(tg.documents.length, 7);
  const report = name => fs.readFileSync(path.join(reportsDir, result.scanId, name), 'utf8');
  assert.match(report('changes.txt'), /Select a new layout/);
  assert.match(report('urls.txt'), /openai.com\/releases/);
  assert.match(report('scan-summary.txt'), /1 decompressed, 0 package manifests, 1 failed/);
  assert.match(tg.edits[0].text, /Optional checks incomplete/);
});

test('a legacy Electron baseline refreshes silently once and never masks a new version', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('asar-baseline');
  t.after(() => cleanup(root));
  const candidate = makeCandidate('3.2.0');
  const tg = new FakeTelegram();
  const scan = () => performScan(COMPONENT, {
    stateDir, reportsDir, candidate, telegramClient: tg, baselineOnly: true,
    downloadArtifact: makeDownloader(), extractArtifact: () => {
      const result = makeExtractor()();
      result.status.analyzers.asar = 'completed';
      return result;
    },
  });
  await scan();
  const legacy = loadComponentState(stateDir, COMPONENT);
  delete legacy.alignedAsar;
  fs.writeFileSync(path.join(stateDir, COMPONENT + '.json'), JSON.stringify(legacy));
  const check = version => detectChanges(null, { components: [COMPONENT], stateDir, migrateTargets: true,
    fetcher: async () => makeCandidate(version) });
  assert.ok((await check('3.2.0'))[0].baselineOnly);
  assert.ok(!(await check('3.3.0'))[0].baselineOnly);
  await scan();
  assert.deepEqual(await check('3.2.0'), []);
  assert.equal(tg.messages.length + tg.documents.length, 0);
});

test('a release combines official notes, changed experiment settings and new localized wording once', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('localized');
  t.after(() => cleanup(root));
  const tg = new FakeTelegram();
  const run = (version, pct, label) => performScan(COMPONENT, {
    stateDir, reportsDir, candidate: makeCandidate(version), telegramClient: tg,
    baselineOnly: version === '1.0.0',
    fetchUpdates: async () => ({ kind: 'publisher', title: 'Publisher release notes', lines: ['Refined the workspace.'], source: 'https://openai.com/' }),
    downloadArtifact: makeDownloader(),
    extractArtifact: () => ({
      files: [
        { path: 'i18n/en-US.json', priority: 1, buffer: Buffer.from(JSON.stringify({ [version]: label })) },
        { path: 'settings.json', priority: 1, buffer: Buffer.from(JSON.stringify({
          experiments: [{ key: 'voice_controls', rolloutPercentage: pct }],
        })) },
      ],
      status: { coverageState: 'COMPLETE' },
    }),
  });
  await run('1.0.0', 5, 'Select a voice');
  const received = await run('1.1.0', 25, 'Try voice mode (Beta)');
  const message = tg.edits.at(-1).text;
  const overview = fs.readFileSync(path.join(reportsDir, received.scanId, 'changes.txt'), 'utf8');
  for (const text of [message, overview]) {
    assert.match(text, /Refined the workspace/);
    assert.match(text, /Try voice mode \(Beta\)/);
    assert.match(text, /voice controls · bundled rollout 5% → 25%/);
    assert.doesNotMatch(text, /Select a voice|settings\.json|SHA-256/);
  }
  assert.equal(tg.documents.length, 7);
  await run('1.2.0', 25, 'Select a voice');
  assert.doesNotMatch(tg.edits.at(-1).text, /Select a voice|voice controls|Try voice mode/);
});

test('repeated extraction failure backs off only for unchanged automatic retries', async t => {
  const { root, stateDir, reportsDir } = makeTempDirs('repeated-failure');
  t.after(() => cleanup(root));
  const tg = new FakeTelegram();
  const candidate = makeCandidate('0.2.0');
  const scan = () => performScan(COMPONENT, { candidate, stateDir, reportsDir, telegramClient: tg,
    downloadArtifact: makeDownloader(), extractArtifact: () => ({
      status: { coverageState: 'COMPLETE' }, files: [{ path: 'updater.7z', priority: 3, buffer: Buffer.from('empty') }],
    }) });
  const poll = (automatic = true) => detectChanges(null, { stateDir, components: [COMPONENT], automatic,
    fetcher: async () => candidate, onError: (_, e) => assert.fail(e.message) });
  assert.equal((await scan()).pendingDelivery.extractionFailures, 1);
  assert.equal((await poll()).length, 1);
  assert.equal((await scan()).pendingDelivery.extractionFailures, 2);
  assert.equal((await poll()).length, 0);
  assert.equal((await poll(false)).length, 1);
  candidate.artifacts[0].checksum = 'sha256:' + 'c'.repeat(64);
  assert.equal((await poll()).length, 1);
  assert.equal(tg.messages.length, 1);
  assert.equal(tg.documents.length, 0);
});
