/**
 * Pure limit maths for the overview: one shape for every provider's windows,
 * and a forecast of whether a window lasts until its reset. React-free.
 */

import { HOUR_MS } from '@/utils/time/durations';
import { buildTimelineLanes } from '@/features/quota/quotaTimelineModel';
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
}

/** Below this share of a window, a pace is a guess rather than a trend. */
const MIN_ELAPSED_SHARE = 0.05;

const ACCOUNT_WINDOW_IDS = new Set(['five-hour', 'seven-day', 'weekly', 'monthly']);

const clamp = (value: number) => Math.min(100, Math.max(0, value));

interface RawWindow {
  id: string;
  label: string;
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

  if (type === 'claude' || type === 'codex') {
    // Claude keeps its last windows while reloading or after a failed reload.
    const windows = (quota as { windows?: RawWindow[] }).windows ?? [];
    return windows
      .filter((window) => typeof window.usedPercent === 'number')
      .map((window) => ({
        id: window.id,
        label: ACCOUNT_WINDOW_IDS.has(window.id) ? null : window.label,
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

export const limitStatuses = (windows: LimitWindow[], now: number): LimitStatus[] =>
  windows.map((window) => ({ window, forecast: forecastWindow(window, now) }));

/** The window the ring shows: the scarcest one that applies to the whole account. */
export function headlineStatus(statuses: LimitStatus[]): LimitStatus | null {
  const shared = statuses.filter((status) => status.window.label === null);
  const pool = shared.length > 0 ? shared : statuses;
  return pool.reduce<LimitStatus | null>(
    (best, status) =>
      best === null || status.window.remaining < best.window.remaining ? status : best,
    null
  );
}

export type Verdict =
  | { kind: 'none' }
  | { kind: 'good' }
  | { kind: 'runsOut'; status: LimitStatus; atMs: number }
  | { kind: 'empty'; status: LimitStatus };

/** One sentence for all accounts: an empty limit beats the earliest one to run out. */
export function overallVerdict(statuses: LimitStatus[]): Verdict {
  if (statuses.length === 0) return { kind: 'none' };
  // A single model running dry does not stop the account.
  const shared = statuses.filter((status) => status.window.label === null);

  const empty = shared
    .filter((status) => status.forecast.kind === 'empty')
    .sort((a, b) => (b.window.resetAtMs ?? 0) - (a.window.resetAtMs ?? 0))[0];
  if (empty) return { kind: 'empty', status: empty };

  let first: { status: LimitStatus; atMs: number } | null = null;
  for (const status of shared) {
    if (status.forecast.kind !== 'runsOut') continue;
    if (first === null || status.forecast.atMs < first.atMs) {
      first = { status, atMs: status.forecast.atMs };
    }
  }
  return first ? { kind: 'runsOut', ...first } : { kind: 'good' };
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
