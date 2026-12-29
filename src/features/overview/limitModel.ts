/**
 * Pure limit maths for the overview: one shape for every provider's windows,
 * and a forecast of whether a window lasts until its reset. React-free.
 */

import { DAY_MS, HOUR_MS } from '@/utils/time/durations';
import { buildTimelineLanes } from '@/features/quota/quotaTimelineModel';
import type { CopilotQuotaState, GoogleUltraQuotaState } from '@/types';
import type { LimitReading } from '@/services/api/usageHistory';
import type { QuotaCardState } from '@/features/quota/providers';
import type { QuotaProviderType } from '@/features/quota/providers/types';

export interface LimitWindow {
  id: string;
  /** Provider wording; null when the period length says enough. */
  label: string | null;
  /** 0..100 */
  remaining: number;
  resetAtMs: number | null;
  periodHours: number | null;
}

export type Forecast =
  | { kind: 'unknown' }
  | { kind: 'empty' }
  /** Lasts until the reset, with this much left over at the current pace. */
  | { kind: 'lasts'; leftover: number }
  | { kind: 'runsOut'; atMs: number };

export interface LimitStatus {
  window: LimitWindow;
  forecast: Forecast;
  /** True when the reported reset instant has already passed, so remaining % is stale. */
  expired?: boolean;
}

/** Below this share of a window, a pace is a guess rather than a trend. */
const MIN_ELAPSED_SHARE = 0.05;

const ACCOUNT_WINDOW_IDS = new Set(['five-hour', 'seven-day', 'weekly', 'monthly']);

const clamp = (value: number) => Math.min(100, Math.max(0, value));

interface RawWindow {
  id: string;
  label?: string;
  usedPercent: number | null;
  resetAtMs?: number | null;
  periodHours?: number | null;
}

/** Windows of one account, shortest period first; model-specific ones follow the shared ones. */
export function limitWindows(
  type: QuotaProviderType,
  quota: QuotaCardState | undefined
): LimitWindow[] {
  if (!quota) return [];

  if (type === 'claude' || type === 'codex' || type === 'minimax') {
    // Claude keeps its last windows while reloading or after a failed reload.
    const windows = (quota as { windows?: RawWindow[] }).windows ?? [];
    return windows
      .filter((window) => typeof window.usedPercent === 'number')
      .map((window) => ({
        id: window.id,
        label: ACCOUNT_WINDOW_IDS.has(window.id) ? null : (window.label ?? null),
        remaining: clamp(100 - (window.usedPercent as number)),
        resetAtMs: window.resetAtMs ?? null,
        periodHours: window.periodHours ?? null,
      }))
      .sort(
        (a, b) =>
          Number(a.label !== null) - Number(b.label !== null) ||
          (a.periodHours ?? Infinity) - (b.periodHours ?? Infinity)
      );
  }

  // Neither has a lane in the timeline: one states no reset, the other no period.
  if (type === 'copilot') {
    const percent = (quota as CopilotQuotaState).data?.percentRemaining;
    if (percent === undefined) return [];
    return [
      { id: type, label: null, remaining: clamp(percent), resetAtMs: null, periodHours: null },
    ];
  }
  if (type === 'google-ultra') {
    return ((quota as GoogleUltraQuotaState).groups ?? [])
      .flatMap((group) => group.buckets)
      .flatMap((bucket) =>
        typeof bucket.remainingFraction === 'number'
          ? [
              {
                id: bucket.id,
                label: null,
                remaining: clamp(bucket.remainingFraction * 100),
                resetAtMs: bucket.resetAtMs ?? null,
                periodHours: bucket.periodHours ?? (bucket.id === 'monthly' ? 30 * 24 : null),
              },
            ]
          : []
      );
  }

  return buildTimelineLanes({ name: type, displayName: '', provider: type, quota }).flatMap(
    (lane) =>
      lane.remaining === null
        ? []
        : [
            {
              id: lane.name,
              label: lane.groupName ?? null,
              remaining: lane.remaining,
              resetAtMs: lane.anchorMs,
              periodHours: lane.periodHours,
            },
          ]
  );
}

