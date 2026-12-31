import { expect, test } from 'bun:test';
import { formatChange, formatDollars } from '@/features/usage/format';
import { priceOf, valueOf } from '@/features/usage/prices';
import {
  bucketModels,
  busiestAuthIndex,
  cacheHitRate,
  changeDrivers,
  compareRange,
  drawnParts,
  familyOf,
  modelName,
  modelShares,
  rangeStart,
  rankBy,
  rowsOfRange,
  splitTail,
  sumRows,
  tokensPerSecond,
  usageBuckets,
  weekHours,
} from '@/features/usage/usageModel';
import { knownWindows, limitCurve } from '@/features/overview/limitModel';
import { normalizeUsageHistory, type UsageRow } from '@/services/api/usageHistory';
import de from '@/i18n/locales/usage.de.json';
import en from '@/i18n/locales/usage.en.json';

const HOUR = 3_600_000;
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(22, 10, 30);

const row = (hourMs: number, values: Partial<UsageRow> = {}): UsageRow => ({
  ...normalizeUsageHistory({ rows: [{ m: 'claude-opus-5-6', a: 'x', n: 1, i: 100 }] }).rows[0],
  hourMs,
  ...values,
});

test('the value prices every token kind once', () => {
  const million = 1e6;
  const value = valueOf(
    row(NOW, {
      input: million,
      cacheRead: million,
      cacheWrite: 2 * million,
      cacheWriteLong: million,
      output: million,
    })
  );
  // 4 fresh + 0.2 read + 5 short write + 8 long write + 20 output
  expect(value?.cost).toBeCloseTo(37.2);
  // Without a cache: 4 million input + output
  expect(value?.saved).toBeCloseTo(36 - 37.2);
});

test('a long prompt pays the higher price for the whole request', () => {
  const tokens = { input: 1e6, cacheRead: 1e6, cacheWrite: 1e6, output: 1e6 };
  const cost = (model: string, promptOver: number) =>
    valueOf(row(NOW, { ...tokens, model, promptOver }))?.cost;
  expect(cost('claude-haiku-5-5', 0)).toBeCloseTo(0.735);
  expect(cost('claude-haiku-5-5', 100_000)).toBeCloseTo(3.675);
  expect(cost('claude-haiku-5-5', 200_000)).toBeCloseTo(3.675);
  expect(cost('gpt-6-luna', 200_000)).toBeCloseTo(0.735);
  expect(cost('gpt-6-luna', 272_000)).toBeCloseTo(0.2 + 0.02 + 0.25 + 0.75);
  expect(cost('gpt-6.3-astra', 0)).toBeCloseTo(8 + 0.4 + 10 + 40);
  expect(cost('gpt-6.3-astra', 272_000)).toBeCloseTo(16 + 0.8 + 20 + 60);
  expect(cost('MiniMax-M3', 272_000)).toBeCloseTo(1.86);
  expect(cost('MiniMax-M3', 512_000)).toBeCloseTo(3.72);
  expect(cost('claude-opus-5-6', 512_000)).toBeCloseTo(29.2);
  expect(normalizeUsageHistory({ rows: [{ m: 'x', l: 100_000 }] }).rows[0].promptOver).toBe(
    100_000
  );
});

test('unknown models have no price and stay out of the value', () => {
  expect(priceOf('some-new-model')).toBeNull();
  expect(priceOf('MiniMax-M3.1-Flash')?.input).toBe(0.15);
  expect(priceOf('claude-opus-5-20260101')?.input).toBe(5);
  expect(priceOf('gemini-3.5-flash-lite')?.input).toBe(0.3);
  expect(priceOf('zai-glm-5-3-flash')?.input).toBe(0.15);
  expect(priceOf('glm-5.3:free')?.input).toBe(0);
  expect(priceOf('nemotron-3-ultra-550b-a55b')?.input).toBe(0.6);
  expect(priceOf('nemotron-3-ultra-550b-a55b:free')?.input).toBe(0);
  expect(priceOf('MiniMax')?.input).toBe(0.3);
  expect(priceOf('antigravity-model-1537')).toEqual(priceOf('gemini-4-neon'));
  expect(priceOf('antigravity-model-15370')).toBeNull();
  expect(priceOf('deepseek-v4.1-flash-1017:tee')).toEqual(priceOf('deepseek-v4-1-flash-1017'));
  expect(priceOf('gpt-5.4-mini')?.input).toBe(0.75);
  expect(priceOf('gpt-5.3-codex')?.output).toBe(14);
  expect(priceOf('MiniMax-M2.7')?.cacheWrite).toBe(0.375);
  expect(priceOf('gemini-3-flash-preview')?.output).toBe(3);
  expect(priceOf('deepseek-v4-flash-0731')?.output).toBe(0.6);
  expect(priceOf('codex-auto-review')).toBeNull();
  expect(priceOf('claude-fable-5')?.cacheRead).toBe(1);
  expect(priceOf('claude-fable-5-2')?.cacheRead).toBe(0.2);
  expect(priceOf('claude-opus-4-20250514')?.input).toBe(15);
  expect(priceOf('claude-opus-4-8')?.input).toBe(5);
  const totals = sumRows([row(NOW), row(NOW, { model: 'some-new-model', input: 7 })]);
  expect(totals.unpriced).toBe(7);
  expect(totals.tokens).toBe(107);
  expect(totals.cost).toBeCloseTo(0.0004);
});

