import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  extractUnionLiterals,
  parseTypeDeclarations,
  extractRequestParameters,
  extractApiEndpoints,
  reverseSdkPackage,
} from '../reverse-tracker/sdk/extractor.mjs';
import {
  computeSdkDiff,
  formatSdkTelegramSummary,
  formatSdkDiffDocument,
} from '../reverse-tracker/sdk/diff.mjs';
import { SDK_CONFIG } from '../reverse-tracker/sdk/config.mjs';
import { compareSemverCore } from '../reverse-tracker/sdk/tracker.mjs';

describe('Official SDK Type Extractor', () => {
  it('should cleanly extract string union literals without noise', () => {
    const unionBody = `'claude-3-5-sonnet' | 'claude-opus-5' | (string & {}) | null`;
    const literals = extractUnionLiterals(unionBody);
    assert.deepEqual(literals, ['claude-3-5-sonnet', 'claude-opus-5']);
  });

  it('should parse export type declarations from .d.ts string', () => {
    const dtsContent = `
export type Model = 'gpt-5' | 'gpt-5.5' | 'o4-mini';
export type ReasoningEffort = 'low' | 'medium' | 'high';
type InternalConfig = 'foo' | 'bar';
`;
    const decls = parseTypeDeclarations(dtsContent);
    assert.equal(decls.size, 3);
    assert.ok(decls.has('Model'));
    assert.ok(decls.has('ReasoningEffort'));
    assert.ok(decls.has('InternalConfig'));
  });
});

