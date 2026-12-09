#!/usr/bin/env node
/**
 * DesignArena Registry Tracker — Native Node.js Edition
 * Diffs https://www.designarena.ai/api/registry and alerts Discord instantly.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const URL = 'https://www.designarena.ai/api/registry';
const SNAPSHOT = path.join(__dirname, 'design_snapshot.json');

const DISCORD_WEBHOOK_URL = (
  process.env.DISCORD_WEBHOOK_URL ||
  process.env.DISCORD_WEBHOOK ||
  ''
).trim();

async function fetchRegistry() {
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json',
  };

  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(URL, { headers, signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object' && data.models) {
          return data;
        }
      }
    } catch (err) {
      console.warn(`Attempt ${attempt} failed: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Failed to fetch DesignArena registry');
}

function normModels(raw = {}) {
  const out = {};
  for (const [mid, m] of Object.entries(raw)) {
    const arenas = m?.arenas || {};
    const normArenas = {};
    for (const [k, v] of Object.entries(arenas)) {
      if (Array.isArray(v)) normArenas[k] = [...v].sort();
    }
    out[mid] = {
      displayName: m?.displayName || mid,
      provider: m?.provider || null,
      active: Boolean(m?.active),
      openSource: Boolean(m?.openSource),
      router: Boolean(m?.router),
      vision: Boolean(m?.vision),
      inputModalities: [...(m?.inputModalities || [])].sort(),
      arenas: normArenas,
    };
  }
  return out;
}

function normProviders(raw = {}) {
  const out = {};
  for (const [pid, p] of Object.entries(raw)) {
    out[pid] = p?.displayName || pid;
  }
  return out;
}

function normPricing(raw = {}) {
  const out = {};
  for (const [mid, cats] of Object.entries(raw)) {
    const flat = {};
    for (const [cat, fields] of Object.entries(cats || {})) {
      for (const [k, v] of Object.entries(fields || {})) {
        flat[`${cat}.${k}`] = v;
      }
    }
    if (Object.keys(flat).length > 0) out[mid] = flat;
  }
  return out;
}

function loadSnapshot() {
  if (!fs.existsSync(SNAPSHOT)) return null;
  try {
    return JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));
  } catch {
    return null;
  }
}

function saveSnapshot(models, providers, pricing, missCounts = { models: {}, pricing: {} }, seenModels = []) {
  const mergedSeen = Array.from(new Set([...(seenModels || []), ...Object.keys(models || {})])).sort();
  fs.writeFileSync(
    SNAPSHOT,
    JSON.stringify({ models, providers, pricing, missCounts, seenModels: mergedSeen }, null, 2) + '\n',
    'utf8'
  );
}

const REMOVAL_MISS_THRESHOLD = 24;

/**
 * Debounces CDN replica-skew removals: a model or pricing entry missing for < 3
 * consecutive runs is preserved in state (preventing removed -> added spam loops)
 * while still alerting immediately on every genuine addition or update.
 */
export function applyAntiFlapMerge(oldData, newData, threshold = REMOVAL_MISS_THRESHOLD) {
  const prevModels = oldData?.models || {};
  const prevProviders = oldData?.providers || {};
  const prevPricing = oldData?.pricing || {};
  const prevModelMiss = oldData?.missCounts?.models || {};
  const prevPriceMiss = oldData?.missCounts?.pricing || {};

  const mergedModels = { ...(newData.models || {}) };
  const nextModelMiss = {};
  for (const [mid, info] of Object.entries(prevModels)) {
    if (!(mid in mergedModels)) {
      const count = (prevModelMiss[mid] || 0) + 1;
      if (count < threshold) {
        mergedModels[mid] = info;
        nextModelMiss[mid] = count;
      }
    }
  }

  const mergedPricing = { ...(newData.pricing || {}) };
  const nextPriceMiss = {};
  for (const [mid, pInfo] of Object.entries(prevPricing)) {
    if (!(mid in mergedPricing)) {
      const count = (prevPriceMiss[mid] || 0) + 1;
      if (count < threshold) {
        mergedPricing[mid] = pInfo;
        nextPriceMiss[mid] = count;
      }
    }
  }

  const mergedProviders = { ...prevProviders, ...(newData.providers || {}) };
  const seenModels = Array.from(
    new Set([...(oldData?.seenModels || []), ...Object.keys(prevModels), ...Object.keys(mergedModels)])
  ).sort();

  return {
    models: mergedModels,
    providers: mergedProviders,
    pricing: mergedPricing,
    missCounts: { models: nextModelMiss, pricing: nextPriceMiss },
    seenModels,
  };
}

