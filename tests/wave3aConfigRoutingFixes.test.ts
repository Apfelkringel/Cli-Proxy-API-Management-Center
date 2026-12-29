import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { AxiosHeaders, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parse as parseYaml } from 'yaml';
import '../src/i18n/index';
import {
  duplicateLiteralIds,
  serializeLiteralDraft,
} from '../src/components/providers/sensitiveReplacementDraft';
import { buildProtocolOptions } from '../src/features/config/components/blocks/shared';
import {
  confirmVisualPatch,
  documentLoadAction,
  savePreviewMode,
} from '../src/features/config/hooks/useConfigDocument';
import { revealField } from '../src/features/config/hooks/useFieldJump';
import { findMatchIndex } from '../src/features/config/hooks/useSourceSearch';
import { keyErrors } from '../src/features/config/payloadValidation';
import { computeUnifiedDiff } from '../src/features/config/unifiedDiff';
import {
  changePluginStoreAuthType,
  missingPluginStoreAuthFields,
} from '../src/features/config/visualPluginStoreAuth';
import { PolicyPanel } from '../src/features/routing/components/PolicyPanel';
import { TierLadder } from '../src/features/routing/components/TierLadder';
import {
  ROUTING_WEIGHT_MAX,
  activeCooldownSeconds,
  boardWithWrites,
  buildRoutingPlan,
  draftFromBoard,
  moveMember,
  neededCredentialModels,
  parseCount,
  rebaseDraft,
  resolveRoute,
} from '../src/features/routing/logic';
import { getVisualConfigValidationErrors } from '../src/hooks/useVisualConfig';
import { authFilesApi } from '../src/services/api/authFiles';
import { apiClient } from '../src/services/api/client';
import { configFileApi } from '../src/services/api/configFile';
import {
  UnwrittenConfigPatchError,
  applyConfigPatch,
  buildConfigPatch,
} from '../src/services/api/configPatch';
import {
  RoutingConflictError,
  buildRoutingBoard,
  buildRoutingConfigPatch,
  normalizeRoutingStrategy,
  routingApi,
} from '../src/services/api/routing';
import type { AuthFileItem } from '../src/types/authFile';
import type { RoutingBoard, RoutingDraft } from '../src/types/routing';
import { DEFAULT_VISUAL_VALUES, type VisualConfigValues } from '../src/types/visualConfig';
import { runVisualConfig } from './helpers/visualConfig';

const restores: Array<{ mockRestore: () => void }> = [];
afterEach(() => {
  restores.splice(0).forEach((spy) => spy.mockRestore());
});

/** The saved document after the given visual edits. */
const saved = (yaml: string, ...patches: Partial<VisualConfigValues>[]) =>
  runVisualConfig(yaml, patches).applyVisualChangesToYaml(yaml);

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

/** Hand a response tag to the request the way axios does. */
const answerWithTag = (config: AxiosRequestConfig | undefined, tag: string) => {
  for (const transform of [config?.transformResponse ?? []].flat()) {
    transform.call(
      config as InternalAxiosRequestConfig,
      '{}',
      new AxiosHeaders({ ETag: tag }),
      200
    );
  }
};

