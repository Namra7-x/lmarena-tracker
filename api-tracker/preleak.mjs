/**
 * 1st-Party Pre-Announcement Leak Monitors (No-Auth, Zero Slop, Zero llms.txt)
 * Tracks:
 *  1. OpenAI StatSig feature gates / dynamic configs (ab.chatgpt.com)
 *  2. ChatGPT web chunks (CODEX_* & unreleased model/feature enums)
 *  3. OpenAI & Claude Statuspage components (pre-launch component provisioning)
 *  4. Anthropic homepage hydration flags (www.anthropic.com)
 *  5. Anthropic codename -> slug routing map (www.anthropic.com Next.js chunks)
 *  6. platform.claude.com JS feature keys
 *  7. Google AI Studio 2-step boq-makersuite JS bundle (aistudio.google.com)
 *  8. Google Gemini v1alpha + v1beta + Vertex AI v1beta1 REST Discovery specs
 *  9. Google AI Studio GenerateContent OpenAPI spec
 * 10. Higgsfield 2-step l10n model/capability catalog (higgsfield.ai)
 * 11. Chinese Big Labs JS bundles: Moonshot/Kimi, Zhipu/GLM (z.ai), MiniMax
 * 12. Flowith Dev/Prod Edge Models + /web JS & Sitemap
 * 13. Perplexity /rest/models/config & /rest/models/config/v2 live model registries
 * 14. fal.ai /v1/models paginated JSON model catalog
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const PRELEAK_ENDPOINTS = {
  openaiStatsig:
    'https://ab.chatgpt.com/v1/initialize?k=client-TkMBNbA46IALRLvxaXzViDknf0Zwj24gHWFC8PedoNI&st=javascript-client&sv=3.33.1',
  chatgptHome: 'https://chatgpt.com/',
  openaiStatus: 'https://status.openai.com/api/v2/components.json',
  claudeStatus: 'https://status.claude.com/api/v2/components.json',
  anthropicHome: 'https://www.anthropic.com/',
  platformClaudeHome: 'https://platform.claude.com/',
  aiStudioHome: 'https://aistudio.google.com/',
  geminiV1Alpha: 'https://generativelanguage.googleapis.com/$discovery/rest?version=v1alpha',
  geminiV1Beta: 'https://generativelanguage.googleapis.com/$discovery/rest?version=v1beta',
  vertexV1Beta1: 'https://us-central1-aiplatform.googleapis.com/$discovery/rest?version=v1beta1',
  aiStudioOpenApi: 'https://aistudio.google.com/api-reference/generate-content.openapi.json',
  higgsfieldHome: 'https://higgsfield.ai/',
  higgsfieldPosthog: 'https://e.higgsfield.ai/decide?v=3',
  higgsfieldPosthogKey: 'phc_nAcCHDBUspNpjMXoEt7RUffSwfjsVsYAPVwEeHAfsWEd',
  kimiHome: 'https://www.kimi.com/',
  moonshotPlatform: 'https://platform.moonshot.ai/',
  zaiHome: 'https://z.ai/',
  minimaxHome: 'https://www.minimax.io/',
  flowithDevModels: 'https://dev-edge.flowith.io/models',
  flowithProdModels: 'https://edge.flowith.io/models',
  flowithWeb: 'https://flowith.io/web',
  flowithSitemap: 'https://flowith.io/sitemap.xml',
  perplexityModelsConfigV1: 'https://www.perplexity.ai/rest/models/config',
  perplexityModelsConfig: 'https://www.perplexity.ai/rest/models/config/v2',
  falModels: 'https://api.fal.ai/v1/models?limit=100',
  falWebModels: 'https://fal.ai/api/models',
  // Tier-S / Tier-A Ultra-Elite Frontier Sources
  arenaModelCatalog: 'https://arena.ai/nextjs-api/model-catalog',
  arenaPlatformModels: 'https://platform.arena.ai/api/models',
  arenaPreviewModels: 'https://portal.api.preview.arena.ai/api/models',
  opencodeExperimental: 'https://models.opencode.ai/experimental/v2.0/api.json',
  claudeBootstrap:
    'https://claude.ai/edge-api/bootstrap?statsig_hashing_algorithm=djb2&growthbook_format=sdk&cache_bust=1&include_system_prompts=false',
  higgsfieldJobAccess: 'https://fnf-api-gw.higgsfield.ai/fnf/job-set-types/sign-up-access',
  higgsfieldJobCosts: 'https://fnf-api-gw.higgsfield.ai/fnf/job-sets/costs',
  higgsfieldDatetimes: 'https://fnf-api-gw.higgsfield.ai/fnf/datetime-settings',
  higgsfieldNotices: 'https://cms.higgsfield.ai/notices?lang=en',
  higgsfieldRouteManifest: 'https://higgsfield.ai/api/route-preload-manifest',
  higgsfieldPlanBenefits: 'https://fnf-api-gw.higgsfield.ai/fnf/subscriptions/v2/plan-benefits',
  higgsfieldBusinessState: 'https://fnf-api-gw.higgsfield.ai/fnf/business-unlim/state',
  higgsfieldPricingConfig: 'https://pricing.higgsfield.ai/v2/pricing-config?planVersion=latest&locale=en',
  kimiAvailableModels: 'https://www.kimi.ai/apiv2/kimi.gateway.config.v1.ConfigService/GetAvailableModels',
  zaiConfig: 'https://chat.z.ai/api/config',
  zaiOpsQuery: 'https://api.z.ai/api/biz/operation/query?ids=1167',
  volcengineAppbar: 'https://www.volcengine.com/api/bee/getJson?key=appbarData-2026',
  vecopilotConfig: 'https://vecopilot.volcengine.com/api/intelligent-assistant/v2/config',
  openaiAdsStaging: 'https://ads.openai-staging.com/',
  openaiAdsStagingApi: 'https://api.ads.openai-staging.com/',
  epochEci: 'https://epoch.ai/data/interpreting_eci.json',
  cognitionFrontierCode: 'https://cognition.com/data/frontier-code-2.0/data.json',
  antigravityUpdaterLatest:
    'https://antigravity-ide-auto-updater-974169037036.us-central1.run.app/api/update/darwin/stable/latest',
  antigravityUpdaterReleases:
    'https://antigravity-ide-auto-updater-974169037036.us-central1.run.app/releases',
  antigravityReleasesJson: 'https://antigravity.google/api/releases.json',
  antigravityHubUpdaterReleases:
    'https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/releases',
  antigravityMarketplace: 'https://antigravity.google/api/marketplace',
  perplexityCdnFlags:
    'https://experimentation-cdn.perplexity.ai/_feature-flags/web/v3/2f2fc7f2e9ce13b09b84f63d54d0b4a5/63049ba1b9ba27e51fe4c01c0291faba/latest.json',
  devinHome: 'https://devin.ai/',
  devinFrontierData: 'https://devin.ai/data/frontier-code-2.0/data.json',
  devinCurrentModels: 'https://devin.ai/data/frontier-code-1.1/current-models.json',
  claudeDocsManifest: 'https://platform.claude.com/docs/search-data/en/manifest.json',
  deepseekSearchIndex: 'https://api-docs.deepseek.com/search-index.json',
};

async function fetchText(url, options = {}, timeoutMs = 15000) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: '*/*',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.text();
}

async function fetchJson(url, options = {}, timeoutMs = 15000) {
  const txt = await fetchText(url, options, timeoutMs);
  return JSON.parse(txt);
}

function uniqueSorted(arr) {
  return Array.from(new Set(arr.filter((v) => typeof v === 'string' && v.trim()))).sort();
}

function resolveScriptUrls(html, baseOrigin, pathRegex) {
  const raw = html.match(pathRegex) || [];
  const full = raw.map((s) => (s.startsWith('http') ? s : `${baseOrigin}${s.startsWith('/') ? '' : '/'}${s}`));
  return uniqueSorted(full);
}

async function mapBounded(items, concurrency, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      try {
        out[i] = await fn(items[i], i);
      } catch {
        out[i] = null;
      }
    }
  });
  await Promise.all(workers);
  return out.filter((x) => x !== null);
}

// ---------------------------------------------------------------------------
// 1. OpenAI StatSig Extractor
// ---------------------------------------------------------------------------
const CODENAME_KEY_RE =
  /model|codename|generation_key|classifier|variant|engine|voice|agent|sentinel|harmony|cohort|tier|preview|alpha|beta/i;
const CODENAME_VAL_RE =
  /^(?:gpt[-_0-9.]*[a-z0-9_-]*|o[3-9][a-z0-9_-]*|luna[a-z0-9_-]*|orion[a-z0-9_-]*|harmony[a-z0-9_.-]*|chat-[a-z0-9_.-]+|codex[a-z0-9_.-]*|sora[a-z0-9_.-]*)$/i;

export function parseOpenAiStatsig(payload) {
  const groupNames = new Set();
  const explicitParams = new Set();
  const valueKeys = new Set();
  const modelRefs = new Set();

  const sections = [
    payload?.feature_gates || {},
    payload?.dynamic_configs || {},
    payload?.layer_configs || {},
  ];

  const inspectValue = (val, parentKey = '', depth = 0) => {
    if (depth > 4 || val == null) return;
    if (typeof val === 'string') {
      const s = val.trim();
      if (!s || s.length > 100 || (s.includes(' ') && !CODENAME_KEY_RE.test(parentKey))) return;
      if (CODENAME_KEY_RE.test(parentKey) && s.length >= 2 && s.length <= 80 && !/^https?:\/\//i.test(s)) {
        modelRefs.add(`${parentKey}=${s}`);
      } else if (CODENAME_VAL_RE.test(s)) {
        modelRefs.add(s);
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val.slice(0, 30)) inspectValue(item, parentKey, depth + 1);
      return;
    }
    if (typeof val === 'object') {
      for (const [k, v] of Object.entries(val)) {
        if (k && k.length <= 80) valueKeys.add(k);
        inspectValue(v, k, depth + 1);
      }
    }
  };

  for (const section of sections) {
    for (const entry of Object.values(section)) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.group_name === 'string' && entry.group_name.trim()) {
        groupNames.add(entry.group_name.trim());
      }
      if (Array.isArray(entry.explicit_parameters)) {
        for (const p of entry.explicit_parameters) {
          if (typeof p === 'string' && p.trim()) explicitParams.add(p.trim());
        }
      }
      if (entry.value !== undefined) {
        inspectValue(entry.value);
      }
    }
  }

  return {
    groupNames: uniqueSorted([...groupNames]),
    explicitParams: uniqueSorted([...explicitParams]),
    valueKeys: uniqueSorted([...valueKeys]),
    modelRefs: uniqueSorted([...modelRefs]),
  };
}

export async function fetchOpenAiStatsig() {
  const data = await fetchJson(
    PRELEAK_ENDPOINTS.openaiStatsig,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user: { customIDs: {} },
        statsigMetadata: { sdkType: 'js-client', sdkVersion: '3.33.1' },
      }),
    },
    20000
  );
  return parseOpenAiStatsig(data);
}