export function diff(oldData, newData) {
  const om = oldData.models || {};
  const nm = newData.models || {};
  const op = oldData.providers || {};
  const np = newData.providers || {};
  const opz = oldData.pricing || {};
  const npz = newData.pricing || {};

  const d = {
    added: [],
    removed: [],
    renamed: [],
    provider: [],
    active_on: [],
    active_off: [],
    categories: [],
    caps: [],
    new_providers: [],
    price_new: [],
    price_removed: [],
    price_changed: [],
  };

  const oldMids = new Set(Object.keys(om));
  const newMids = new Set(Object.keys(nm));
  const prevSeen = new Set(oldData.seenModels || []);

  for (const mid of [...newMids].filter((x) => !oldMids.has(x) && !prevSeen.has(x)).sort()) {
    const m = nm[mid];
    const catList = Object.entries(m.arenas).map(([k, v]) => `${k}: ${v.join(', ')}`).join(' • ') || 'none';
    d.added.push([mid, m, catList]);
  }

  for (const mid of [...oldMids].filter((x) => !newMids.has(x)).sort()) {
    d.removed.push([mid, om[mid]]);
  }

  for (const mid of [...oldMids].filter((x) => newMids.has(x)).sort()) {
    const o = om[mid];
    const n = nm[mid];

    if (o.displayName !== n.displayName) {
      d.renamed.push([mid, o.displayName, n.displayName]);
    }
    if (o.active !== n.active) {
      (n.active ? d.active_on : d.active_off).push([mid, n.displayName]);
    }

    // Categories
    const allCats = new Set([...Object.keys(o.arenas), ...Object.keys(n.arenas)]);
    const catChanges = [];
    for (const cat of allCats) {
      const oSet = new Set(o.arenas[cat] || []);
      const nSet = new Set(n.arenas[cat] || []);
      const added = [...nSet].filter((x) => !oSet.has(x));
      const removed = [...oSet].filter((x) => !nSet.has(x));
      if (added.length > 0) catChanges.push(`➕ ${cat}: ${added.join(', ')}`);
      if (removed.length > 0) catChanges.push(`➖ ${cat}: ${removed.join(', ')}`);
    }
    if (catChanges.length > 0) {
      d.categories.push([mid, n.displayName, catChanges]);
    }

    // Capabilities
    const capChanges = [];
    for (const f of ['openSource', 'router', 'vision']) {
      if (o[f] !== n[f]) capChanges.push(`${f}: ${o[f]} ➔ ${n[f]}`);
    }
    if (o.inputModalities.join(',') !== n.inputModalities.join(',')) {
      capChanges.push(`inputModalities: ${o.inputModalities.join(', ') || 'none'} ➔ ${n.inputModalities.join(', ') || 'none'}`);
    }
    if (capChanges.length > 0) {
      d.caps.push([mid, n.displayName, capChanges]);
    }
  }

  for (const pid of Object.keys(np).filter((x) => !op[x])) {
    d.new_providers.push([pid, np[pid]]);
  }

  // Pricing model added/removed and field-level changes.
  for (const mid of Object.keys(npz).filter((x) => !opz[x]).sort()) {
    d.price_new.push([mid, npz[mid]]);
  }

  for (const mid of Object.keys(opz).filter((x) => !npz[x]).sort()) {
    d.price_removed.push([mid, opz[mid]]);
  }

  for (const mid of Object.keys(npz).filter((x) => opz[x]).sort()) {
    const changes = [];
    const allK = new Set([...Object.keys(npz[mid]), ...Object.keys(opz[mid])]);

    for (const k of [...allK].sort()) {
      const oldValue = opz[mid][k];
      const newValue = npz[mid][k];

      if (!(k in opz[mid])) {
        changes.push(`${k}: ➕ ${newValue}`);
      } else if (!(k in npz[mid])) {
        changes.push(`${k}: ❌ removed (${oldValue})`);
      } else if (oldValue !== newValue) {
        changes.push(`${k}: ${oldValue} ➔ ${newValue}`);
      }
    }

    if (changes.length > 0) d.price_changed.push([mid, changes]);
  }

  return d;
}

function hasChanges(d) {
  return Object.values(d).some((arr) => arr.length > 0);
}