test('imported Gemini aliases share the right rate, family and chart entry', () => {
  const rows = [
    row(at(22, 8), { model: 'antigravity-model-1559', input: 1e6 }),
    row(at(22, 8), { model: 'gemini-helium', input: 1e6 }),
    row(at(22, 8), { model: 'gemini-carbon', input: 1e6, cacheRead: 1e6, output: 1e6 }),
  ];
  const hour = usageBuckets(rows, 'today', NOW)[8];
  expect(hour.totals.unpriced).toBe(0);
  expect(hour.byFamily.gemini?.cost).toBeCloseTo(27.2);
  expect(bucketModels(hour, 'cost')).toEqual([
    { family: 'gemini', name: 'gemini-4-carbon', value: 24.2 },
    { family: 'gemini', name: 'gemini-helium', value: 3 },
  ]);
  expect(priceOf('antigravity-model-15590')).toBeNull();
  expect(priceOf('gemini-carbon-test')).toBeNull();
});

test('a bundled search and a model without a list price stay distinct', () => {
  const rows = [
    row(at(22, 8), { model: 'copilot-search-a' }),
    row(at(22, 8), { model: 'codex-auto-review' }),
    row(at(22, 8), { model: 'gpt-6.3-astra', input: 1e6 }),
  ];
  const hour = usageBuckets(rows, 'today', NOW)[8];
  expect(priceOf('copilot-search-a')?.input).toBe(0);
  expect(priceOf('copilot-search-b')).toBeNull();
  expect(hour.totals.unpriced).toBe(100);
  expect(bucketModels(hour, 'cost')).toEqual([
    { family: 'gpt', name: 'gpt-6.3-astra', value: 8 },
    { family: 'gpt', name: 'Codex Auto Review', value: null },
  ]);
  expect(bucketModels(hour, 'requests').map(({ value }) => value)).toEqual([1, 1, 1]);
});

test('a day is compared with the one before up to the last full hour', () => {
  const rows = [
    row(at(21, 9), { input: 50 }),
    row(at(21, 10), { input: 999 }),
    row(at(22, 9), { input: 100 }),
    row(at(22, 10), { input: 999 }),
  ];
  const comparison = compareRange(rows, 'today', NOW, at(1, 0));
  expect(comparison?.current.tokens).toBe(100);
  expect(comparison?.previous.tokens).toBe(50);
  expect(compareRange(rows, 'today', NOW, at(21, 9))).toBeNull();
  expect(compareRange(rows, 'today', at(22, 0, 20), at(1, 0))).toBeNull();
});

test('ranges start at midnight and include today', () => {
  expect(rangeStart('today', NOW)).toBe(at(22, 0));
  expect(rangeStart('week', NOW)).toBe(at(16, 0));
  expect(rangeStart('week', NOW, 1)).toBe(at(9, 0));
  expect(rangeStart('month', NOW)).toBe(new Date(2026, 10, 23).getTime());
  expect(rangeStart('year', NOW)).toBe(new Date(2026, 0, 1).getTime());
});

test('buckets keep empty spans and add up to the range', () => {
  const rows = [row(at(16, 0)), row(at(22, 10), { model: 'claude-haiku-5-5' }), row(at(15, 23))];
  const week = usageBuckets(rows, 'week', NOW);
  expect(week).toHaveLength(7);
  expect(week.map(({ totals }) => totals.requests)).toEqual([1, 0, 0, 0, 0, 0, 1]);
  expect(week[6].byFamily.haiku?.requests).toBe(1);
  expect(usageBuckets(rows, 'today', NOW)).toHaveLength(24);
  expect(usageBuckets(rows, 'month', NOW)).toHaveLength(30);
  expect(usageBuckets(rows, 'year', NOW)).toHaveLength(12);
  expect(rowsOfRange(rows, 'week', NOW)).toHaveLength(2);
});

