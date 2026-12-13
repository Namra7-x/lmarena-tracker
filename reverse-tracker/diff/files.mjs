// Track content rather than bundle names. A second copy of the same file
// or a new build hash in the filename is not a new product resource.
export function compareFiles(previous, current) {
  if (!previous?.length || !current.length || previous[0].target !== current[0].target) return null;
  const before = new Map(previous.map(f => [f.path, f.sha256]));
  const after = new Map(current.map(f => [f.path, f.sha256]));
  const oldHashes = new Set(before.values());
  const newHashes = new Set(after.values());
  const result = { added: [], changed: [], removed: [], movedOrCopied: [] };
  for (const [file, hash] of after) {
    if (before.get(file) === hash) continue;
    if (oldHashes.has(hash)) result.movedOrCopied.push(file);
    else if (before.has(file)) result.changed.push(file);
    else result.added.push(file);
  }
  for (const [file, hash] of before) {
    if (!after.has(file) && !newHashes.has(hash)) result.removed.push(file);
  }
  return result;
}