describe('Official SDK Diff & Report Formatter', () => {
  const prevSnapshot = {
    version: '1.5.0',
    models: ['claude-3-5-sonnet', 'claude-3-opus'],
    betaHeaders: ['prompt-caching-2024-07-31'],
    reasoningEfforts: ['low', 'medium', 'high'],
    toolDefinitions: ['computer_20241022'],
  };

  const newReversed = {
    models: ['claude-3-5-sonnet', 'claude-3-opus', 'claude-opus-5-5'], // 1 added
    betaHeaders: ['prompt-caching-2024-07-31', 'computer-use-2025-01-24'], // 1 added
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'], // 1 added
    toolDefinitions: ['computer_20241022', 'mcp_client_2025'], // 1 added
  };

  it('should accurately calculate version bumps, added models, and beta headers', () => {
    const diff = computeSdkDiff('@anthropic-ai/sdk', '1.6.0', newReversed, prevSnapshot);
    assert.equal(diff.oldVersion, '1.5.0');
    assert.equal(diff.newVersion, '1.6.0');
    assert.ok(diff.hasChanges);
    assert.deepEqual(diff.addedModels, ['claude-opus-5-5']);
    assert.deepEqual(diff.addedBetaHeaders, ['computer-use-2025-01-24']);
    assert.deepEqual(diff.addedEfforts, ['xhigh']);
    assert.deepEqual(diff.addedTools, ['mcp_client_2025']);
  });

  it('should format clean executive summary message under 4,096 chars', () => {
    const diff = computeSdkDiff('@anthropic-ai/sdk', '1.6.0', newReversed, prevSnapshot);
    const summary = formatSdkTelegramSummary(diff, 'Anthropic (Claude)');
    assert.ok(summary.length < 3500);
    assert.ok(summary.includes('claude-opus-5-5'));
    assert.ok(summary.includes('computer-use-2025-01-24'));
    assert.ok(summary.includes('@anthropic-ai/sdk'));
  });

  it('should format full technical diff document content', () => {
    const diff = computeSdkDiff('@anthropic-ai/sdk', '1.6.0', newReversed, prevSnapshot);
    const doc = formatSdkDiffDocument(diff);
    assert.ok(doc.includes('OFFICIAL SDK DEEP REVERSE DIFF REPORT'));
    assert.ok(doc.includes('+ claude-opus-5-5'));
    assert.ok(doc.includes('+ computer-use-2025-01-24'));
  });

  it('should extract API routes, request params, service tiers, and video/image models (veo/sora/imagen)', () => {
    const dts = `
export type VideoModel = 'veo-3.0-generate-preview' | 'sora-2-pro';
export type ServiceTier = 'auto' | 'default' | 'flex' | 'priority';
export interface ResponseCreateParams {
  reasoning?: { effort?: 'low' | 'medium' | 'high' | 'xhigh' };
  service_tier?: ServiceTier;
  mcp_servers?: Array<unknown>;
  context_management?: unknown;
}
`;
    const params = extractRequestParameters(dts);
    assert.ok(params.has('service_tier'));
    assert.ok(params.has('mcp_servers'));
    assert.ok(params.has('context_management'));

    const routes = extractApiEndpoints(`this._client.post('/v1/responses', opts); this._client.get('/v1/videos/status');`);
    assert.ok(routes.has('/v1/responses'));
    assert.ok(routes.has('/v1/videos/status'));

    const diff = computeSdkDiff('openai', '8.0.0', {
      models: ['veo-3.0-generate-preview', 'sora-2-pro'],
      betaHeaders: [],
      reasoningEfforts: ['xhigh'],
      serviceTiers: ['flex', 'priority'],
      toolDefinitions: [],
      requestParams: ['mcp_servers', 'context_management'],
      apiEndpoints: ['/v1/responses', '/v1/videos/status'],
    }, {
      version: '7.9.0',
      models: [],
      betaHeaders: [],
      reasoningEfforts: [],
      serviceTiers: [],
      toolDefinitions: [],
      requestParams: [],
      apiEndpoints: [],
    });

    assert.deepEqual(diff.addedEndpoints, ['/v1/responses', '/v1/videos/status']);
    assert.deepEqual(diff.addedServiceTiers, ['flex', 'priority']);
    assert.deepEqual(diff.addedRequestParams, ['mcp_servers', 'context_management']);

    const summary = formatSdkTelegramSummary(diff, 'OpenAI', 'next');
    assert.ok(summary.includes('[NEXT PRE-RELEASE]'));
    assert.ok(summary.includes('/v1/responses'));
    assert.ok(summary.includes('mcp_servers'));
    assert.ok(summary.includes('flex, priority'));
  });

  it('should include official Agent SDKs across Anthropic, OpenAI, and Google and compare semver cores', () => {
    const names = SDK_CONFIG.packages.map((p) => p.name);
    assert.ok(names.includes('@anthropic-ai/claude-agent-sdk'));
    assert.ok(names.includes('@openai/agents'));
    assert.ok(names.includes('@google/adk'));
    assert.ok(names.includes('pypi:xai-sdk'));
    assert.ok(!names.some((n) => /mistral/i.test(n)), 'Must exclude Mistral');

    for (const pkg of SDK_CONFIG.packages) {
      if (/anthropic|claude/i.test(pkg.name)) assert.equal(pkg.family, 'anthropic');
      if (/openai/i.test(pkg.name)) assert.equal(pkg.family, 'openai');
      if (/google/i.test(pkg.name)) assert.equal(pkg.family, 'google');
      if (/xai/i.test(pkg.name)) assert.equal(pkg.family, 'other');
    }

    assert.ok(compareSemverCore('7.63.0', '4.0.0-beta.12') > 0);
    assert.ok(compareSemverCore('8.0.0-beta.1', '7.63.0') > 0);
  });

  it('should extract arbitrary codenames, 2026+ beta flags, env vars, and Python SDK signals without hardcoded prefix locks', () => {
    const fakeTarGz = (() => {
      // Minimal valid tar.gz with a .d.ts and .py file
      const makeTarEntry = (name, contentStr) => {
        const content = Buffer.from(contentStr, 'utf8');
        const header = Buffer.alloc(512, 0);
        header.write(name, 0, 'utf8');
        header.write(content.length.toString(8).padStart(11, '0') + ' ', 124, 'ascii');
        header.write('0', 156, 'ascii');
        const pad = Buffer.alloc((512 - (content.length % 512)) % 512, 0);
        return Buffer.concat([header, content, pad]);
      };
      const tar = Buffer.concat([
        makeTarEntry(
          'package/index.d.ts',
          `export type Model = 'strawberry-alpha-9' | 'onion-pro';\n` +
            `export type AnthropicBeta = 'agent-teams-v2' | 'fast-mode-2026';\n` +
            `export type HookEvent = 'PreToolUse' | 'PostSubagent';\n` +
            `export declare class AgentHarness {}\n`
        ),
        makeTarEntry(
          'package/client.js',
          `const flag = process.env.CLAUDE_CODE_EXPERIMENTAL_FLAG; fetch('/v1/agent/sessions');`
        ),
        makeTarEntry(
          'package/types.py',
          `GrokModel: TypeAlias = Literal['grok-4-7-beta', 'aurora-codename']\n` +
            `class AgentConfig(BaseModel):\n    sandbox_mode: str\n` +
            `token = os.getenv('XAI_INTERNAL_PREVIEW')\n`
        ),
        Buffer.alloc(1024, 0),
      ]);
      return zlib.gzipSync(tar);
    })();

    const rev = reverseSdkPackage(fakeTarGz, 'test-sdk');
    assert.ok(rev.models.includes('strawberry-alpha-9'));
    assert.ok(rev.models.includes('aurora-codename'));
    assert.ok(rev.betaHeaders.includes('agent-teams-v2'));
    assert.ok(rev.toolDefinitions.includes('PreToolUse'));
    assert.ok(rev.envVars.includes('CLAUDE_CODE_EXPERIMENTAL_FLAG'));
    assert.ok(rev.envVars.includes('XAI_INTERNAL_PREVIEW'));
    assert.ok(rev.requestParams.includes('sandbox_mode'));
    assert.ok(rev.exportedSymbols.includes('AgentHarness'));
    assert.ok(rev.apiEndpoints.includes('/v1/agent/sessions'));
  });
});