test('a chart readout separates models in one family and adds up their accounts', () => {
  const astra = { model: 'gpt-6.3-astra', input: 1e6 };
  const rows = [
    row(at(22, 8), { model: 'gpt-6.1-terra' }),
    row(at(22, 9), astra),
    row(at(22, 9), { ...astra, authIndex: 'y' }),
    row(at(22, 9), { model: 'gpt-6-luna', input: 3e6 }),
  ];
  const hour = usageBuckets(rows, 'today', NOW)[9];
  expect(bucketModels(hour, 'cost')).toEqual([
    { family: 'gpt', name: 'gpt-6.3-astra', value: 16 },
    { family: 'gpt', name: 'gpt-6-luna', value: 0.3 },
  ]);
  expect(hour.byFamily.gpt?.cost).toBeCloseTo(16.3);
  expect(bucketModels(hour, 'tokens').map((item) => item.value)).toEqual([3e6, 2e6]);
  expect(bucketModels(hour, 'requests').map((item) => item.value)).toEqual([2, 1]);
});

test('rankings, rates and the weekly rhythm', () => {
  const rows = [
    row(at(22, 9), { cacheRead: 300, streamedTokens: 90, streamedMs: 1500 }),
    row(at(22, 9), { model: 'gpt-6-luna', authIndex: 'y', input: 5 }),
  ];
  expect(rankBy(rows, ({ model }) => model, 'tokens').map(({ name }) => name)).toEqual([
    'claude-opus-5-6',
    'gpt-6-luna',
  ]);
  expect(busiestAuthIndex(rows)).toBe('x');
  expect(busiestAuthIndex([])).toBeNull();
  expect(cacheHitRate(sumRows([rows[0]]))).toBe(75);
  expect(cacheHitRate(sumRows([]))).toBeNull();
  expect(tokensPerSecond(sumRows(rows))).toBe(60);
  // 22 December 2026 is a Tuesday.
  expect(weekHours(rows, 'requests')[1][9]).toBe(2);
  expect(familyOf('MiniMax-M4')).toBe('minimax');
  expect(familyOf('gemini-4-neon')).toBe('gemini');
  expect(familyOf('mistral-5-0-flash')).toBe('mistral');
  expect(familyOf('zai-glm-5-3')).toBe('other');
});

test('a column drops slivers but never disappears', () => {
  expect(
    drawnParts(
      [
        ['opus', 900],
        ['gpt', 2],
        ['gemini', 98],
      ],
      1000
    )
  ).toEqual([
    ['opus', 900],
    ['gemini', 98],
  ]);
  expect(
    drawnParts(
      [
        ['opus', 5],
        ['gpt', 2],
      ],
      1000
    )
  ).toEqual([['opus', 5]]);
  expect(drawnParts([], 1000)).toEqual([]);
});

test('a long table sums up its tail without losing anything', () => {
  const rows = ['a', 'b', 'c', 'd'].map((model, index) => row(NOW, { model, input: 10 - index }));
  const ranked = rankBy(rows, ({ model }) => model, 'tokens');
  const { top, rest } = splitTail(ranked, 2);
  expect(top.map(({ name }) => name)).toEqual(['a', 'b']);
  expect(rest?.count).toBe(2);
  expect(rest?.totals.tokens).toBe(8 + 7);
  expect(rest?.totals.requests).toBe(2);
  expect(splitTail(ranked, 3)).toEqual({ top: ranked, rest: null });
});

test('a malformed history is empty instead of fatal', () => {
  expect(normalizeUsageHistory(null)).toEqual({ rows: [], limits: [], sinceMs: null });
  const { rows } = normalizeUsageHistory({ rows: [null, { h: 3600, n: 'x', i: -4 }] });
  expect(rows).toHaveLength(1);
  expect([rows[0].hourMs, rows[0].requests, rows[0].input]).toEqual([HOUR, 0, 0]);
});

test('the limit curve covers only the running window', () => {
  const resetAtMs = NOW + 24 * HOUR;
  const status = {
    window: { id: 'weekly', label: null, remaining: 40, resetAtMs, periodHours: 168 },
    forecast: { kind: 'runsOut' as const, atMs: NOW + 5 * HOUR },
  };
  const reading = (atMs: number, reset = resetAtMs, periodHours = 168) => ({
    atMs,
    authIndex: 'x',
    periodHours,
    usedPercent: 30,
    resetAtMs: reset,
  });
  const curve = limitCurve(
    status,
    [
      reading(NOW - 200 * HOUR),
      reading(NOW - 3 * HOUR, resetAtMs - 168 * HOUR),
      reading(NOW - 2 * HOUR, resetAtMs, 5),
      reading(NOW - HOUR, resetAtMs + 1000),
    ],
    NOW
  );
  expect(curve?.points).toEqual([
    { atMs: NOW - HOUR, remaining: 70 },
    { atMs: NOW, remaining: 40 },
  ]);
  expect(curve?.projection).toEqual({ atMs: NOW + 5 * HOUR, remaining: 0 });
  expect(limitCurve(status, [], NOW)).toBeNull();
});

