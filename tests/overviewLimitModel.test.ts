import { describe, expect, test } from 'bun:test';
import {
  forecastWindow,
  freeResets,
  decisiveStatuses,
  limitStatuses,
  limitWindows,
  overallVerdict,
  paceBudget,
  scarcestStatus,
  type LimitWindow,
} from '@/features/overview/limitModel';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';

const NOW = Date.UTC(2026, 11, 22, 12);

const week = (
  remaining: number,
  resetInDays: number,
  label: string | null = null
): LimitWindow => ({
  id: label ?? 'seven-day',
  label,
  remaining,
  resetAtMs: NOW + resetInDays * DAY_MS,
  periodHours: 168,
});

describe('forecastWindow', () => {
  test('steady use that fits reports what is left at the reset', () => {
    // 3.5 of 7 days gone, 30 % used -> 60 % at the reset.
    expect(forecastWindow(week(70, 3.5), NOW)).toEqual({ kind: 'lasts', leftover: 40 });
  });

  test('fast use reports when the limit runs out', () => {
    // 80 % used in 3.5 days -> the last 20 % take 0.875 days.
    const forecast = forecastWindow(week(20, 3.5), NOW);
    expect(forecast.kind).toBe('runsOut');
    if (forecast.kind === 'runsOut') expect(forecast.atMs).toBeCloseTo(NOW + 0.875 * DAY_MS, -1);
  });

  test('unused limits last, spent ones are empty', () => {
    expect(forecastWindow(week(100, 3.5), NOW)).toEqual({ kind: 'lasts', leftover: 100 });
    expect(forecastWindow(week(0, 3.5), NOW)).toEqual({ kind: 'empty' });
  });

  test('makes no claim for a fresh window, a passed reset or a missing reset', () => {
    expect(forecastWindow(week(95, 6.9), NOW).kind).toBe('unknown');
    expect(forecastWindow(week(0, -0.1), NOW).kind).toBe('unknown');
    expect(forecastWindow({ ...week(50, 1), resetAtMs: null }, NOW).kind).toBe('unknown');
  });
});

describe('paceBudget', () => {
  test('compares what may go per day with what went so far', () => {
    // 80 % in 3.5 days so far, 20 % left for the other 3.5 days.
    const budget = paceBudget(week(20, 3.5), NOW);
    expect(budget?.unit).toBe('day');
    expect(budget?.allowed).toBeCloseTo(20 / 3.5);
    expect(budget?.actual).toBeCloseTo(80 / 3.5);
  });

  test('counts in hours on the last day', () => {
    const budget = paceBudget(week(12, 0.5), NOW);
    expect(budget?.unit).toBe('hour');
    expect(budget?.allowed).toBeCloseTo(1);
  });

  test('says nothing without a reset or at its very start', () => {
    expect(paceBudget({ ...week(50, 1), resetAtMs: null }, NOW)).toBeNull();
    expect(paceBudget(week(100, 7), NOW)).toBeNull();
  });
});

describe('limitWindows', () => {
  const claude = (status: string) => ({
    status,
    windows: [
      { id: 'seven-day-opus', label: 'Opus', usedPercent: 90, resetAtMs: 1, periodHours: 168 },
      { id: 'seven-day', label: 'Weekly', usedPercent: 40, resetAtMs: 1, periodHours: 168 },
      { id: 'five-hour', label: '5h', usedPercent: 10, resetAtMs: 1, periodHours: 5 },
      { id: 'seven-day-sonnet', label: 'Sonnet', usedPercent: null },
    ],
  });

  test('puts shared windows first and skips ones without a number', () => {
    const windows = limitWindows('claude', claude('success') as never);
    expect(windows.map(({ id, label, remaining }) => [id, label, remaining])).toEqual([
      ['five-hour', null, 90],
      ['seven-day', null, 60],
      ['seven-day-opus', 'Opus', 10],
    ]);
  });

  test('keeps the numbers Claude retains after a failed reload', () => {
    expect(limitWindows('claude', claude('error') as never)).toHaveLength(3);
  });

  test('reads other providers through the timeline lanes', () => {
    const resetAtMs = NOW + HOUR_MS;
    const quota = {
      status: 'success',
      rows: [{ label: 'x', used: 25, limit: 100, resetAtMs, periodHours: 5 }],
    };
    expect(limitWindows('kimi', quota as never)).toEqual([
      { id: 'kimi', label: null, remaining: 75, resetAtMs, periodHours: 5 },
    ]);
  });
});

describe('verdict', () => {
  const verdictOf = (...windows: LimitWindow[]) =>
    overallVerdict(decisiveStatuses(limitStatuses(windows, NOW)));

  test('an empty limit wins over one that runs out, which wins over good ones', () => {
    expect(verdictOf()).toEqual({ kind: 'none' });
    expect(verdictOf(week(70, 3.5)).kind).toBe('good');
    expect(verdictOf(week(70, 3.5), week(20, 3.5)).kind).toBe('runsOut');
    expect(verdictOf(week(20, 3.5), week(0, 3.5)).kind).toBe('empty');
  });

  test('a single spent model neither alarms nor takes over the ring', () => {
    const statuses = decisiveStatuses(limitStatuses([week(70, 3.5), week(0, 3.5, 'Opus')], NOW));
    expect(overallVerdict(statuses).kind).toBe('good');
    expect(scarcestStatus(statuses)?.window.remaining).toBe(70);
  });
});

describe('providers without shared or timed windows', () => {
  test('separate pools decide when there is no shared window', () => {
    const statuses = limitStatuses([week(0, 3.5, 'Pool A'), week(70, 3.5, 'Pool B')], NOW);
    expect(decisiveStatuses(statuses)).toHaveLength(2);
    expect(overallVerdict(decisiveStatuses(statuses)).kind).toBe('empty');
  });

  test('no trend yet is not reported as good', () => {
    expect(overallVerdict(limitStatuses([week(95, 6.9)], NOW)).kind).toBe('unknown');
  });

  test('reads Copilot and Google AI Ultra', () => {
    const copilot = { status: 'success', data: { percentRemaining: 42 } };
    expect(limitWindows('copilot', copilot as never)[0].remaining).toBe(42);
    expect(limitWindows('copilot', { status: 'loading' })).toEqual([]);
    const ultra = {
      status: 'success',
      groups: [{ buckets: [{ id: 'monthly', remainingFraction: 0.25, resetAtMs: NOW }] }],
    };
    expect(limitWindows('google-ultra', ultra as never)[0]).toMatchObject({
      remaining: 25,
      resetAtMs: NOW,
    });
  });
});

test('freeResets counts open offers and names the first expiry', () => {
  const at = (days: number) => new Date(NOW + days * DAY_MS).toISOString();
  expect(
    freeResets(
      [
        { count: 1, expiresAt: at(9) },
        { count: 2, expiresAt: at(3) },
        { count: 4, expiresAt: at(-1) },
        { count: 0, expiresAt: at(1) },
        { count: 1, expiresAt: null },
      ],
      NOW
    )
  ).toEqual({ count: 4, nextExpiryMs: NOW + 3 * DAY_MS });
  expect(freeResets([{ count: 1, expiresAt: at(-1) }], NOW)).toBeNull();
});