/**
 * The windows an account shows. When its limit query fails, the last numbers
 * that came along with a response stand in for it.
 */
export function knownWindows(
  type: QuotaProviderType,
  quota: QuotaCardState | undefined,
  readings: LimitReading[],
  now: number
): LimitWindow[] {
  const windows = limitWindows(type, quota);
  if (windows.length > 0) return windows;

  const latest = new Map<number, LimitReading>();
  for (const reading of readings) {
    const known = latest.get(reading.periodHours);
    if (reading.resetAtMs > now && (!known || reading.atMs > known.atMs)) {
      latest.set(reading.periodHours, reading);
    }
  }
  return [...latest.values()]
    .sort((a, b) => a.periodHours - b.periodHours)
    .map(({ periodHours, usedPercent, resetAtMs }) => ({
      id: `reading-${periodHours}`,
      label: null,
      remaining: 100 - usedPercent,
      resetAtMs,
      periodHours,
    }));
}

/** Share of the window that has already passed, 0..1; null when it cannot be told. */
export function elapsedShare(window: LimitWindow, now: number): number | null {
  if (window.resetAtMs === null || !window.periodHours || window.resetAtMs <= now) return null;
  return Math.max(0, 1 - (window.resetAtMs - now) / (window.periodHours * HOUR_MS));
}

export function forecastWindow(window: LimitWindow, now: number): Forecast {
  // Numbers from before the reset say nothing about the window that runs now.
  if (window.resetAtMs !== null && window.resetAtMs <= now) return { kind: 'unknown' };
  if (window.remaining <= 0) return { kind: 'empty' };

  const elapsed = elapsedShare(window, now);
  if (elapsed === null || elapsed < MIN_ELAPSED_SHARE) return { kind: 'unknown' };

  const used = 100 - window.remaining;
  const usedAtReset = used / elapsed;
  if (usedAtReset <= 100) return { kind: 'lasts', leftover: Math.round(100 - usedAtReset) };

  const elapsedMs = elapsed * (window.periodHours as number) * HOUR_MS;
  return { kind: 'runsOut', atMs: now + (window.remaining / used) * elapsedMs };
}

export interface PaceBudget {
  unit: 'day' | 'hour';
  /** Percent of the limit that may go per unit so that it lasts until the reset. */
  allowed: number;
  /** Percent that went per unit so far. */
  actual: number;
}

/** Per day, or per hour once less than a day is left. */
export function paceBudget(window: LimitWindow, now: number): PaceBudget | null {
  const elapsed = elapsedShare(window, now);
  if (!elapsed) return null;
  const leftMs = (window.resetAtMs as number) - now;
  const elapsedMs = elapsed * (window.periodHours as number) * HOUR_MS;
  const unit = leftMs >= DAY_MS ? 'day' : 'hour';
  const unitMs = unit === 'day' ? DAY_MS : HOUR_MS;
  return {
    unit,
    allowed: (window.remaining / leftMs) * unitMs,
    actual: ((100 - window.remaining) / elapsedMs) * unitMs,
  };
}

/** True when the window's reset instant has passed and its remaining figure is stale. */
export const isWindowExpired = (window: LimitWindow, now: number): boolean =>
  window.resetAtMs !== null && window.resetAtMs <= now;

export const limitStatuses = (windows: LimitWindow[], now: number): LimitStatus[] =>
  windows.map((window) => ({
    window,
    forecast: forecastWindow(window, now),
    ...(isWindowExpired(window, now) ? { expired: true } : {}),
  }));

/**
 * The windows that decide whether an account still works: the shared ones, or all
 * of them for providers that only have separate pools. One model of a shared
 * account running dry does not stop the account.
 */
export function decisiveStatuses(statuses: LimitStatus[]): LimitStatus[] {
  const shared = statuses.filter((status) => status.window.label === null);
  return shared.length > 0 ? shared : statuses;
}

