export type LiteralDraftRow = { key: string; value: string };

/** Ids of rows whose key collides with another row's. The backend trims keys. */
export function duplicateLiteralIds(rows: (LiteralDraftRow & { id: string })[]) {
  const ids = new Map<string, string[]>();
  for (const { id, key } of rows) {
    const name = key.trim();
    if (name) ids.set(name, [...(ids.get(name) ?? []), id]);
  }
  return new Set([...ids.values()].filter((group) => group.length > 1).flat());
}

/** Duplicate drafts never publish a partially overwritten map. Blank keys stay local. */
export function serializeLiteralDraft(rows: LiteralDraftRow[]) {
  const named = rows.filter((row) => row.key.trim());
  if (new Set(named.map((row) => row.key.trim())).size !== named.length) return null;
  return Object.fromEntries(named.map(({ key, value }) => [key, value]));
}
