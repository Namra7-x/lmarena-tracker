// A high keyword score alone is not evidence of a product change.
const modelMethods = new Set([
  'json_model_catalog', 'ast_property_model', 'ast_property_model_array',
  'ast_pricing_catalog_model', 'ast_switch_case_model', 'ast_binary_equality_model',
  'ast_hyperparam_object', 'ast_array_peer_cluster',
]);

export const inlineLimit = 3;
export const lineLimit = 108;

function explicitGate(f) {
  return f.discoveryMethod === 'ast_call_gate' && /[_-]|[a-z][A-Z]/.test(f.value) &&
    (f.independentFiles >= 2 || /gate|experiment|feature|variation/i.test(f.related?.function || f.gateFunction || ''));
}

export function supportedReference(f) {
  if (f.status === 'rejected' || f.binaryFragment || !f.filePath) return false;
  switch (f.category) {
    case 'pricing':
      return Boolean(f.model) && [f.inputPrice, f.outputPrice, f.related?.inputPrice, f.related?.outputPrice].some(Number.isFinite);
    case 'capability':
      return f.discoveryMethod === 'ast_search_capability';
    case 'experiment':
      return explicitGate(f) || f.discoveryMethod === 'json_experiment' ||
        (f.discoveryMethod === 'ast_config_object' && Number.isFinite(f.related?.rolloutPercentage ?? f.rolloutPercentage));
    case 'feature_flag':
      return typeof f.defaultEnabled === 'boolean' ||
        explicitGate(f) || (f.discoveryMethod === 'json_feature_default' && Number.isFinite(f.related?.rolloutPercentage));
    case 'model_id':
      return !/\.(app|com|io|dev|org|net)$/i.test(f.value) &&
        (modelMethods.has(f.discoveryMethod) ||
         (f.discoveryMethod === 'context_model_slot' && f.independentFiles >= 2));
    default:
      return false;
  }
}

export function changeLine(f) {
  if (f.category === 'model_id') return 'Model reference · ' + f.value;
  if (f.category === 'pricing') return (f.diffStatus === 'CHANGED' ? 'Updated pricing · ' : 'Pricing · ') + f.value;
  const name = f.value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  if (f.category === 'capability') return 'Feature reference · ' + name;
  const pct = f.related?.rolloutPercentage ?? f.rolloutPercentage;
  const details = [];
  if (typeof f.defaultEnabled === 'boolean') {
    details.push((f.defaultChanged || (f.diffStatus === 'CHANGED' && !f.rolloutChange) ?
      'default changed to ' : 'default ') + (f.defaultEnabled ? 'on' : 'off'));
  }
  if (Number.isFinite(pct)) details.push('bundled rollout ' + (f.rolloutChange || pct + '%'));
  const prefix = f.category === 'experiment' ? 'Experiment · ' : details.length ? '' : 'Feature check · ';
  return prefix + [name, ...details].join(' · ');
}

export function selectHighlights(findings, changes) {
  const changed = new Map(changes.filter(f => f.changeReasons?.some(reason =>
    reason === 'pricing updated' || /^bundled (default|rollout):/.test(reason)))
    .map(f => [f.category + ':' + f.value, f.changeReasons]));
  const selected = findings.filter(f => !f.reviewOnly && supportedReference(f) &&
    (f.diffStatus === 'NEW' || (f.diffStatus === 'CHANGED' && changed.has(f.category + ':' + f.value))));
  const prices = new Set(selected.filter(f => f.category === 'pricing').map(f => f.model));
  const priority = { pricing: 0, model_id: 1, feature_flag: 2, capability: 3, experiment: 4 };
  return selected.filter(f => !(f.category === 'model_id' && prices.has(f.value)))
    .map(f => {
      const reasons = changed.get(f.category + ':' + f.value);
      if (!reasons) return f;
      return { ...f, defaultChanged: reasons.some(r => r.startsWith('bundled default:')),
        rolloutChange: reasons.find(r => r.startsWith('bundled rollout:'))?.split(': ')[1].replace('->', '→') };
    })
    .sort((a, b) => priority[a.category] - priority[b.category]);
}

export function changesReport(component, version, target, findings) {
  const rows = [component + ' · ' + version, target, '', 'References in the build do not imply public availability.'];
  for (const f of findings) {
    const line = changeLine(f);
    rows.push('• ' + line + (line.includes(f.value) ? '' : ' (' + f.value + ')'));
  }
  return rows.map(row => row.replace(/[\r\n]+/g, ' ')).join('\n') + '\n';
}
