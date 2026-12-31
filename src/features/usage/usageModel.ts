/** Sums, comparisons and chart data from hourly usage rows. React-free. */

import type { UsageRow } from '@/services/api/usageHistory';
import { HOUR_MS } from '@/utils/time/durations';
import { usageModelId, valueOf } from './prices';

export const USAGE_RANGES = ['today', 'week', 'month', 'year'] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

export const USAGE_METRICS = ['cost', 'tokens', 'requests'] as const;
export type UsageMetric = (typeof USAGE_METRICS)[number];

/** Chart series in stacking order; each keeps its colour whatever else is shown. */
export const FAMILIES = [
  'opus',
  'sonnet',
  'gpt',
  'haiku',
  'fable',
  'minimax',
  'gemini',
  'mistral',
  'other',
] as const;
export type Family = (typeof FAMILIES)[number];

const FAMILY_PATTERNS: [Family, RegExp][] = [
  ['opus', /^claude-.*opus/i],
  ['sonnet', /^claude-.*sonnet/i],
  ['haiku', /^claude-.*haiku/i],
  ['fable', /^claude-.*fable/i],
  ['gpt', /^(gpt-|codex-auto-review$)/i],
  ['minimax', /^minimax/i],
  ['gemini', /^(gemini|orchestrator-neon)/i],
  ['mistral', /^(mistral|ministral|devstral|codestral|magistral)/i],
];

export const familyOf = (model: string): Family =>
  FAMILY_PATTERNS.find(([, pattern]) => pattern.test(model))?.[0] ?? 'other';

export interface Totals {
  requests: number;
  failed: number;
  tokens: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  cost: number;
  saved: number;
  /** Tokens of models without a known price; they are missing in cost. */
  unpriced: number;
  firstTokenMs: number;
  firstTokenCount: number;
  streamedTokens: number;
  streamedMs: number;
}

const emptyTotals = (): Totals => ({
  requests: 0,
  failed: 0,
  tokens: 0,
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  cost: 0,
  saved: 0,
  unpriced: 0,
  firstTokenMs: 0,
  firstTokenCount: 0,
  streamedTokens: 0,
  streamedMs: 0,
});

function addRow(totals: Totals, row: UsageRow, value = valueOf(row)) {
  const tokens = row.input + row.cacheRead + row.cacheWrite + row.output;
  totals.requests += row.requests;
  totals.failed += row.failed;
  totals.tokens += tokens;
  totals.input += row.input;
  totals.cacheRead += row.cacheRead;
  totals.cacheWrite += row.cacheWrite;
  totals.output += row.output;
  totals.firstTokenMs += row.firstTokenMs;
  totals.firstTokenCount += row.firstTokenCount;
  totals.streamedTokens += row.streamedTokens;
  totals.streamedMs += row.streamedMs;
  if (value) {
    totals.cost += value.cost;
    totals.saved += value.saved;
  } else {
    totals.unpriced += tokens;
  }
}

export function sumRows(rows: UsageRow[]): Totals {
  const totals = emptyTotals();
  rows.forEach((row) => addRow(totals, row));
  return totals;
}

/** Share of the prompt that came from the cache, 0..100. */
export function cacheHitRate({ input, cacheRead, cacheWrite }: Totals): number | null {
  const prompt = input + cacheRead + cacheWrite;
  return prompt > 0 ? (cacheRead / prompt) * 100 : null;
}

/** Output tokens per second once the answer has started. */
export const tokensPerSecond = ({ streamedTokens, streamedMs }: Totals): number | null =>
  streamedMs > 0 ? (streamedTokens / streamedMs) * 1000 : null;

export const firstTokenSeconds = ({ firstTokenMs, firstTokenCount }: Totals): number | null =>
  firstTokenCount > 0 ? firstTokenMs / firstTokenCount / 1000 : null;

