/** Decides when a change of the limits is worth a notification. React-free. */

import { DAY_MS } from '@/utils/time/durations';
import type { ResetOffer } from './advice';
import type { LimitStatus, LimitWindow } from './limitModel';

export interface WatchedAccount {
  key: string;
  statuses: LimitStatus[];
  offers: ResetOffer[];
}

export interface LimitAlert {
  /** Same for the same event, so a second tab does not repeat it. */
  id: string;
  kind: 'back' | 'low' | 'empty' | 'expiring';
  accountKey: string;
  /** The separate pool it is about; null when it is the whole account. */
  window: LimitWindow | null;
  /** When the limit resets, or when the free reset lapses. */
  atMs: number | null;
}

type Level = 'ok' | 'low' | 'empty';

/** The last known level per limit, and the free resets already announced. */
export type AlertMemory = Record<string, Level | 'announced'>;

export const LOW_PERCENT = 10;
const EXPIRY_NOTICE_MS = DAY_MS;

function levelOf({ remaining, resetAtMs }: LimitWindow, now: number): Level {
  // The number is from before the reset, so the limit is full again.
  if (resetAtMs !== null && resetAtMs <= now) return 'ok';
  if (remaining <= 0) return 'empty';
  return remaining <= LOW_PERCENT ? 'low' : 'ok';
}

const SEVERITY: Record<Level, number> = { ok: 0, low: 1, empty: 2 };

/**
 * Compares the limits with the last look. The first look only remembers, since
 * nothing has changed yet; a lapsing free reset is announced right away.
 */
export function watchLimits(
  memory: AlertMemory,
  accounts: WatchedAccount[],
  now: number
): { memory: AlertMemory; alerts: LimitAlert[] } {
  const next = { ...memory };
  const alerts: LimitAlert[] = [];

  for (const { key: accountKey, statuses, offers } of accounts) {
    const shared = statuses.filter(({ window }) => window.label === null);
    const pools = statuses.filter(({ window }) => window.label !== null);
    // A fresh five-hour limit is no good while the week is used up.
    const limits = [...(shared.length > 0 ? [shared] : []), ...pools.map((pool) => [pool])];

    for (const limit of limits) {
      const { window, level } = limit
        .map((status) => ({ window: status.window, level: levelOf(status.window, now) }))
        .reduce((worst, item) => (SEVERITY[item.level] > SEVERITY[worst.level] ? item : worst));
      const key = window.label === null ? accountKey : `${accountKey}/${window.id}`;
      const before = memory[key];
      next[key] = level;
      if (before === undefined || before === level) continue;

      const kind = before === 'empty' ? 'back' : level === 'ok' ? null : level;
      if (kind) {
        alerts.push({
          id: `${key}:${kind}:${window.resetAtMs ?? ''}`,
          kind,
          accountKey,
          window: window.label === null ? null : window,
          atMs: window.resetAtMs,
        });
      }
    }

    for (const { count, expiresAt } of offers) {
      const atMs = Date.parse(expiresAt ?? '');
      if (count === 0 || !(atMs > now && atMs - now <= EXPIRY_NOTICE_MS)) continue;
      const id = `${accountKey}:expiring:${atMs}`;
      if (next[id]) continue;
      next[id] = 'announced';
      alerts.push({ id, kind: 'expiring', accountKey, window: null, atMs });
    }
  }
  return { memory: next, alerts };
}
