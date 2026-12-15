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
      if (['features', 'featureflags', 'featuredefaults', 'experiments', 'abtests'].includes(key) &&
          child && typeof child === 'object') {
        const experiment = key === 'experiments' || key === 'abtests';
        for (const [entry, config] of Object.entries(child)) {
          const name = Array.isArray(child) ? config?.key ?? config?.id ?? config?.name : entry;
          if (!isValidFeatureFlag(name)) continue;
          const enabled = typeof config === 'boolean' ? config :
            config?.enabled ?? config?.defaultEnabled ?? config?.defaultValue ?? config?.default;
          const pct = config?.rolloutPercentage ?? config?.rollout_percentage;
          const rolloutPercentage = Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct : undefined;
          if (typeof enabled !== 'boolean' && rolloutPercentage == null &&
              !(experiment && Array.isArray(config?.variants) && config.variants.length >= 2)) continue;
          const category = experiment ? CATEGORIES.EXPERIMENT : CATEGORIES.FEATURE_FLAG;
          const defaultEnabled = typeof enabled === 'boolean' ? enabled : undefined;
          found.set(category + ':' + name, {
            category, value: name, filePath, artifactClass: 'json',
            discoveryMethod: experiment ? 'json_experiment' : 'json_feature_default', activationStatus: 'CONFIGURED',
            defaultEnabled, related: { rolloutPercentage },
            context: [field + '.' + name, defaultEnabled == null ? '' : 'default = ' + enabled,
              rolloutPercentage == null ? '' : 'rollout = ' + rolloutPercentage + '%'].filter(Boolean).join(' '),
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
