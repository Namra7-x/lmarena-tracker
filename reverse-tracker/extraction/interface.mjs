// Read English UI tables without promoting translation IDs or marketplace dependencies.
export function interfaceStrings(path, text, out) {
  if (!/(?:^|\/)(?:en(?:[-_]US)?|nls\.messages|package\.nls|_locales\/en(?:_US)?\/messages|package)\.json$/i.test(path)
      || text.length > 16 * 1024 * 1024) return;
  let root;
  try { root = JSON.parse(text); } catch { return; }
  function collect(node, depth) {
    if (depth > 10 || out.size >= 100000) return;
    if (typeof node === 'string') {
      if (node.length >= 8 && node.length <= 240) out.add(node);
    } else if (node && typeof node === 'object') {
      if (typeof node.message === 'string') collect(node.message, depth + 1);
      else for (const value of Object.values(node)) collect(value, depth + 1);
    }
  }
  if (/(?:^|\/)package\.json$/i.test(path)) {
    const commands = root?.contributes?.commands;
    if (Array.isArray(commands)) for (const cmd of commands) collect(cmd?.title, 0);
    const config = root?.contributes?.configuration;
    for (const entry of Array.isArray(config) ? config : [config]) {
      for (const prop of Object.values(entry?.properties || {})) collect(prop?.description, 0);
    }
  } else collect(root, 0);
}