function buildMessage(d) {
  const now = new Date().toUTCString();
  const lines = [`🎨 DesignArena Tracker — ${now}`, ''];

  function section(title, items, render) {
    if (!items || items.length === 0) return;
    lines.push(`${title} (${items.length})`);
    for (const it of items.slice(0, 15)) {
      lines.push(...render(it));
    }
    lines.push('');
  }

  section('🆕 New models', d.added, (it) => [
    `• ${it[1].displayName} (\`${it[0]}\`)`,
    `  Provider: ${it[1].provider} | Active: ${it[1].active ? '✅' : '❌'} | Open Source: ${it[1].openSource ? '✅' : '❌'}`,
    `  Categories: ${it[2]}`,
  ]);
  section('❌ Removed models', d.removed, (it) => [
    `• ${it[1].displayName} (\`${it[0]}\`) — Provider: ${it[1].provider}`,
  ]);
  section('✏️ Name updates', d.renamed, (it) => [
    `• ${it[1]} ➔ **${it[2]}** (\`${it[0]}\`)`,
  ]);
  section('🏢 Provider updates', d.provider, (it) => [
    `• ${it[1]} (\`${it[0]}\`): ${it[2]} ➔ **${it[3]}**`,
  ]);
  section('🟢 Activated (now live)', d.active_on, (it) => [
    `• ${it[1]} (\`${it[0]}\`)`,
  ]);
  section('🔴 Deactivated (pulled)', d.active_off, (it) => [
    `• ${it[1]} (\`${it[0]}\`)`,
  ]);
  section('🏟️ Category updates', d.categories, (it) => [
    `• ${it[1]} (\`${it[0]}\`)`,
    ...it[2].map((c) => `  ${c}`),
  ]);
  section('⚡ Capability updates', d.caps, (it) => [
    `• ${it[1]} (\`${it[0]}\`)`,
    ...it[2].map((c) => `  ${c}`),
  ]);

  // Provider-only and pricing-only events must be visible in the Discord message.
  section('🏭 New providers', d.new_providers, (it) => [
    `• ${it[1]} (\`${it[0]}\`)`,
  ]);

  section('💰 Pricing added', d.price_new, (it) => [
    `• Model: ${it[0]}`,
    ...Object.entries(it[1]).slice(0, 12).map(([k, v]) => `  ${k}: ${v}`),
  ]);

  section('🗑️ Pricing removed', d.price_removed, (it) => [
    `• Model: ${it[0]}`,
    ...Object.entries(it[1]).slice(0, 12).map(([k, v]) => `  ${k}: ${v}`),
  ]);

  section('💰 Pricing updates', d.price_changed, (it) => [
    `• Model: ${it[0]}`,
    ...it[1].slice(0, 12).map((c) => `  ${c}`),
  ]);

  return lines.join('\n').trim();
}

async function notifyDiscord(msg) {
  if (!DISCORD_WEBHOOK_URL) return;
  const payload = {
    embeds: [
      {
        title: '🎨 DesignArena Tracker Update',
        description: msg.slice(0, 4000),
        color: 0x9b59b6,
        timestamp: new Date().toISOString(),
        footer: { text: 'DesignArena Tracker • designarena.ai' },
      },
    ],
  };

  try {
    await fetch(DISCORD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    console.error('DesignArena discord error:', err.message);
  }
}

export async function runDesignTracker() {
  const old = loadSnapshot();
  let data;
  try {
    data = await fetchRegistry();
  } catch (err) {
    console.warn(`[DesignArena] Registry temporarily unavailable: ${err.message}. Safely skipping this cycle.`);
    return;
  }

  const newModels = normModels(data.models);
  const newProviders = normProviders(data.providers);
  const newPricing = normPricing(data.pricing);

  console.log(`Design models: ${Object.keys(newModels).length}, providers: ${Object.keys(newProviders).length}`);

  if (old === null) {
    saveSnapshot(newModels, newProviders, newPricing);
    console.log('Design baseline saved.');
    return;
  }

  const merged = applyAntiFlapMerge(old, { models: newModels, providers: newProviders, pricing: newPricing });
  const d = diff(old, merged);
  if (!hasChanges(d)) {
    if (JSON.stringify(old.missCounts || {}) !== JSON.stringify(merged.missCounts)) {
      saveSnapshot(merged.models, merged.providers, merged.pricing, merged.missCounts, merged.seenModels);
    }
    console.log('DesignArena: no changes.');
    return;
  }

  const msg = buildMessage(d);
  await notifyDiscord(msg);
  saveSnapshot(merged.models, merged.providers, merged.pricing, merged.missCounts, merged.seenModels);
  console.log('DesignArena snapshot updated.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runDesignTracker().catch((err) => {
    console.warn('[DesignArena] Unexpected error during scan:', err.message);
    // Graceful exit 0 ensures scheduled GitHub Action never fails on transient network drops
    process.exit(0);
  });
}

