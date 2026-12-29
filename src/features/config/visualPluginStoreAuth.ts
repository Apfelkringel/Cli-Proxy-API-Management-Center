import { isMap, isSeq, type Node, type parseDocument } from 'yaml';
import type { PluginStoreAuthRule, PluginStoreAuthType } from '@/types/visualConfig';
import { assertConfigListsUnchanged } from '@/services/api/configPatch';
import { parseConfigDocument } from '@/services/api/configYaml';
import {
  assertPortable,
  deletePathInDoc,
  prepareParents,
  replaceSequenceItems,
} from './visualYamlStructure';

const PATH = ['plugins', 'store-auth'];
const ID_PREFIX = 'plugin-store-auth-';

/** Editor identity of a loaded rule: its position in the raw YAML list. */
export const pluginStoreAuthId = (index: number) => `${ID_PREFIX}${index}`;

const TEXT_KEYS = {
  tokenEnv: 'token-env',
  usernameEnv: 'username-env',
  passwordEnv: 'password-env',
  headerName: 'header-name',
  headerValueEnv: 'header-value-env',
} as const;
type TextField = keyof typeof TEXT_KEYS;
const TEXT_FIELDS = Object.keys(TEXT_KEYS) as TextField[];

/** Text fields the editor can report as missing. */
export type PluginStoreAuthField = 'match' | TextField;

/** Backend pluginstore auth: the fields each type reads, all of them required. */
const TYPE_FIELDS: Record<PluginStoreAuthType, readonly TextField[]> = {
  none: [],
  bearer: ['tokenEnv'],
  'github-token': ['tokenEnv'],
  basic: ['usernameEnv', 'passwordEnv'],
  header: ['headerName', 'headerValueEnv'],
};

/** Switching the type clears what the new type does not read, so nothing hidden is saved. */
export function changePluginStoreAuthType(
  rule: PluginStoreAuthRule,
  type: PluginStoreAuthType
): PluginStoreAuthRule {
  const next = { ...rule, type };
  for (const field of TEXT_FIELDS) if (!TYPE_FIELDS[type].includes(field)) next[field] = '';
  return next;
}

export function missingPluginStoreAuthFields(
  rule: PluginStoreAuthRule
): ReadonlySet<PluginStoreAuthField> {
  return new Set((['match', ...TYPE_FIELDS[rule.type]] as const).filter((f) => !rule[f].trim()));
}

/** Edit the rules' own nodes, so comments, unknown keys and untouched rules survive. */
export function writePluginStoreAuth(
  doc: ReturnType<typeof parseDocument>,
  baseline: PluginStoreAuthRule[],
  desired: PluginStoreAuthRule[],
  sourceYaml: string,
  serverYaml: string,
  guard: boolean
) {
  const source = parseConfigDocument(sourceYaml);
  const latestYaml = doc.toString();
  prepareParents(source, PATH.slice(0, -1), true);
  const old = source.getIn(PATH, true);
  assertPortable(old, PATH);
  const seq = isSeq(old) ? old : source.createNode([]);
  if (!isSeq(seq)) throw new Error('Expected YAML sequence');
  const nodes = [...seq.items] as Node[];
  const priorById = new Map(baseline.map((rule) => [rule.id, rule]));

  const rows = desired
    .filter((rule) => rule.match.trim())
    .map((rule) => {
      const prior = priorById.get(rule.id);
      const existing = prior && nodes[Number(rule.id.slice(ID_PREFIX.length))];
      const node = isMap(existing) ? existing : source.createNode({});
      if (!isMap(node)) throw new Error('Expected YAML map');
      if (prior?.match !== rule.match) node.set('match', rule.match.trim());
      // A type the editor does not know is shown as "none"; it stays unless it is changed.
      const typeChanged = prior?.type !== rule.type;
      if (typeChanged) node.set('type', rule.type);
      for (const field of TEXT_FIELDS) {
        if (!typeChanged && prior?.[field] === rule[field]) continue;
        const value = TYPE_FIELDS[rule.type].includes(field) ? rule[field].trim() : '';
        if (value) node.set(TEXT_KEYS[field], value);
        else node.delete(TEXT_KEYS[field]);
      }
      if (rule.applyTo.join() !== (prior?.applyTo ?? []).join()) {
        node.delete('apply_to');
        if (rule.applyTo.length) node.set('apply-to', source.createNode(rule.applyTo));
        else node.delete('apply-to');
      }
      if (rule.allowInsecure !== (prior?.allowInsecure ?? false)) {
        node.delete('allow_insecure');
        if (rule.allowInsecure) node.set('allow-insecure', true);
        else node.delete('allow-insecure');
      }
      return node;
    });
  // Entries the editor cannot show must not disappear because another rule was edited.
  const hidden = nodes.filter((_, index) => !priorById.has(pluginStoreAuthId(index)));
  replaceSequenceItems(seq, [...rows, ...hidden]);

  for (const target of [source, doc]) {
    if (seq.items.length) {
      prepareParents(target, PATH.slice(0, -1), true);
      target.setIn(PATH, seq);
    } else if (target.hasIn(PATH)) deletePathInDoc(target, PATH);
    if (target === source && guard) {
      assertConfigListsUnchanged(serverYaml, source.toString(), latestYaml, [PATH]);
    }
  }
}
