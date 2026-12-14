import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, formatImmediateAlert, formatCompletionMessage } from '../reverse-tracker/telegram/formatter.mjs';

test('escapeHtml safely handles &, <, and >', () => {
  assert.equal(escapeHtml('<script>alert("xss & fun")</script>'), '&lt;script&gt;alert("xss &amp; fun")&lt;/script&gt;');
});

test('compact version notice only mentions the selected target', () => {
  assert.equal(formatImmediateAlert({
    componentName: 'Codex CLI', oldVersion: '0.160.1', newVersion: '0.160.2',
    targets: ['darwin-arm64', 'win32-x64'],
  }), '<b>Codex CLI</b> · macOS\n0.160.1 → 0.160.2\nChecking this build…');
});

test('Google builds have readable timestamps and show at most three escaped references', () => {
  const msg = formatCompletionMessage({
    componentName: 'Gemini Desktop', newVersion: 'build-20261213-232127',
    coverage: { selectedTargets: ['darwin-arm64'] },
    highlights: Array.from({ length: 500 }, (_, i) => ({
      category: 'model_id', value: 'model <' + i + '> & preview',
    })),
    fileCount: 7,
  });
  assert.match(msg, /Build 13 Dec 2026 · 23:21:27 UTC/);
  assert.match(msg, /model &lt;0&gt; &amp; preview/);
  assert.match(msg, /497 more in changes.txt/);
  assert.equal(msg.match(/•/g).length, 3);
  assert.match(msg, /7 files attached/);
  assert.doesNotMatch(msg, /github|href|Full reports/i);
  assert.ok(msg.length < 450);
  assert.doesNotMatch(msg, /ANALYSIS COMPLETE|Scan ID|Coverage|blockquote/);
});

test('TelegramClient resolves topicId from environment variables', async () => {
  const { TelegramClient } = await import('../reverse-tracker/telegram/client.mjs');
  process.env.TELEGRAM_TOPIC_OPENAI = '42';
  process.env.TELEGRAM_TOPIC_MAP = JSON.stringify({ anthropic: 99 });

  const client = new TelegramClient('test-token', '-100123456789');
  assert.equal(client.getTopicId('openai'), 42);
  assert.equal(client.getTopicId('anthropic'), 99);
  assert.equal(client.getTopicId('google'), undefined);

  delete process.env.TELEGRAM_TOPIC_OPENAI;
  delete process.env.TELEGRAM_TOPIC_MAP;
});

test('TelegramClient gracefully falls back to mock mode when unconfigured', async () => {
  const { TelegramClient } = await import('../reverse-tracker/telegram/client.mjs');
  const client = new TelegramClient('', '');
  assert.equal(client.isConfigured(), false);

  const res = await client.sendMessage('<b>Test Alert</b>');
  assert.equal(res.ok, true);

  const docRes = await client.sendDocument('package.json', 'Test doc');
  assert.equal(docRes.ok, true);
});

test('high-scoring keyword hits alone do not qualify as product news', async () => {
  const { selectHighlights } = await import('../reverse-tracker/reports/highlights.mjs');
  const raw = [
    ['model_id', 'gemini-created'], ['model_id', 'gemini-takeover'],
    ['model_id', 'grok-free.app', 'ast_property_model'], ['feature_flag', 'type', 'ast_call_gate'],
    ['agent_mode', 'agent_cursor'], ['feature_flag', 'ax_key', 'ast_call_gate'],
  ].map(([category, value, discoveryMethod]) => ({
    category, value, discoveryMethod, filePath: 'app.js', score: 95, diffStatus: 'NEW', independentFiles: 1,
  }));
  const catalog = { ...raw[0], value: 'Aurora XL', discoveryMethod: 'json_model_catalog' };
  assert.deepEqual(selectHighlights([...raw, catalog], []), [catalog]);
});
