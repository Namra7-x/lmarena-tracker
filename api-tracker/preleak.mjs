/**
 * 1st-Party Pre-Announcement Leak Monitors (No-Auth, Zero Post-Announcement Slop)
 * Tracks:
 *  1. OpenAI StatSig feature gates / dynamic configs (ab.chatgpt.com)
 *  2. Anthropic homepage hydration flags (www.anthropic.com)
 *  3. Google AI Studio 2-step boq-makersuite JS bundle (aistudio.google.com)
 *  4. Google Gemini v1alpha REST Discovery spec (generativelanguage.googleapis.com)
 *  5. Google AI Studio GenerateContent OpenAPI spec
 *  6. 1st-party llms.txt doc indexes (cursor.com, docs.x.ai, developers.openai.com)
 *  7. Higgsfield 2-step l10n model/capability catalog (higgsfield.ai)
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const PRELEAK_ENDPOINTS = {
  openaiStatsig:
    'https://ab.chatgpt.com/v1/initialize?k=client-TkMBNbA46IALRLvxaXzViDknf0Zwj24gHWFC8PedoNI&st=javascript-client&sv=3.33.1',
  anthropicHome: 'https://www.anthropic.com/',
  aiStudioHome: 'https://aistudio.google.com/',
  geminiV1Alpha: 'https://generativelanguage.googleapis.com/$discovery/rest?version=v1alpha',
  aiStudioOpenApi: 'https://aistudio.google.com/api-reference/generate-content.openapi.json',
  llmsTxt: [
    { id: 'cursor', label: 'Cursor', url: 'https://cursor.com/llms.txt' },
    { id: 'xai', label: 'xAI Docs', url: 'https://docs.x.ai/llms.txt' },
    { id: 'openai-devs', label: 'OpenAI Devs', url: 'https://developers.openai.com/llms.txt' },
  ],
  higgsfieldHome: 'https://higgsfield.ai/',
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
      if (!s || s.length > 100 || s.includes(' ') && !CODENAME_KEY_RE.test(parentKey)) return;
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
// 2. Anthropic Homepage Hydration Flags Extractor
// ---------------------------------------------------------------------------
export function parseAnthropicFlags(html) {
  const patterns = [
    /\\"flags\\":(\{[^}]+\})/,
    /"flags":(\{[^}]+\})/,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (!m) continue;
    let raw = m[1];
    if (raw.includes('\\"')) {
      raw = raw.replace(/\\"/g, '"');
    }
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

export async function fetchAnthropicFlags() {
  const html = await fetchText(PRELEAK_ENDPOINTS.anthropicHome);
  const flags = parseAnthropicFlags(html);
  if (!flags) throw new Error('Could not locate hydration flags in anthropic.com HTML');
  return { flags };
}

// ---------------------------------------------------------------------------
// 3. Google AI Studio 2-Step Bundle Model Extractor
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

export async function fetchAiStudioBundleModels() {
  const html = await fetchText(PRELEAK_ENDPOINTS.aiStudioHome);
  const bundleUrls = extractAiStudioBundleUrls(html);
  if (bundleUrls.length === 0) {
    throw new Error('No boq-makersuite gstatic bundle URL found on aistudio.google.com');
  }
  // Prioritize the main _b bundle if present
  const primary = bundleUrls.find((u) => u.includes('/m=_b')) || bundleUrls[0];
  const js = await fetchText(primary, {}, 20000);
  return {
    bundleUrl: primary,
    models: extractAiStudioModelsFromBundle(js),
  };
}

// ---------------------------------------------------------------------------
// 4. Google Gemini v1alpha Discovery Spec Extractor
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

export async function fetchGeminiV1AlphaDiscovery() {
  const doc = await fetchJson(PRELEAK_ENDPOINTS.geminiV1Alpha);
  return parseGeminiDiscovery(doc);
}

// ---------------------------------------------------------------------------
// 5. Google AI Studio OpenAPI Spec Extractor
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
// 6. 1st-Party llms.txt Doc Index Extractor
// ---------------------------------------------------------------------------
export function parseLlmsTxtUrls(text, baseOrigin = '') {
  const urls = new Set();
  for (const line of String(text || '').split(/\r?\n/)) {
    const absMatches = line.match(/https?:\/\/[^\s)>\]"'`]+/g) || [];
    for (const u of absMatches) urls.add(u.replace(/[.,;]+$/, ''));
    const relMatches = line.match(/\]\((\/[^)\s]+)\)/g) || [];
    for (const m of relMatches) {
      const p = m.slice(2, -1);
      urls.add(baseOrigin ? `${baseOrigin}${p}` : p);
    }
  }
  return uniqueSorted([...urls]);
}

export async function fetchLlmsTxtIndexes() {
  const results = {};
  await Promise.all(
    PRELEAK_ENDPOINTS.llmsTxt.map(async (item) => {
      try {
        const txt = await fetchText(item.url);
        const origin = new URL(item.url).origin;
        results[item.id] = {
          label: item.label,
          url: item.url,
          urls: parseLlmsTxtUrls(txt, origin),
        };
      } catch (err) {
        console.warn(`[PreLeak llms.txt] ${item.id} failed: ${err.message}`);
      }
    })
  );
  return results;
}

// ---------------------------------------------------------------------------
// 7. Higgsfield 2-Step l10n Model/Capability Extractor
// ---------------------------------------------------------------------------
const HF_MODEL_KEY_RE =
  /^(?:KLING|MINIMAX|VEO|SORA|WAN|RUNWAY|SEEDANCE|FLUX|GPT|FABLE|MYTHOS|HAILUO|LUMA|PIKA|MIDJOURNEY|IMAGEN|GROK|CLAUDE|GEMINI)[A-Z0-9_.-]*$/;

export function extractHiggsfieldEnUrl(html) {
  const m = html.match(/__HF_I18N__\s*=\s*(\{.*?\})(?:;|<\/script>|\n)/s);
  if (m) {
    try {
      const parsed = JSON.parse(m[1]);
      if (parsed?.assets?.en) return parsed.assets.en;
    } catch {
      // fall through to direct regex
    }
  }
  const direct = html.match(/https:\/\/l10n\.higgsfield\.ai\/l10n\/production\/r\/[^"'\s]+\/en\.[a-f0-9]+\.json/);
  return direct ? direct[0] : null;
}

export function extractHiggsfieldKeys(obj, prefix = '', out = new Set(), depth = 0) {
  if (depth > 5 || !obj || typeof obj !== 'object') return uniqueSorted([...out]);
  for (const [k, v] of Object.entries(obj)) {
    const pathKey = prefix ? `${prefix}.${k}` : k;
    if (HF_MODEL_KEY_RE.test(k)) {
      out.add(k);
    } else if (/model|models|generator|preset|capability|capabilities/i.test(prefix) && typeof v === 'string' && k.length <= 64) {
      out.add(pathKey);
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      extractHiggsfieldEnKeysSafe(v, pathKey, out, depth + 1);
    }
  }
  return uniqueSorted([...out]);
}

function extractHiggsfieldEnKeysSafe(v, pathKey, out, depth) {
  extractHiggsfieldKeys(v, pathKey, out, depth);
}

export async function fetchHiggsfieldCatalog() {
  const html = await fetchText(PRELEAK_ENDPOINTS.higgsfieldHome);
  const enUrl = extractHiggsfieldEnUrl(html);
  if (!enUrl) throw new Error('Could not find __HF_I18N__ en.json URL on higgsfield.ai');
  const json = await fetchJson(enUrl);
  return {
    enUrl,
    keys: extractHiggsfieldKeys(json),
  };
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
    const newGroups = addedItems(c.groupNames, p.groupNames);
    const newParams = addedItems(c.explicitParams, p.explicitParams);
    const newRefs = addedItems(c.modelRefs, p.modelRefs);
    const newValKeys = addedItems(c.valueKeys, p.valueKeys);
    if (newGroups.length || newParams.length || newRefs.length || newValKeys.length) {
      events.push({
        source: 'openaiStatsig',
        title: 'OpenAI StatSig Config Delta (ab.chatgpt.com)',
        url: 'https://chatgpt.com/',
        color: 0x10a37f,
        details: {
          newModelRefs: newRefs,
          newGroups,
          newParams,
          newValueKeys: newValKeys,
        },
      });
    }
  }

  // 2. Anthropic Flags
  if (current.anthropicFlags?.flags && previous.anthropicFlags?.flags) {
    const cFlags = current.anthropicFlags.flags;
    const pFlags = previous.anthropicFlags.flags;
    const addedFlags = [];
    const flippedFlags = [];
    for (const [k, v] of Object.entries(cFlags)) {
      if (!(k in pFlags)) {
        addedFlags.push(`${k}: ${JSON.stringify(v)}`);
      } else if (pFlags[k] !== v) {
        flippedFlags.push(`${k}: ${JSON.stringify(pFlags[k])} -> ${JSON.stringify(v)}`);
      }
    }
    if (addedFlags.length || flippedFlags.length) {
      events.push({
        source: 'anthropicFlags',
        title: 'Anthropic Homepage Hydration Flags Changed',
        url: PRELEAK_ENDPOINTS.anthropicHome,
        color: 0xd97706,
        details: { addedFlags, flippedFlags },
      });
    }
  }

  // 3. Google AI Studio 2-Step Bundle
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

  // 4. Gemini v1alpha Discovery
  if (current.geminiV1Alpha && previous.geminiV1Alpha) {
    const c = current.geminiV1Alpha;
    const p = previous.geminiV1Alpha;
    const newMethods = addedItems(c.methods, p.methods);
    const newSchemas = addedItems(c.schemas, p.schemas);
    const newFields = addedItems(c.schemaFields, p.schemaFields);
    const newEnums = addedItems(c.enums, p.enums);
    if (newMethods.length || newSchemas.length || newFields.length || newEnums.length) {
      events.push({
        source: 'geminiV1Alpha',
        title: 'Gemini v1alpha Discovery Schema Updated',
        url: PRELEAK_ENDPOINTS.geminiV1Alpha,
        color: 0x4285f4,
        details: { newMethods, newSchemas, newFields, newEnums },
      });
    }
  }

  // 5. AI Studio OpenAPI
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

  // 6. 1st-Party llms.txt Feeds
  if (current.llmsTxt && previous.llmsTxt) {
    for (const [id, item] of Object.entries(current.llmsTxt)) {
      const prevItem = previous.llmsTxt[id];
      if (!prevItem?.urls) continue;
      const newUrls = addedItems(item.urls, prevItem.urls);
      if (newUrls.length) {
        events.push({
          source: `llmsTxt:${id}`,
          title: `${item.label} llms.txt — New Doc Pages`,
          url: item.url,
          color: 0x8b5cf6,
          details: { newUrls },
        });
      }
    }
  }

  // 7. Higgsfield l10n
  if (current.higgsfield?.keys && previous.higgsfield?.keys) {
    const newKeys = addedItems(current.higgsfield.keys, previous.higgsfield.keys);
    if (newKeys.length) {
      events.push({
        source: 'higgsfield',
        title: 'Higgsfield l10n — New Model / Capability Keys',
        url: PRELEAK_ENDPOINTS.higgsfieldHome,
        color: 0xec4899,
        details: { newKeys },
      });
    }
  }

  return events;
}

export async function collectAllPreleakSources() {
  const tasks = [
    ['openaiStatsig', fetchOpenAiStatsig],
    ['anthropicFlags', fetchAnthropicFlags],
    ['aiStudioBundle', fetchAiStudioBundleModels],
    ['geminiV1Alpha', fetchGeminiV1AlphaDiscovery],
    ['aiStudioOpenApi', fetchAiStudioOpenApi],
    ['llmsTxt', fetchLlmsTxtIndexes],
    ['higgsfield', fetchHiggsfieldCatalog],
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