describe('saving visual edits', () => {
  test('every write is conditional on the state the previous one left', async () => {
    const sent: unknown[] = [];
    restores.push(
      spyOn(apiClient, 'patch').mockImplementation((async (_url, _body, config) => {
        sent.push(config?.headers?.['If-Match']);
        answerWithTag(config, '"after-patch"');
      }) as typeof apiClient.patch),
      spyOn(apiClient, 'delete').mockImplementation((async (_url, config) => {
        sent.push(config?.headers?.['If-Match']);
        answerWithTag(config, '"after-delete"');
      }) as typeof apiClient.delete)
    );
    const plan = buildConfigPatch('a: 1\nb: 2\nc: 3', 'a: 2');
    await applyConfigPatch(plan, apiClient.getConnectionRevision(), '"reviewed"');
    expect(sent).toEqual(['"reviewed"', '"after-patch"', '"after-delete"']);
  });

  test('a concurrent change before the first write leads to a new review, not to a loss', async () => {
    restores.push(
      spyOn(apiClient, 'patch').mockRejectedValue(httpError(412)),
      spyOn(configFileApi, 'fetchConfigYamlSnapshot')
        .mockResolvedValueOnce({ yaml: 'a: 1', etag: '"1"' } as never)
        .mockResolvedValueOnce({ yaml: 'a: 5', etag: '"2"' } as never)
    );
    const events: string[] = [];
    const result = await confirmVisualPatch(
      'a: 1',
      buildConfigPatch('a: 1', 'a: 2'),
      apiClient.getConnectionRevision(),
      () => true,
      () => events.push('invalidated'),
      () => events.push('written')
    );
    expect(result).toEqual({ yaml: 'a: 5', etag: '"2"', review: true } as never);
    expect(events).toEqual(['invalidated']);
  });

  test('without a tag nothing is sent at all', async () => {
    const patch = spyOn(apiClient, 'patch').mockResolvedValue(undefined as never);
    restores.push(patch);
    const save = applyConfigPatch(
      buildConfigPatch('a: 1', 'a: 2'),
      apiClient.getConnectionRevision(),
      null
    );
    await expect(save).rejects.toBeInstanceOf(UnwrittenConfigPatchError);
    expect(patch).not.toHaveBeenCalled();
  });

  test('a reconnect keeps edits, another server never receives them', () => {
    expect(documentLoadAction(false, 'a', 'a', true)).toBe('wait');
    expect(documentLoadAction(true, 'a', 'a', true)).toBe('keep');
    expect(documentLoadAction(true, 'b', 'a', true)).toBe('load');
    expect(documentLoadAction(true, 'a', 'a', false)).toBe('load');
  });

  test('field edits stay a patch even while the source view is open', () => {
    expect(savePreviewMode(false)).toBe('visual');
    expect(savePreviewMode(true)).toBe('source');
  });
});

describe('writing the document', () => {
  test('clearing the last value also removes the maps it leaves empty', () => {
    const yaml = 'server:\n  port: 8317\naccess:\n  api-keys: [fixture]\n';
    expect(parseYaml(saved(yaml, { apiKeysText: '' }))).toEqual({ server: { port: 8317 } });
  });

  test('editing below an aliased parent keeps its other settings and the anchor', () => {
    const yaml = `shared: &shared
  server-id: one
  strategy: fill-first
  future: keep
server: *shared
routing: *shared
`;
    const shared = { 'server-id': 'one', strategy: 'fill-first', future: 'keep' };
    const output = saved(yaml, { serverId: 'two', routingStrategy: 'round-robin' });
    expect(parseYaml(output)).toEqual({
      shared,
      server: { ...shared, 'server-id': 'two' },
      routing: { ...shared, strategy: 'round-robin' },
    });
  });

  test('payload values keep the type the backend expects', () => {
    const yaml = `requests:
  payload:
    default:
      - models: [{name: m}]
        params: {stream: true, temperature: 1}
`;
    const rule = runVisualConfig(yaml).visualValues.payloadDefaultRules[0];
    const withValues = (values: string[]) => [
      { ...rule, params: rule.params.map((param, i) => ({ ...param, value: values[i] })) },
    ];
    const good = saved(yaml, { payloadDefaultRules: withValues([' TRUE ', '0.5']) });
    expect(parseYaml(good).requests.payload.default[0].params).toEqual({
      stream: true,
      temperature: 0.5,
    });
    // A blank number is an error, and never a stored 0.
    const blank = runVisualConfig(yaml, [{ payloadDefaultRules: withValues(['true', '']) }]);
    expect(blank.visualHasPayloadValidationErrors).toBe(true);
    const params = parseYaml(blank.applyVisualChangesToYaml(yaml)).requests.payload.default[0];
    expect(params.params.temperature).not.toBe(0);
  });
});

