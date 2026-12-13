import { isValidModelIdentifier, isValidFeatureFlag, CATEGORIES } from '../finder/rules.mjs';

// Recognize catalog structure even for an unfamiliar provider or product name.
// A catalog reference is evidence of inclusion, never proof of availability.
export function catalogFindings(text, filePath) {
  let root;
  try { root = JSON.parse(text); } catch { return []; }
  const found = new Map();
  function record(entry, field) {
    const name = typeof entry === 'string' ? entry : entry?.modelId ?? entry?.model_id ?? entry?.id ?? entry?.slug;
    if (typeof name !== 'string') return;
    const value = name.trim();
    if (!isValidModelIdentifier(value, { isStructuralCatalog: true })) return;
    found.set(`model:${value}`, {
      category: CATEGORIES.MODEL_ID, value, filePath, artifactClass: 'json',
      discoveryMethod: 'json_model_catalog', activationStatus: 'REFERENCED',
      context: `${field} contains ${value}`,
    });
  }
  function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > 48) return;
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry, depth + 1);
      return;
    }
    for (const [field, child] of Object.entries(node)) {
      const key = field.toLowerCase().replace(/[_-]/g, '');
      if (['features', 'featureflags', 'featuredefaults'].includes(key) &&
          child && typeof child === 'object' && !Array.isArray(child)) {
        for (const [name, config] of Object.entries(child)) {
          const enabled = typeof config === 'boolean' ? config : config?.enabled;
          if (typeof enabled !== 'boolean' || !isValidFeatureFlag(name)) continue;
          found.set(`flag:${name}`, {
            category: CATEGORIES.FEATURE_FLAG, value: name, filePath, artifactClass: 'json',
            discoveryMethod: 'json_feature_default', activationStatus: 'CONFIGURED',
            defaultEnabled: enabled, context: `${field}.${name} default = ${enabled}`,
          });
        }
      }
      if (['models', 'availablemodels', 'supportedmodels', 'modelcatalog', 'modelids'].includes(key)) {
        if (Array.isArray(child)) {
          for (const entry of child) record(entry, field);
        } else if (child && typeof child === 'object') {
          for (const [id, config] of Object.entries(child)) {
            if (config && typeof config === 'object' && !Array.isArray(config)) {
              if (config.id || config.modelId || config.model_id) record(config, field);
              else if ('context_window' in config || 'pricing' in config || 'maxTokens' in config) record(id, field);
            }
          }
        }
      }
      walk(child, depth + 1);
    }
  }
  walk(root, 0);
  return [...found.values()];
}
