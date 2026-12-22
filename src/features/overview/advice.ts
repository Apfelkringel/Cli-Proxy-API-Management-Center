/** When to spend a free reset so that it brings the most. React-free. */

import type { AnthropicResetGrant } from '@/services/api/claudeResetGrants';
import type { CodexRateLimitResetCredit } from '@/types/quota';
import { DAY_MS } from '@/utils/time/durations';
import type { LimitStatus } from './limitModel';

export interface ResetOffer {
  count: number;
  expiresAt: string | null;
  /** Refills the shared limit of the account, not only one model. */
  forAccount: boolean;
  /** Only accepted once the limit is used up. */
  onlyWhenEmpty: boolean;
}

export const claudeResetOffers = (grants: AnthropicResetGrant[]): ResetOffer[] =>
  grants.map((grant) => ({
    count: grant.resetsLeft,
    expiresAt: grant.endsAt,
    forAccount: !grant.paused && !grant.givesBackWeekly && grant.clears.includes('seven_day'),
    onlyWhenEmpty: grant.useRequiresLimit,
  }));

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

  const offer = offers
    .filter(({ count, forAccount }) => count > 0 && forAccount)
    .map(({ expiresAt, onlyWhenEmpty }) => ({
      expiresAtMs: expiresAt === null ? null : Date.parse(expiresAt),
      onlyWhenEmpty,
    }))
    .filter(({ expiresAtMs }) => expiresAtMs === null || expiresAtMs > now)
    .sort((a, b) => (a.expiresAtMs ?? Infinity) - (b.expiresAtMs ?? Infinity))[0];
  if (!offer) return null;

  const { expiresAtMs, onlyWhenEmpty } = offer;
  const { forecast } = status;
  const isWorthIt = (atMs: number) => resetAtMs - atMs > MIN_GAIN_MS;

  if (forecast.kind === 'empty') {
    return isWorthIt(now) ? { kind: 'now', atMs: now, expiresAtMs } : null;
  }
  if (forecast.kind === 'runsOut' && (expiresAtMs === null || forecast.atMs < expiresAtMs)) {
    return isWorthIt(forecast.atMs)
      ? { kind: 'whenEmpty', atMs: forecast.atMs, expiresAtMs }
      : null;
  }
  if (forecast.kind === 'unknown' || expiresAtMs === null || onlyWhenEmpty) return null;
  return isWorthIt(expiresAtMs) ? { kind: 'beforeExpiry', atMs: expiresAtMs, expiresAtMs } : null;
}