describe('plugin store credentials', () => {
  const YAML = `plugins:
  store-auth:
    # first
    - match: https://one.example/
      type: bearer
      token-env: ONE
      allow-insecure: "false"
      future: keep
    # second
    - match: https://two.example/
      type: basic
      username-env: USER
      password-env: PASS
`;
  const rules = () => runVisualConfig(YAML).visualValues.pluginStoreAuth;

  test('the text "false" does not enable insecure transport', () => {
    expect(rules()[0].allowInsecure).toBe(false);
  });

  test('switching the type drops foreign fields and names the ones that are missing', () => {
    const next = changePluginStoreAuthType(rules()[1], 'bearer');
    expect(next).toMatchObject({ type: 'bearer', usernameEnv: '', passwordEnv: '' });
    expect([...missingPluginStoreAuthFields(next)]).toEqual(['tokenEnv']);
    const config = runVisualConfig(YAML, [{ pluginStoreAuth: [rules()[0], next] }]);
    expect(config.visualValidationErrors.pluginStoreAuth).toBe('required_field');
    expect(runVisualConfig(YAML).visualValidationErrors.pluginStoreAuth).toBeUndefined();
  });

  test('editing one rule keeps unknown fields and comments of all rules', () => {
    const [first, second] = rules();
    const output = saved(YAML, { pluginStoreAuth: [first, { ...second, usernameEnv: 'NEXT' }] });
    expect(parseYaml(output)).toEqual({
      plugins: {
        'store-auth': [
          parseYaml(YAML).plugins['store-auth'][0],
          { ...parseYaml(YAML).plugins['store-auth'][1], 'username-env': 'NEXT' },
        ],
      },
    });
    expect(output).toContain('# first');
    expect(output).toContain('# second');
  });
});

