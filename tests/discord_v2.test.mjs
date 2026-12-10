import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  COMPONENTS_V2_FLAG,
  LAB_LOGOS,
  resolveBrandLogo,
  withComponentsQuery,
  buildV2ContainerFromEmbed,
  buildV2WebhookPayload,
  sendDiscordV2Embeds,
} from '../shared/discord_v2.mjs';

describe('Discord Components V2 Builder & Brand Logos', () => {
  it('resolves real brand logos and preserves valid explicit raster thumbnails', () => {
    assert.equal(resolveBrandLogo('Anthropic Claude Opus 5.5'), LAB_LOGOS.anthropic);
    assert.equal(resolveBrandLogo('OpenAI ChatGPT StatSig'), LAB_LOGOS.openai);
    assert.equal(resolveBrandLogo('Qwen3.8-Max Alibaba Cloud'), LAB_LOGOS.qwen);
    assert.equal(resolveBrandLogo('DeepSeek API Docs'), LAB_LOGOS.deepseek);
    assert.equal(
      resolveBrandLogo('Qwen', 'https://example.com/custom-logo.png'),
      'https://example.com/custom-logo.png'
    );
    // Rejects SVG explicit URLs and falls back to brand PNG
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
    assert.equal(
      withComponentsQuery('https://discord.com/api/webhooks/1/abc?with_components=true'),
      'https://discord.com/api/webhooks/1/abc?with_components=true'
    );
  });

  it('converts legacy embed into Components V2 Container with Section, Thumbnail, Separator, ActionRow buttons, and subtext footer', () => {
    const embed = {
      title: '🚨 Arena.ai — New Stealth Models',
      url: 'https://arena.ai/nextjs-api/model-catalog',
      description: 'Detected new unannounced models.',
      color: 0xf59e0b,
      fields: [
        { name: 'newCatalogModels (2)', value: '• `gpt-6.2-sol`\n• `gemini-4-neon`' },
        { name: '🔗 Quick Links', value: '[Open Catalog](https://arena.ai/nextjs-api/model-catalog) • [Docs](https://arena.ai/)' },
      ],
      footer: { text: 'Pre-Leak Tracker • arenaCatalog' },
      timestamp: '2026-12-10T07:00:00.000Z',
    };

    const payload = buildV2WebhookPayload([embed], { username: 'API Tracker' });
    assert.equal(payload.flags, COMPONENTS_V2_FLAG);
    assert.equal(payload.components.length, 1);

    const container = payload.components[0];
    assert.equal(container.type, 17);
    assert.equal(container.accent_color, 0xf59e0b);

    const section = container.components.find((c) => c.type === 9);
    assert.ok(section, 'Expected top Section (type 9)');
    assert.equal(section.accessory.type, 11);
    assert.equal(section.accessory.media.url, LAB_LOGOS.arena);

    const separator = container.components.find((c) => c.type === 14 && c.divider === true);
    assert.ok(separator, 'Expected divider Separator (type 14)');

    const actionRow = container.components.find((c) => c.type === 1);
    assert.ok(actionRow, 'Expected ActionRow (type 1)');
    assert.equal(actionRow.components.length, 2);
    assert.equal(actionRow.components[0].style, 5);
    assert.equal(actionRow.components[0].label, 'Open Catalog');

    const footerText = container.components[container.components.length - 1];
    assert.equal(footerText.type, 10);
    assert.ok(footerText.content.startsWith('-# Pre-Leak Tracker • arenaCatalog • <t:'));
  });

  it('falls back to legacy embed POST if Components V2 returns HTTP 400', async () => {
    const origFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      if (url.includes('with_components=true')) {
        return new Response('bad request', { status: 400 });
      }
      return new Response(null, { status: 204 });
    };

    try {
      const res = await sendDiscordV2Embeds(
        'https://discord.com/api/webhooks/1/tok',
        [{ title: 'Test', description: 'Body', color: 0x10b981 }],
        { username: 'Tester' }
      );
      assert.equal(res.sent, 1);
      assert.equal(calls.length, 2);
      assert.equal(calls[0].body.flags, COMPONENTS_V2_FLAG);
      assert.ok(Array.isArray(calls[1].body.embeds));
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
