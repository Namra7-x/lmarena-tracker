import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parseModelMarkdown } from '../api-tracker/markdown.mjs';
import { diffQwenState, hasEvents } from '../api-tracker/diff.mjs';
import {
  buildNewModelEmbed,
  buildPriceChangeEmbed,
  buildContextChangeEmbed,
  buildRemovedModelEmbed,
  buildPreleakEmbeds,
} from '../api-tracker/discord.mjs';
import {
  parseOpenAiStatsig,
  extractChatGptChunkSignals,
  parseStatusComponents,
  parseAnthropicFlags,
  extractAnthropicCodenameMap,
  extractAnthropicComponentContext,
  extractPlatformClaudeKeys,
  extractAiStudioBundleUrls,
  extractAiStudioModelsFromBundle,
  parseGeminiDiscovery,
  parseAiStudioOpenApi,
  extractHiggsfieldEnUrl,
  extractHiggsfieldKeys,
  extractHiggsfieldMediaAndModels,
  parseHiggsfieldPosthogFlags,
  extractChineseLabSignals,
  parseFlowithEdgeModels,
  extractFlowithWebAndSitemap,
  parsePerplexityModelsConfig,
  parseFalModels,
  parseArenaCatalogAndPlatform,
  parseOpencodeExperimental,
  parseHiggsfieldApi,
  parseKimiAvailableModels,
  parseZaiConfigAndOps,
  parseVolcengineConfigs,
  extractOpenAiAdsStagingSignals,
  parseFrontierBenchmarks,
  parseAntigravityUpdater,
  parseDeepseekSearchIndex,
  parseAntigravityReleases,
  generateDevinLaunchCandidates,
  parseDevinFrontier,
  parseClaudeDocsShards,
  diffPreleakState,
} from '../api-tracker/preleak.mjs';

describe('Qwen Cloud Markdown Parser', () => {
  it('should parse pricing and rate limits from standard model markdown', () => {
    const sampleMd = `
# Qwen3.8-Max

## Overview
2.4-trillion-parameter MoE flagship delivering a comprehensive leap.

## Pricing
ModelsBuilt-in Tools
*   Input
    
    $2Per 1M tokens
    
*   Output
    
    $6Per 1M tokens
    
*   Input(Implicit Cache)
    
    $0.25Per 1M tokens

## Rate Limits & Context
*   Max Input
    
    991K
    
*   Max Output
    
    131K
    
*   Context
    
    1M
    
*   Max Reasoning
    
    262K
`;

    const parsed = parseModelMarkdown(sampleMd);
    assert.equal(parsed.pricing['Input'], '$2Per 1M tokens');
    assert.equal(parsed.pricing['Output'], '$6Per 1M tokens');
    assert.equal(parsed.pricing['Input(Implicit Cache)'], '$0.25Per 1M tokens');
    assert.equal(parsed.limits['Context'], '1M');
    assert.equal(parsed.limits['Max Reasoning'], '262K');
    assert.ok(parsed.overview.includes('2.4-trillion-parameter'));
  });

  it('should handle markdown without pricing or limits gracefully', () => {
    const emptyMd = '# Some Model\n\n## Overview\nNo pricing here.';
    const parsed = parseModelMarkdown(emptyMd);
    assert.deepEqual(parsed.pricing, {});
    assert.deepEqual(parsed.limits, {});
    assert.equal(parsed.overview, 'No pricing here.');
  });
});

