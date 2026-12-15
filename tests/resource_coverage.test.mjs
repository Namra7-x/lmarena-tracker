import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { brotliCompressSync, gzipSync, zstdCompressSync } from 'node:zlib';
import { extractAsar, validateAsarHeader } from '../reverse-tracker/extraction/asar.mjs';
import { extractSignalsFromAst } from '../reverse-tracker/extraction/ast.mjs';
import { decodeResource, releaseMetadata, resourceBudget } from '../reverse-tracker/extraction/resources.mjs';
import { releaseBrief } from '../reverse-tracker/reports/brief.mjs';
import { compareFiles } from '../reverse-tracker/diff/files.mjs';

test('Electron Pickle payload starts after 0–3 bytes of alignment', () => {
  const file = Buffer.from('const title = "Hello application";');
  for (let i = 0; i < 4; i++) {
    const json = Buffer.from(JSON.stringify({ files: { ['a'.repeat(i) + 'main.js']: { size: file.length, offset: '0' } } }));
    const header = Buffer.alloc(16 + Math.ceil(json.length / 4) * 4);
    [4, header.length - 8, header.length - 12, json.length].forEach((n, k) => header.writeUInt32LE(n, k * 4));
    json.copy(header, 16);
    assert.deepEqual(extractAsar(Buffer.concat([header, file]))[0].buffer, file);
    header.writeUInt32LE(header.length + 40, 4);
    assert.equal(validateAsarHeader(header).valid, false);
  }
});

test('typed JSX has a syntax-aware fallback without losing source offsets', () => {
  const code = 'const View = (title: string) => <div>{title}</div>; const config = { default_model: "claude-4.0-sonnet-preview" } as const;';
  const result = extractSignalsFromAst(code, 'settings.tsx');
  assert.equal(result.parser, 'babel');
  assert.ok(result.some(f => f.value === 'claude-4.0-sonnet-preview' && f.offset.start > code.indexOf('</div>')));
  assert.equal(extractSignalsFromAst('const x = 1;', 'main.js').parser, 'acorn');
});

test('nested compression is bounded, malformed and over-budget resources are isolated', () => {
  const budget = resourceBudget();
  const input = Buffer.from('{"title":"Demo application"}');
  const packed = gzipSync(brotliCompressSync(zstdCompressSync(input)));
  const file = decodeResource('dir/demo.json.zst.br.gz', packed, budget);
  assert.deepEqual(file.buffer, input);
  assert.equal(file.path, 'dir/demo.json.zst.br.gz!/demo.json');
  assert.equal(decodeResource('broken.js.gz', input, budget), null);
  assert.equal(budget.failed, 1);
  budget.remaining = 16;
  assert.equal(decodeResource('oversize.txt.gz', gzipSync(input), budget), null);
  assert.equal(budget.limited, 1);
  assert.equal(budget.decoded, 1);
});

test('bundle reader shows versions and SQLite statistics without returning table contents', () => {
  const budget = resourceBudget();
  const python = code => execFileSync('python3', ['-I', '-c', code]);
  const info = python('import plistlib,sys; sys.stdout.buffer.write(plistlib.dumps(dict(CFBundleVersion="2.3"),fmt=plistlib.FMT_BINARY))');
  assert.equal(releaseMetadata('Demo.app/Contents/Info.plist', info, budget), 'App bundle · 2.3');
  const db = python('import sqlite3,sys; db=sqlite3.connect(":memory:"); db.execute("create table sample(value text)"); sys.stdout.buffer.write(db.serialize())');
  assert.equal(releaseMetadata('demo.sqlite', db, budget), 'SQLite · 1 tables · schema version 0');
  assert.equal(releaseMetadata('package.json', Buffer.from('{"name":"demo","version":"3.0"}'), budget), 'demo 3.0');
  assert.equal(budget.failed, 0);
});

test('file churn alone never becomes product news', () => {
  const old = [{ target: 'darwin-arm64', path: 'Demo.app/main', bytes: 12, sha256: 'a'.repeat(64) }];
  const inventory = [{ ...old[0], sha256: 'b'.repeat(64) }];
  const brief = releaseBrief({ inventory, previousInventory: old, current: [], previous: [],
    stringDiff: { added: [], counts: { added: 0, removed: 0 } }, fileDiff: compareFiles(old, inventory) });
  assert.doesNotMatch(brief.text, /Demo.app|a{12}|b{12}/);
  assert.match(brief.text, /No matching announcement/);
});

test('Gemini English Apple tables include display values, without translation keys or other locales', async () => {
  const { appleMessages, mainBundleLabel } = await import('../reverse-tracker/extraction/resources.mjs');
  const out = new Set(), budget = resourceBudget();
  const data = execFileSync('python3', ['-I', '-c',
    'import plistlib,sys;sys.stdout.buffer.write(plistlib.dumps({"internal_feature_gate":"Choose where web links clicked in chats open"},fmt=plistlib.FMT_BINARY))']);
  appleMessages('Resources/en.lproj/App.strings', data, budget, out);
  appleMessages('Resources/fr.lproj/App.strings', Buffer.from('"id" = "French-only text";'), budget, out);
  appleMessages('Base.lproj/App.strings', Buffer.from('"id" = "Try voice mode";'), budget, out);
  assert.deepEqual([...out], ['Choose where web links clicked in chats open', 'Try voice mode']);
  assert.equal(mainBundleLabel([
    { path: 'Gemini.app/Contents/Helpers/Child.app/Contents/Info.plist', label: 'App bundle · Child · 2.0' },
    { path: 'Gemini.app/Contents/Info.plist', label: 'App bundle · Gemini · 1.156.8.1774 · 1.156.8.1774' },
  ]), 'Gemini 1.156.8.1774');
});

test('whitespace, incomplete translation fragments and internal prompts stay out of summaries', () => {
  const brief = releaseBrief({ previous: [], priorInterface: ['  Start a new conversation'],
    interfaceText: ['Start a new conversation', 'Starting WSL distribution ', 'Your connection to', 'Cloud scheduled task (recommended)'],
    stringDiff: { added: ['You are an agent in a team of agents collaborating to complete a task.'] } });
  assert.deepEqual(brief.samples, ['Cloud scheduled task (recommended)']);
});
