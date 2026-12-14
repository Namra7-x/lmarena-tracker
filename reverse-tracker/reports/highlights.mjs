// A high keyword score alone is not evidence of a product change.
const modelMethods = new Set([
  'json_model_catalog', 'ast_property_model', 'ast_property_model_array',
  'ast_pricing_catalog_model', 'ast_switch_case_model', 'ast_binary_equality_model',
  'ast_hyperparam_object', 'ast_array_peer_cluster',
]);

export const inlineLimit = 3;
export const lineLimit = 108;

export function supportedReference(f) {
  if (f.status === 'rejected' || f.binaryFragment || !f.filePath) return false;
  switch (f.category) {
    case 'pricing':
      return Boolean(f.model) && [f.inputPrice, f.outputPrice, f.related?.inputPrice, f.related?.outputPrice].some(Number.isFinite);
    case 'capability':
      return f.discoveryMethod === 'ast_search_capability';
    case 'experiment':
      return f.discoveryMethod === 'ast_config_object' && Number.isFinite(f.related?.rolloutPercentage);
    case 'feature_flag':
      return typeof f.defaultEnabled === 'boolean' ||
        (f.discoveryMethod === 'ast_call_gate' && /[_-]|[a-z][A-Z]/.test(f.value) && f.independentFiles >= 2);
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
  if (f.category === 'experiment') return 'Experiment · ' + name;
  if (typeof f.defaultEnabled !== 'boolean') return 'Feature check · ' + name;
  const state = f.defaultEnabled ? 'on' : 'off';
  return name + (f.diffStatus === 'CHANGED' ? ' · default changed to ' : ' · default ') + state;
}

export function selectHighlights(findings, changes) {
  const changed = new Set(changes.filter(f => f.changeReasons?.some(reason =>
    reason === 'pricing updated' || reason.startsWith('bundled default:')))
    .map(f => f.category + ':' + f.value));
  const selected = findings.filter(f => !f.reviewOnly && supportedReference(f) &&
    (f.diffStatus === 'NEW' || (f.diffStatus === 'CHANGED' && changed.has(f.category + ':' + f.value))));
  const prices = new Set(selected.filter(f => f.category === 'pricing').map(f => f.model));
  const priority = { pricing: 0, model_id: 1, feature_flag: 2, capability: 3, experiment: 4 };
  return selected.filter(f => !(f.category === 'model_id' && prices.has(f.value)))
    .sort((a, b) => priority[a.category] - priority[b.category]);
}

export function changesReport(component, version, target, findings) {
  const rows = [component + ' · ' + version, target, '', 'References in the build do not imply public availability.'];
  for (const f of findings) {
    const line = changeLine(f);
    rows.push('', line);
    if (!line.includes(f.value)) rows.push('  ' + f.value);
    for (const file of new Set(f.filePaths?.length ? f.filePaths : [f.filePath])) rows.push('  ' + file);
  }
  return rows.map(row => row.replace(/[\r\n]+/g, ' ')).join('\n') + '\n';
}