describe('Qwen Cloud Diff Engine', () => {
  const baseModel = {
    modelId: 'qwen3.8-max',
    name: 'Qwen3.8-Max',
    provider: 'qwen',
    category: 'Flagship',
    updateAt: '2026-08-02T04:16:52.000+00:00',
    modelInfo: {
      contextWindow: 1000000,
      maxInputTokens: 991808,
      maxOutputTokens: 131072,
      maxReasoningTokens: 262144,
    },
    features: ['cache', 'web-search'],
    capabilities: ['Reasoning', 'VU'],
    pricing: {
      Input: '$2Per 1M tokens',
      Output: '$6Per 1M tokens',
    },
  };

  it('should detect newly added models', () => {
    const current = new Map([
      ['qwen3.8-max', baseModel],
      ['qwen3.8-ultra', { ...baseModel, modelId: 'qwen3.8-ultra', name: 'Qwen3.8-Ultra' }],
    ]);

    const prev = {
      models: {
        'qwen3.8-max': baseModel,
      },
    };

    const events = diffQwenState(current, prev);
    assert.ok(hasEvents(events));
    assert.equal(events.added.length, 1);
    assert.equal(events.added[0].modelId, 'qwen3.8-ultra');
  });

  it('should detect pricing changes and new pricing tiers', () => {
    const updatedModel = {
      ...baseModel,
      pricing: {
        Input: '$1.50Per 1M tokens', // Changed
        Output: '$6Per 1M tokens',
        'Batch Input': '$0.75Per 1M tokens', // Added tier
      },
    };

    const current = new Map([['qwen3.8-max', updatedModel]]);
    const prev = { models: { 'qwen3.8-max': baseModel } };

    const events = diffQwenState(current, prev);
    assert.ok(hasEvents(events));
    assert.equal(events.priceChanges.length, 1);
    assert.equal(events.priceChanges[0].diffs.length, 2);
    const changed = events.priceChanges[0].diffs.find((d) => d.key === 'Input');
    assert.equal(changed.type, 'CHANGED');
    assert.equal(changed.oldVal, '$2Per 1M tokens');
    assert.equal(changed.newVal, '$1.50Per 1M tokens');
  });

  it('should detect context window and token limits expansion', () => {
    const updatedModel = {
      ...baseModel,
      modelInfo: {
        ...baseModel.modelInfo,
        contextWindow: 2000000, // 2M expanded
        maxReasoningTokens: 524288,
      },
    };

    const current = new Map([['qwen3.8-max', updatedModel]]);
    const prev = { models: { 'qwen3.8-max': baseModel } };

    const events = diffQwenState(current, prev);
    assert.ok(hasEvents(events));
    assert.equal(events.contextChanges.length, 1);
    const ctxDiff = events.contextChanges[0].diffs.find((d) => d.field === 'contextWindow');
    assert.equal(ctxDiff.oldVal, 1000000);
    assert.equal(ctxDiff.newVal, 2000000);
  });

  it('should detect removed or deprecated models', () => {
    const current = new Map();
    const prev = { models: { 'qwen3.8-max': baseModel } };

    const events = diffQwenState(current, prev);
    assert.ok(hasEvents(events));
    assert.equal(events.removed.length, 1);
    assert.equal(events.removed[0].modelId, 'qwen3.8-max');
  });
});

describe('Qwen Cloud Discord Embed Formatter', () => {
  it('should build rich embed for a new model with all fields intact', () => {
    const model = {
      modelId: 'qwen3.8-max',
      name: 'Qwen3.8-Max',
      provider: 'qwen',
      category: 'Flagship',
      modelPortalUrl: 'https://www.qwencloud.com/models/qwen3.8-max',
      capabilities: ['Reasoning', 'VU', 'TG'],
      inferenceMetadata: {
        requestModality: ['Image', 'Text', 'Video'],
        responseModality: ['Text'],
      },
      modelInfo: {
        contextWindow: 1000000,
        maxInputTokens: 991808,
        maxOutputTokens: 131072,
        maxReasoningTokens: 262144,
      },
      pricing: {
        Input: '$2Per 1M tokens',
        Output: '$6Per 1M tokens',
      },
      features: ['cache', 'web-search'],
    };

    const embed = buildNewModelEmbed(model);
    assert.ok(embed.title.includes('Qwen3.8-Max'));
    assert.equal(embed.url, 'https://www.qwencloud.com/models/qwen3.8-max');
    assert.ok(embed.fields.some((f) => f.name.includes('Modalities')));
    assert.ok(embed.fields.some((f) => f.name.includes('Pricing')));
    assert.ok(embed.fields.some((f) => f.name.includes('Context')));
    assert.ok(embed.thumbnail?.url);
  });

  it('should build clean embed for pricing updates', () => {
    const model = {
      modelId: 'qwen3.8-flash',
      name: 'Qwen3.8-Flash',
      provider: 'qwen',
      modelPortalUrl: 'https://www.qwencloud.com/models/qwen3.8-flash',
    };
    const diffs = [
      { key: 'Input', type: 'CHANGED', oldVal: '$0.20', newVal: '$0.15' },
    ];
    const embed = buildPriceChangeEmbed({ model, diffs });
    assert.ok(embed.title.includes('Pricing Updated'));
    assert.ok(embed.description.includes('~$0.20~ ➔ **`$0.15`**') || embed.description.includes('0.15'));
  });
});