describe('config validation', () => {
  const errors = (patch: Partial<VisualConfigValues>, dirty?: ReadonlySet<string>) =>
    getVisualConfigValidationErrors({ ...DEFAULT_VISUAL_VALUES, ...patch }, dirty);

  test('payload rows with a missing or repeated name block saving once edited', () => {
    expect(keyErrors(['a', ' ', 'a ', 'b'])).toEqual([
      undefined,
      'required_field',
      'duplicate_key',
      undefined,
    ]);
    const yaml = `requests:
  payload:
    override:
      - models: [{name: m}]
        params: {x: 1}
    filter:
      - models: [{name: m}]
        params: [x]
`;
    const { payloadOverrideRules, payloadFilterRules } = runVisualConfig(yaml).visualValues;
    const blocked = (patch: Partial<VisualConfigValues>) =>
      runVisualConfig(yaml, [patch]).visualHasPayloadValidationErrors;
    const [rule] = payloadOverrideRules;
    expect(blocked({ debug: true })).toBe(false);
    expect(
      blocked({
        payloadOverrideRules: [
          { ...rule, params: [...rule.params, { ...rule.params[0], id: 'copy' }] },
        ],
      })
    ).toBe(true);
    expect(blocked({ payloadFilterRules: [{ ...payloadFilterRules[0], models: [] }] })).toBe(true);
  });

  test('an empty search pattern is refused, also as a regular expression', () => {
    const yaml = `requests:
  payload:
    replace:
      - models: [{name: m}]
        target: {role: user, all: true}
        replacements: [{pattern: a, replacement: b}]
`;
    const [rule] = runVisualConfig(yaml).visualValues.payloadReplaceRules;
    const withFrom = (from: string) =>
      runVisualConfig(yaml, [
        {
          payloadReplaceRules: [
            { ...rule, replacements: rule.replacements.map((entry) => ({ ...entry, from })) },
          ],
        },
      ]).visualHasPayloadValidationErrors;
    expect(withFrom('b+')).toBe(false);
    expect(withFrom('')).toBe(true);
  });

  test('the management key is limited to 72 bytes, not characters', () => {
    expect(errors({ rmSecretKey: 'a'.repeat(72) }).rmSecretKey).toBeUndefined();
    expect(errors({ rmSecretKey: 'ä'.repeat(37) }).rmSecretKey).toBe('secret_key_too_long');
  });

  test('repeated replacement words are reported instead of merged', () => {
    const rows = [
      { id: '1', key: 'word', value: 'a' },
      { id: '2', key: ' word', value: 'b' },
      { id: '3', key: '', value: '' },
    ];
    expect([...duplicateLiteralIds(rows)]).toEqual(['1', '2']);
    expect(serializeLiteralDraft(rows)).toBeNull();
    expect(serializeLiteralDraft(rows.slice(1))).toEqual({ ' word': 'b' });
    expect(
      getVisualConfigValidationErrors(DEFAULT_VISUAL_VALUES, new Set(), {
        devinSensitiveWordsReplace: rows,
      }).devinSensitiveWordsReplace
    ).toBe('duplicate_key');
  });

  test('an OAuth channel must be one URL segment', () => {
    for (const channel of ['a/b', 'a\\b', '..']) {
      expect(errors({ oauthErrorRules: [{ channel, rules: [] }] }).oauthErrorRules).toBe(
        'invalid_channel'
      );
    }
    expect(
      errors({ oauthErrorRules: [{ channel: 'codex', rules: [] }] }).oauthErrorRules
    ).toBeUndefined();
  });

  test('stored values the backend tolerates only block when they are edited', () => {
    const patch = { port: '70000', logsMaxTotalSizeMb: '-1' };
    expect(errors(patch, new Set(['debug']))).toMatchObject({
      port: undefined,
      logsMaxTotalSizeMb: undefined,
    });
    expect(errors(patch, new Set(['port']))).toMatchObject({
      port: 'port_range',
      logsMaxTotalSizeMb: undefined,
    });
  });

  test('stored protocols stay selectable, known or not', () => {
    const t = ((key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key) as never;
    const values = buildProtocolOptions(t, [
      { id: '1', name: 'm', protocol: 'future' as never },
    ]).map((option) => option.value);
    expect(values).toContain('interactions');
    expect(values.filter((value) => (value as string) === 'future')).toHaveLength(1);
  });
});

describe('config editor helpers', () => {
  test('search moves forward from a selected match and wraps at both ends', () => {
    const matches = [2, 8, 20];
    expect(findMatchIndex(matches, { from: 8, empty: true }, 'next')).toBe(1);
    expect(findMatchIndex(matches, { from: 8, empty: false }, 'next')).toBe(2);
    expect(findMatchIndex(matches, { from: 20, empty: false }, 'next')).toBe(0);
    expect(findMatchIndex(matches, { from: 8, empty: false }, 'prev')).toBe(0);
    expect(findMatchIndex(matches, { from: 2, empty: false }, 'prev')).toBe(2);
  });

  test('a jump opens every closed group around the field', () => {
    const outer = { open: false, parentElement: null };
    const inner = { open: false, parentElement: { closest: () => outer } };
    const control = {};
    const field = {
      querySelector: (selector: string) => (selector === 'details' ? null : control),
      closest: () => inner,
    };
    expect(revealField(field as never)).toBe(control as never);
    expect([outer.open, inner.open]).toEqual([true, true]);
  });

  test('the diff splits every YAML line break', () => {
    const diff = computeUnifiedDiff('a: 1\r\nb: 2\rc: 3\n', 'a: 1\nb: 4\nc: 3\n');
    expect([diff.additions, diff.deletions]).toEqual([1, 1]);
    expect(diff.hunks[0].lines.map((line) => line.text)).not.toContainEqual(
      expect.stringMatching(/[\r\n]/)
    );
  });
});

/* ---------- routing ---------- */

const credential = (name: string, extra: Partial<AuthFileItem> = {}): AuthFileItem => ({
  name,
  type: 'codex',
  ...extra,
});
const RAW = {
  routing: { strategy: 'round-robin' },
  'api-keys': {
    codex: [{ name: 'main', priority: 20, keys: [{ 'api-key': 'fixture-key' }] }],
  },
};
const NO_MODELS = { channels: {}, credentials: {} };
const stateOf = (board: RoutingBoard, key: string) =>
  resolveRoute(board, draftFromBoard(board), NO_MODELS, null, 0)
    .tiers.flatMap((tier) => tier.members)
    .find((member) => member.key === key)?.state;
const ladder = (board: RoutingBoard, disabled?: boolean) => {
  const draft = draftFromBoard(board);
  return renderToStaticMarkup(
    createElement(TierLadder, {
      members: new Map(board.members.map((member) => [member.key, member])),
      draft,
      preview: resolveRoute(board, draft, NO_MODELS, null, 0),
      priorities: {},
      model: null,
      nowMs: 0,
      theme: 'light',
      entryControl: null,
      disabled,
      onMove: () => {},
      onStep: () => {},
      onEditWeights: () => {},
    })
  );
};

describe('reading the routing board', () => {
  test('an unavailable credential without running cooldowns is blocked, not serving', () => {
    const snapshot = { observedAt: null, receivedAtMs: 0, records: [] };
    const board = buildRoutingBoard({}, [
      credential('revoked.json', { unavailable: true, cooldownSnapshot: snapshot as never }),
      credential('fine.json', { cooldownSnapshot: snapshot as never }),
    ]);
    expect(stateOf(board, 'cred:revoked.json')).toBe('blocked');
    expect(stateOf(board, 'cred:fine.json')).toBe('serving');
  });

  test('strategy names are read as strictly as the backend reads them', () => {
    expect(normalizeRoutingStrategy(' Fill-First ')).toBe('fill-first');
    expect(normalizeRoutingStrategy('fill_first')).toBe('round-robin');
    expect(normalizeRoutingStrategy('weighted round robin')).toBe('round-robin');
  });

  test('accounts of one file stay apart and are not written to the wrong one', () => {
    const board = buildRoutingBoard({}, [
      credential('team.json', { authIndex: 'a1' }),
      credential('team.json', { authIndex: 'b2' }),
      credential('solo.json', { authIndex: 'c3' }),
      credential('solo.json', { authIndex: 'd4', runtimeOnly: true }),
    ]);
    expect(board.members.map(({ key, locked }) => [key, locked])).toEqual([
      ['cred:team.json#a1', true],
      ['cred:team.json#b2', true],
      ['cred:solo.json#c3', false],
      ['cred:solo.json#d4', true],
    ]);
    expect(neededCredentialModels(board)).toEqual(['team.json', 'solo.json']);
  });

  test('a model cooldown is found for a prefixed credential whose prefix is not reported', () => {
    const [member] = buildRoutingBoard({}, [
      credential('team.json', {
        cooldownSnapshot: {
          observedAt: null,
          receivedAtMs: 0,
          records: [{ scope: 'model', modelKey: 'gpt-x', remainingSeconds: 60 }],
        } as never,
      }),
    ]).members;
    expect(activeCooldownSeconds(member, 'teamA/gpt-x', 0)).toBe(60);
    expect(activeCooldownSeconds(member, 'gpt-x', 0)).toBe(60);
    expect(activeCooldownSeconds(member, 'teamA/other', 0)).toBe(0);
  });

  test('keys that differ only by prefix, proxy or account can be saved', () => {
    const raw = {
      'api-keys': {
        codex: [
          {
            name: 'same',
            keys: [
              { 'api-key': 'k', prefix: 'a' },
              { 'api-key': 'k', prefix: 'b' },
              { 'api-key': 'k', 'proxy-url': 'http://proxy.example' },
              { 'api-key': 'k', 'account-id': 'acc' },
            ],
          },
        ],
      },
    };
    const board = buildRoutingBoard(raw, []);
    expect(board.members.map((member) => member.locked)).toEqual([false, false, false, false]);
    const draft = draftFromBoard(board);
    draft.weights['key:codex:0:1'] = [7];
    const patch = buildRoutingConfigPatch(raw, board, buildRoutingPlan(board, draft));
    const written = (patch?.['api-keys'] as typeof raw)['codex' as never] as unknown as [
      { keys: { weight?: number }[] },
    ];
    expect(written[0].keys.map((key) => key.weight)).toEqual([undefined, 7, undefined, undefined]);
  });

  test('truly identical keys are locked instead of failing on every save', () => {
    const board = buildRoutingBoard(
      { 'api-keys': { codex: [{ name: 's', keys: [{ 'api-key': 'k' }, { 'api-key': 'k' }] }] } },
      []
    );
    expect(board.members.map((member) => member.locked)).toEqual([true, true]);
    expect(ladder(board)).not.toContain('draggable="true"');
  });
});

describe('saving the routing board', () => {
  const FILES = [credential('one.json'), credential('two.json')];
  const arrangement = (): { board: RoutingBoard; draft: RoutingDraft } => {
    const board = buildRoutingBoard(RAW, FILES);
    const draft = draftFromBoard(board);
    draft.tiers = moveMember(draft.tiers, 'cred:one.json', { kind: 'gap', index: 0 });
    draft.weights['cred:two.json'] = [5];
    draft.settings = { ...draft.settings, requestRetry: 4 };
    return { board, draft };
  };

  for (const status of [409, 412]) {
    test(`HTTP ${status} on the configuration is reported as a conflict`, async () => {
      const client = apiClient.captureConnection();
      restores.push(
        spyOn(apiClient, 'captureConnection').mockReturnValue(client),
        spyOn(authFilesApi, 'patchFields').mockResolvedValue({}),
        spyOn(client, 'getRaw').mockResolvedValue({ data: RAW, headers: { etag: '"1"' } } as never),
        spyOn(client, 'patch').mockRejectedValue(httpError(status))
      );
      const { board, draft } = arrangement();
      const result = await routingApi.applyPlan(board, buildRoutingPlan(board, draft));
      expect(result.failed?.error).toBeInstanceOf(RoutingConflictError);
      expect(result.applied).toEqual(['cred:one.json', 'cred:two.json']);
    });
  }

  test('a connection change between two credentials keeps what was already written', async () => {
    let revision = 1;
    restores.push(
      spyOn(apiClient, 'getConnectionRevision').mockImplementation(() => revision),
      spyOn(authFilesApi, 'patchFields').mockImplementation(async () => {
        revision += 1;
        return {};
      })
    );
    const { board, draft } = arrangement();
    const result = await routingApi.applyPlan(board, buildRoutingPlan(board, draft));
    expect(result).toMatchObject({
      applied: ['cred:one.json'],
      failed: { key: 'cred:two.json' },
      notAttempted: ['settings'],
    });
  });

  test('after a partial save only the unwritten changes remain', () => {
    const { board, draft } = arrangement();
    const plan = buildRoutingPlan(board, draft);
    const partly = boardWithWrites(board, plan, ['cred:one.json']);
    expect(buildRoutingPlan(partly, draft)).toMatchObject({
      priorities: {},
      weights: { 'cred:two.json': { 0: 5 } },
      settings: { requestRetry: 4 },
    });
    const all = boardWithWrites(board, plan, ['cred:one.json', 'cred:two.json', 'settings']);
    expect(buildRoutingPlan(all, draft).changes).toEqual([]);
  });

  test('unsaved changes move onto the reloaded board next to changes made elsewhere', () => {
    const { board, draft } = arrangement();
    const reloaded = buildRoutingBoard({ ...RAW, routing: { strategy: 'fill-first' } }, [
      credential('one.json'),
      credential('two.json', { priority: 7 }),
      credential('new.json'),
    ]);
    const rebased = rebaseDraft(board, draft, reloaded);
    const plan = buildRoutingPlan(reloaded, rebased);
    expect(rebased.settings).toMatchObject({ strategy: 'fill-first', requestRetry: 4 });
    expect(Object.keys(plan.priorities)).toEqual(['cred:one.json']);
    expect(plan.priorities['cred:one.json']).toBeGreaterThan(20);
    expect(plan.weights).toEqual({ 'cred:two.json': { 0: 5 } });
  });

  test('a change is dropped when its position now holds another key', () => {
    const board = buildRoutingBoard(RAW, []);
    const draft = draftFromBoard(board);
    draft.weights['key:codex:0:0'] = [9];
    const reloaded = buildRoutingBoard(
      { 'api-keys': { codex: [{ name: 'main', keys: [{ 'api-key': 'other-fixture' }] }] } },
      []
    );
    const plan = buildRoutingPlan(reloaded, rebaseDraft(board, draft, reloaded));
    expect(plan.weights).toEqual({});
  });
});

describe('routing controls', () => {
  test('counts are whole numbers in range or nothing at all', () => {
    expect(['0', ' 12 ', '5000'].map((text) => parseCount(text))).toEqual([0, 12, 5000]);
    for (const text of ['', '-1', '1.5', '1e3', 'abc', '99999999999999999999']) {
      expect(parseCount(text)).toBeNull();
    }
    expect(parseCount(String(ROUTING_WEIGHT_MAX), ROUTING_WEIGHT_MAX)).toBe(ROUTING_WEIGHT_MAX);
    expect(parseCount(String(ROUTING_WEIGHT_MAX + 1), ROUTING_WEIGHT_MAX)).toBeNull();
  });

  test('nothing can be moved while saving or disconnected', () => {
    const board = buildRoutingBoard(RAW, [credential('one.json')]);
    expect(ladder(board)).toContain('draggable="true"');
    const frozen = ladder(board, true);
    expect(frozen).not.toContain('draggable="true"');
    const handles = frozen.match(/<button[^>]*aria-label="(?!More)[^"]*"[^>]*>/g) ?? [];
    expect(handles.filter((tag) => tag.includes('disabled=""'))).toHaveLength(2);
  });

  test('a stored count above the old limit is shown unchanged', () => {
    const html = renderToStaticMarkup(
      createElement(PolicyPanel, {
        settings: {
          strategy: 'round-robin',
          sessionAffinity: false,
          requestRetry: 250,
          maxRetryCredentials: 5000,
        },
        onChange: () => {},
      })
    );
    expect(html).toContain('value="250"');
    expect(html).toContain('value="5000"');
    expect(html).not.toContain('max=');
  });
});

/* ---------- colours ---------- */

type Rgb = number[];
const themes = readFileSync('src/styles/themes.scss', 'utf8');
const themeTokens = (selector: string): Record<string, string> => {
  const start = themes.indexOf(`\n${selector} {`);
  const block = themes.slice(start, themes.indexOf('\n}', start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]])
  );
};
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const mix = (a: Rgb, share: number, b: Rgb): Rgb => a.map((v, i) => v * share + b[i] * (1 - share));
const luminance = (color: Rgb) => {
  const [r, g, b] = color.map((v) =>
    v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

describe('readable colours in every theme', () => {
  const diffStyles = readFileSync('src/features/config/components/DiffModal.module.scss', 'utf8');
  const percent = (pattern: RegExp) => Number(diffStyles.match(pattern)?.[1]) / 100;
  const hunkShare = percent(/\n {2}color: color-mix\(in srgb, \$diff-hunk-color (\d+)%/);
  const hunkColor = rgb(diffStyles.match(/\$diff-hunk-color: (#\w{6})/)![1]);
  const root = themeTokens(':root');

  for (const [name, own] of [
    ['light', {}],
    ['white', themeTokens("[data-theme='white']")],
    ['dark', themeTokens("[data-theme='dark']")],
  ] as const) {
    const token = (key: string) => rgb({ ...root, ...own }[key]);

    test(`the active tier number (${name})`, () => {
      const page = readFileSync('src/features/routing/RoutingPage.module.scss', 'utf8');
      const active = page.slice(page.indexOf('.tierActive {'));
      const rule = active.slice(active.indexOf('.tierIndex {'), active.indexOf('}\n'));
      const [, text] = rule.match(/\n\s+color: var\(--([\w-]+)\)/)!;
      const [, fill] = rule.match(/background: var\(--([\w-]+)\)/)!;
      expect(contrast(token(text), token(fill))).toBeGreaterThanOrEqual(4.5);
    });

    test(`the configuration diff (${name})`, () => {
      const page = token('bg-primary');
      for (const key of ['viz-success', 'viz-failure']) {
        const color = token(key);
        expect(contrast(color, mix(color, 0.08, page))).toBeGreaterThanOrEqual(4.5);
        const lineNumber = mix(color, 0.6, token('text-tertiary'));
        expect(contrast(lineNumber, mix(color, 0.12, page))).toBeGreaterThanOrEqual(4.5);
      }
      const hunkText = mix(hunkColor, hunkShare, token('text-secondary'));
      expect(contrast(hunkText, mix(hunkColor, 0.08, page))).toBeGreaterThanOrEqual(4.5);
    });
  }
});