/** Start of the range that contains now, moved back by whole ranges. */
export function rangeStart(range: UsageRange, now: number, back = 0): number {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (range === 'year') {
    start.setDate(1);
    start.setMonth(start.getMonth() - 11 - 12 * back);
  } else {
    const days = { today: 1, week: 7, month: 30 }[range];
    start.setDate(start.getDate() - (days - 1) - days * back);
  }
  return start.getTime();
}

const between = (rows: UsageRow[], fromMs: number, toMs: number) =>
  rows.filter((row) => row.hourMs >= fromMs && row.hourMs < toMs);

/** Moves an instant back by one range at the same clock time, also across a clock change. */
function onePeriodEarlier(range: UsageRange, ms: number): number {
  const date = new Date(ms);
  if (range === 'year') date.setFullYear(date.getFullYear() - 1);
  else date.setDate(date.getDate() - { today: 1, week: 7, month: 30 }[range]);
  return date.getTime();
}

export interface Comparison {
  current: Totals;
  previous: Totals;
}

/**
 * This range and the one before it, both up to the last full hour, so a
 * day that has just begun is not held against a whole one. Null when the
 * recording does not cover the earlier range.
 */
function comparedRows(rows: UsageRow[], range: UsageRange, now: number, sinceMs: number | null) {
  const from = rangeStart(range, now);
  const to = Math.floor(now / HOUR_MS) * HOUR_MS;
  const previousFrom = rangeStart(range, now, 1);
  if (sinceMs === null || sinceMs > previousFrom || to <= from) return null;
  return {
    current: between(rows, from, to),
    previous: between(rows, previousFrom, onePeriodEarlier(range, to)),
  };
}

export function compareRange(
  rows: UsageRow[],
  range: UsageRange,
  now: number,
  sinceMs: number | null
): Comparison | null {
  const compared = comparedRows(rows, range, now, sinceMs);
  return compared && { current: sumRows(compared.current), previous: sumRows(compared.previous) };
}

/** Relative change in percent; null when there is nothing to compare with. */
export const changePercent = (current: number, previous: number): number | null =>
  previous > 0 ? (current / previous - 1) * 100 : null;

export interface UsageBucket {
  startMs: number;
  totals: Totals;
  byFamily: Partial<Record<Family, Totals>>;
  byModel: Map<string, Totals>;
}

function group(groups: Map<string, Totals>, name: string) {
  let totals = groups.get(name);
  if (!totals) {
    totals = emptyTotals();
    groups.set(name, totals);
  }
  return totals;
}