export const scarcestStatus = (statuses: LimitStatus[], now?: number): LimitStatus | null =>
  statuses
    .filter(
      (status) =>
        !status.expired && (now === undefined || !isWindowExpired(status.window, now))
    )
    .reduce<LimitStatus | null>(
      (best, status) =>
        best === null || status.window.remaining < best.window.remaining ? status : best,
      null
    );

export type Verdict =
  | { kind: 'none' }
  /** Numbers exist, but no window is old enough for a trend. */
  | { kind: 'unknown' }
  | { kind: 'good' }
  | { kind: 'runsOut'; status: LimitStatus; atMs: number }
  | { kind: 'empty'; status: LimitStatus };

/** One sentence for all decisive windows: an empty limit beats the earliest one to run out. */
export function overallVerdict(statuses: LimitStatus[]): Verdict {
  if (statuses.length === 0) return { kind: 'none' };

  const empty = statuses
    .filter((status) => status.forecast.kind === 'empty')
    .sort((a, b) => (b.window.resetAtMs ?? 0) - (a.window.resetAtMs ?? 0))[0];
  if (empty) return { kind: 'empty', status: empty };

  let first: { status: LimitStatus; atMs: number } | null = null;
  for (const status of statuses) {
    if (status.forecast.kind !== 'runsOut') continue;
    if (first === null || status.forecast.atMs < first.atMs) {
      first = { status, atMs: status.forecast.atMs };
    }
  }
  if (first) return { kind: 'runsOut', ...first };
  return { kind: statuses.some(({ forecast }) => forecast.kind === 'lasts') ? 'good' : 'unknown' };
}

export interface FreeResets {
  count: number;
  /** When the first of them lapses; null if none has an end date. */
  nextExpiryMs: number | null;
}

export function freeResets(
  offers: { count: number; expiresAt: string | null }[],
  now: number
): FreeResets | null {
  const open = offers
    .map(({ count, expiresAt }) => ({ count, expiresAtMs: Date.parse(expiresAt ?? '') }))
    .filter(({ count, expiresAtMs }) => count > 0 && !(expiresAtMs <= now));
  if (open.length === 0) return null;
  const expiries = open.map(({ expiresAtMs }) => expiresAtMs).filter(Number.isFinite);
  return {
    count: open.reduce((sum, { count }) => sum + count, 0),
    nextExpiryMs: expiries.length > 0 ? Math.min(...expiries) : null,
  };
}

export interface LimitCurveData {
  startMs: number;
  endMs: number;
  points: { atMs: number; remaining: number }[];
  /** Where the current pace leads; null without a trend. */
  projection: { atMs: number; remaining: number } | null;
}

/** Resets are reported to the second, and sometimes a little apart. */
const SAME_RESET_MS = HOUR_MS;

/** The recorded course of the running window, up to the number shown now. */
export function limitCurve(
  { window, forecast }: LimitStatus,
  readings: LimitReading[],
  now: number
): LimitCurveData | null {
  const { resetAtMs, periodHours, remaining } = window;
  if (resetAtMs === null || !periodHours || resetAtMs <= now) return null;

  const startMs = resetAtMs - periodHours * HOUR_MS;
  const points = readings
    .filter(
      (reading) =>
        reading.periodHours === periodHours &&
        reading.atMs >= startMs &&
        reading.atMs < now &&
        Math.abs(reading.resetAtMs - resetAtMs) < SAME_RESET_MS
    )
    .map(({ atMs, usedPercent }) => ({ atMs, remaining: 100 - usedPercent }));
  if (points.length === 0) return null;

  return {
    startMs,
    endMs: resetAtMs,
    points: [...points, { atMs: now, remaining }],
    projection:
      forecast.kind === 'runsOut'
        ? { atMs: forecast.atMs, remaining: 0 }
        : forecast.kind === 'lasts'
          ? { atMs: resetAtMs, remaining: forecast.leftover }
          : null,
  };
}
