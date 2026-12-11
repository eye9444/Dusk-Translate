export function availableTranslationIds(snapshot) {
  const excluded = new Set(snapshot?.exportExcluded || []);
  return [...new Set((snapshot?.novel?.chapters || []).filter(({id}) => {
    const text = snapshot.translations?.[id];
    return typeof id === 'string' && !excluded.has(id) && !snapshot.unfinished?.[id]
      && typeof text === 'string' && text.trim() && !text.trimEnd().endsWith('…PARTIAL');
  }).map(({id}) => id))];
}

export function newTranslationIds(available, seen) {
  const known = new Set(seen);
  return available.filter(id => !known.has(id));
}
