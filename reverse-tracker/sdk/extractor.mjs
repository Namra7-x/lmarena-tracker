/**
 * Official SDK Type & Client Extractor (JS/TS + Python PyPI)
 * Zero-hardcoded-miss deep reverser: extracts ALL models/codenames, beta headers/flags,
 * reasoning efforts, service tiers, agent tools/hooks/permissions, request parameters,
 * API routes, env vars, exported symbols, and normalized type signatures.
 */

import { extractTar, extractZip, isZip } from '../extraction/archive.mjs';
import { SDK_CONFIG } from './config.mjs';

const INLINE_MODEL_LITERAL_REGEX =
  /['"]((?:claude|gpt|o[1-9]|gemini|grok|sora|veo|imagen|lyria|codex|chatgpt)-[a-zA-Z0-9_.\-:/]+)['"]/g;
const ENDPOINT_ROUTE_REGEX =
  /['"`](\/(?:v[0-9]+(?:alpha|beta)?\/[a-zA-Z0-9_./{}-]{2,80}|(?:openai\/v1|messages|responses|chat\/completions|completions|batches|files|models|videos|audio|images|containers|evals|realtime|assistants|threads|vector_stores)(?:\/[a-zA-Z0-9_./{}-]{1,60})?))['"`]/g;
const ENV_VAR_JS_REGEX = /\bprocess\.env\.([A-Z][A-Z0-9_]{4,})\b/g;
const ENV_VAR_PY_REGEX = /\bos\.(?:environ(?:\.get)?|getenv)\s*[\[(]\s*['"]([A-Z][A-Z0-9_]{4,})['"]/g;

const NON_MODEL_LITERALS = new Set([
  'string', 'number', 'boolean', 'null', 'undefined', 'object', 'unknown', 'never', 'any', 'void',
  'auto', 'none', 'default', 'required', 'optional', 'enabled', 'disabled', 'true', 'false',
  'text/plain', 'application/json', 'multipart/form-data',
]);

function isPlausibleLiteralToken(val) {
  if (!val || val.length < 2 || val.length > 90) return false;
  if (NON_MODEL_LITERALS.has(val.toLowerCase())) return false;
  if (val.startsWith('./') || val.startsWith('../') || /\.(?:js|mjs|cjs|ts|py|json|md)$/i.test(val)) return false;
  return true;
}

/**
 * Extracts string literals from a TypeScript type union or Python Literal[...] body.
 */
export function extractUnionLiterals(typeBody) {
  if (!typeBody || typeof typeBody !== 'string') return [];
  const literals = new Set();

  const matches = typeBody.matchAll(/['"]([a-zA-Z0-9_.\-:/]+)['"]/g);
  for (const m of matches) {
    const val = m[1].trim();
    if (isPlausibleLiteralToken(val)) {
      literals.add(val);
    }
  }

  return Array.from(literals).sort();
}

/**
 * Parses all type declarations from a .d.ts content string:
 * type FooName = ...;
 */
export function parseTypeDeclarations(dtsContent) {
  const declarations = new Map();
  if (!dtsContent) return declarations;

  const regex = /(?:export\s+)?type\s+([A-Za-z0-9_]+)(?:<[^>]+>)?\s*=\s*([^;]+);/g;
  let match;
  while ((match = regex.exec(dtsContent)) !== null) {
    const name = match[1].trim();
    const body = match[2].trim();
    declarations.set(name, body);
  }

  return declarations;
}

/**
 * Parses TypeScript string enums: enum Foo { BAR = 'bar', ... }
 */
function parseTsEnums(dtsContent) {
  const enums = new Map();
  if (!dtsContent) return enums;
  const regex = /(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z0-9_]+)\s*\{([^}]+)\}/g;
  let m;
  while ((m = regex.exec(dtsContent)) !== null) {
    enums.set(m[1].trim(), extractUnionLiterals(m[2]));
  }
  return enums;
}

/**
 * Extracts top-level parameter property names from TS request/config/agent interfaces.
 */
export function extractRequestParameters(dtsContent) {
  const params = new Set();
  if (!dtsContent) return params;

  const ifaceRegex =
    /(?:export\s+)?interface\s+([A-Za-z0-9_]*(?:Params|Config|Parameters|Options|Settings|Input|Request|Agent|Hook)[A-Za-z0-9_]*)[^{]*\{([\s\S]*?)\n\}/g;
  let ifaceMatch;
  while ((ifaceMatch = ifaceRegex.exec(dtsContent)) !== null) {
    const body = ifaceMatch[2];
    const propMatches = body.matchAll(/^\s*(?:readonly\s+)?([a-zA-Z_][a-zA-Z0-9_]{1,50})\??\s*:/gm);
    for (const pm of propMatches) {
      const prop = pm[1].trim();
      if (!['model', 'messages', 'contents', 'stream', 'headers', 'body', 'query', 'signal', 'timeout'].includes(prop)) {
        params.add(prop);
      }
    }
  }
  return params;
}

/**
 * Extracts exported TS symbols (classes, functions, interfaces, types, enums).
 */
function extractTsExportedSymbols(dtsContent) {
  const symbols = new Set();
  if (!dtsContent) return symbols;
  const regex = /export\s+(?:declare\s+)?(?:async\s+)?(?:class|function|interface|type|enum|const)\s+([A-Za-z_][A-Za-z0-9_]{2,60})\b/g;
  let m;
  while ((m = regex.exec(dtsContent)) !== null) {
    symbols.add(m[1].trim());
  }
  return symbols;
}

/**
 * Extracts clean API routes from SDK client JS/d.ts/Python files.
 */
export function extractApiEndpoints(content) {
  const routes = new Set();
  if (!content || typeof content !== 'string') return routes;

  ENDPOINT_ROUTE_REGEX.lastIndex = 0;
  let match;
  while ((match = ENDPOINT_ROUTE_REGEX.exec(content)) !== null) {
    const route = match[1].trim();
    if (
      route.length >= 4 &&
      route.length <= 90 &&
      !route.includes('..') &&
      !route.includes('.js') &&
      !route.includes('.ts') &&
      !route.includes('.py') &&
      !route.includes('.json')
    ) {
      routes.add(route);
    }
  }
  return routes;
}

/**
 * Extracts Python Literal[...] types, Enum values, BaseModel/TypedDict params, and public symbols.
 */
function extractPythonSignals(pyContent, collectors) {
  const litRegex = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*TypeAlias\s*)?=\s*Literal\[([\s\S]*?)\]/gm;
  let lm;
  while ((lm = litRegex.exec(pyContent)) !== null) {
    const name = lm[1];
    const body = lm[2];
    const lits = extractUnionLiterals(body);
    if (lits.length === 0) continue;

    if (/Model/i.test(name)) {
      lits.filter((l) => !l.includes('/') && l.length >= 2 && l.length <= 70).forEach((m) => collectors.models.add(m));
    } else if (/Beta|Feature|Header/i.test(name)) {
      lits.forEach((b) => collectors.betaHeaders.add(b));
    } else if (/Effort|Thinking/i.test(name)) {
      lits.forEach((e) => collectors.reasoningEfforts.add(e));
    } else if (/Tier/i.test(name)) {
      lits.forEach((t) => collectors.serviceTiers.add(t));
    } else if (/Tool|Hook|Permission|Sandbox|AgentMode/i.test(name)) {
      lits.forEach((t) => collectors.toolDefinitions.add(t));
    }
  }

  const clsRegex = /^class\s+([A-Za-z_][A-Za-z0-9_]*(?:Params|Config|Options|Settings|Tool|Hook|Agent|Request)[A-Za-z0-9_]*)\s*\([^)]*\):\s*\n((?:[ \t]+[^\n]*\n?)+)/gm;
  let cm;
  while ((cm = clsRegex.exec(pyContent)) !== null) {
    collectors.exportedSymbols.add(cm[1]);
    const body = cm[2];
    for (const fm of body.matchAll(/^[ \t]{2,8}([a-zA-Z_][a-zA-Z0-9_]{1,50})\s*:/gm)) {
      const prop = fm[1];
      if (!prop.startsWith('_') && !['model', 'messages', 'contents', 'stream', 'headers', 'body', 'query', 'timeout'].includes(prop)) {
        collectors.requestParams.add(prop);
      }
    }
  }

  for (const sm of pyContent.matchAll(/^(?:class|(?:async\s+)?def)\s+([A-Za-z][A-Za-z0-9_]{2,60})\b/gm)) {
    if (!sm[1].startsWith('_')) collectors.exportedSymbols.add(sm[1]);
  }

  ENV_VAR_PY_REGEX.lastIndex = 0;
  let em;
  while ((em = ENV_VAR_PY_REGEX.exec(pyContent)) !== null) {
    collectors.envVars.add(em[1]);
  }
}

function classifyDeclaration(typeName, literals, collectors) {
  if (literals.length === 0) return false;
  if (/Model|Models|Modality/i.test(typeName) && !/ViewModel|DataModel|RoleModel/i.test(typeName)) {
    const filtered = literals.filter((l) => !l.includes('/') && l.length >= 2 && l.length <= 70);
    filtered.forEach((m) => collectors.models.add(m));
    return filtered.length > 0;
  }
  if (/Beta|FeatureFlag|Feature|Header/i.test(typeName) && !/ContentType|Accept|UserAgent/i.test(typeName)) {
    literals.forEach((b) => collectors.betaHeaders.add(b));
    return true;
  }
  if (/Effort|ThinkingLevel/i.test(typeName)) {
    literals.forEach((e) => collectors.reasoningEfforts.add(e));
    return true;
  }
  if (/ServiceTier|Tier/i.test(typeName)) {
    literals.forEach((t) => collectors.serviceTiers.add(t));
    return true;
  }
  if (/Tool|Hook|Permission|Sandbox|ApprovalMode/i.test(typeName)) {
    literals.forEach((t) => collectors.toolDefinitions.add(t));
    return true;
  }
  return false;
}

/**
 * Reverses a package archive buffer (.tgz/.tar.gz or .whl/.zip) and extracts all official SDK items.
 */
export function reverseSdkPackage(archiveBuffer, packageName) {
  const files = isZip(archiveBuffer) ? extractZip(archiveBuffer) : extractTar(archiveBuffer);
  const dtsFiles = files.filter((f) => f.path.endsWith('.d.ts') || f.path.endsWith('.d.mts'));
  const pyFiles = files.filter((f) => f.path.endsWith('.py') || f.path.endsWith('.pyi'));
  const codeFiles = files.filter((f) => /\.(?:js|mjs|cjs|d\.ts|d\.mts|py|pyi)$/i.test(f.path));

  const collectors = {
    models: new Set(),
    betaHeaders: new Set(),
    reasoningEfforts: new Set(),
    serviceTiers: new Set(),
    toolDefinitions: new Set(),
    requestParams: new Set(),
    apiEndpoints: new Set(),
    envVars: new Set(),
    exportedSymbols: new Set(),
    typeSignatures: new Set(),
  };
  const rawTypes = {};

  for (const file of dtsFiles) {
    const content = file.buffer.toString('utf8');
    const typeDecls = parseTypeDeclarations(content);

    for (const [typeName, typeBody] of typeDecls) {
      const literals = extractUnionLiterals(typeBody);
      if (classifyDeclaration(typeName, literals, collectors)) {
        rawTypes[typeName] = literals;
      }
      if (typeBody.length <= 240) {
        collectors.typeSignatures.add(`type ${typeName} = ${typeBody.replace(/\s+/g, ' ').trim()}`);
      }
    }

    for (const [enumName, literals] of parseTsEnums(content)) {
      if (classifyDeclaration(enumName, literals, collectors)) {
        rawTypes[enumName] = literals;
      }
    }

    INLINE_MODEL_LITERAL_REGEX.lastIndex = 0;
    let gm;
    while ((gm = INLINE_MODEL_LITERAL_REGEX.exec(content)) !== null) {
      const val = gm[1].trim();
      if (!val.includes('.d.ts') && !val.includes('/') && val.length > 4 && val.length < 65) {
        collectors.models.add(val);
      }
    }

    for (const em of content.matchAll(/(?:effort|reasoning_effort|thinking_effort|thinking_level)\s*\??:\s*([^;]+);/g)) {
      for (const lit of extractUnionLiterals(em[1])) collectors.reasoningEfforts.add(lit);
    }

    for (const tm of content.matchAll(/service_tier\s*\??:\s*([^;]+);/g)) {
      for (const lit of extractUnionLiterals(tm[1])) collectors.serviceTiers.add(lit);
    }

    for (const p of extractRequestParameters(content)) collectors.requestParams.add(p);
    for (const s of extractTsExportedSymbols(content)) collectors.exportedSymbols.add(s);
  }

  for (const file of pyFiles) {
    const content = file.buffer.toString('utf8');
    extractPythonSignals(content, collectors);
    INLINE_MODEL_LITERAL_REGEX.lastIndex = 0;
    let gm;
    while ((gm = INLINE_MODEL_LITERAL_REGEX.exec(content)) !== null) {
      const val = gm[1].trim();
      if (!val.includes('/') && val.length > 4 && val.length < 65) {
        collectors.models.add(val);
      }
    }
  }

  for (const file of codeFiles) {
    const text = file.buffer.toString('utf8');
    for (const route of extractApiEndpoints(text)) collectors.apiEndpoints.add(route);
    ENV_VAR_JS_REGEX.lastIndex = 0;
    let ev;
    while ((ev = ENV_VAR_JS_REGEX.exec(text)) !== null) {
      collectors.envVars.add(ev[1]);
    }
  }

  return {
    packageName,
    models: Array.from(collectors.models).sort(),
    betaHeaders: Array.from(collectors.betaHeaders).sort(),
    reasoningEfforts: Array.from(collectors.reasoningEfforts).sort(),
    serviceTiers: Array.from(collectors.serviceTiers).sort(),
    toolDefinitions: Array.from(collectors.toolDefinitions).sort(),
    requestParams: Array.from(collectors.requestParams).sort(),
    apiEndpoints: Array.from(collectors.apiEndpoints).sort(),
    envVars: Array.from(collectors.envVars).sort(),
    exportedSymbols: Array.from(collectors.exportedSymbols).sort(),
    typeSignatures: Array.from(collectors.typeSignatures).sort(),
    totalDtsFiles: dtsFiles.length + pyFiles.length,
    rawTypesCount: Object.keys(rawTypes).length,
  };
}

/**
 * Downloads and reverses an SDK package directly from its tarball/wheel URL.
 */
export async function downloadAndReverseSdk(tarballUrl, packageName) {
  const res = await fetch(tarballUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; AISDKTracker/1.0)',
      Accept: 'application/octet-stream,*/*',
    },
    signal: AbortSignal.timeout(SDK_CONFIG.timeouts.download),
  });

  if (!res.ok) {
    throw new Error(`Failed to download SDK archive (${res.status}): ${tarballUrl}`);
  }

  const arrayBuf = await res.arrayBuffer();
  return reverseSdkPackage(Buffer.from(arrayBuf), packageName);
}