test('recorded readings stand in for a failed limit query', () => {
  const reading = (atMs: number, periodHours: number, usedPercent: number, resetAtMs: number) => ({
    atMs,
    authIndex: 'x',
    periodHours,
    usedPercent,
    resetAtMs,
  });
  const readings = [
    reading(NOW - 2 * HOUR, 168, 40, NOW + 50 * HOUR),
    reading(NOW - HOUR, 168, 45, NOW + 50 * HOUR),
    reading(NOW - 9 * HOUR, 5, 80, NOW - 4 * HOUR),
  ];
  const windows = knownWindows('claude', { status: 'error' }, readings, NOW);
  expect(windows.map(({ periodHours, remaining }) => [periodHours, remaining])).toEqual([
    [168, 55],
  ]);
  const quota = {
    status: 'success' as const,
    windows: [{ id: 'seven-day', label: '', usedPercent: 10, resetAtMs: null, periodHours: 168 }],
  };
  expect(knownWindows('claude', quota, readings, NOW)[0].remaining).toBe(90);
});

test('changes carry a sign and usage texts exist in both languages', () => {
  expect(formatDollars(0.0012, 'en')).toBe('$0.0012');
  expect([0, 0.4, 572.4].map((value) => formatDollars(value, 'en'))).toEqual([
    '$0.00',
    '$0.40',
    '$572',
  ]);
  expect(formatChange(12.4, 'de')).toBe('+12 %');
  expect(formatChange(-8, 'de')).toBe('−8 %');
  expect(formatChange(0.2, 'de')).toBe('0 %');
  expect(Object.keys(de).sort()).toEqual(Object.keys(en).sort());
});

test('Claude models get a readable name, others keep their id', () => {
  expect(modelName('claude-opus-5-6')).toBe('Opus 5.6');
  expect(modelName('claude-sonnet-5')).toBe('Sonnet 5');
  expect(modelName('claude-opus-5-20260101')).toBe('Opus 5');
  expect(modelName('claude-haiku-5-5-20261001')).toBe('Haiku 5.5');
  expect(modelName('gpt-6-luna')).toBe('gpt-6-luna');
});

test('shares count one account since the window began and drop the crumbs', () => {
  const rows = [
    row(at(21, 9), { input: 750 }),
    row(at(21, 10), { model: 'claude-sonnet-5-6', input: 500 }),
    row(at(21, 11), { model: 'claude-haiku-5-5', input: 100 }),
    row(at(20, 9), { input: 1e6 }),
    row(at(21, 9), { authIndex: 'y', input: 1e6 }),
  ];
  // 750 x 4 dollars against 500 x 2 dollars.
  const shares = modelShares(rows, 'x', at(21, 0));
  expect(shares.map(({ name }) => name)).toEqual(['Opus 5.6', 'Sonnet 5.6']);
  expect(shares.map(({ percent }) => Math.round(percent))).toEqual([75, 25]);
  expect(modelShares([], 'x', 0)).toEqual([]);
});

test('names the models behind a change against the time before', () => {
  const million = 1e6;
  const rows = [
    row(at(14, 9), { input: 5 * million }),
    row(at(14, 9), { model: 'claude-sonnet-5-6', input: million }),
    row(at(20, 9), { input: million }),
    row(at(20, 9), { model: 'claude-sonnet-5-6', input: 4 * million }),
  ];
  expect(changeDrivers(rows, 'week', NOW, at(1, 0))).toEqual({
    up: { model: 'Sonnet 5.6', value: 6 },
    down: { model: 'Opus 5.6', value: 16 },
  });
  expect(changeDrivers(rows.slice(0, 1), 'week', NOW, at(1, 0))?.up).toBeNull();
  expect(changeDrivers(rows, 'week', NOW, at(20, 0))).toBeNull();
});

test('days after a clock change at midnight start at midnight again', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Santiago';
  try {
    const midnight = (day: number) => new Date(2026, 8, day).getTime();
    const buckets = usageBuckets([row(midnight(7))], 'week', new Date(2026, 8, 8, 12).getTime());
    expect(buckets.find(({ startMs }) => startMs === midnight(7))?.totals.requests).toBe(1);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
