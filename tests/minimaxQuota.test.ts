import { expect, test } from 'bun:test';
import { minimaxAccounts, parseMinimaxWindows } from '@/features/quota/providers/minimax/data';
import { getAuthFileListResults } from '@/features/authFiles/logic';
import { buildRecentRequestCompositeKey } from '@/utils/recentRequests';
import { classifyQuotaFiles } from '@/features/quota/logic';
import { buildTimelineLane, projectLane } from '@/features/quota/quotaTimelineModel';
import { nextRecoveryMs } from '@/features/quota/resetSchedule';
import { limitWindows } from '@/features/overview/limitModel';
import { windowName } from '@/features/overview/windowName';
import { normalizeConfigResponse } from '@/services/api/transformers';
import type { Config } from '@/types';
import { getQuotaCacheKey } from '@/utils/quota/identity';

const HOUR = 3_600_000;
const RESET = Date.UTC(2026, 11, 22, 10);
const WEEK_RESET = Date.UTC(2026, 11, 28);

const payload = {
  model_remains: [
    { model_name: 'video', current_interval_remaining_percent: 100 },
    {
      model_name: 'general',
      start_time: RESET - 5 * HOUR,
      end_time: RESET,
      current_interval_remaining_percent: 0,
      weekly_start_time: WEEK_RESET - 168 * HOUR,
      weekly_end_time: WEEK_RESET,
      current_weekly_remaining_percent: 31,
    },
  ],
  base_resp: { status_code: 0 },
};

const config = (baseUrl: string, disabled = false) =>
  ({
    openaiCompatibility: [
      {
        name: 'minimax',
        baseUrl,
        disabled,
        apiKeyEntries: [{ apiKey: 'secret', authIndex: 'a1' }],
      },
    ],
  }) as Config;

test('a MiniMax key in the config becomes an account without its secret', () => {
  const accounts = minimaxAccounts(config('https://api.minimax.io/v1'));
  expect(JSON.stringify(accounts)).not.toContain('secret');
  expect(classifyQuotaFiles(accounts)).toEqual([{ file: accounts[0], type: 'minimax' }]);
  expect(accounts[0].minimaxOrigin).toBe('https://api.minimax.io');
  expect(getQuotaCacheKey(accounts[0])).not.toBe(
    getQuotaCacheKey({ ...accounts[0], authIndex: 'b2' })
  );
});

test('a MiniMax account counts its requests and cannot be selected for deletion', () => {
  const key = buildRecentRequestCompositeKey('https://api.minimax.io/v1', 'secret');
  const usage = new Map([
    ['minimax', new Map([[key, { success: 7, failed: 2, recentRequests: [] }]])],
  ]);
  const accounts = minimaxAccounts(config('https://api.minimax.io/v1'), usage);
  expect(accounts[0]).toMatchObject({ successCount: 7, failureCount: 2 });
  expect(JSON.stringify(accounts)).not.toContain('secret');

  const { sorted, selectableNames } = getAuthFileListResults(
    [{ name: 'claude.json', type: 'claude' }, ...accounts],
    'all',
    '',
    'default'
  );
  expect(sorted).toHaveLength(2);
  expect(selectableNames).toEqual(['claude.json']);
});

test('other hosts and switched-off providers are no MiniMax accounts', () => {
  expect(minimaxAccounts(config('https://api.minimax.io.example.com/v1'))).toEqual([]);
  expect(minimaxAccounts(config('http://api.minimax.io/v1'))).toEqual([]);
  expect(minimaxAccounts(config('not a url'))).toEqual([]);
  expect(minimaxAccounts(config('https://api.minimax.io/v1', true))).toEqual([]);
  expect(minimaxAccounts(null)).toEqual([]);
});

test('the shared pool yields both windows for every limit view', () => {
  const quota = { status: 'success' as const, windows: parseMinimaxWindows(payload) };
  expect(limitWindows('minimax', quota)).toEqual([
    { id: 'five-hour', label: null, remaining: 0, resetAtMs: RESET, periodHours: 5 },
    { id: 'weekly', label: null, remaining: 31, resetAtMs: WEEK_RESET, periodHours: 168 },
  ]);
  const lane = buildTimelineLane({ name: 'm', displayName: 'M', provider: 'minimax', quota });
  expect([lane.anchorMs, lane.remaining]).toEqual([WEEK_RESET, 31]);
  expect(nextRecoveryMs('minimax', quota, RESET - HOUR)).toBe(RESET);
});

test('the short last session of a day is still a five-hour window', () => {
  const [, pool] = payload.model_remains;
  const windows = parseMinimaxWindows({
    model_remains: [{ ...pool, start_time: RESET - 4 * HOUR }],
  });
  const quota = { status: 'success' as const, windows };
  const [session] = limitWindows('minimax', quota);
  expect(session.periodHours).toBe(4);
  expect(windowName(session, ((key: string) => key) as never)).toBe('window_five_hour');
  const lane = buildTimelineLane({
    name: 'm',
    displayName: 'M',
    provider: 'minimax',
    quota,
    maxPeriodHours: 5,
  });
  const now = RESET - HOUR;
  expect(projectLane(lane, now - HOUR, RESET + HOUR, now, 'session').length).toBeGreaterThan(0);
});

test('an answer without the shared pool has no windows', () => {
  expect(parseMinimaxWindows({ model_remains: [{ model_name: 'video' }] })).toEqual([]);
  expect(parseMinimaxWindows(null)).toEqual([]);
});

test('the key identity is read from a v8 config', () => {
  const read = normalizeConfigResponse({
    'api-keys': {
      'openai-compatibility': [
        {
          name: 'minimax',
          'base-url': 'https://api.minimax.io/v1',
          keys: [{ 'api-key': 'secret', auth_index: 'a1' }],
        },
      ],
    },
  });
  expect(minimaxAccounts(read).map(({ authIndex }) => authIndex)).toEqual(['a1']);
});
