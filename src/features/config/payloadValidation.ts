import type {
  PayloadFilterRule,
  PayloadModelEntry,
  PayloadReplaceRule,
  PayloadRule,
} from '@/types/visualConfig';

export type PayloadKeyError = 'required_field' | 'duplicate_key';

/** One result per row. Names are compared the way they are saved: trimmed. */
export function keyErrors(names: readonly string[]): (PayloadKeyError | undefined)[] {
  const seen = new Set<string>();
  return names.map((name) => {
    const key = name.trim();
    if (!key) return 'required_field';
    if (seen.has(key)) return 'duplicate_key';
    seen.add(key);
    return undefined;
  });
}

function hasModelKeyErrors(model: PayloadModelEntry): boolean {
  return (
    !model.name.trim() ||
    keyErrors((model.headers ?? []).map((header) => header.name)).some(Boolean) ||
    [...(model.match ?? []), ...(model.notMatch ?? [])].some((entry) => !entry.path.trim())
  );
}

/** Rows the YAML writer could only drop or merge, which would silently change the rule. */
export function hasPayloadKeyErrors(
  rule: PayloadRule | PayloadFilterRule | PayloadReplaceRule
): boolean {
  if (!rule.models.length || rule.models.some(hasModelKeyErrors)) return true;
  if (!('params' in rule)) return false;
  const paths = rule.params.flatMap((param) => (typeof param === 'string' ? [] : [param.path]));
  return keyErrors(paths).some(Boolean);
}
