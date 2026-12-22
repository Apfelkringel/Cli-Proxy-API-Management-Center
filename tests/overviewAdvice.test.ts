import { describe, expect, test } from 'bun:test';
import {
  claudeResetOffers,
  codexResetOffers,
  modelSwitch,
  resetAdvice,
  type ResetOffer,
} from '@/features/overview/advice';
import { limitStatuses, type LimitWindow } from '@/features/overview/limitModel';
import type { AnthropicResetGrant } from '@/services/api/claudeResetGrants';
import { normalizeUsageHistory } from '@/services/api/usageHistory';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';

const NOW = Date.UTC(2026, 11, 22, 12);

const statuses = (remaining: number, resetInDays: number, fiveHourLeft = 80) => {
  const windows: LimitWindow[] = [
    {
      id: 'five-hour',
      label: null,
      remaining: fiveHourLeft,
      resetAtMs: NOW + 2 * HOUR_MS,
      periodHours: 5,
    },
    {
      id: 'seven-day',
      label: null,
      remaining,
      resetAtMs: NOW + resetInDays * DAY_MS,
      periodHours: 168,
    },
  ];
  return limitStatuses(windows, NOW);
};

const offer = (expiresInDays: number | null, extra: Partial<ResetOffer> = {}): ResetOffer => ({
  count: 1,
  expiresAt: expiresInDays === null ? null : new Date(NOW + expiresInDays * DAY_MS).toISOString(),
  forAccount: true,
  onlyWhenEmpty: false,
  ...extra,
});

describe('resetAdvice', () => {
  test('an empty limit is refilled now, the reset that lapses first', () => {
    expect(resetAdvice(statuses(0, 5), [offer(20), offer(3)], NOW)).toEqual({
      kind: 'now',
      atMs: NOW,
      expiresAtMs: NOW + 3 * DAY_MS,
    });
  });

  test('a limit that runs out before the reset lapses is refilled once it is empty', () => {
    // 80 % used in 3.5 days, so the last 20 % take 0.875 days.
    const advice = resetAdvice(statuses(20, 3.5), [offer(2)], NOW);
    expect(advice?.kind).toBe('whenEmpty');
    expect(advice?.atMs).toBeCloseTo(NOW + 0.875 * DAY_MS, -1);
  });

  test('a reset that lapses before the limit is empty is used just before', () => {
    expect(resetAdvice(statuses(70, 3.5), [offer(1)], NOW)?.kind).toBe('beforeExpiry');
    expect(resetAdvice(statuses(20, 3.5), [offer(0.5)], NOW)?.kind).toBe('beforeExpiry');
  });

  test('a reset that needs an empty limit is not advised before', () => {
    expect(resetAdvice(statuses(70, 3.5), [offer(1, { onlyWhenEmpty: true })], NOW)).toBeNull();
  });

  test('keeps the reset when the limit returns within a day or lasts anyway', () => {
    expect(resetAdvice(statuses(0, 0.5), [offer(20)], NOW)).toBeNull();
    expect(resetAdvice(statuses(70, 3.5), [offer(20)], NOW)).toBeNull();
    expect(resetAdvice(statuses(70, 3.5), [offer(null)], NOW)).toBeNull();
  });

  test('never spends a reset on the five-hour limit', () => {
    expect(resetAdvice(statuses(70, 3.5, 0), [offer(20)], NOW)).toBeNull();
    expect(resetAdvice(statuses(70, 3.5).slice(0, 1), [offer(1)], NOW)).toBeNull();
  });

  test('ignores used, lapsed and single-model resets', () => {
    const useless = [offer(3, { count: 0 }), offer(-1), offer(3, { forAccount: false })];
    expect(resetAdvice(statuses(0, 5), useless, NOW)).toBeNull();
    expect(resetAdvice(statuses(0, 5), [], NOW)).toBeNull();
  });
});

describe('reset offers', () => {
  const grant = (extra: Partial<AnthropicResetGrant>): AnthropicResetGrant => ({
    id: 'grant',
    label: '',
    resetsTotal: 1,
    resetsLeft: 1,
    startsAt: null,
    endsAt: null,
    clears: ['five_hour', 'seven_day'],
    paused: false,
    usableNow: true,
    useRequiresLimit: false,
    percentUsed: {},
    ...extra,
  });

  test('only a running Claude grant for the weekly limit counts for the account', () => {
    const accountWide = (extra: Partial<AnthropicResetGrant>) =>
      claudeResetOffers([grant(extra)])[0].forAccount;
    expect(accountWide({})).toBe(true);
    expect(accountWide({ paused: true })).toBe(false);
    expect(accountWide({ givesBackWeekly: true })).toBe(false);
    expect(accountWide({ clears: ['five_hour'] })).toBe(false);
  });

  test('a spent Codex credit is no offer', () => {
    const credit = { id: 'a', grantedAt: '', expiresAt: '2026-12-26T04:26:00Z' };
    expect(
      codexResetOffers([
        { ...credit, status: 'available' },
        { ...credit, status: 'redeemed' },
      ]).map(({ count }) => count)
    ).toEqual([1, 0]);
  });
});

describe('model switch', () => {
  const usage = (model: string, atMs = NOW - DAY_MS) =>
    normalizeUsageHistory({ rows: [{ h: atMs / 1000, m: model, n: 1, i: 1e6, o: 1e6 }] }).rows;
  const weekly = (remaining: number, resetInDays: number) => {
    const all = statuses(remaining, resetInDays);
    return all[all.length - 1];
  };

  test('says how much work has to move so that the limit lasts', () => {
    // 60 % used in 3.5 of 7 days: a cut by a third is needed, Sonnet halves the cost.
    expect(modelSwitch(weekly(40, 3.5), usage('claude-opus-5-6'), NOW)).toEqual({
      kind: 'lasts',
      percent: 67,
    });
  });

  test('says how far it stretches when even all of it is not enough', () => {
    // 80 % used in 3.5 days leaves 0.875 days, twice that with Sonnet.
    const advice = modelSwitch(weekly(20, 3.5), usage('claude-opus-5-6'), NOW);
    expect(advice?.kind).toBe('longer');
    expect(advice?.kind === 'longer' && (advice.atMs - NOW) / DAY_MS).toBeCloseTo(1.75);
  });

  test('leaves out models without a known price', () => {
    const rows = [...usage('claude-opus-5-6'), ...usage('claude-opus-4-1-20250805')];
    expect(modelSwitch(weekly(40, 3.5), rows, NOW)).toEqual({ kind: 'lasts', percent: 67 });
  });

  test('stays silent without Opus, without need and for older usage', () => {
    expect(modelSwitch(weekly(40, 3.5), usage('claude-sonnet-5-6'), NOW)).toBeNull();
    expect(modelSwitch(weekly(70, 3.5), usage('claude-opus-5-6'), NOW)).toBeNull();
    const older = usage('claude-opus-5-6', NOW - 5 * DAY_MS);
    expect(modelSwitch(weekly(40, 3.5), older, NOW)).toBeNull();
  });
});
