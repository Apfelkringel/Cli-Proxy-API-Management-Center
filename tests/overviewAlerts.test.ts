import { describe, expect, test } from 'bun:test';
import { watchLimits, type AlertMemory, type WatchedAccount } from '@/features/overview/alerts';
import { limitStatuses, type LimitWindow } from '@/features/overview/limitModel';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';

const NOW = Date.UTC(2026, 11, 22, 12);

const window = (remaining: number, extra: Partial<LimitWindow> = {}): LimitWindow => ({
  id: 'weekly',
  label: null,
  remaining,
  resetAtMs: NOW + 2 * DAY_MS,
  periodHours: 168,
  ...extra,
});

const account = (windows: LimitWindow[], expiresInHours?: number): WatchedAccount => ({
  key: 'claude',
  statuses: limitStatuses(windows, NOW),
  offers:
    expiresInHours === undefined
      ? []
      : [
          {
            count: 1,
            expiresAt: new Date(NOW + expiresInHours * HOUR_MS).toISOString(),
            forAccount: true,
            onlyWhenEmpty: false,
          },
        ],
});

/** Looks once at each state in turn and returns what was announced on the way. */
const watch = (looks: { accounts: WatchedAccount[]; at?: number }[]) => {
  let memory: AlertMemory = {};
  return looks.map(({ accounts, at = NOW }) => {
    const result = watchLimits(memory, accounts, at);
    memory = result.memory;
    return result.alerts.map(({ kind }) => kind);
  });
};

describe('watchLimits', () => {
  test('says once when a limit gets low, runs dry and is back', () => {
    const looks = [50, 9, 8, 0, 0, 100, 90].map((left) => ({
      accounts: [account([window(left)])],
    }));
    expect(watch(looks)).toEqual([[], ['low'], [], ['empty'], [], ['back'], []]);
  });

  test('the first look announces nothing, however low the limit is', () => {
    expect(watch([{ accounts: [account([window(0)])] }])).toEqual([[]]);
  });

  test('a passed reset counts as back even before new numbers arrive', () => {
    const empty = [account([window(0)])];
    expect(watch([{ accounts: empty }, { accounts: empty, at: NOW + 3 * DAY_MS }])).toEqual([
      [],
      ['back'],
    ]);
  });

  test('the five-hour limit is not back while the week is used up', () => {
    const fiveHour = (left: number) => window(left, { id: 'five-hour', periodHours: 5 });
    expect(
      watch([
        { accounts: [account([fiveHour(0), window(0)])] },
        { accounts: [account([fiveHour(100), window(0)])] },
      ])
    ).toEqual([[], []]);
  });

  test('separate pools are watched on their own', () => {
    const pools = (gemini: number, claude: number) => [
      account([
        window(gemini, { id: 'g', label: 'Gemini' }),
        window(claude, { id: 'c', label: 'Claude' }),
      ]),
    ];
    const { memory } = watchLimits({}, pools(0, 50), NOW);
    const { alerts } = watchLimits(memory, pools(100, 50), NOW);
    expect(alerts).toMatchObject([{ kind: 'back', window: { id: 'g' } }]);
  });

  test('an account whose numbers are missing for a moment keeps its state', () => {
    expect(
      watch([
        { accounts: [account([window(0)])] },
        { accounts: [account([])] },
        { accounts: [account([window(100)])] },
      ])
    ).toEqual([[], [], ['back']]);
  });

  test('a free reset is announced once, on its last day', () => {
    expect(watch([{ accounts: [account([window(50)], 30)] }])).toEqual([[]]);
    const lastDay = { accounts: [account([window(50)], 20)] };
    expect(watch([lastDay, lastDay])).toEqual([['expiring'], []]);
  });
});
