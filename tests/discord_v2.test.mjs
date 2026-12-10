import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  LAB_LOGOS,
  resolveBrandLogo,
  withComponentsQuery,
  buildPushContentSummary,
  enhanceEmbed,
  buildRichWebhookPayload,
  sendDiscordV2Embeds,
} from '../shared/discord_v2.mjs';

describe('Discord Rich Embed & Mobile Push Notification Builder', () => {
  it('resolves real brand logos and preserves valid explicit raster thumbnails', () => {
    assert.equal(resolveBrandLogo('Anthropic Claude Opus 5.5'), LAB_LOGOS.anthropic);
    assert.equal(resolveBrandLogo('OpenAI ChatGPT StatSig'), LAB_LOGOS.openai);
    assert.equal(resolveBrandLogo('Qwen3.8-Max Alibaba Cloud'), LAB_LOGOS.qwen);
    assert.equal(resolveBrandLogo('DeepSeek API Docs'), LAB_LOGOS.deepseek);
    assert.equal(resolveBrandLogo('Perplexity CDN Feature Flags'), LAB_LOGOS.perplexity);
    assert.equal(resolveBrandLogo('fal.ai /v1/models'), LAB_LOGOS.fal);
    assert.equal(resolveBrandLogo('DesignArena Tracker Update'), LAB_LOGOS.designarena);
    assert.equal(resolveBrandLogo('Arena.ai — New Stealth Models'), LAB_LOGOS.arena);
    assert.equal(
      resolveBrandLogo('Qwen', 'https://example.com/custom-logo.png'),
      'https://example.com/custom-logo.png'
    );
    assert.equal(resolveBrandLogo('Anthropic', 'https://example.com/logo.svg'), LAB_LOGOS.anthropic);
  });

  it('appends with_components=true cleanly without duplicating query param', () => {
    assert.equal(
      withComponentsQuery('https://discord.com/api/webhooks/1/abc'),
      'https://discord.com/api/webhooks/1/abc?with_components=true'
    );
    assert.equal(
      withComponentsQuery('https://discord.com/api/webhooks/1/abc?thread_id=99'),
      'https://discord.com/api/webhooks/1/abc?thread_id=99&with_components=true'
    );
  });

  it('builds 1-line mobile push notification content summary and folds compact HF inline fields', () => {
    const embed = {
      title: '🚨 Arena.ai — New Stealth Models',
      url: 'https://arena.ai/nextjs-api/model-catalog',
      description: 'Detected new unannounced models.',
      color: 0xf59e0b,
      fields: [
        { name: '📂 Resource Type', value: '`Model`', inline: true },
        { name: '🏷️ Task', value: '`text-generation`', inline: true },
        { name: 'newCatalogModels (2)', value: '• `gpt-6.2-sol`\n• `gemini-4-neon`', inline: false },
      ],
      footer: { text: 'Pre-Leak Tracker • arenaCatalog' },
    };

    const payload = buildRichWebhookPayload([embed], { username: 'API Tracker', compact: true });
    assert.ok(payload.content.includes('Arena.ai — New Stealth Models'));
    assert.ok(payload.content.length <= 220);
    assert.equal(payload.flags, undefined, 'Must NOT set IS_COMPONENTS_V2 so mobile push notifications render');
    assert.equal(payload.embeds.length, 1);
    assert.equal(payload.embeds[0].thumbnail.url, LAB_LOGOS.arena);
    assert.ok(payload.embeds[0].description.includes('Task: `text-generation`'));
    assert.equal(payload.embeds[0].fields.length, 1);
  });

  it('dispatches embeds with mobile push content via webhook', async () => {
    const origFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(null, { status: 204 });
    };

    try {
      const res = await sendDiscordV2Embeds(
        'https://discord.com/api/webhooks/1/tok',
        [{ title: '🚨 Qwen3.8-Max', description: 'New model', color: 0x10b981 }],
        { username: 'API Tracker' }
      );
      assert.equal(res.sent, 1);
      assert.equal(calls.length, 1);
      assert.ok(calls[0].body.content.includes('Qwen3.8-Max'));
      assert.equal(calls[0].body.embeds[0].thumbnail.url, LAB_LOGOS.qwen);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
