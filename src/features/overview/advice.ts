/** What helps when a limit will not last. React-free. */

import type { AnthropicResetGrant } from '@/services/api/claudeResetGrants';
import type { CodexRateLimitResetCredit } from '@/types/quota';
import { valueOf } from '@/features/usage/prices';
import { familyOf } from '@/features/usage/usageModel';
import type { UsageRow } from '@/services/api/usageHistory';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';
import type { LimitStatus } from './limitModel';

export interface ResetOffer {
  count: number;
  expiresAt: string | null;
  /** Earliest time the reset grant itself becomes active. */
  startsAt?: string | null;
  /** Account-wide cooldown until which no reset can be redeemed. */
  cooldownUntil?: string | null;
  /** Refills the shared limit of the account, not only one model. */
  forAccount: boolean;
  /** Only accepted once the limit is used up. */
  onlyWhenEmpty: boolean;
}

export interface ClaudeResetOfferOptions {
  eligible?: boolean;
  cooldownUntil?: string | null;
}

export const claudeResetOffers = (
  grants: AnthropicResetGrant[],
  options?: ClaudeResetOfferOptions
): ResetOffer[] => {
  if (options?.eligible === false) return [];
  const cooldownUntil = options?.cooldownUntil ?? null;
  return grants.map((grant) => ({
    count: grant.resetsLeft,
    expiresAt: grant.endsAt,
    startsAt: grant.startsAt,
    cooldownUntil,
    forAccount: !grant.paused && !grant.givesBackWeekly && grant.clears.includes('seven_day'),
    onlyWhenEmpty: grant.useRequiresLimit,
  }));
};

export const codexResetOffers = (credits: CodexRateLimitResetCredit[]): ResetOffer[] =>
  credits.map((credit) => ({
    count: credit.status === 'available' ? 1 : 0,
    expiresAt: credit.expiresAt,
    forAccount: true,
    onlyWhenEmpty: false,
  }));

export interface ResetAdvice {
  kind: 'now' | 'whenEmpty' | 'beforeExpiry';
  /** The moment to redeem; for beforeExpiry the latest one. */
  atMs: number;
  expiresAtMs: number | null;
}

/** A reset that comes this close before the regular one is better kept. */
const MIN_GAIN_MS = DAY_MS;

/** Null when there is nothing to redeem or waiting is the better choice. */
export function resetAdvice(
  statuses: LimitStatus[],
  offers: ResetOffer[],
  now: number
): ResetAdvice | null {
  // Spending a reset on a limit that returns within hours would waste it.
  const long = statuses.filter(({ window }) => (window.periodHours ?? 0) > 24);
  const status = long[long.length - 1];
  const resetAtMs = status?.window.resetAtMs;
  if (!status || !resetAtMs) return null;

  const parseMs = (value?: string | null): number => {
    if (!value) return -Infinity;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : -Infinity;
  };

  const candidates = offers
    .filter(({ count, forAccount }) => count > 0 && forAccount)
    .map(({ expiresAt, startsAt, cooldownUntil, onlyWhenEmpty }) => {
      const expiresAtMs = expiresAt === null ? null : Date.parse(expiresAt);
      const availableAtMs = Math.max(parseMs(startsAt), parseMs(cooldownUntil));
      return { expiresAtMs, availableAtMs, onlyWhenEmpty };
    })
    .filter(
      ({ expiresAtMs, availableAtMs }) =>
        (expiresAtMs === null || (Number.isFinite(expiresAtMs) && expiresAtMs > now)) &&
        (expiresAtMs === null || availableAtMs < expiresAtMs)
    )
    .sort((a, b) => (a.expiresAtMs ?? Infinity) - (b.expiresAtMs ?? Infinity));
  if (candidates.length === 0) return null;

  const { forecast } = status;
  const isWorthIt = (atMs: number) => resetAtMs - atMs > MIN_GAIN_MS;

  if (forecast.kind === 'empty') {
    const usableNow = candidates.find(({ availableAtMs }) => availableAtMs <= now);
    if (!usableNow) return null;
    return isWorthIt(now) ? { kind: 'now', atMs: now, expiresAtMs: usableNow.expiresAtMs } : null;
  }
  if (forecast.kind === 'runsOut') {
    const usableWhenEmpty = candidates.find(
      ({ expiresAtMs, availableAtMs }) =>
        availableAtMs <= forecast.atMs && (expiresAtMs === null || forecast.atMs < expiresAtMs)
    );
    if (usableWhenEmpty) {
      return isWorthIt(forecast.atMs)
        ? { kind: 'whenEmpty', atMs: forecast.atMs, expiresAtMs: usableWhenEmpty.expiresAtMs }
        : null;
    }
  }
  if (forecast.kind === 'unknown') return null;
  const expiring = candidates.find(
    ({ expiresAtMs, onlyWhenEmpty }) => expiresAtMs !== null && !onlyWhenEmpty
  );
  if (!expiring || expiring.expiresAtMs === null) return null;
  return isWorthIt(expiring.expiresAtMs)
    ? { kind: 'beforeExpiry', atMs: expiring.expiresAtMs, expiresAtMs: expiring.expiresAtMs }
    : null;
}

export type ModelSwitch =
  /** Moving this percentage of the work makes the limit last. */
  | { kind: 'lasts'; percent: number }
  /** Even moving all of it only stretches the limit. */
  | { kind: 'longer'; atMs: number };

const CHEAPER_MODEL = 'claude-sonnet-5-6';

/**
 * How far the limit would go with Sonnet instead of Opus. Providers do not say
 * how they weigh models, so API prices stand in for it.
 */
export function modelSwitch(
  { window, forecast }: LimitStatus,
  rows: UsageRow[],
  now: number
): ModelSwitch | null {
  const { resetAtMs, periodHours } = window;
  if (forecast.kind !== 'runsOut' || resetAtMs === null || !periodHours || periodHours <= 24) {
    return null;
  }
  const startMs = resetAtMs - periodHours * HOUR_MS;
  let cost = 0;
  let saved = 0;
  for (const row of rows) {
    if (row.hourMs < startMs) continue;
    const value = valueOf(row);
    // An unknown price would count as free and turn the switch into a loss.
    if (!value) continue;
    cost += value.cost;
    if (familyOf(row.model) === 'opus') {
      saved += value.cost - (valueOf({ ...row, model: CHEAPER_MODEL })?.cost ?? value.cost);
    }
  }
  if (saved <= 0) return null;

  // At a fraction of the pace, what is left lasts that much longer.
  const atMs = now + (forecast.atMs - now) / (1 - saved / cost);
  if (atMs < resetAtMs) return { kind: 'longer', atMs };
  const neededCut = 1 - (forecast.atMs - now) / (resetAtMs - now);
  return { kind: 'lasts', percent: Math.ceil((neededCut / (saved / cost)) * 100) };
}