const nextBucket = (range: UsageRange, startMs: number): number => {
  if (range === 'today') return startMs + HOUR_MS;
  const date = new Date(startMs);
  if (range === 'year') date.setMonth(date.getMonth() + 1);
  else date.setDate(date.getDate() + 1);
  // Where clocks skip midnight, the day starts at 1:00, but the next one starts at 0:00 again.
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

/** Hours of today, days of a week or month, months of a year; empty ones included. */
export function usageBuckets(rows: UsageRow[], range: UsageRange, now: number): UsageBucket[] {
  const buckets: UsageBucket[] = [];
  const end = range === 'today' ? nextBucket('week', rangeStart('today', now)) : now + 1;
  for (let at = rangeStart(range, now); at < end; at = nextBucket(range, at)) {
    buckets.push({ startMs: at, totals: emptyTotals(), byFamily: {}, byModel: new Map() });
  }
  let index = 0;
  for (const row of [...rows].sort((a, b) => a.hourMs - b.hourMs)) {
    if (row.hourMs < buckets[0].startMs || row.hourMs >= end) continue;
    while (index + 1 < buckets.length && buckets[index + 1].startMs <= row.hourMs) index += 1;
    const { totals, byFamily, byModel } = buckets[index];
    const model = usageModelId(row.model);
    const value = valueOf(row);
    addRow(totals, row, value);
    addRow((byFamily[familyOf(model)] ??= emptyTotals()), row, value);
    addRow(group(byModel, model), row, value);
  }
  return buckets;
}

/** Parts below this share of the axis are thinner than the gap between two parts. */
const MIN_PART_SHARE = 0.01;

/**
 * The parts worth drawing in a column. Gaps around slivers would eat up a short
 * column, so it drops them, but always keeps its biggest part.
 */
export function drawnParts<T>(parts: [T, number][], max: number): [T, number][] {
  const biggest = Math.max(...parts.map(([, value]) => value));
  return parts.filter(([, value]) => value === biggest || value >= max * MIN_PART_SHARE);
}

export interface Ranked {
  name: string;
  totals: Totals;
}

export function rankBy(
  rows: UsageRow[],
  nameOf: (row: UsageRow) => string,
  metric: UsageMetric
): Ranked[] {
  const groups = new Map<string, Totals>();
  for (const row of rows) {
    addRow(group(groups, nameOf(row)), row);
  }
  return Array.from(groups, ([name, totals]) => ({ name, totals })).sort(
    (a, b) => b.totals[metric] - a.totals[metric] || b.totals.tokens - a.totals.tokens
  );
}

/** The first entries as they are, and the sum of the others; null when none are left. */
export function splitTail(items: Ranked[], size: number) {
  // A single leftover takes no more room as itself than as a sum.
  if (items.length <= size + 1) return { top: items, rest: null };
  const totals = emptyTotals();
  const tail = items.slice(size);
  for (const item of tail) {
    for (const key of Object.keys(totals) as (keyof Totals)[]) totals[key] += item.totals[key];
  }
  return { top: items.slice(0, size), rest: { count: tail.length, totals } };
}

/** [weekday from Monday][hour], in local time. */
export function weekHours(rows: UsageRow[], metric: UsageMetric): number[][] {
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, emptyTotals));
  for (const row of rows) {
    const date = new Date(row.hourMs);
    addRow(cells[(date.getDay() + 6) % 7][date.getHours()], row);
  }
  return cells.map((hours) => hours.map((totals) => totals[metric]));
}

export const rowsOfRange = (rows: UsageRow[], range: UsageRange, now: number) =>
  between(rows, rangeStart(range, now), now + 1);

/** The credential that carried the most tokens; null without any usage. */
export function busiestAuthIndex(rows: UsageRow[]): string | null {
  return rankBy(rows, (row) => row.authIndex, 'tokens').find(({ name }) => name)?.name ?? null;
}

const PROGRAMS: [RegExp, string][] = [
  [/^claude-cli/i, 'Claude Code'],
  [/^codex|^openai-codex/i, 'Codex'],
  [/^opencode/i, 'OpenCode'],
  [/^curl/i, 'curl'],
  [/^mozilla/i, 'Browser'],
];

/** Readable name of a program, or null when it did not say. */
export const programName = (client: string): string | null =>
  client ? (PROGRAMS.find(([pattern]) => pattern.test(client))?.[1] ?? client) : null;

/** "Opus 5.6" for claude-opus-5-6; preserves non-date variants so rows stay distinct. */
export function modelName(id: string): string {
  const model = usageModelId(id);
  if (model === 'codex-auto-review') return 'Codex Auto Review';
  if (model === 'copilot-search-a') return 'Copilot Agent A';
  const match = /^claude-([a-z]+)-(\d+)(?:[-.](\d{1,2})(?!\d))?(?:-\d{8})?(.*)$/.exec(model);
  if (!match) return model;
  const [, family, major, minor, rest] = match;
  const base = `${family[0].toUpperCase()}${family.slice(1)} ${minor ? `${major}.${minor}` : major}`;
  const variant = rest.replace(/^[-:_\s]+/, '').trim();
  return variant ? `${base} (${variant})` : base;
}

