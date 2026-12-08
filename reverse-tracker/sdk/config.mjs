/**
 * Official AI SDK Tracker — Configuration
 * Tracks npm dist-tags (latest, next, beta, alpha, canary, rc) AND PyPI releases
 * across Anthropic, OpenAI, Google, and xAI official SDKs & Agent SDKs.
 */

export const SDK_CONFIG = {
  registryBase: 'https://registry.npmjs.org',
  pypiBase: 'https://pypi.org/pypi',

  packages: [
    // Anthropic (Claude) -> family: 'anthropic'
    {
      name: '@anthropic-ai/sdk',
      registry: 'npm',
      family: 'anthropic',
      displayName: 'Anthropic Claude SDK (JS/TS)',
      tags: ['latest', 'next', 'beta', 'alpha', 'canary'],
    },
    {
      name: '@anthropic-ai/claude-agent-sdk',
      registry: 'npm',
      family: 'anthropic',
      displayName: 'Anthropic Claude Agent SDK (JS/TS)',
      tags: ['latest', 'next', 'beta', 'canary'],
    },
    {
      name: '@ai-sdk/anthropic',
      registry: 'npm',
      family: 'anthropic',
      displayName: 'Vercel AI SDK — Anthropic Provider',
      tags: ['latest', 'canary', 'beta', 'alpha'],
    },
    {
      name: 'pypi:anthropic',
      pypiName: 'anthropic',
      registry: 'pypi',
      family: 'anthropic',
      displayName: 'Anthropic Claude SDK (Python)',
    },
    {
      name: 'pypi:claude-agent-sdk',
      pypiName: 'claude-agent-sdk',
      registry: 'pypi',
      family: 'anthropic',
      displayName: 'Anthropic Claude Agent SDK (Python)',
    },

    // OpenAI (ChatGPT) -> family: 'openai'
    {
      name: 'openai',
      registry: 'npm',
      family: 'openai',
      displayName: 'OpenAI SDK (JS/TS)',
      tags: ['latest', 'next', 'beta', 'alpha'],
    },
    {
      name: '@openai/agents',
      registry: 'npm',
      family: 'openai',
      displayName: 'OpenAI Agents SDK (JS/TS)',
      tags: ['latest', 'next', 'beta'],
    },
    {
      name: '@ai-sdk/openai',
      registry: 'npm',
      family: 'openai',
      displayName: 'Vercel AI SDK — OpenAI Provider',
      tags: ['latest', 'canary', 'beta', 'alpha'],
    },
    {
      name: 'pypi:openai',
      pypiName: 'openai',
      registry: 'pypi',
      family: 'openai',
      displayName: 'OpenAI SDK (Python)',
    },
    {
      name: 'pypi:openai-agents',
      pypiName: 'openai-agents',
      registry: 'pypi',
      family: 'openai',
      displayName: 'OpenAI Agents SDK (Python)',
    },

    // Google (Gemini) -> family: 'google'
    {
      name: '@google/genai',
      registry: 'npm',
      family: 'google',
      displayName: 'Google GenAI SDK (JS/TS)',
      tags: ['latest', 'next', 'beta', 'rc'],
    },
    {
      name: '@google/adk',
      registry: 'npm',
      family: 'google',
      displayName: 'Google ADK (JS/TS)',
      tags: ['latest', 'next', 'beta'],
    },
    {
      name: '@ai-sdk/google',
      registry: 'npm',
      family: 'google',
      displayName: 'Vercel AI SDK — Google Provider',
      tags: ['latest', 'canary', 'beta', 'alpha'],
    },
    {
      name: 'pypi:google-genai',
      pypiName: 'google-genai',
      registry: 'pypi',
      family: 'google',
      displayName: 'Google GenAI SDK (Python)',
    },
    {
      name: 'pypi:google-adk',
      pypiName: 'google-adk',
      registry: 'pypi',
      family: 'google',
      displayName: 'Google ADK (Python)',
    },

    // xAI (Grok) -> family: 'other'
    {
      name: '@ai-sdk/xai',
      registry: 'npm',
      family: 'other',
      displayName: 'Vercel AI SDK — xAI Provider',
      tags: ['latest', 'canary', 'beta', 'alpha'],
    },
    {
      name: 'pypi:xai-sdk',
      pypiName: 'xai-sdk',
      registry: 'pypi',
      family: 'other',
      displayName: 'xAI Grok SDK (Python)',
    },
  ],

  timeouts: {
    registry: 15000,
    download: 30000,
  },
};