// ---------------------------------------------------------------------------
// 2. ChatGPT Web Chunks (CODEX_* & unreleased model/feature enums)
// ---------------------------------------------------------------------------
export function extractChatGptChunkSignals(js) {
  const codexEnums = js.match(/CODEX_[A-Z0-9_]{3,64}/g) || [];
  const modelSlugs =
    js.match(/["']((?:gpt|codex|sora|o[3-9])[-_a-z0-9.]{2,40})["']/gi)?.map((s) => s.slice(1, -1)) || [];
  const filteredModels = modelSlugs.filter(
    (s) =>
      !s.startsWith('CODEX_') &&
      !/\.(png|jpg|jpeg|webp|svg|css|js|route)$/i.test(s) &&
      !s.startsWith('gpt-4o-mini-2024')
  );
  return {
    codexEnums: uniqueSorted(codexEnums),
    modelSlugs: uniqueSorted(filteredModels),
  };
}

export async function fetchChatGptChunks(previous = null) {
  const html = await fetchText(PRELEAK_ENDPOINTS.chatgptHome);
  const chunkUrls = resolveScriptUrls(
    html,
    'https://chatgpt.com',
    /(?:https:\/\/[^"'\s<>\\]+)?\/assets\/[^"'\s<>\\]+\.js/g
  ).slice(0, 20);

  if (
    previous?.chunkUrls &&
    JSON.stringify(previous.chunkUrls) === JSON.stringify(chunkUrls) &&
    previous.codexEnums
  ) {
    return previous;
  }

  const contents = await mapBounded(chunkUrls, 6, (u) => fetchText(u, {}, 15000));
  const codexEnums = new Set();
  const modelSlugs = new Set();
  for (const js of contents) {
    const sig = extractChatGptChunkSignals(js);
    for (const e of sig.codexEnums) codexEnums.add(e);
    for (const m of sig.modelSlugs) modelSlugs.add(m);
  }
  return {
    chunkUrls,
    codexEnums: uniqueSorted([...codexEnums]),
    modelSlugs: uniqueSorted([...modelSlugs]),
  };
}

// ---------------------------------------------------------------------------
// 3. Statuspage Components (OpenAI & Claude)
// ---------------------------------------------------------------------------
export function parseStatusComponents(json) {
  const comps = Array.isArray(json?.components) ? json.components : [];
  return uniqueSorted(comps.map((c) => c?.name).filter(Boolean));
}

export async function fetchStatusComponents() {
  const [openaiJson, claudeJson] = await Promise.all([
    fetchJson(PRELEAK_ENDPOINTS.openaiStatus),
    fetchJson(PRELEAK_ENDPOINTS.claudeStatus),
  ]);
  return {
    openai: parseStatusComponents(openaiJson),
    claude: parseStatusComponents(claudeJson),
  };
}

// ---------------------------------------------------------------------------
// 4. Anthropic Homepage Flags & Codename->Slug Routing Map
// ---------------------------------------------------------------------------
export function parseAnthropicFlags(html) {
  const patterns = [/\\"flags\\":(\{[^}]+\})/, /"flags":(\{[^}]+\})/];
  for (const re of patterns) {
    const m = html.match(re);
    if (!m) continue;
    let raw = m[1];
    if (raw.includes('\\"')) raw = raw.replace(/\\"/g, '"');
    try {
      const obj = JSON.parse(raw);
      const sorted = {};
      for (const k of Object.keys(obj).sort()) {
        const v = obj[k];
        if (typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number') {
          sorted[k] = v;
        }
      }
      if (Object.keys(sorted).length > 0) return sorted;
    } catch {
      // try next pattern
    }
  }
  return null;
}

export function extractAnthropicCodenameMap(js) {
  const mappings = [];
  const re = /["']?([A-Za-z0-9_-]{3,50})["']?\s*:\s*\{\s*type\s*:\s*["']([^"']{2,50})["']\s*,\s*slug\s*:\s*["']([^"']{2,100})["']/g;
  let m;
  while ((m = re.exec(js)) !== null) {
    mappings.push(`${m[1]} -> ${m[3]}`);
  }
  const slugs =
    js.match(/["']((?:claude|project|feature)[-_a-z0-9/]{3,60})["']/gi)?.map((s) => s.slice(1, -1)) || [];
  return {
    mappings: uniqueSorted(mappings),
    slugs: uniqueSorted(slugs.filter((s) => !/\.(png|jpg|svg|css|js|woff)$/i.test(s))),
  };
}

export async function fetchAnthropicDeep(previous = null) {
  const html = await fetchText(PRELEAK_ENDPOINTS.anthropicHome);
  const flags = parseAnthropicFlags(html);
  if (!flags) throw new Error('Could not locate hydration flags in anthropic.com HTML');

  const chunkUrls = resolveScriptUrls(
    html,
    'https://www.anthropic.com',
    /(?:https:\/\/[^"'\s<>\\]+)?\/_next\/static\/chunks\/[^"'\s<>\\]+\.js/g
  );

  if (
    previous?.chunkUrls &&
    JSON.stringify(previous.chunkUrls) === JSON.stringify(chunkUrls) &&
    previous.mappings
  ) {
    return { flags, chunkUrls, mappings: previous.mappings, slugs: previous.slugs };
  }

  const contents = await mapBounded(chunkUrls, 8, (u) => fetchText(u, {}, 12000));
  const mappings = new Set();
  const slugs = new Set();
  for (const js of contents) {
    const ext = extractAnthropicCodenameMap(js);
    for (const mp of ext.mappings) mappings.add(mp);
    for (const sl of ext.slugs) slugs.add(sl);
  }

  return {
    flags,
    chunkUrls,
    mappings: uniqueSorted([...mappings]),
    slugs: uniqueSorted([...slugs]),
  };
}

// ---------------------------------------------------------------------------
// 5. platform.claude.com JS Feature Keys (filtered against header/domain noise)
// ---------------------------------------------------------------------------
const PLATFORM_CLAUDE_NOISE_RE =
  /^(?:claude-error|anthropic-client-|anthropic-device-id|anthropic-anonymous-id|anthropic\.com|anthropicclaude|anthropicpbc\.|claudeai\.v1|claudeusercontent\.com|claude_ai_web|claude\.ai|claude\.com|claude_pzs8)/i;

export function extractPlatformClaudeKeys(js) {
  const keys =
    js.match(/["']((?:claude|cowork|anthropic)[-_a-z0-9.]{4,60})["']/gi)?.map((s) => s.slice(1, -1)) || [];
  return uniqueSorted(
    keys.filter(
      (k) =>
        !/\.(png|jpg|jpeg|svg|css|js|woff|ico)$/i.test(k) &&
        !PLATFORM_CLAUDE_NOISE_RE.test(k)
    )
  );
}

export async function fetchPlatformClaudeKeys(previous = null) {
  const html = await fetchText(PRELEAK_ENDPOINTS.platformClaudeHome);
  const chunkUrls = resolveScriptUrls(
    html,
    'https://platform.claude.com',
    /(?:https:\/\/[^"'\s<>\\]+)?\/_next\/static\/(?:immutable\/)?chunks\/[^"'\s<>\\]+\.js/g
  ).slice(0, 25);

  if (
    previous?.chunkUrls &&
    JSON.stringify(previous.chunkUrls) === JSON.stringify(chunkUrls) &&
    previous.keys
  ) {
    return previous;
  }

  const contents = await mapBounded(chunkUrls, 8, (u) => fetchText(u, {}, 12000));
  const keys = new Set();
  for (const js of contents) {
    for (const k of extractPlatformClaudeKeys(js)) keys.add(k);
  }
  return { chunkUrls, keys: uniqueSorted([...keys]) };
}

// ---------------------------------------------------------------------------
// 6. Google AI Studio 2-Step Bundle Model Extractor
// ---------------------------------------------------------------------------
export function extractAiStudioBundleUrls(html) {
  const matches = html.match(/https:\/\/www\.gstatic\.com\/_\/mss\/boq-makersuite\/[^"'\s<>\\]+/g) || [];
  return uniqueSorted(matches);
}

export function extractAiStudioModelsFromBundle(js) {
  const matches = js.match(/models\/[a-z0-9][a-z0-9._-]{2,64}/g) || [];
  const ignore = new Set(['models/model', 'models/gemini', 'models/text', 'models/chat']);
  return uniqueSorted(
    matches.filter((m) => !ignore.has(m) && !m.endsWith('.') && !m.endsWith('-') && !m.endsWith('_'))
  );
}

export async function fetchAiStudioBundleModels(previous = null) {
  const html = await fetchText(PRELEAK_ENDPOINTS.aiStudioHome);
  const bundleUrls = extractAiStudioBundleUrls(html);
  if (bundleUrls.length === 0) {
    throw new Error('No boq-makersuite gstatic bundle URL found on aistudio.google.com');
  }
  const primary = bundleUrls.find((u) => u.includes('/m=_b')) || bundleUrls[0];
  if (previous?.bundleUrl === primary && previous.models) {
    return previous;
  }
  const js = await fetchText(primary, {}, 20000);
  return {
    bundleUrl: primary,
    models: extractAiStudioModelsFromBundle(js),
  };
}

// ---------------------------------------------------------------------------
// 7. Google Discovery (Gemini v1alpha, Gemini v1beta, Vertex v1beta1)
// ---------------------------------------------------------------------------
export function parseGeminiDiscovery(doc) {
  const methods = new Set();
  const schemas = new Set();
  const schemaFields = new Set();
  const enums = new Set();

  const walkMethods = (res) => {
    if (!res || typeof res !== 'object') return;
    if (res.methods && typeof res.methods === 'object') {
      for (const m of Object.values(res.methods)) {
        if (m?.id) methods.add(m.id);
        if (m?.parameters && typeof m.parameters === 'object') {
          for (const [pName, pDef] of Object.entries(m.parameters)) {
            schemaFields.add(`${m.id || 'method'}.${pName}`);
            if (Array.isArray(pDef?.enum)) {
              for (const ev of pDef.enum) enums.add(`${pName}=${ev}`);
            }
          }
        }
      }
    }
    if (res.resources && typeof res.resources === 'object') {
      for (const child of Object.values(res.resources)) walkMethods(child);
    }
  };
  walkMethods(doc);

  if (doc?.schemas && typeof doc.schemas === 'object') {
    for (const [sName, sDef] of Object.entries(doc.schemas)) {
      schemas.add(sName);
      if (sDef?.properties && typeof sDef.properties === 'object') {
        for (const pName of Object.keys(sDef.properties)) {
          schemaFields.add(`${sName}.${pName}`);
        }
      }
      if (Array.isArray(sDef?.enum)) {
        for (const ev of sDef.enum) enums.add(`${sName}=${ev}`);
      }
    }
  }

  return {
    revision: doc?.revision || null,
    methods: uniqueSorted([...methods]),
    schemas: uniqueSorted([...schemas]),
    schemaFields: uniqueSorted([...schemaFields]),
    enums: uniqueSorted([...enums]),
  };
}

export async function fetchDiscoveryAll() {
  const [v1alpha, v1beta, vertexBeta] = await Promise.all([
    fetchJson(PRELEAK_ENDPOINTS.geminiV1Alpha, {}, 20000).then(parseGeminiDiscovery),
    fetchJson(PRELEAK_ENDPOINTS.geminiV1Beta, {}, 20000).then(parseGeminiDiscovery),
    fetchJson(PRELEAK_ENDPOINTS.vertexV1Beta1, {}, 25000).then(parseGeminiDiscovery),
  ]);
  return { v1alpha, v1beta, vertexBeta };
}

// ---------------------------------------------------------------------------
// 8. Google AI Studio OpenAPI Spec
// ---------------------------------------------------------------------------
export function parseAiStudioOpenApi(spec) {
  const paths = [];
  if (spec?.paths && typeof spec.paths === 'object') {
    for (const [p, methodsObj] of Object.entries(spec.paths)) {
      if (!methodsObj || typeof methodsObj !== 'object') continue;
      for (const m of Object.keys(methodsObj)) {
        if (['get', 'post', 'put', 'patch', 'delete'].includes(m.toLowerCase())) {
          paths.push(`${m.toUpperCase()} ${p}`);
        }
      }
    }
  }

  const schemas = Object.keys(spec?.components?.schemas || {});
  const enums = [];
  for (const [sName, sDef] of Object.entries(spec?.components?.schemas || {})) {
    if (Array.isArray(sDef?.enum)) {
      for (const ev of sDef.enum) enums.push(`${sName}=${ev}`);
    }
    if (sDef?.properties && typeof sDef.properties === 'object') {
      for (const [pName, pDef] of Object.entries(sDef.properties)) {
        if (Array.isArray(pDef?.enum)) {
          for (const ev of pDef.enum) enums.push(`${sName}.${pName}=${ev}`);
        }
      }
    }
  }

  return {
    paths: uniqueSorted(paths),
    schemas: uniqueSorted(schemas),
    enums: uniqueSorted(enums),
  };
}

export async function fetchAiStudioOpenApi() {
  const spec = await fetchJson(PRELEAK_ENDPOINTS.aiStudioOpenApi);
  return parseAiStudioOpenApi(spec);
}

// ---------------------------------------------------------------------------
// 9. Higgsfield 2-Step l10n Model/Capability Extractor
// ---------------------------------------------------------------------------
const HF_MODEL_KEY_RE =
  /^(?:KLING|MINIMAX|VEO|SORA|WAN|RUNWAY|SEEDANCE|FLUX|GPT|FABLE|MYTHOS|HAILUO|LUMA|PIKA|MIDJOURNEY|IMAGEN|GROK|CLAUDE|GEMINI)[A-Z0-9_.-]*$/;

export function extractHiggsfieldEnUrl(html) {
  const m = html.match(/__HF_I18N__\s*=\s*(\{.*?\})(?:;|<\/script>|\n)/s);
  if (m) {
    try {
      const parsed = JSON.parse(m[1]);
      if (parsed?.assets?.en) {
        return new URL(parsed.assets.en, 'https://higgsfield.ai').toString();
      }
    } catch {
      // fall through
    }
  }
  const direct = html.match(
    /(?:https:\/\/l10n\.higgsfield\.ai\/l10n\/production\/r\/[^"'\s]+\/en\.[a-f0-9]+\.json|\/_i18n\/en\.[a-f0-9]+\.json)/
  );
  return direct ? new URL(direct[0], 'https://higgsfield.ai').toString() : null;
}

export function extractHiggsfieldKeys(obj, prefix = '', out = new Set(), depth = 0) {
  if (depth > 5 || !obj || typeof obj !== 'object') return uniqueSorted([...out]);
  for (const [k, v] of Object.entries(obj)) {
    const pathKey = prefix ? `${prefix}.${k}` : k;
    if (HF_MODEL_KEY_RE.test(k)) {
      out.add(k);
    } else if (
      /model|models|generator|preset|capability|capabilities/i.test(prefix) &&
      typeof v === 'string' &&
      k.length <= 64
    ) {
      out.add(pathKey);
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      extractHiggsfieldKeys(v, pathKey, out, depth + 1);
    }
  }
  return uniqueSorted([...out]);
}

export function parseHiggsfieldPosthogFlags(json) {
  const raw = json?.featureFlags && typeof json.featureFlags === 'object' ? json.featureFlags : {};
  const sorted = {};
  for (const k of Object.keys(raw).sort()) {
    const v = raw[k];
    if (typeof v === 'boolean' || typeof v === 'string' || typeof v === 'number') {
      sorted[k] = v;
    }
  }
  return sorted;
}

export function extractHiggsfieldMediaAndModels(text) {
  const staticMedia = [];
  const rawStatic = text.match(/https:\/\/static\.higgsfield\.ai\/[^"'\s<>\\`]+/g) || [];
  for (const u of rawStatic) {
    if (
      u.endsWith('.mp4') ||
      /\/(?:promotions|skill-drafts|supercomputer|wan|kling|seedance|veo|sora|minimax|fable)/i.test(u)
    ) {
      staticMedia.push(u);
    }
  }

  // Resolve y("path/to/file", "mp4"|"webp") shortcut -> https://static.higgsfield.ai/<path>.<ext>
  const yRe = /\by\(\s*["'`]([^"'`]{3,120})["'`]\s*,\s*["'`](mp4|webp|jpg|jpeg|png|webm)["'`]\s*\)/g;
  let ym;
  while ((ym = yRe.exec(text)) !== null) {
    const cleanPath = ym[1].replace(/^\/+/, '');
    staticMedia.push(`https://static.higgsfield.ai/${cleanPath}.${ym[2]}`);
  }

  // Extract dot-separated model enum strings (`...wan4_0...`.split(`.`))
  const enumModels = [];
  const dotRe = /[`"']([a-z0-9_]+(?:\.[a-z0-9_]+){10,})[`"']\.split\([`"']\.[`"']\)/g;
  let dm;
  while ((dm = dotRe.exec(text)) !== null) {
    if (/(?:wan|kling|veo|sora|seedance|minimax|flux)/i.test(dm[1])) {
      enumModels.push(...dm[1].split('.'));
    }
  }

  // Extract explicit model card titles
  const modelTitles = [];
  const titleRe =
    /title\s*:\s*["'`]((?:Wan|Kling|Seedance|Veo|Sora|MiniMax|Flux|Nano|Gemini|Grok|Hailuo|Magi|Hazel|Z-Image)[^"'`]{0,50})["'`]/gi;
  let tm;
  while ((tm = titleRe.exec(text)) !== null) {
    modelTitles.push(tm[1].trim());
  }

  const modelTokens =
    text
      .match(
        /["']((?:wan|kling|veo|sora|minimax|seedance|runway|flux|luma|pika|hailuo)[-_a-z0-9.]{2,35})["']/gi
      )
      ?.map((s) => s.slice(1, -1))
      .filter((s) => !/\.(png|jpg|jpeg|webp|svg|css|js|woff)$/i.test(s)) || [];

  return {
    staticMedia: uniqueSorted(staticMedia),
    modelTokens: uniqueSorted(modelTokens),
    enumModels: uniqueSorted(enumModels),
    modelTitles: uniqueSorted(modelTitles),
  };
}

export async function fetchHiggsfieldCatalog(previous = null) {
  const [homeHtml, videoHtml, aiImageHtml, exploreHtml, pricingHtml, posthogJson] = await Promise.all([
    fetchText(PRELEAK_ENDPOINTS.higgsfieldHome),
    fetchText('https://higgsfield.ai/video').catch(() => ''),
    fetchText('https://higgsfield.ai/ai-image').catch(() => ''),
    fetchText('https://higgsfield.ai/explore').catch(() => ''),
    fetchText('https://higgsfield.ai/pricing').catch(() => ''),
    fetchJson(
      PRELEAK_ENDPOINTS.higgsfieldPosthog,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: PRELEAK_ENDPOINTS.higgsfieldPosthogKey,
          distinct_id: 'preleak-tracker-anon',
        }),
      },
      10000
    ).catch(() => null),
  ]);

  const enUrl = extractHiggsfieldEnUrl(homeHtml);
  if (!enUrl) throw new Error('Could not find __HF_I18N__ en.json URL on higgsfield.ai');

  const combinedHtml = [homeHtml, videoHtml, aiImageHtml, exploreHtml, pricingHtml].join('\n');
  const chunkUrls = uniqueSorted([
    ...resolveScriptUrls(
      combinedHtml,
      'https://higgsfield.ai',
      /(?:https:\/\/[^"'\s<>\\]+)?\/(?:_next\/static|assets)\/[^"'\s<>\\]+\.js/g
    ),
    ...resolveScriptUrls(
      combinedHtml,
      'https://assets.higgsfield.ai',
      /https:\/\/assets\.higgsfield\.ai\/tanstack\/assets\/[^"'\s<>\\]+\.js/g
    ),
  ]);

  const featureFlags = posthogJson ? parseHiggsfieldPosthogFlags(posthogJson) : previous?.featureFlags || {};
  const enUnchanged = previous?.enUrl === enUrl && previous?.keys;
  const chunksUnchanged =
    previous?.chunkUrls &&
    JSON.stringify(previous.chunkUrls) === JSON.stringify(chunkUrls) &&
    previous?.staticMedia &&
    previous?.enumModels &&
    previous?.modelTitles;

  if (enUnchanged && chunksUnchanged) {
    return { ...previous, featureFlags };
  }

  const [json, chunkTexts] = await Promise.all([
    enUnchanged ? Promise.resolve(null) : fetchJson(enUrl),
    chunksUnchanged ? Promise.resolve([]) : mapBounded(chunkUrls, 12, (u) => fetchText(u, {}, 12000)),
  ]);

  const keys = enUnchanged ? previous.keys : extractHiggsfieldKeys(json);

  let staticMedia = previous?.staticMedia || [];
  let modelTokens = previous?.modelTokens || [];
  let enumModels = previous?.enumModels || [];
  let modelTitles = previous?.modelTitles || [];

  if (!chunksUnchanged) {
    const mediaSet = new Set();
    const tokenSet = new Set();
    const enumSet = new Set();
    const titleSet = new Set();
    for (const txt of [homeHtml, videoHtml, aiImageHtml, exploreHtml, pricingHtml, ...chunkTexts]) {
      const ext = extractHiggsfieldMediaAndModels(txt);
      for (const m of ext.staticMedia) mediaSet.add(m);
      for (const t of ext.modelTokens) tokenSet.add(t);
      for (const e of ext.enumModels) enumSet.add(e);
      for (const tl of ext.modelTitles) titleSet.add(tl);
    }
    staticMedia = uniqueSorted([...mediaSet]);
    modelTokens = uniqueSorted([...tokenSet]);
    enumModels = uniqueSorted([...enumSet]);
    modelTitles = uniqueSorted([...titleSet]);
  }

  return {
    enUrl,
    chunkUrls,
    featureFlags,
    keys,
    staticMedia,
    modelTokens,
    enumModels,
    modelTitles,
  };
}

// ---------------------------------------------------------------------------
// 10. Chinese Big Labs JS Bundle Monitors (Kimi/Moonshot, Zhipu/GLM, MiniMax)
// ---------------------------------------------------------------------------
export function extractChineseLabSignals(js, lab) {
  const patterns = {
    kimi: [
      /["']((?:kimi|moonshot|k2|k3)[-_a-z0-9.]{1,35})["']/gi,
      /\b(k3[a-zA-Z0-9_]{2,35}|kimi[A-Z][a-zA-Z0-9_]{2,35})\b/g,
      /\b(K2\.[0-9]+|K3\.[0-9]+)\b/g,
    ],
    zai: [
      /["']((?:glm|zcode|autoclaw|cogvideo|cogview)[-_a-z0-9.]{1,35})["']/gi,
      /\b(GLM-[0-9][A-Za-z0-9.-]{1,25})\b/g,
    ],
    minimax: [
      /["']((?:minimax|abab|hailuo)[-_a-z0-9.]{1,35})["']/gi,
      /minimax-home-[a-z0-9-]{4,50}/gi,
    ],
  };

  const out = new Set();
  for (const re of patterns[lab] || []) {
    let m;
    while ((m = re.exec(js)) !== null) {
      const val = (m[1] || m[0] || '').trim();
      if (val && !/\.(png|jpg|jpeg|svg|css|js|woff|ico)$/i.test(val)) {
        out.add(val);
      }
    }
  }
  return uniqueSorted([...out]);
}

async function scanLabChunks(lab, htmlUrl, baseOrigin, scriptRe, previous = null) {
  const html = await fetchText(htmlUrl);
  const chunkUrls = resolveScriptUrls(html, baseOrigin, scriptRe).slice(0, 18);
  if (
    previous?.chunkUrls &&
    JSON.stringify(previous.chunkUrls) === JSON.stringify(chunkUrls) &&
    previous.tokens
  ) {
    return previous;
  }
  const contents = await mapBounded(chunkUrls, 8, (u) => fetchText(u, {}, 12000));
  const tokens = new Set();
  for (const js of contents) {
    for (const t of extractChineseLabSignals(js, lab)) tokens.add(t);
  }
  return { chunkUrls, tokens: uniqueSorted([...tokens]) };
}

export async function fetchChineseLabs(previous = {}) {
  const [kimiWeb, moonshotPlatform, zai, minimax] = await Promise.all([
    scanLabChunks(
      'kimi',
      PRELEAK_ENDPOINTS.kimiHome,
      'https://www.kimi.com',
      /https:\/\/statics\.moonshot\.cn\/kimi-web\/assets\/[^"'\s<>\\]+\.js/g,
      previous.kimiWeb
    ).catch(() => previous.kimiWeb || null),
    scanLabChunks(
      'kimi',
      PRELEAK_ENDPOINTS.moonshotPlatform,
      'https://platform.moonshot.ai',
      /(?:https:\/\/[^"'\s<>\\]+)?\/_next\/static\/chunks\/[^"'\s<>\\]+\.js/g,
      previous.moonshotPlatform
    ).catch(() => previous.moonshotPlatform || null),
    scanLabChunks(
      'zai',
      PRELEAK_ENDPOINTS.zaiHome,
      'https://z.ai',
      /https:\/\/z-cdn\.chatglm\.cn\/z-ai\/frontend\/[^"'\s<>\\]+\.js/g,
      previous.zai
    ).catch(() => previous.zai || null),
    scanLabChunks(
      'minimax',
      PRELEAK_ENDPOINTS.minimaxHome,
      'https://www.minimax.io',
      /https:\/\/file\.cdn\.minimax\.io\/open_platform_web\/[^"'\s<>\\]+\.js/g,
      previous.minimax
    ).catch(() => previous.minimax || null),
  ]);

  const out = {};
  if (kimiWeb) out.kimiWeb = kimiWeb;
  if (moonshotPlatform) out.moonshotPlatform = moonshotPlatform;
  if (zai) out.zai = zai;
  if (minimax) out.minimax = minimax;
  return out;
}

// ---------------------------------------------------------------------------
// 11. Flowith Dev/Prod Edge Models + /web JS Chunks & /ai-models/ Sitemap
// ---------------------------------------------------------------------------
export function parseFlowithEdgeModels(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {};
  const out = {};
  for (const k of Object.keys(json).sort()) {
    const m = json[k];
    if (!m || typeof m !== 'object') continue;
    out[k] = {
      title: m.title || k,
      media: m.media || null,
      tier: m.tier || null,
      comingSoon: Boolean(m.comingSoon),
      price: m.price || null,
    };
  }
  return out;
}

export function extractFlowithWebAndSitemap(webHtml, sitemapXml, jsTexts = []) {
  const sitemapModels = [];
  for (const m of (sitemapXml || '').match(/https:\/\/flowith\.io\/ai-models\/[^<\s]+/g) || []) {
    sitemapModels.push(m.replace(/^https:\/\/flowith\.io\/ai-models\//, '').replace(/\/$/, ''));
  }

  const jsModels = [];
  for (const txt of [webHtml || '', ...jsTexts]) {
    for (const m of txt.match(
      /["']((?:claude|gemini|gpt|grok|deepseek|qwen|glm|kimi|minimax|o[3-9]|sora|veo|wan|kling|seedance|seedream|oracle|neo)[-_a-z0-9.]{2,35})["']/gi
    ) || []) {
      const val = m.slice(1, -1);
      if (!/\.(png|jpg|jpeg|svg|css|js|woff|ico)$/i.test(val)) {
        jsModels.push(val);
      }
    }
  }

  return {
    sitemapModels: uniqueSorted(sitemapModels),
    jsModels: uniqueSorted(jsModels),
  };
}

export async function fetchFlowithAll(previous = null) {
  const [devJson, prodJson, webHtml, sitemapXml] = await Promise.all([
    fetchJson(PRELEAK_ENDPOINTS.flowithDevModels).catch(() => null),
    fetchJson(PRELEAK_ENDPOINTS.flowithProdModels).catch(() => null),
    fetchText(PRELEAK_ENDPOINTS.flowithWeb).catch(() => ''),
    fetchText(PRELEAK_ENDPOINTS.flowithSitemap).catch(() => ''),
  ]);

  const devModels = devJson ? parseFlowithEdgeModels(devJson) : previous?.devModels || {};
  const prodModels = prodJson ? parseFlowithEdgeModels(prodJson) : previous?.prodModels || {};

  const scripts = resolveScriptUrls(
    webHtml,
    'https://flowith.io',
    /(?:https:\/\/[^"'\s<>\\]+)?\/js\/[^"'\s<>\\]+\.js/g
  ).filter((s) =>
    /(?:model|oracle|pricing|agent|store|index)/i.test(s) && !s.includes('.es-')
  ).slice(0, 35);

  const chunksUnchanged =
    previous?.chunkUrls &&
    JSON.stringify(previous.chunkUrls) === JSON.stringify(scripts) &&
    previous?.jsModels &&
    previous?.sitemapModels;

  let jsModels = previous?.jsModels || [];
  let sitemapModels = previous?.sitemapModels || [];

  if (!chunksUnchanged) {
    const jsTexts = await mapBounded(scripts, 10, (u) => fetchText(u, {}, 12000));
    const ext = extractFlowithWebAndSitemap(webHtml, sitemapXml, jsTexts);
    jsModels = ext.jsModels;
    sitemapModels = ext.sitemapModels;
  }

  return {
    devModels,
    prodModels,
    chunkUrls: scripts,
    jsModels,
    sitemapModels,
  };
}

// ---------------------------------------------------------------------------
// 13. Perplexity /rest/models/config & /rest/models/config/v2 Live Registries
// ---------------------------------------------------------------------------
export function parsePerplexityModelsConfig(...payloads) {
  const valid = payloads.filter((j) => j && typeof j === 'object' && j.models && typeof j.models === 'object');
  if (valid.length === 0) {
    return { models: {}, defaultModels: {}, compareModels: [] };
  }
  const models = {};
  const defaultModels = {};
  const compareSet = [];

  for (const json of valid) {
    for (const id of Object.keys(json.models).sort()) {
      const info = json.models[id];
      if (!info || typeof info !== 'object') continue;
      models[id] = {
        label: info.label || id,
        shortName: info.short_name || null,
        provider: info.provider || null,
        mode: info.mode || null,
        tier: info.subscription_tier || info.subscriptionTier || null,
      };
    }
    if (json.default_models && typeof json.default_models === 'object') {
      Object.assign(defaultModels, json.default_models);
    }
    if (Array.isArray(json.agentic_research_compare_models)) {
      compareSet.push(...json.agentic_research_compare_models);
    }
  }

  const sortedModels = {};
  for (const id of Object.keys(models).sort()) sortedModels[id] = models[id];
  return { models: sortedModels, defaultModels, compareModels: uniqueSorted(compareSet) };
}

export async function fetchPerplexityModelsConfig() {
  const [v1Json, v2Json] = await Promise.all([
    fetchJson(PRELEAK_ENDPOINTS.perplexityModelsConfigV1).catch(() => null),
    fetchJson(PRELEAK_ENDPOINTS.perplexityModelsConfig).catch(() => null),
  ]);
  if (!v1Json && !v2Json) {
    throw new Error('Perplexity /rest/models/config and /rest/models/config/v2 both failed');
  }
  return parsePerplexityModelsConfig(v1Json, v2Json);
}

// ---------------------------------------------------------------------------
// 14. fal.ai /v1/models Paginated JSON Catalog
// ---------------------------------------------------------------------------
export function parseFalModels(pages = []) {
  const models = {};
  for (const page of pages) {
    // Support both api.fal.ai/v1/models ({ models }) and fal.ai/api/models ({ items })
    for (const item of page?.models || []) {
      const id = item?.endpoint_id;
      if (!id || typeof id !== 'string') continue;
      const meta = item.metadata || {};
      models[id] = {
        name: meta.display_name || id,
        category: meta.category || null,
        status: meta.status || null,
      };
    }
    for (const item of page?.items || []) {
      const id = item?.id;
      if (!id || typeof id !== 'string') continue;
      const lab = item?.discovery?.lab || null;
      const cat = item?.category || item?.discovery?.tasks?.[0] || null;
      models[id] = {
        name: item.title || id,
        category: lab ? `${lab}${cat ? ` • ${cat}` : ''}` : cat,
        status: 'active',
      };
    }
  }
  const sorted = {};
  for (const id of Object.keys(models).sort()) sorted[id] = models[id];
  return { models: sorted };
}

export async function fetchFalModels() {
  const pages = [];
  let cursor = null;
  // Cap at 3 pages (300 models) per 1-minute cycle to stay well under api.fal.ai's IP rate limit,
  // with automatic fallback to fal.ai/api/models if api.fal.ai returns HTTP 429.
  const MAX_PAGES = 3;

  for (let i = 0; i < MAX_PAGES; i++) {
    const url = cursor
      ? `${PRELEAK_ENDPOINTS.falModels}&cursor=${encodeURIComponent(cursor)}`
      : PRELEAK_ENDPOINTS.falModels;
    try {
      const data = await fetchJson(url);
      pages.push(data);
      if (!data?.has_more || !data?.next_cursor) break;
      cursor = data.next_cursor;
    } catch {
      break;
    }
  }

  // Always supplement or fall back via fal.ai/api/models (returns discovery.lab & newest/featured models)
  for (const p of [1, 2]) {
    try {
      const webPage = await fetchJson(`${PRELEAK_ENDPOINTS.falWebModels}?page=${p}`);
      pages.push(webPage);
    } catch {
      // Non-fatal if already have pages
    }
  }

  if (pages.length === 0) {
    throw new Error('Both api.fal.ai/v1/models and fal.ai/api/models failed');
  }

  return parseFalModels(pages);
}

// ---------------------------------------------------------------------------
// 15. Arena Model Catalog + Platform Arena Models
// ---------------------------------------------------------------------------
export function parseArenaCatalogAndPlatform(catalogPayload = [], platformPayload = {}, previewPayload = {}) {
  const catalogModels = {};
  if (Array.isArray(catalogPayload)) {
    for (const arenaEntry of catalogPayload) {
      const arena = arenaEntry?.arena || 'unknown';
      for (const m of arenaEntry?.models || []) {
        const id = m?.publicName || m?.id;
        if (!id) continue;
        catalogModels[`${arena}:${id}`] = {
          arena,
          id,
          org: m?.organization || m?.provider || '',
          displayName: m?.displayName || id,
        };
      }
    }
  }

  const mapModels = (payload) => {
    const out = {};
    for (const m of payload?.models || []) {
      const id = m?.id || m?.name;
      if (!id) continue;
      const priceIn = m?.pricing?.input ?? m?.pricing?.prompt ?? null;
      const priceOut = m?.pricing?.output ?? m?.pricing?.completion ?? null;
      out[id] = {
        name: m?.name || id,
        provider: m?.provider || '',
        modality: m?.modality || '',
        pricing: priceIn != null || priceOut != null ? `${priceIn ?? '?'}/${priceOut ?? '?'}` : '',
      };
    }
    return out;
  };

  return {
    catalogModels,
    platformModels: mapModels(platformPayload),
    previewModels: mapModels(previewPayload),
  };
}

export async function fetchArenaCatalog() {
  const [catRes, platRes, prevRes] = await Promise.allSettled([
    fetchJson(PRELEAK_ENDPOINTS.arenaModelCatalog),
    fetchJson(PRELEAK_ENDPOINTS.arenaPlatformModels),
    fetchJson(PRELEAK_ENDPOINTS.arenaPreviewModels),
  ]);
  const cat = catRes.status === 'fulfilled' ? catRes.value : [];
  const plat = platRes.status === 'fulfilled' ? platRes.value : {};
  const prev = prevRes.status === 'fulfilled' ? prevRes.value : {};
  if (catRes.status === 'rejected' && platRes.status === 'rejected' && prevRes.status === 'rejected') {
    throw new Error('Arena catalog, platform & preview endpoints all failed');
  }
  return parseArenaCatalogAndPlatform(cat, plat, prev);
}

// ---------------------------------------------------------------------------
// 16. OpenCode Experimental v2.0 Model DB
// ---------------------------------------------------------------------------
export function parseOpencodeExperimental(payload = {}) {
  const models = {};
  if (payload && typeof payload === 'object') {
    for (const [provider, provObj] of Object.entries(payload)) {
      const modMap = provObj?.models;
      if (!modMap || typeof modMap !== 'object') continue;
      for (const [id, m] of Object.entries(modMap)) {
        const key = m?.id || id;
        const costIn = m?.cost?.input ?? null;
        const costOut = m?.cost?.output ?? null;
        models[key] = {
          provider,
          family: m?.family || '',
          name: m?.name || key,
          cost: costIn != null || costOut != null ? `${costIn ?? '?'}/${costOut ?? '?'}` : '',
        };
      }
    }
  }
  return { models };
}

export async function fetchOpencodeExperimental() {
  const json = await fetchJson(PRELEAK_ENDPOINTS.opencodeExperimental, {}, 25000);
  return parseOpencodeExperimental(json);
}

// ---------------------------------------------------------------------------
// 17. Claude.ai Edge Bootstrap (GrowthBook + StatSig Feature Flags)
// ---------------------------------------------------------------------------
export function parseClaudeBootstrap(payload = {}) {
  const features = {};
  const rawFeatures = payload?.growthbook?.features || {};
  for (const [k, v] of Object.entries(rawFeatures)) {
    const val = v && typeof v === 'object' && 'defaultValue' in v ? v.defaultValue : v;
    features[k] = typeof val === 'string' ? val : JSON.stringify(val);
  }
  const statsigKeys = uniqueSorted(Object.keys(payload?.statsig?.values || {}));
  return { features, statsigKeys };
}

export async function fetchClaudeBootstrap() {
  const json = await fetchJson(PRELEAK_ENDPOINTS.claudeBootstrap, {
    headers: {
      Accept: 'application/json',
      Referer: 'https://claude.ai/',
    },
  });
  return parseClaudeBootstrap(json);
}

// ---------------------------------------------------------------------------
// 18. Higgsfield Direct 1st-Party APIs (Job Types, Costs, Dates, Notices, Routes)
// ---------------------------------------------------------------------------
export function parseHiggsfieldApi({
  access = {},
  costs = {},
  datetimes = [],
  notices = {},
  manifest = {},
  planBenefits = {},
  businessState = {},
  pricingConfig = {},
} = {}) {
  const jobTypes = {};
  for (const item of access?.items || []) {
    if (item?.job_set_type) {
      jobTypes[item.job_set_type] = Boolean(item.available_to_guests);
    }
  }

  const costTables = {};
  const costList = Array.isArray(costs?.data) ? costs.data : Object.values(costs?.data || {});
  for (const entry of costList) {
    if (!entry?.job_set_type) continue;
    const rates = (entry.cost || [])
      .map((c) => `${c.resolution || 'default'}:${c.cost_per_second ?? c.cost ?? '?'}`)
      .join(',');
    costTables[entry.job_set_type] = rates || 'defined';
  }

  const promoDates = {};
  if (Array.isArray(datetimes)) {
    for (const d of datetimes) {
      if (!d?.source) continue;
      promoDates[d.source] = JSON.stringify(d.datetimes || d.params || {});
    }
  }

  const noticeTitles = uniqueSorted([
    ...(notices?.header_notices || []).map((n) => n?.title || n?.id || JSON.stringify(n)),
    ...(notices?.job_set_notices || []).map((n) => n?.job_set_type || n?.title || JSON.stringify(n)),
  ]);

  const privateRoutes = uniqueSorted(
    Object.keys(manifest || {}).filter(
      (r) =>
        r.includes('/_private') ||
        /(?:supercomputer|ads-studio|billing|admin|debug|internal|seedance|kling|veo|sora|nano|flux)/i.test(r)
    )
  );

  const planRaw = JSON.stringify({ planBenefits, businessState, pricingConfig });
  const planHeadlines = uniqueSorted(
    (
      planRaw.match(
        /(?:30-day unlimited[^"'\\]{2,60}|(?:Seedance|Seedream|Kling|Veo|Sora|Flux|Nano\s*Banana|Wan)\s*[0-9.]+(?:\s*(?:Pro|Lite|Max|Ultra|Fast))?)/gi
      ) || []
    ).map((s) => s.trim())
  );

  return { jobTypes, costTables, promoDates, noticeTitles, privateRoutes, planHeadlines };
}

export async function fetchHiggsfieldApi() {
  const [accessR, costsR, dtR, noticesR, manR, benR, bizR, prR] = await Promise.allSettled([
    fetchJson(PRELEAK_ENDPOINTS.higgsfieldJobAccess),
    fetchJson(PRELEAK_ENDPOINTS.higgsfieldJobCosts),
    fetchJson(PRELEAK_ENDPOINTS.higgsfieldDatetimes),
    fetchJson(PRELEAK_ENDPOINTS.higgsfieldNotices),
    fetchJson(PRELEAK_ENDPOINTS.higgsfieldRouteManifest),
    fetchJson(PRELEAK_ENDPOINTS.higgsfieldPlanBenefits),
    fetchJson(PRELEAK_ENDPOINTS.higgsfieldBusinessState),
    fetchJson(PRELEAK_ENDPOINTS.higgsfieldPricingConfig),
  ]);
  return parseHiggsfieldApi({
    access: accessR.status === 'fulfilled' ? accessR.value : {},
    costs: costsR.status === 'fulfilled' ? costsR.value : {},
    datetimes: dtR.status === 'fulfilled' ? dtR.value : [],
    notices: noticesR.status === 'fulfilled' ? noticesR.value : {},
    manifest: manR.status === 'fulfilled' ? manR.value : {},
    planBenefits: benR.status === 'fulfilled' ? benR.value : {},
    businessState: bizR.status === 'fulfilled' ? bizR.value : {},
    pricingConfig: prR.status === 'fulfilled' ? prR.value : {},
  });
}

// ---------------------------------------------------------------------------
// 19. Kimi Direct gRPC-Web Available Models
// ---------------------------------------------------------------------------
export function parseKimiAvailableModels(payload = {}) {
  const models = {};
  for (const m of payload?.availableModels || []) {
    const id = m?.kimiPlusId || m?.displayName || m?.scenario;
    if (!id) continue;
    models[id] = `${m?.displayName || id} (${m?.scenario || m?.agentMode || ''})`.trim();
  }
  return { models };
}

export async function fetchKimiAvailableModels() {
  const json = await fetchJson(PRELEAK_ENDPOINTS.kimiAvailableModels, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  return parseKimiAvailableModels(json);
}

// ---------------------------------------------------------------------------
// 20. Z.ai (Zhipu/GLM) Config & Flagship Ops
// ---------------------------------------------------------------------------
export function parseZaiConfigAndOps(cfg = {}, ops = {}) {
  const features = {};
  if (cfg?.features && typeof cfg.features === 'object') {
    for (const [k, v] of Object.entries(cfg.features)) {
      features[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
  }
  const opTexts = [];
  const opsData = ops?.data;
  if (opsData) {
    const raw = JSON.stringify(opsData);
    const matches = raw.match(/\b(?:glm-[a-z0-9.-]+|x-preview-[a-z0-9-]+)\b/gi) || [];
    opTexts.push(...matches.map((m) => m.toLowerCase()));
  }
  return {
    version: cfg?.version || '',
    defaultPptModel: cfg?.default_ppt_model || '',
    features,
    opModels: uniqueSorted(opTexts),
  };
}

export async function fetchZaiApi() {
  const [cfgR, opsR] = await Promise.allSettled([
    fetchJson(PRELEAK_ENDPOINTS.zaiConfig),
    fetchJson(PRELEAK_ENDPOINTS.zaiOpsQuery),
  ]);
  return parseZaiConfigAndOps(
    cfgR.status === 'fulfilled' ? cfgR.value : {},
    opsR.status === 'fulfilled' ? opsR.value : {}
  );
}

// ---------------------------------------------------------------------------
// 21. Volcengine / ByteDance Ark Promo & Vecopilot Config
// ---------------------------------------------------------------------------
export function parseVolcengineConfigs(appbar = {}, vecopilot = {}) {
  const raw = JSON.stringify({ appbar, vecopilot });
  const modelRefs = uniqueSorted(
    (
      raw.match(
        /\b(?:Doubao-[A-Za-z0-9._-]+|Seed(?:ance|ream)?[-_ ]?[0-9]+(?:\.[0-9]+)?(?:\s*(?:Pro|Turbo|Lite|Mini|Max|Evolving))?)\b/gi
      ) || []
    ).map((s) => s.trim())
  );
  const paths = uniqueSorted(
    (raw.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((u) =>
      /(?:seed|doubao|ark|model|experience|video|image)/i.test(u)
    )
  );
  return { modelRefs, paths };
}

export async function fetchVolcengineConfigs() {
  const [appR, vecR] = await Promise.allSettled([
    fetchJson(PRELEAK_ENDPOINTS.volcengineAppbar),
    fetchJson(PRELEAK_ENDPOINTS.vecopilotConfig, {}, 8000),
  ]);
  return parseVolcengineConfigs(
    appR.status === 'fulfilled' ? appR.value : {},
    vecR.status === 'fulfilled' ? vecR.value : {}
  );
}

// ---------------------------------------------------------------------------
// 22. OpenAI Ads Staging (HTML + Script Chunks)
// ---------------------------------------------------------------------------
export function extractOpenAiAdsStagingSignals(html = '', chunkTexts = []) {
  const joined = [html, ...chunkTexts].join('\n');
  const routes = uniqueSorted(
    (joined.match(/["']\/(?:v1|api|ads|campaigns|billing|internal|admin)[^"'\s]{2,80}["']/g) || []).map((s) =>
      s.slice(1, -1)
    )
  );
  const scripts = resolveScriptUrls(html, 'https://ads.openai-staging.com', /\/_next\/static\/chunks\/[^"'\\]+\.js/);
  return { routes, scriptsCount: scripts.length };
}

export async function fetchOpenAiAdsStaging() {
  const html = await fetchText(PRELEAK_ENDPOINTS.openaiAdsStaging);
  const scripts = resolveScriptUrls(
    html,
    'https://ads.openai-staging.com',
    /\/_next\/static\/chunks\/(?:app|pages|main)[^"'\\]+\.js/
  ).slice(0, 6);
  const chunks = await mapBounded(scripts, 3, (u) => fetchText(u, {}, 10000).catch(() => ''));
  return extractOpenAiAdsStagingSignals(html, chunks);
}

// ---------------------------------------------------------------------------
// 23. Frontier Benchmarks: Epoch AI ECI + Cognition Frontier Code 2.0
// ---------------------------------------------------------------------------
export function parseFrontierBenchmarks(epoch = {}, cognition = {}) {
  const epochModels = {};
  if (epoch?.models && typeof epoch.models === 'object') {
    for (const [name, info] of Object.entries(epoch.models)) {
      const slug = info?.slug || name;
      const org = Array.isArray(info?.organization) ? info.organization.join(', ') : info?.organization || '';
      epochModels[slug] = `${name} (${org}${info?.eci != null ? ` · ECI ${info.eci}` : ''})`;
    }
  }
  const epochBenchmarks = uniqueSorted(
    Array.isArray(epoch?.benchmarks)
      ? epoch.benchmarks.map((b) => (typeof b === 'string' ? b : b?.id || b?.name || '')).filter(Boolean)
      : Object.keys(epoch?.benchmarks || {})
  );
  const cognitionModels = uniqueSorted(Array.isArray(cognition?.models) ? cognition.models : []);
  return { epochModels, epochBenchmarks, cognitionModels };
}

export async function fetchFrontierBenchmarks() {
  const [epR, cogR] = await Promise.allSettled([
    fetchJson(PRELEAK_ENDPOINTS.epochEci),
    fetchJson(PRELEAK_ENDPOINTS.cognitionFrontierCode),
  ]);
  return parseFrontierBenchmarks(
    epR.status === 'fulfilled' ? epR.value : {},
    cogR.status === 'fulfilled' ? cogR.value : {}
  );
}

// ---------------------------------------------------------------------------
// 24. Antigravity IDE Cloud Run Auto-Updater
// ---------------------------------------------------------------------------
export function parseAntigravityUpdater(latest = {}, releases = []) {
  const releaseVersions = uniqueSorted(
    (Array.isArray(releases) ? releases : []).map((r) => r?.version).filter(Boolean)
  );
  return {
    latestVersion: latest?.version || '',
    ideVersion: latest?.ideVersion || '',
    productVersion: latest?.productVersion || '',
    hash: latest?.hash || '',
    releaseVersions,
  };
}

export async function fetchAntigravityUpdater() {
  const [latR, relR] = await Promise.allSettled([
    fetchJson(PRELEAK_ENDPOINTS.antigravityUpdaterLatest),
    fetchJson(PRELEAK_ENDPOINTS.antigravityUpdaterReleases),
  ]);
  return parseAntigravityUpdater(
    latR.status === 'fulfilled' ? latR.value : {},
    relR.status === 'fulfilled' ? relR.value : []
  );
}

// ---------------------------------------------------------------------------
// 25. DeepSeek API Docs Search Index
// ---------------------------------------------------------------------------
export function parseDeepseekSearchIndex(payload = []) {
  const docs = {};
  if (Array.isArray(payload)) {
    for (const localeEntry of payload) {
      for (const doc of localeEntry?.documents || []) {
        const u = doc?.u || doc?.url;
        if (!u) continue;
        if (!docs[u]) docs[u] = doc?.t || doc?.title || u;
      }
    }
  }
  return { docs };
}

export async function fetchDeepseekDocsIndex() {
  const json = await fetchJson(PRELEAK_ENDPOINTS.deepseekSearchIndex);
  return parseDeepseekSearchIndex(json);
}

// ---------------------------------------------------------------------------
// 26. Perplexity CDN Feature Flags (Bypasses Cloudflare 403)
// ---------------------------------------------------------------------------
export function parsePerplexityCdnFlags(payload = {}) {
  const flags = {};
  const groups = payload?.groups || {};
  for (const [groupName, groupObj] of Object.entries(groups)) {
    const rawFlags = groupObj?.flags;
    if (Array.isArray(rawFlags)) {
      for (const f of rawFlags) {
        const key = f?.key || f?.name || f?.id;
        if (!key) continue;
        flags[`${groupName}.${key}`] = JSON.stringify(f?.value ?? f?.defaultValue ?? f?.enabled ?? true);
      }
    } else if (rawFlags && typeof rawFlags === 'object') {
      for (const [key, val] of Object.entries(rawFlags)) {
        flags[`${groupName}.${key}`] = typeof val === 'string' ? val : JSON.stringify(val);
      }
    }
  }
  return {
    revision: payload?.revision ?? null,
    flags,
  };
}

export async function fetchPerplexityCdnFlags() {
  const json = await fetchJson(PRELEAK_ENDPOINTS.perplexityCdnFlags);
  return parsePerplexityCdnFlags(json);
}

// ---------------------------------------------------------------------------
// 27. Antigravity Official Releases JSON + Hub Updater + Marketplace
// ---------------------------------------------------------------------------
export function parseAntigravityReleases(releasesDoc = {}, hubReleases = [], marketplaceDoc = {}) {
  const latestByProduct = {};
  for (const [prod, val] of Object.entries(releasesDoc?.latest || {})) {
    latestByProduct[prod] = typeof val === 'string' ? val : JSON.stringify(val);
  }
  const releaseEntries = uniqueSorted(
    (releasesDoc?.releases || []).map((r) => `${r?.product || 'unknown'}:${r?.version || ''}`).filter((s) => !s.endsWith(':'))
  );
  const hubVersions = uniqueSorted(
    (Array.isArray(hubReleases) ? hubReleases : []).map((r) => r?.version).filter(Boolean)
  );
  const marketplacePlugins = uniqueSorted(
    (marketplaceDoc?.plugins || []).map((p) => p?.pluginId || p?.name).filter(Boolean)
  );
  return { latestByProduct, releaseEntries, hubVersions, marketplacePlugins };
}

export async function fetchAntigravityReleases() {
  const [relR, hubR, mktR] = await Promise.allSettled([
    fetchJson(PRELEAK_ENDPOINTS.antigravityReleasesJson),
    fetchJson(PRELEAK_ENDPOINTS.antigravityHubUpdaterReleases),
    fetchJson(PRELEAK_ENDPOINTS.antigravityMarketplace),
  ]);
  return parseAntigravityReleases(
    relR.status === 'fulfilled' ? relR.value : {},
    hubR.status === 'fulfilled' ? hubR.value : [],
    mktR.status === 'fulfilled' ? mktR.value : {}
  );
}

// ---------------------------------------------------------------------------
// 28. Devin Frontier Code 2.0 + Dynamic *-launch.json Discovery
// ---------------------------------------------------------------------------
const GEMINI_ELEMENTS = [
  'hydrogen', 'helium', 'lithium', 'beryllium', 'boron', 'carbon', 'nitrogen', 'oxygen', 'fluorine', 'neon',
  'sodium', 'magnesium', 'aluminum', 'silicon', 'phosphorus', 'sulfur', 'chlorine', 'argon', 'potassium', 'calcium',
  'scandium', 'titanium', 'vanadium', 'chromium', 'manganese', 'iron', 'cobalt', 'nickel', 'copper', 'zinc',
  'gallium', 'germanium', 'arsenic', 'selenium', 'bromine', 'krypton', 'rubidium', 'strontium', 'yttrium', 'zirconium',
  'niobium', 'molybdenum', 'technetium', 'ruthenium', 'rhodium', 'palladium', 'silver', 'cadmium', 'indium', 'tin',
  'antimony', 'tellurium', 'iodine', 'xenon', 'cesium', 'barium', 'lanthanum', 'platinum', 'gold', 'mercury',
];

export function generateDevinLaunchCandidates(knownModels = [], extraPaths = []) {
  const base = 'https://devin.ai/data/frontier-code-2.0';
  const urls = new Set();

  for (const p of extraPaths || []) {
    if (typeof p === 'string' && p.includes('frontier-code-')) {
      urls.add(p.startsWith('http') ? p : `https://devin.ai${p.startsWith('/') ? '' : '/'}${p}`);
    }
  }

  for (const raw of knownModels || []) {
    const slug = String(raw)
      .toLowerCase()
      .replace(/^claude\s+/i, '')
      .replace(/[^a-z0-9.]+/g, '-')
      .replace(/^-|-$/g, '');
    if (slug) urls.add(`${base}/${slug}-launch.json`);

    // Increment minor/major versions dynamically (+0.1, +0.5, +1)
    const verMatch = slug.match(/^(.*?)(\d+)(?:\.(\d+))?(.*)$/);
    if (verMatch) {
      const [, prefix, majStr, minStr, suffix] = verMatch;
      const maj = Number(majStr);
      const min = minStr != null ? Number(minStr) : null;
      if (min != null) {
        urls.add(`${base}/${prefix}${maj}.${min + 1}${suffix}-launch.json`);
        if (min < 5) urls.add(`${base}/${prefix}${maj}.5${suffix}-launch.json`);
        urls.add(`${base}/${prefix}${maj + 1}${suffix}-launch.json`);
      } else {
        urls.add(`${base}/${prefix}${maj}.1${suffix}-launch.json`);
        urls.add(`${base}/${prefix}${maj}.5${suffix}-launch.json`);
        urls.add(`${base}/${prefix}${maj + 1}${suffix}-launch.json`);
      }
    }
  }

  // Dynamic Gemini periodic-table candidates + frontier codename ladders
  for (const el of GEMINI_ELEMENTS) {
    urls.add(`${base}/gemini-4-${el}-launch.json`);
    urls.add(`${base}/gemini-4.5-${el}-launch.json`);
  }
  for (const v of ['5.2', '5.3', '5.5', '5.6', '6', '6.1', '6.2', '6.3', '6.5']) {
    for (const f of ['fable', 'opus', 'sonnet', 'haiku', 'mythos']) {
      urls.add(`${base}/${f}-${v}-launch.json`);
    }
    for (const c of ['astra', 'sol', 'luna', 'terra']) {
      urls.add(`${base}/gpt-${v}-${c}-launch.json`);
    }
  }

  return Array.from(urls).sort();
}

export function parseDevinFrontier({
  dataJson = {},
  currentModelsJson = {},
  launchPayloads = {},
} = {}) {
  const models = uniqueSorted([
    ...(Array.isArray(dataJson?.models) ? dataJson.models : []),
    ...(Array.isArray(currentModelsJson?.models) ? currentModelsJson.models : []),
    ...Object.values(launchPayloads || {}).flatMap((lp) => (Array.isArray(lp?.models) ? lp.models : [])),
  ]);
  const launchFiles = uniqueSorted(Object.keys(launchPayloads || {}));
  return { models, launchFiles };
}

export async function fetchDevinFrontier(previous = null) {
  const [dataR, currR, homeR] = await Promise.allSettled([
    fetchJson(PRELEAK_ENDPOINTS.devinFrontierData),
    fetchJson(PRELEAK_ENDPOINTS.devinCurrentModels),
    fetchText(PRELEAK_ENDPOINTS.devinHome).catch(() => ''),
  ]);
  const dataJson = dataR.status === 'fulfilled' ? dataR.value : {};
  const currentModelsJson = currR.status === 'fulfilled' ? currR.value : {};
  const html = homeR.status === 'fulfilled' ? homeR.value : '';

  const extraPaths = [];
  const pathMatches = html.match(/\/data\/frontier-code-[^"'\s\\]+\.json/g) || [];
  extraPaths.push(...pathMatches);

  const candidates = generateDevinLaunchCandidates(
    [...(dataJson?.models || []), ...(previous?.models || [])],
    [...extraPaths, ...(previous?.launchFiles || [])]
  );

  // Bounded HEAD check across dynamic candidates (fast, ~2s total)
  const liveUrls = [];
  await mapBounded(candidates, 20, async (u) => {
    try {
      const res = await fetch(u, {
        method: 'HEAD',
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) liveUrls.push(u);
    } catch {
      // Ignore 404/timeout on speculative probes
    }
  });

  const launchPayloads = {};
  await mapBounded(liveUrls, 6, async (u) => {
    try {
      launchPayloads[u] = await fetchJson(u, {}, 8000);
    } catch {
      // Keep record of live URL even if parse skipped
      launchPayloads[u] = { models: [] };
    }
  });

  return parseDevinFrontier({ dataJson, currentModelsJson, launchPayloads });
}

// ---------------------------------------------------------------------------
// 29. Claude Platform Docs Search Index (Dynamic manifest.json -> 16 shards)
// ---------------------------------------------------------------------------
export function parseClaudeDocsShards(shards = []) {
  const docs = {};
  for (const shard of shards || []) {
    if (!Array.isArray(shard)) continue;
    for (const p of shard) {
      if (p?.path) docs[p.path] = p.title || p.slug || p.path;
    }
  }
  return { docs };
}

export async function fetchClaudeDocsIndex() {
  const manifest = await fetchJson(PRELEAK_ENDPOINTS.claudeDocsManifest);
  const bucketUrls = (manifest?.bucketUrls || []).map((b) =>
    b.startsWith('http') ? b : `https://platform.claude.com${b.startsWith('/') ? '' : '/'}${b}`
  );
  const shards = await mapBounded(bucketUrls, 6, (u) => fetchJson(u, {}, 10000).catch(() => []));
  return parseClaudeDocsShards(shards);
}

// ---------------------------------------------------------------------------
// Diff Engine (Zero-Noise: Baseline first run per-source, alert only on real deltas)
// ---------------------------------------------------------------------------
function addedItems(currArr = [], prevArr = []) {
  const prevSet = new Set(prevArr);
  return currArr.filter((x) => !prevSet.has(x));
}

export function diffPreleakState(current = {}, previous = {}) {
  const events = [];

  // 1. OpenAI StatSig
  if (current.openaiStatsig && previous.openaiStatsig) {
    const c = current.openaiStatsig;
    const p = previous.openaiStatsig;
    const newModelRefs = addedItems(c.modelRefs, p.modelRefs);
    const newGroups = addedItems(c.groupNames, p.groupNames);
    const newParams = addedItems(c.explicitParams, p.explicitParams);
    const newValueKeys = addedItems(c.valueKeys, p.valueKeys);
    if (newModelRefs.length || newGroups.length || newParams.length || newValueKeys.length) {
      events.push({
        source: 'openaiStatsig',
        title: 'OpenAI StatSig Config Delta (ab.chatgpt.com)',
        url: 'https://chatgpt.com/',
        color: 0x10a37f,
        details: { newModelRefs, newGroups, newParams, newValueKeys },
      });
    }
  }

  // 2. ChatGPT Web Chunks
  if (current.chatgptChunks && previous.chatgptChunks) {
    const newCodexEnums = addedItems(current.chatgptChunks.codexEnums, previous.chatgptChunks.codexEnums);
    const newModelSlugs = addedItems(current.chatgptChunks.modelSlugs, previous.chatgptChunks.modelSlugs);
    if (newCodexEnums.length || newModelSlugs.length) {
      events.push({
        source: 'chatgptChunks',
        title: 'ChatGPT JS Chunks — New Codex / Model Enums',
        url: PRELEAK_ENDPOINTS.chatgptHome,
        color: 0x10a37f,
        details: { newCodexEnums, newModelSlugs },
      });
    }
  }

  // 3. Statuspage Components
  if (current.statusComponents && previous.statusComponents) {
    for (const [provider, label, url, color] of [
      ['openai', 'OpenAI Statuspage', 'https://status.openai.com/', 0x10a37f],
      ['claude', 'Claude Statuspage', 'https://status.claude.com/', 0xd97706],
    ]) {
      const currArr = current.statusComponents[provider];
      const prevArr = previous.statusComponents[provider];
      if (currArr && prevArr) {
        const newComponents = addedItems(currArr, prevArr);
        if (newComponents.length) {
          events.push({
            source: `status:${provider}`,
            title: `${label} — New Components Provisioned`,
            url,
            color,
            details: { newComponents },
          });
        }
      }
    }
  }

  // 4. Anthropic Flags & Codename Map
  if (current.anthropicDeep && previous.anthropicDeep) {
    const cFlags = current.anthropicDeep.flags || {};
    const pFlags = previous.anthropicDeep.flags || {};
    const addedFlags = [];
    const flippedFlags = [];
    for (const [k, v] of Object.entries(cFlags)) {
      if (!(k in pFlags)) addedFlags.push(`${k}: ${JSON.stringify(v)}`);
      else if (pFlags[k] !== v) flippedFlags.push(`${k}: ${JSON.stringify(pFlags[k])} -> ${JSON.stringify(v)}`);
    }
    const newCodenameMappings = addedItems(current.anthropicDeep.mappings, previous.anthropicDeep.mappings);
    const newRouteSlugs = addedItems(current.anthropicDeep.slugs, previous.anthropicDeep.slugs);
    if (addedFlags.length || flippedFlags.length || newCodenameMappings.length || newRouteSlugs.length) {
      events.push({
        source: 'anthropicDeep',
        title: 'Anthropic Flags & Codename Routing Updated',
        url: PRELEAK_ENDPOINTS.anthropicHome,
        color: 0xd97706,
        details: { addedFlags, flippedFlags, newCodenameMappings, newRouteSlugs },
      });
    }
  }

  // 5. platform.claude.com Keys
  if (current.platformClaude?.keys && previous.platformClaude?.keys) {
    const newKeys = addedItems(current.platformClaude.keys, previous.platformClaude.keys);
    if (newKeys.length) {
      events.push({
        source: 'platformClaude',
        title: 'Claude Platform JS — New Feature Keys',
        url: PRELEAK_ENDPOINTS.platformClaudeHome,
        color: 0xd97706,
        details: { newKeys },
      });
    }
  }

  // 6. Google AI Studio 2-Step Bundle
  if (current.aiStudioBundle?.models && previous.aiStudioBundle?.models) {
    const newModels = addedItems(current.aiStudioBundle.models, previous.aiStudioBundle.models);
    if (newModels.length) {
      events.push({
        source: 'aiStudioBundle',
        title: 'Google AI Studio Bundle — New Model IDs',
        url: PRELEAK_ENDPOINTS.aiStudioHome,
        color: 0x4285f4,
        details: { newModels },
      });
    }
  }

  // 7. Google Discovery (Gemini v1alpha, v1beta, Vertex v1beta1)
  if (current.discovery && previous.discovery) {
    for (const [key, label, url] of [
      ['v1alpha', 'Gemini v1alpha Discovery', PRELEAK_ENDPOINTS.geminiV1Alpha],
      ['v1beta', 'Gemini v1beta Discovery', PRELEAK_ENDPOINTS.geminiV1Beta],
      ['vertexBeta', 'Vertex AI v1beta1 Discovery', PRELEAK_ENDPOINTS.vertexV1Beta1],
    ]) {
      const c = current.discovery[key];
      const p = previous.discovery[key];
      if (!c || !p) continue;
      const newMethods = addedItems(c.methods, p.methods);
      const newSchemas = addedItems(c.schemas, p.schemas);
      const newFields = addedItems(c.schemaFields, p.schemaFields);
      const newEnums = addedItems(c.enums, p.enums);
      if (newMethods.length || newSchemas.length || newFields.length || newEnums.length) {
        events.push({
          source: `discovery:${key}`,
          title: `${label} Schema Updated`,
          url,
          color: 0x4285f4,
          details: { newMethods, newSchemas, newFields, newEnums },
        });
      }
    }
  }

  // 8. AI Studio OpenAPI
  if (current.aiStudioOpenApi && previous.aiStudioOpenApi) {
    const c = current.aiStudioOpenApi;
    const p = previous.aiStudioOpenApi;
    const newPaths = addedItems(c.paths, p.paths);
    const newSchemas = addedItems(c.schemas, p.schemas);
    const newEnums = addedItems(c.enums, p.enums);
    if (newPaths.length || newSchemas.length || newEnums.length) {
      events.push({
        source: 'aiStudioOpenApi',
        title: 'AI Studio OpenAPI Spec Updated',
        url: PRELEAK_ENDPOINTS.aiStudioOpenApi,
        color: 0x4285f4,
        details: { newPaths, newSchemas, newEnums },
      });
    }
  }

  // 9. Higgsfield PostHog flags + tanstack y()/enum/title leaks + l10n
  if (current.higgsfield && previous.higgsfield) {
    const cFlags = current.higgsfield.featureFlags || {};
    const pFlags = previous.higgsfield.featureFlags || {};
    const addedFlags = [];
    const flippedFlags = [];
    if (Object.keys(pFlags).length > 0) {
      for (const [k, v] of Object.entries(cFlags)) {
        if (!(k in pFlags)) addedFlags.push(`${k}: ${JSON.stringify(v)}`);
        else if (pFlags[k] !== v) flippedFlags.push(`${k}: ${JSON.stringify(pFlags[k])} -> ${JSON.stringify(v)}`);
      }
    }

    const newStaticMedia = addedItems(current.higgsfield.staticMedia, previous.higgsfield.staticMedia);
    const newEnumModels = previous.higgsfield.enumModels
      ? addedItems(current.higgsfield.enumModels, previous.higgsfield.enumModels)
      : [];
    const newModelTitles = previous.higgsfield.modelTitles
      ? addedItems(current.higgsfield.modelTitles, previous.higgsfield.modelTitles)
      : [];
    const newModelTokens = addedItems(current.higgsfield.modelTokens, previous.higgsfield.modelTokens);
    const newKeys = addedItems(current.higgsfield.keys, previous.higgsfield.keys);

    if (
      addedFlags.length ||
      flippedFlags.length ||
      newStaticMedia.length ||
      newEnumModels.length ||
      newModelTitles.length ||
      newModelTokens.length ||
      newKeys.length
    ) {
      events.push({
        source: 'higgsfield',
        title: 'Higgsfield — New Flags / Media / Model Leaks',
        url: PRELEAK_ENDPOINTS.higgsfieldHome,
        color: 0xec4899,
        details: {
          addedFlags,
          flippedFlags,
          newStaticMedia,
          newEnumModels,
          newModelTitles,
          newModelTokens,
          newKeys,
        },
      });
    }
  }

  // 10. Chinese Big Labs JS Bundles
  if (current.chineseLabs && previous.chineseLabs) {
    for (const [key, label, url] of [
      ['kimiWeb', 'Kimi Web JS Chunks', PRELEAK_ENDPOINTS.kimiHome],
      ['moonshotPlatform', 'Moonshot Platform JS Chunks', PRELEAK_ENDPOINTS.moonshotPlatform],
      ['zai', 'Z.ai (GLM) JS Chunks', PRELEAK_ENDPOINTS.zaiHome],
      ['minimax', 'MiniMax JS Chunks', PRELEAK_ENDPOINTS.minimaxHome],
    ]) {
      const c = current.chineseLabs[key];
      const p = previous.chineseLabs[key];
      if (!c?.tokens || !p?.tokens) continue;
      const newTokens = addedItems(c.tokens, p.tokens);
      if (newTokens.length) {
        events.push({
          source: `chinese:${key}`,
          title: `${label} — New Model / Feature Tokens`,
          url,
          color: 0xf59e0b,
          details: { newTokens },
        });
      }
    }
  }

  // 11. Flowith Dev/Prod Edge Models + /web JS & /ai-models/ Sitemap
  if (current.flowith && previous.flowith) {
    const c = current.flowith;
    const p = previous.flowith;

    const newDevModels = [];
    const devComingSoonFlipped = [];
    const devPriceChanges = [];
    if (Object.keys(p.devModels || {}).length > 0) {
      for (const [id, info] of Object.entries(c.devModels || {})) {
        const prevInfo = p.devModels[id];
        if (!prevInfo) {
          newDevModels.push(`${id}${info.comingSoon ? ' (comingSoon)' : ''}`);
        } else {
          if (prevInfo.comingSoon !== info.comingSoon) {
            devComingSoonFlipped.push(`${id}: comingSoon ${prevInfo.comingSoon} -> ${info.comingSoon}`);
          }
          if (JSON.stringify(prevInfo.price) !== JSON.stringify(info.price)) {
            devPriceChanges.push(`${id}: ${JSON.stringify(info.price)}`);
          }
        }
      }
    }

    const newProdModels =
      Object.keys(p.prodModels || {}).length > 0
        ? Object.keys(c.prodModels || {}).filter((id) => !(id in p.prodModels))
        : [];
    const newJsModels = addedItems(c.jsModels, p.jsModels);
    const newSitemapModels = addedItems(c.sitemapModels, p.sitemapModels);

    if (
      newDevModels.length ||
      devComingSoonFlipped.length ||
      devPriceChanges.length ||
      newProdModels.length ||
      newJsModels.length ||
      newSitemapModels.length
    ) {
      events.push({
        source: 'flowith',
        title: 'Flowith — Dev/Prod Edge & JS Model Updates',
        url: 'https://flowith.io/web',
        color: 0x6366f1,
        details: {
          newDevModels,
          devComingSoonFlipped,
          devPriceChanges,
          newProdModels,
          newJsModels,
          newSitemapModels,
        },
      });
    }
  }

  // 13. Perplexity /rest/models/config/v2 Live Model Registry
  if (current.perplexity && previous.perplexity) {
    const c = current.perplexity;
    const p = previous.perplexity;

    const newModels = [];
    const labelOrTierChanges = [];
    if (Object.keys(p.models || {}).length > 0) {
      for (const [id, info] of Object.entries(c.models || {})) {
        const prevInfo = p.models[id];
        if (!prevInfo) {
          const meta = [info.provider, info.mode].filter(Boolean).join(' • ');
          newModels.push(`${id} (${info.label}${meta ? ` | ${meta}` : ''})`);
        } else {
          if (prevInfo.label !== info.label) {
            labelOrTierChanges.push(`${id}: label "${prevInfo.label}" -> "${info.label}"`);
          }
          if (prevInfo.tier !== info.tier) {
            labelOrTierChanges.push(`${id}: tier ${prevInfo.tier ?? 'null'} -> ${info.tier ?? 'null'}`);
          }
        }
      }
    }

    const defaultModelChanges = [];
    if (Object.keys(p.defaultModels || {}).length > 0) {
      for (const [mode, modelId] of Object.entries(c.defaultModels || {})) {
        if (p.defaultModels[mode] !== modelId) {
          defaultModelChanges.push(`${mode}: ${p.defaultModels[mode] ?? 'none'} -> ${modelId}`);
        }
      }
    }

    const newCompareModels =
      (p.compareModels || []).length > 0 ? addedItems(c.compareModels, p.compareModels) : [];

    if (
      newModels.length ||
      labelOrTierChanges.length ||
      defaultModelChanges.length ||
      newCompareModels.length
    ) {
      events.push({
        source: 'perplexity',
        title: 'Perplexity — /rest/models/config & /v2 Updates',
        url: PRELEAK_ENDPOINTS.perplexityModelsConfig,
        color: 0x20808d,
        details: {
          newModels,
          labelOrTierChanges,
          defaultModelChanges,
          newCompareModels,
        },
      });
    }
  }

  // 14. fal.ai /v1/models Paginated JSON Catalog
  if (current.fal && previous.fal) {
    const c = current.fal;
    const p = previous.fal;
    const newModels = [];
    const statusChanges = [];

    if (Object.keys(p.models || {}).length > 0) {
      for (const [id, info] of Object.entries(c.models || {})) {
        const prevInfo = p.models[id];
        if (!prevInfo) {
          const meta = [info.category, info.status && info.status !== 'active' ? info.status : null]
            .filter(Boolean)
            .join(' | ');
          newModels.push(`${id} (${info.name}${meta ? ` • ${meta}` : ''})`);
        } else if (prevInfo.status !== info.status) {
          statusChanges.push(`${id}: status ${prevInfo.status ?? 'null'} -> ${info.status ?? 'null'}`);
        }
      }
    }

    if (newModels.length || statusChanges.length) {
      events.push({
        source: 'fal',
        title: 'fal.ai — /v1/models Catalog Updates',
        url: 'https://fal.ai/models',
        color: 0x7c3aed,
        details: { newModels, statusChanges },
      });
    }
  }

  // 15. Arena Model Catalog & Platform Models
  if (current.arenaCatalog && previous.arenaCatalog) {
    const newCatalogModels = [];
    for (const [k, info] of Object.entries(current.arenaCatalog.catalogModels || {})) {
      if (!previous.arenaCatalog.catalogModels?.[k]) {
        newCatalogModels.push(`${k} (${info.org || info.displayName})`);
      }
    }
    const newPlatformModels = [];
    for (const [id, info] of Object.entries(current.arenaCatalog.platformModels || {})) {
      if (!previous.arenaCatalog.platformModels?.[id]) {
        newPlatformModels.push(`${id} (${info.provider}${info.pricing ? ` · $${info.pricing}` : ''})`);
      }
    }
    const newPreviewModels = [];
    for (const [id, info] of Object.entries(current.arenaCatalog.previewModels || {})) {
      if (!previous.arenaCatalog.previewModels?.[id]) {
        newPreviewModels.push(`${id} (${info.provider}${info.pricing ? ` · $${info.pricing}` : ''})`);
      }
    }
    if (newCatalogModels.length || newPlatformModels.length || newPreviewModels.length) {
      events.push({
        source: 'arenaCatalog',
        title: 'Arena.ai — New Stealth / Catalog / Preview Models',
        url: PRELEAK_ENDPOINTS.arenaModelCatalog,
        color: 0xf59e0b,
        details: { newCatalogModels, newPlatformModels, newPreviewModels },
      });
    }
  }

  // 16. OpenCode Experimental v2.0 DB
  if (current.opencodeModels && previous.opencodeModels) {
    const newModels = [];
    for (const [id, info] of Object.entries(current.opencodeModels.models || {})) {
      if (!previous.opencodeModels.models?.[id]) {
        newModels.push(`${id} (${info.family || info.provider}${info.cost ? ` · $${info.cost}` : ''})`);
      }
    }
    if (newModels.length) {
      events.push({
        source: 'opencodeModels',
        title: 'OpenCode Experimental DB — New Models',
        url: PRELEAK_ENDPOINTS.opencodeExperimental,
        color: 0x0ea5e9,
        details: { newModels },
      });
    }
  }

  // 17. Claude.ai Edge Bootstrap (GrowthBook)
  if (current.claudeBootstrap && previous.claudeBootstrap) {
    const newFeatures = [];
    const flippedFeatures = [];
    for (const [k, v] of Object.entries(current.claudeBootstrap.features || {})) {
      if (!(k in (previous.claudeBootstrap.features || {}))) {
        newFeatures.push(`${k}=${v}`);
      } else if (previous.claudeBootstrap.features[k] !== v) {
        flippedFeatures.push(`${k}: ${previous.claudeBootstrap.features[k]} -> ${v}`);
      }
    }
    const newStatsigKeys = addedItems(current.claudeBootstrap.statsigKeys, previous.claudeBootstrap.statsigKeys);
    if (newFeatures.length || flippedFeatures.length || newStatsigKeys.length) {
      events.push({
        source: 'claudeBootstrap',
        title: 'Claude.ai Edge Bootstrap — GrowthBook Feature Flags',
        url: 'https://claude.ai/',
        color: 0xd97757,
        details: { newFeatures, flippedFeatures, newStatsigKeys },
      });
    }
  }

  // 18. Higgsfield Direct 1st-Party APIs
  if (current.higgsfieldApi && previous.higgsfieldApi) {
    const c = current.higgsfieldApi;
    const p = previous.higgsfieldApi;
    const newJobTypes = Object.keys(c.jobTypes || {})
      .filter((k) => !(k in (p.jobTypes || {})))
      .map((k) => `${k} (guest=${c.jobTypes[k]})`);
    const costUpdates = [];
    for (const [k, v] of Object.entries(c.costTables || {})) {
      if (!(k in (p.costTables || {}))) costUpdates.push(`+ ${k}: ${v}`);
      else if (p.costTables[k] !== v) costUpdates.push(`~ ${k}: ${p.costTables[k]} -> ${v}`);
    }
    const newPromoDates = Object.keys(c.promoDates || {})
      .filter((k) => p.promoDates?.[k] !== c.promoDates[k])
      .map((k) => `${k}: ${c.promoDates[k]}`);
    const newNotices = addedItems(c.noticeTitles, p.noticeTitles);
    const newPrivateRoutes = addedItems(c.privateRoutes, p.privateRoutes);
    const newPlanHeadlines = addedItems(c.planHeadlines, p.planHeadlines);
    if (
      newJobTypes.length ||
      costUpdates.length ||
      newPromoDates.length ||
      newNotices.length ||
      newPrivateRoutes.length ||
      newPlanHeadlines.length
    ) {
      events.push({
        source: 'higgsfieldApi',
        title: 'Higgsfield 1st-Party APIs — Job Types / Costs / Notices / Private Routes',
        url: 'https://higgsfield.ai/',
        color: 0xf43f5e,
        details: { newJobTypes, costUpdates, newPromoDates, newNotices, newPrivateRoutes, newPlanHeadlines },
      });
    }
  }

  // 19. Kimi Direct gRPC-Web Models
  if (current.kimiApi && previous.kimiApi) {
    const newModels = Object.entries(current.kimiApi.models || {})
      .filter(([k]) => !previous.kimiApi.models?.[k])
      .map(([k, v]) => `${k}: ${v}`);
    if (newModels.length) {
      events.push({
        source: 'kimiApi',
        title: 'Kimi — GetAvailableModels Delta',
        url: 'https://www.kimi.ai/',
        color: 0x06b6d4,
        details: { newModels },
      });
    }
  }

  // 20. Z.ai Config & Ops
  if (current.zaiApi && previous.zaiApi) {
    const c = current.zaiApi;
    const p = previous.zaiApi;
    const newFeatures = [];
    for (const [k, v] of Object.entries(c.features || {})) {
      if (!(k in (p.features || {}))) newFeatures.push(`${k}=${v}`);
      else if (p.features[k] !== v) newFeatures.push(`~ ${k}: ${p.features[k]} -> ${v}`);
    }
    const newOpModels = addedItems(c.opModels, p.opModels);
    const defaultModelShift =
      c.defaultPptModel && p.defaultPptModel && c.defaultPptModel !== p.defaultPptModel
        ? [`${p.defaultPptModel} -> ${c.defaultPptModel}`]
        : [];
    if (newFeatures.length || newOpModels.length || defaultModelShift.length) {
      events.push({
        source: 'zaiApi',
        title: 'Z.ai (Zhipu/GLM) — Config & Flagship Ops',
        url: 'https://chat.z.ai/',
        color: 0x3b82f6,
        details: { newFeatures, newOpModels, defaultModelShift },
      });
    }
  }

  // 21. Volcengine / ByteDance Ark
  if (current.volcengineConfig && previous.volcengineConfig) {
    const newModels = addedItems(current.volcengineConfig.modelRefs, previous.volcengineConfig.modelRefs);
    const newPaths = addedItems(current.volcengineConfig.paths, previous.volcengineConfig.paths);
    if (newModels.length || newPaths.length) {
      events.push({
        source: 'volcengineConfig',
        title: 'Volcengine / ByteDance Ark — New Promo Models & Links',
        url: 'https://www.volcengine.com/',
        color: 0x2563eb,
        details: { newModels, newPaths },
      });
    }
  }

  // 22. OpenAI Ads Staging
  if (current.openaiAdsStaging && previous.openaiAdsStaging) {
    const newRoutes = addedItems(current.openaiAdsStaging.routes, previous.openaiAdsStaging.routes);
    if (newRoutes.length) {
      events.push({
        source: 'openaiAdsStaging',
        title: 'OpenAI Ads Staging — New API / App Routes',
        url: PRELEAK_ENDPOINTS.openaiAdsStaging,
        color: 0x10a37f,
        details: { newRoutes },
      });
    }
  }

  // 23. Frontier Benchmarks (Epoch ECI + Cognition)
  if (current.frontierBenchmarks && previous.frontierBenchmarks) {
    const c = current.frontierBenchmarks;
    const p = previous.frontierBenchmarks;
    const newEpochModels = Object.entries(c.epochModels || {})
      .filter(([k]) => !p.epochModels?.[k])
      .map(([k, v]) => `${k}: ${v}`);
    const newEpochBenchmarks = addedItems(c.epochBenchmarks, p.epochBenchmarks);
    const newCognitionModels = addedItems(c.cognitionModels, p.cognitionModels);
    if (newEpochModels.length || newEpochBenchmarks.length || newCognitionModels.length) {
      events.push({
        source: 'frontierBenchmarks',
        title: 'Epoch ECI & Cognition Frontier Code — New Models',
        url: PRELEAK_ENDPOINTS.epochEci,
        color: 0x8b5cf6,
        details: { newEpochModels, newEpochBenchmarks, newCognitionModels },
      });
    }
  }

  // 24. Antigravity IDE Cloud Run Auto-Updater
  if (current.antigravityUpdater && previous.antigravityUpdater) {
    const c = current.antigravityUpdater;
    const p = previous.antigravityUpdater;
    const newReleases = addedItems(c.releaseVersions, p.releaseVersions);
    const versionBump =
      c.latestVersion && p.latestVersion && c.latestVersion !== p.latestVersion
        ? [`${p.latestVersion} -> ${c.latestVersion} (IDE ${c.ideVersion || '?'})`]
        : [];
    if (newReleases.length || versionBump.length) {
      events.push({
        source: 'antigravityUpdater',
        title: 'Antigravity IDE Auto-Updater — New Release',
        url: PRELEAK_ENDPOINTS.antigravityUpdaterReleases,
        color: 0x4285f4,
        details: { versionBump, newReleases },
      });
    }
  }

  // 25. DeepSeek API Docs Search Index
  if (current.deepseekDocs && previous.deepseekDocs) {
    const newDocs = Object.entries(current.deepseekDocs.docs || {})
      .filter(([u]) => !previous.deepseekDocs.docs?.[u])
      .map(([u, t]) => `${u} (${t})`);
    if (newDocs.length) {
      events.push({
        source: 'deepseekDocs',
        title: 'DeepSeek API Docs — New Indexed Pages',
        url: 'https://api-docs.deepseek.com/',
        color: 0x4f46e5,
        details: { newDocs },
      });
    }
  }

  // 26. Perplexity CDN Feature Flags
  if (current.perplexityCdnFlags && previous.perplexityCdnFlags) {
    const newFlags = [];
    const changedFlags = [];
    for (const [k, v] of Object.entries(current.perplexityCdnFlags.flags || {})) {
      if (!(k in (previous.perplexityCdnFlags.flags || {}))) {
        newFlags.push(`${k}=${v}`);
      } else if (previous.perplexityCdnFlags.flags[k] !== v) {
        changedFlags.push(`${k}: ${previous.perplexityCdnFlags.flags[k]} -> ${v}`);
      }
    }
    if (newFlags.length || changedFlags.length) {
      events.push({
        source: 'perplexityCdnFlags',
        title: 'Perplexity CDN — Feature Flags Delta',
        url: PRELEAK_ENDPOINTS.perplexityCdnFlags,
        color: 0x20b8cd,
        details: { newFlags, changedFlags },
      });
    }
  }

  // 27. Antigravity Official Releases + Hub Updater + Marketplace
  if (current.antigravityReleases && previous.antigravityReleases) {
    const c = current.antigravityReleases;
    const p = previous.antigravityReleases;
    const newReleases = addedItems(c.releaseEntries, p.releaseEntries);
    const newHubVersions = addedItems(c.hubVersions, p.hubVersions);
    const newMarketplacePlugins = addedItems(c.marketplacePlugins, p.marketplacePlugins);
    const productUpdates = [];
    for (const [prod, ver] of Object.entries(c.latestByProduct || {})) {
      if (p.latestByProduct?.[prod] && p.latestByProduct[prod] !== ver) {
        productUpdates.push(`${prod}: ${p.latestByProduct[prod]} -> ${ver}`);
      } else if (!p.latestByProduct?.[prod]) {
        productUpdates.push(`+ ${prod}: ${ver}`);
      }
    }
    if (newReleases.length || newHubVersions.length || newMarketplacePlugins.length || productUpdates.length) {
      events.push({
        source: 'antigravityReleases',
        title: 'Antigravity — Releases, Hub Updater & Marketplace',
        url: PRELEAK_ENDPOINTS.antigravityReleasesJson,
        color: 0x4285f4,
        details: { productUpdates, newReleases, newHubVersions, newMarketplacePlugins },
      });
    }
  }

  // 28. Devin Frontier Code 2.0 + *-launch.json Datasets
  if (current.devinFrontier && previous.devinFrontier) {
    const newModels = addedItems(current.devinFrontier.models, previous.devinFrontier.models);
    const newLaunchFiles = addedItems(current.devinFrontier.launchFiles, previous.devinFrontier.launchFiles);
    if (newModels.length || newLaunchFiles.length) {
      events.push({
        source: 'devinFrontier',
        title: 'Devin Frontier Code — New Models & Launch Datasets',
        url: PRELEAK_ENDPOINTS.devinFrontierData,
        color: 0x10b981,
        details: { newModels, newLaunchFiles },
      });
    }
  }

  // 29. Claude Platform Docs Search Index
  if (current.claudeDocsIndex && previous.claudeDocsIndex) {
    const newDocs = Object.entries(current.claudeDocsIndex.docs || {})
      .filter(([p]) => !previous.claudeDocsIndex.docs?.[p])
      .map(([p, t]) => `${p} (${t})`);
    if (newDocs.length) {
      events.push({
        source: 'claudeDocsIndex',
        title: 'Claude Platform Docs — New Indexed Pages',
        url: 'https://platform.claude.com/docs/en/release-notes/overview',
        color: 0xd97757,
        details: { newDocs },
      });
    }
  }

  return events;
}

export async function collectAllPreleakSources(previous = {}) {
  const tasks = [
    ['openaiStatsig', () => fetchOpenAiStatsig()],
    ['chatgptChunks', () => fetchChatGptChunks(previous.chatgptChunks)],
    ['statusComponents', () => fetchStatusComponents()],
    ['anthropicDeep', () => fetchAnthropicDeep(previous.anthropicDeep)],
    ['platformClaude', () => fetchPlatformClaudeKeys(previous.platformClaude)],
    ['aiStudioBundle', () => fetchAiStudioBundleModels(previous.aiStudioBundle)],
    ['discovery', () => fetchDiscoveryAll()],
    ['aiStudioOpenApi', () => fetchAiStudioOpenApi()],
    ['higgsfield', () => fetchHiggsfieldCatalog(previous.higgsfield)],
    ['chineseLabs', () => fetchChineseLabs(previous.chineseLabs || {})],
    ['flowith', () => fetchFlowithAll(previous.flowith)],
    ['perplexity', () => fetchPerplexityModelsConfig()],
    ['fal', () => fetchFalModels()],
    ['arenaCatalog', () => fetchArenaCatalog()],
    ['opencodeModels', () => fetchOpencodeExperimental()],
    ['claudeBootstrap', () => fetchClaudeBootstrap()],
    ['higgsfieldApi', () => fetchHiggsfieldApi()],
    ['kimiApi', () => fetchKimiAvailableModels()],
    ['zaiApi', () => fetchZaiApi()],
    ['volcengineConfig', () => fetchVolcengineConfigs()],
    ['openaiAdsStaging', () => fetchOpenAiAdsStaging()],
    ['frontierBenchmarks', () => fetchFrontierBenchmarks()],
    ['antigravityUpdater', () => fetchAntigravityUpdater()],
    ['deepseekDocs', () => fetchDeepseekDocsIndex()],
    ['perplexityCdnFlags', () => fetchPerplexityCdnFlags()],
    ['antigravityReleases', () => fetchAntigravityReleases()],
    ['devinFrontier', () => fetchDevinFrontier(previous.devinFrontier)],
    ['claudeDocsIndex', () => fetchClaudeDocsIndex()],
  ];

  const settled = await Promise.allSettled(tasks.map(([, fn]) => fn()));
  const state = {};
  const errors = [];

  settled.forEach((res, i) => {
    const key = tasks[i][0];
    if (res.status === 'fulfilled') {
      state[key] = res.value;
    } else {
      errors.push(`${key}: ${res.reason?.message || 'failed'}`);
    }
  });

  return { state, errors };
}