describe('1st-Party Pre-Leak Extractors & Diffing', () => {
  it('parses OpenAI StatSig plaintext metadata without exposing raw hashes', () => {
    const sample = {
      feature_gates: {
        'hash123==': { group_name: 'V4 GPT-6 prompt', value: true },
      },
      dynamic_configs: {
        'hash456==': {
          explicit_parameters: ['generation_key', 'rollout'],
          value: { generation_key: 'luna', cohort: 'orion_200k' },
        },
      },
      layer_configs: {},
    };
    const parsed = parseOpenAiStatsig(sample);
    assert.deepEqual(parsed.groupNames, ['V4 GPT-6 prompt']);
    assert.deepEqual(parsed.explicitParams, ['generation_key', 'rollout']);
    assert.ok(parsed.valueKeys.includes('generation_key'));
    assert.ok(parsed.modelRefs.includes('generation_key=luna'));
  });

  it('parses Anthropic hydration flags from escaped Next.js RSC HTML', () => {
    const html = '<script>self.__next_f.push([1,"\\"flags\\":{\\"projectAriel\\":false,\\"irisOverlay\\":true}"])</script>';
    const flags = parseAnthropicFlags(html);
    assert.deepEqual(flags, { irisOverlay: true, projectAriel: false });
  });

  it('extracts AI Studio gstatic bundle URL and models/*', () => {
    const html = '<script src="https://www.gstatic.com/_/mss/boq-makersuite/_/js/k=boq-makersuite.MakerSuite.en_US.abc.2018.O/m=_b"></script>';
    const urls = extractAiStudioBundleUrls(html);
    assert.equal(urls.length, 1);
    const models = extractAiStudioModelsFromBundle('const a="models/gemini-4-hydrogen";const b="models/model";');
    assert.deepEqual(models, ['models/gemini-4-hydrogen']);
  });

  it('parses Gemini v1alpha Discovery and AI Studio OpenAPI specs', () => {
    const disc = parseGeminiDiscovery({
      revision: '20261129',
      resources: {
        models: {
          methods: {
            generateContent: {
              id: 'generativelanguage.models.generateContent',
              parameters: { thinkingLevel: { enum: ['HIGH', 'MAX'] } },
            },
          },
        },
      },
      schemas: {
        GenerateContentRequest: { properties: { safetySettings: {} } },
      },
    });
    assert.deepEqual(disc.methods, ['generativelanguage.models.generateContent']);
    assert.ok(disc.schemas.includes('GenerateContentRequest'));
    assert.ok(disc.enums.includes('thinkingLevel=MAX'));

    const openapi = parseAiStudioOpenApi({
      paths: { '/v1beta/models/{model}:generateContent': { post: {} } },
      components: { schemas: { ModelId: { enum: ['gemini-4-carbon'] } } },
    });
    assert.deepEqual(openapi.paths, ['POST /v1beta/models/{model}:generateContent']);
    assert.deepEqual(openapi.enums, ['ModelId=gemini-4-carbon']);
  });

  it('extracts ChatGPT Codex enums, Statuspage components, Anthropic codename maps, and Chinese lab JS tokens', () => {
    const cg = extractChatGptChunkSignals('const e="CODEX_APPGEN_LOCAL_OPERATION_BUILD",m="gpt-5.6-luna";');
    assert.deepEqual(cg.codexEnums, ['CODEX_APPGEN_LOCAL_OPERATION_BUILD']);
    assert.deepEqual(cg.modelSlugs, ['gpt-5.6-luna']);

    const st = parseStatusComponents({ components: [{ name: 'dots' }, { name: 'Codex API' }] });
    assert.deepEqual(st, ['Codex API', 'dots']);

    const antMap = extractAnthropicCodenameMap(
      'const r={featureProjectTusk:{type:"featureProjectTusk",slug:"claude-opus-5-5"}};'
    );
    assert.deepEqual(antMap.mappings, ['featureProjectTusk -> claude-opus-5-5']);
    assert.ok(antMap.slugs.includes('claude-opus-5-5'));

    const pc = extractPlatformClaudeKeys(
      'const a="Claude-ERROR",b="anthropic-client-build",c="claude_code_cowork_switch_unavailable",d="cowork-vm-service";'
    );
    assert.deepEqual(pc, ['claude_code_cowork_switch_unavailable', 'cowork-vm-service']);

    const hfMedia = extractHiggsfieldMediaAndModels(
      'const p=y("wan-4.0/wan-4.0","mp4"),t=y("wan-4.0/wan-4.0-poster","webp");const m=`wan2_6.wan2_7.wan3_0.wan3_0_prime.wan4_0.kling4_0.seedance_2_5.veo3_1.sora2_video.minimax_h3.flux_3_video`.split(`.`);const c={title:"Wan 4.0",model:"wan-4.0"};'
    );
    assert.ok(hfMedia.staticMedia.includes('https://static.higgsfield.ai/wan-4.0/wan-4.0.mp4'));
    assert.ok(hfMedia.staticMedia.includes('https://static.higgsfield.ai/wan-4.0/wan-4.0-poster.webp'));
    assert.ok(hfMedia.enumModels.includes('wan4_0'));
    assert.ok(hfMedia.modelTitles.includes('Wan 4.0'));
    assert.ok(hfMedia.modelTokens.includes('wan-4.0'));

    const ph = parseHiggsfieldPosthogFlags({
      featureFlags: { 'video-seedance-2-5-4k': true, 'short-drama-studio': false },
    });
    assert.deepEqual(ph, { 'short-drama-studio': false, 'video-seedance-2-5-4k': true });

    assert.ok(extractChineseLabSignals('const x="k31ProPurchase",y="K2.6";', 'kimi').includes('K2.6'));
    assert.ok(extractChineseLabSignals('const x="GLM-5.3-Flash";', 'zai').includes('GLM-5.3-Flash'));
    assert.ok(extractChineseLabSignals('const x="MiniMax-M2.5";', 'minimax').includes('MiniMax-M2.5'));

    const flEdge = parseFlowithEdgeModels({
      'gpt-6-luna': { title: 'GPT-6 Luna', media: 'text', tier: 't1', comingSoon: true, price: { prompt: 5 } },
    });
    assert.equal(flEdge['gpt-6-luna'].comingSoon, true);
    const flWeb = extractFlowithWebAndSitemap(
      '<script src="/js/model.js"></script>',
      '<url><loc>https://flowith.io/ai-models/claude-fable-5-2/</loc></url>',
      ['const m="gemini-nano-banana-2.1";']
    );
    assert.deepEqual(flWeb.sitemapModels, ['claude-fable-5-2']);
    assert.deepEqual(flWeb.jsModels, ['gemini-nano-banana-2.1']);

    const hfHtml = '<script>window.__HF_I18N__={"assets":{"en":"https://l10n.higgsfield.ai/l10n/production/r/abc123/en.deadbeef.json"}};</script>';
    assert.equal(
      extractHiggsfieldEnUrl(hfHtml),
      'https://l10n.higgsfield.ai/l10n/production/r/abc123/en.deadbeef.json'
    );
    const keys = extractHiggsfieldKeys({ KLING_4: 'Kling 4', common: { save: 'Save' }, models: { fable: 'Fable 5.2' } });
    assert.deepEqual(keys, ['KLING_4', 'models.fable']);

    const pplx = parsePerplexityModelsConfig(
      {
        models: {
          gpt6_2_astra: { label: 'GPT-6.2 Astra', short_name: null, provider: 'OPENAI', mode: 'search' },
        },
        default_models: { search: 'turbo' },
      },
      {
        models: {
          claudefable52: { label: 'Claude Fable 5.2', short_name: 'Fable 5.2', provider: 'ANTHROPIC', mode: 'search', subscription_tier: 'pro' },
        },
        agentic_research_compare_models: ['gpt6_2_sol_thinking'],
      }
    );
    assert.equal(pplx.models.gpt6_2_astra.provider, 'OPENAI');
    assert.equal(pplx.models.claudefable52.tier, 'pro');
    assert.deepEqual(pplx.compareModels, ['gpt6_2_sol_thinking']);

    const fal = parseFalModels([
      {
        models: [
          { endpoint_id: 'fal-ai/nano-banana-pro/edit', metadata: { display_name: 'Nano Banana Pro', category: 'image-to-image', status: 'active' } },
          { endpoint_id: 'fal-ai/veo3.1', metadata: { display_name: 'Veo 3.1', category: 'text-to-video', status: 'beta' } },
        ],
      },
    ]);
    assert.equal(fal.models['fal-ai/veo3.1'].status, 'beta');
    const falEvents = diffPreleakState(
      { fal: { models: { ...fal.models, 'fal-ai/flux-3': { name: 'Flux 3', category: 'text-to-image', status: 'active' } } } },
      { fal }
    );
    assert.equal(falEvents.length, 1);
    assert.equal(falEvents[0].source, 'fal');
    assert.ok(falEvents[0].details.newModels[0].includes('fal-ai/flux-3'));
  });

  it('diffs only genuine deltas and builds clean Discord embeds', () => {
    const prev = {
      anthropicDeep: { flags: { projectAriel: false }, mappings: [], slugs: [] },
      aiStudioBundle: { models: ['models/gemini-3-pro'] },
      chineseLabs: { zai: { chunkUrls: ['a.js'], tokens: ['GLM-5.2'] } },
      perplexity: {
        models: { gpt6_2_astra: { label: 'GPT-6.2 Astra', provider: 'OPENAI', mode: 'search', tier: null } },
        defaultModels: { search: 'turbo' },
        compareModels: ['gpt6_2_sol_thinking'],
      },
    };
    const curr = {
      anthropicDeep: {
        flags: { projectAriel: true, projectQuill: false },
        mappings: ['featureProjectTusk -> claude-opus-5-5'],
        slugs: ['claude-opus-5-5'],
      },
      aiStudioBundle: { models: ['models/gemini-3-pro', 'models/gemini-4-hydrogen'] },
      chineseLabs: { zai: { chunkUrls: ['b.js'], tokens: ['GLM-5.2', 'GLM-5.3'] } },
      perplexity: {
        models: {
          gpt6_2_astra: { label: 'GPT-6.2 Astra', provider: 'OPENAI', mode: 'search', tier: null },
          claudefable52: { label: 'Claude Fable 5.2', provider: 'ANTHROPIC', mode: 'search', tier: 'pro' },
        },
        defaultModels: { search: 'gpt6_2_astra' },
        compareModels: ['gpt6_2_sol_thinking', 'claude55opusthinking'],
      },
    };
    const events = diffPreleakState(curr, prev);
    assert.equal(events.length, 4);
    const embeds = buildPreleakEmbeds(events);
    assert.equal(embeds.length, 4);
    assert.ok(embeds[0].title.includes('Anthropic'));
    assert.ok(embeds.some((e) => e.title.includes('Perplexity')));
  });

  it('paginates large pre-leak payloads across fields/embeds with zero "+N more" truncation', () => {
    const manyKeys = Array.from({ length: 65 }, (_, i) => `claude_feature_key_${String(i + 1).padStart(2, '0')}_preview`);
    const embeds = buildPreleakEmbeds([
      {
        source: 'platformClaude',
        title: 'Claude Platform JS — New Feature Keys',
        url: 'https://platform.claude.com/',
        color: 0xd97706,
        details: { newKeys: manyKeys },
      },
    ]);

    assert.ok(embeds.length >= 1);
    const combinedText = embeds.flatMap((e) => e.fields.map((f) => f.value)).join('\n');
    assert.ok(!combinedText.includes('more_'), 'Must never drop items with +N more');
    for (const k of manyKeys) {
      assert.ok(combinedText.includes(k), `Missing item ${k}`);
    }
    for (const e of embeds) {
      assert.ok(e.fields.length <= 25);
      for (const f of e.fields) {
        assert.ok(f.value.length <= 1024);
      }
    }
  });

  it('parses and diffs Tier-S/A frontier sources and DeepSeek docs search index', () => {
    const arenaPrev = parseArenaCatalogAndPlatform(
      [{ arena: 'text', models: [{ id: '1', publicName: 'gpt-6.2-sol', organization: 'OpenAI' }] }],
      { models: [{ id: 'claude-fable-5-2', provider: 'anthropic', pricing: { input: 5, output: 25 } }] }
    );
    const arenaCurr = parseArenaCatalogAndPlatform(
      [
        {
          arena: 'text',
          models: [
            { id: '1', publicName: 'gpt-6.2-sol', organization: 'OpenAI' },
            { id: '2', publicName: 'gemini-4-carbon-high', organization: 'Google' },
          ],
        },
      ],
      {
        models: [
          { id: 'claude-fable-5-2', provider: 'anthropic', pricing: { input: 5, output: 25 } },
          { id: 'qwen4-max', provider: 'alibaba', pricing: { input: 2, output: 6 } },
        ],
      }
    );

    const ocPrev = parseOpencodeExperimental({ p: { models: { m1: { id: 'm1', family: 'f1' } } } });
    const ocCurr = parseOpencodeExperimental({
      p: { models: { m1: { id: 'm1', family: 'f1' }, m2: { id: 'opus-5.5', family: 'claude', cost: { input: 5, output: 25 } } } },
    });

    const hfPrev = parseHiggsfieldApi({
      access: { items: [{ job_set_type: 'wan3_0', available_to_guests: false }] },
      costs: { data: [{ job_set_type: 'wan3_0', cost: [{ resolution: '720p', cost_per_second: 1.5 }] }] },
      datetimes: [],
      notices: {},
      manifest: { '/_private/ads-studio': {} },
    });
    const hfCurr = parseHiggsfieldApi({
      access: {
        items: [
          { job_set_type: 'wan3_0', available_to_guests: false },
          { job_set_type: 'nano_banana_3', available_to_guests: false },
        ],
      },
      costs: {
        data: [
          { job_set_type: 'wan3_0', cost: [{ resolution: '720p', cost_per_second: 1.5 }] },
          { job_set_type: 'nano_banana_3', cost: [{ resolution: 'default', cost_per_second: 0.5 }] },
        ],
      },
      datetimes: [{ source: 'seedance_2_5', datetimes: ['2026-12-10'] }],
      notices: { job_set_notices: [{ job_set_type: 'veo_3_1' }] },
      manifest: { '/_private/ads-studio': {}, '/_private/supercomputer': {} },
    });

    const kimiPrev = parseKimiAvailableModels({ availableModels: [{ kimiPlusId: 'ok-computer', displayName: 'K3' }] });
    const kimiCurr = parseKimiAvailableModels({
      availableModels: [
        { kimiPlusId: 'ok-computer', displayName: 'K3' },
        { kimiPlusId: 'k3d1-agent', displayName: 'K3.1 Pro' },
      ],
    });

    const zaiPrev = parseZaiConfigAndOps({ features: { enable_mcp: false }, default_ppt_model: 'glm-5.3' }, {});
    const zaiCurr = parseZaiConfigAndOps(
      { features: { enable_mcp: true }, default_ppt_model: 'glm-5.4' },
      { data: { title: 'GLM-5.4 Launch' } }
    );

    const volcPrev = parseVolcengineConfigs({ data: [{ title: 'Seed-2.1 Pro' }] }, {});
    const volcCurr = parseVolcengineConfigs({ data: [{ title: 'Seed-2.1 Pro' }, { title: 'Seedance 2.5' }] }, {});

    const adsPrev = extractOpenAiAdsStagingSignals('<a href="/api/campaigns">c</a>', []);
    const adsCurr = extractOpenAiAdsStagingSignals('<a href="/api/campaigns">c</a><a href="/api/ads/v2">a</a>', []);

    const benchPrev = parseFrontierBenchmarks(
      { models: { 'Claude Fable 5.2': { slug: 'claude-fable-5-2', organization: ['Anthropic'], eci: 172.87 } }, benchmarks: ['FrontierMath'] },
      { models: ['SWE-2.1'] }
    );
    const benchCurr = parseFrontierBenchmarks(
      {
        models: {
          'Claude Fable 5.2': { slug: 'claude-fable-5-2', organization: ['Anthropic'], eci: 172.87 },
          'Gemini 4 Neon': { slug: 'gemini-4-neon', organization: ['Google'], eci: 175.1 },
        },
        benchmarks: ['FrontierMath', 'FrontierMath-Private'],
      },
      { models: ['SWE-2.1', 'GPT-6.2-Astra'] }
    );

    const agPrev = parseAntigravityUpdater({ version: '2.10.0', ideVersion: '1.100.0' }, [{ version: '2.10.0' }]);
    const agCurr = parseAntigravityUpdater({ version: '2.11.0', ideVersion: '1.101.0' }, [{ version: '2.10.0' }, { version: '2.11.0' }]);

    const dsPrev = parseDeepseekSearchIndex([{ documents: [{ u: '/api/asr/', t: 'ASR API' }] }]);
    const dsCurr = parseDeepseekSearchIndex([
      { documents: [{ u: '/api/asr/', t: 'ASR API' }, { u: '/api/v4-reasoner/', t: 'DeepSeek V4 Reasoner' }] },
    ]);

    const events = diffPreleakState(
      {
        arenaCatalog: arenaCurr,
        opencodeModels: ocCurr,
        higgsfieldApi: hfCurr,
        kimiApi: kimiCurr,
        zaiApi: zaiCurr,
        volcengineConfig: volcCurr,
        openaiAdsStaging: adsCurr,
        frontierBenchmarks: benchCurr,
        antigravityUpdater: agCurr,
        deepseekDocs: dsCurr,
      },
      {
        arenaCatalog: arenaPrev,
        opencodeModels: ocPrev,
        higgsfieldApi: hfPrev,
        kimiApi: kimiPrev,
        zaiApi: zaiPrev,
        volcengineConfig: volcPrev,
        openaiAdsStaging: adsPrev,
        frontierBenchmarks: benchPrev,
        antigravityUpdater: agPrev,
        deepseekDocs: dsPrev,
      }
    );

    assert.equal(events.length, 10);
    const embeds = buildPreleakEmbeds(events);
    assert.equal(embeds.length, 10);
  });

  it('parses and diffs Antigravity releases/hub/marketplace and dynamic Devin Frontier *-launch.json', () => {
    const agPrev = parseAntigravityReleases(
      { latest: { cli: '1.5.27' }, releases: [{ product: 'cli', version: '1.5.27' }] },
      [{ version: '2.39.0' }],
      { plugins: [{ pluginId: 'android-cli' }] }
    );
    const agCurr = parseAntigravityReleases(
      { latest: { cli: '1.6.0', models: 'gemini-4-neon' }, releases: [{ product: 'cli', version: '1.5.27' }, { product: 'models', version: 'gemini-4-neon' }] },
      [{ version: '2.39.0' }, { version: '2.40.0' }],
      { plugins: [{ pluginId: 'android-cli' }, { pluginId: 'gemini-api' }] }
    );

    const candidates = generateDevinLaunchCandidates(['Claude Fable 5.2', 'Gemini 4 Neon', 'GPT-6.2 Astra']);
    assert.ok(candidates.includes('https://devin.ai/data/frontier-code-2.0/fable-5.3-launch.json'));
    assert.ok(candidates.includes('https://devin.ai/data/frontier-code-2.0/gemini-4-argon-launch.json'));
    assert.ok(candidates.includes('https://devin.ai/data/frontier-code-2.0/gpt-6.3-astra-launch.json'));

    const dvPrev = parseDevinFrontier({
      dataJson: { models: ['Claude Fable 5.2'] },
      launchPayloads: { 'https://devin.ai/data/frontier-code-2.0/fable-5.2-launch.json': { models: ['Claude Fable 5.2'] } },
    });
    const dvCurr = parseDevinFrontier({
      dataJson: { models: ['Claude Fable 5.2', 'GPT-6.3 Sol'] },
      launchPayloads: {
        'https://devin.ai/data/frontier-code-2.0/fable-5.2-launch.json': { models: ['Claude Fable 5.2'] },
        'https://devin.ai/data/frontier-code-2.0/gpt-6.3-sol-launch.json': { models: ['GPT-6.3 Sol'] },
      },
    });

    const events = diffPreleakState(
      { antigravityReleases: agCurr, devinFrontier: dvCurr },
      { antigravityReleases: agPrev, devinFrontier: dvPrev }
    );
    assert.equal(events.length, 2);
    const embeds = buildPreleakEmbeds(events);
    assert.equal(embeds.length, 2);

    const cdPrev = parseClaudeDocsShards([[{ path: '/docs/en/models/opus-5-5/overview', title: 'Claude Opus 5.5' }]]);
    const cdCurr = parseClaudeDocsShards([
      [
        { path: '/docs/en/models/opus-5-5/overview', title: 'Claude Opus 5.5' },
        { path: '/docs/en/models/opus-6/overview', title: 'Claude Opus 6' },
      ],
    ]);
    const cdEvents = diffPreleakState({ claudeDocsIndex: cdCurr }, { claudeDocsIndex: cdPrev });
    assert.equal(cdEvents.length, 1);
    assert.ok(cdEvents[0].details.newDocs[0].includes('/docs/en/models/opus-6/overview'));

    const ctx = extractAnthropicComponentContext(
      '<div data-component="ProjectKazooTakeover"><h2>Inside<br/>Anthropic</h2><p>A podcast about making AI</p><a href="/podcast">Listen</a></div>',
      ['featureProjectTusk -> claude-opus-5-5']
    );
    assert.ok(ctx.domMappings.some((m) => m.includes('ProjectKazooTakeover -> Inside Anthropic')));
    const flagDiff = diffPreleakState(
      { anthropicDeep: { flags: { projectKazoo: true, projectTusk: true }, mappings: [], slugs: [], componentLabels: ctx.labels } },
      { anthropicDeep: { flags: { projectTusk: false }, mappings: [], slugs: [] } }
    );
    assert.equal(flagDiff.length, 1);
    assert.ok(flagDiff[0].details.addedFlags[0].includes('[→ Inside Anthropic'));
    assert.ok(flagDiff[0].details.flippedFlags[0].includes('[→ claude-opus-5-5]'));
  });
});