/**
 * Build unambiguous display labels for a set of model IDs.
 * When two distinct IDs collapse to the same short name (e.g. a base alias and a dated snapshot),
 * disambiguate colliding entries with their date tag or full model ID.
 */
export function disambiguateModelNames(modelIds: readonly string[]): Map<string, string> {
  const uniqueIds = [...new Set(modelIds)];
  const baseNames = new Map<string, string>();
  const counts = new Map<string, number>();

  for (const id of uniqueIds) {
    const label = modelName(id);
    baseNames.set(id, label);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  const resolved = new Map<string, string>();
  const usedLabels = new Set<string>();

  for (const id of uniqueIds) {
    const base = baseNames.get(id)!;
    if ((counts.get(base) ?? 0) <= 1) {
      resolved.set(id, base);
      usedLabels.add(base);
      continue;
    }
    const dateTag = /-(\d{8})(?:$|[-:])/.exec(id)?.[1];
    const candidate = dateTag ? `${base} (${dateTag})` : base;
    if (!usedLabels.has(candidate) && candidate !== base) {
      resolved.set(id, candidate);
      usedLabels.add(candidate);
    } else if (!usedLabels.has(base) && !dateTag) {
      resolved.set(id, base);
      usedLabels.add(base);
    } else {
      resolved.set(id, id);
      usedLabels.add(id);
    }
  }

  return resolved;
}

export function bucketModels({ byModel }: UsageBucket, metric: UsageMetric) {
  const labels = disambiguateModelNames([...byModel.keys()]);
  return Array.from(byModel, ([model, totals]) => ({
    family: familyOf(model),
    name: labels.get(model) ?? model,
    value: metric === 'cost' && totals.unpriced > 0 ? null : totals[metric],
  }))
    .filter(({ value }) => value !== 0)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
}

export interface ChangeDrivers {
  /** The model whose value grew or shrank most; the change in dollars. */
  up: { model: string; value: number } | null;
  down: { model: string; value: number } | null;
}

/** Smaller changes than this share of the earlier value explain nothing. */
const MIN_DRIVER_SHARE = 0.05;

/** Which models made this range differ from the one before it. */
export function changeDrivers(
  rows: UsageRow[],
  range: UsageRange,
  now: number,
  sinceMs: number | null
): ChangeDrivers | null {
  const compared = comparedRows(rows, range, now, sinceMs);
  if (!compared) return null;

  const changes = new Map<string, number>();
  const add = (part: UsageRow[], sign: 1 | -1) =>
    rankBy(part, (row) => modelName(row.model), 'cost').forEach(({ name, totals }) =>
      changes.set(name, (changes.get(name) ?? 0) + sign * totals.cost)
    );
  add(compared.current, 1);
  add(compared.previous, -1);

  const relevant = sumRows(compared.previous).cost * MIN_DRIVER_SHARE;
  const sorted = [...changes].sort((a, b) => b[1] - a[1]);
  const driver = (change: [string, number] | undefined, sign: 1 | -1) =>
    change && change[1] * sign > relevant ? { model: change[0], value: change[1] * sign } : null;
  return { up: driver(sorted[0], 1), down: driver(sorted[sorted.length - 1], -1) };
}

export interface ModelShare {
  name: string;
  /** Percent of the value, which weighs tokens much like the limits do. */
  percent: number;
}

const MIN_SHARE_PERCENT = 5;

/** The models that used most of an account since fromMs, biggest first. */
export function modelShares(rows: UsageRow[], authIndex: string | null, fromMs: number) {
  const own = rows.filter((row) => row.authIndex === authIndex && row.hourMs >= fromMs);
  const total = sumRows(own).cost;
  if (total <= 0) return [];
  return rankBy(own, (row) => modelName(row.model), 'cost')
    .map(({ name, totals }): ModelShare => ({ name, percent: (totals.cost / total) * 100 }))
    .filter(({ percent }) => percent >= MIN_SHARE_PERCENT)
    .slice(0, 3);
}
