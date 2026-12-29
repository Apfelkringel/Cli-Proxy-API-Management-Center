import { afterEach, describe, expect, test } from 'bun:test';
import type { TFunction } from 'i18next';
import {
  applyBatchQuotaResults,
  claimQuotaRequestSequence,
  isQuotaRequestSequenceCurrent,
  resetQuotaRequestSequences,
  beginQuotaReset,
  endQuotaReset,
  isBatchTarget,
} from '@/features/quota/hooks/useQuotaBatchLoader';
import { isResetCreditStillSelectable } from '@/features/quota/hooks/useQuotaActions';
import { ANTIGRAVITY_CONFIG } from '@/features/quota/providers/antigravity/data';
import { XAI_CONFIG } from '@/features/quota/providers/xai/data';
import { buildTimelineLane } from '@/features/quota/quotaTimelineModel';
import { buildKimiQuotaRows } from '@/utils/quota/builders';
import { formatInstantShort } from '@/utils/quota/relativeTime';
import { reduceAuthFilesFetch } from '@/features/overview/useAccounts';
import {
  isWindowExpired,
  limitStatuses,
  limitWindows,
  scarcestStatus,
} from '@/features/overview/limitModel';
import { claudeResetOffers, resetAdvice } from '@/features/overview/advice';
import { createInFlightPoller } from '@/features/overview/useInFlight';
import { parseAlertMemory } from '@/features/overview/useLimitAlerts';
import { formatChartAxisValue, formatCompact } from '@/features/usage/format';
import { disambiguateModelNames, modelName } from '@/features/usage/usageModel';
import { reduceUsageHistory, selectCurrentHistory } from '@/features/usage/useUsageHistory';
import { readErrorLog } from '@/features/logs/model/errorCauses';
import {
  getErrorSampleNotice,
  resolveErrorLogsRetentionLimit,
  summarizeErrorPreviews,
} from '@/features/logs/model/errorCausesSummary';
import { parseLogLine } from '@/features/logs/model/logParsing';
import {
  countPendingRowsById,
  findFirstVisibleRowIndex,
  findRowIndexById,
} from '@/features/logs/hooks/useLogScroller';
import { antigravitySubscriptionApi, apiCallApi, type ApiCallResult } from '@/services/api';
import { XAI_API_CHAT_URL, XAI_API_ME_URL } from '@/utils/quota';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import type { AuthFileItem, CodexQuotaState, GoogleUltraQuotaState, KimiQuotaState } from '@/types';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';

const t = ((key: string) => key) as unknown as TFunction;
const originalApiCallRequest = apiCallApi.request;
const originalAntigravitySubscription = antigravitySubscriptionApi.get;

afterEach(() => {
  apiCallApi.request = originalApiCallRequest;
  antigravitySubscriptionApi.get = originalAntigravitySubscription;
  resetQuotaRequestSequences();
});

describe('Wave 3D: Quota fixes', () => {
  test('silent batch refresh preserves existing success state on transient error', () => {
    const existing = { status: 'success' as const, windows: [] };
    const seq = claimQuotaRequestSequence('claude', 'acc-1');
    const { nextState, committedStates } = applyBatchQuotaResults(
      { 'acc-1': existing },
      'claude',
      [
        {
          name: 'acc-1.json',
          cacheKey: 'acc-1',
          seq,
          status: 'error',
          errorState: { status: 'error', windows: [], error: '429 Too Many Requests' },
        },
      ],
      () => ({ status: 'success', windows: [] }),
      { silent: true }
    );

    expect(nextState['acc-1']).toBe(existing);
    expect(committedStates.size).toBe(0);
  });

  test('stale auto-refresh response cannot overwrite a newer single-card refresh or reset', () => {
    const staleSeq = claimQuotaRequestSequence('codex', 'acc-1');
    const newerSeq = claimQuotaRequestSequence('codex', 'acc-1');
    expect(isQuotaRequestSequenceCurrent('codex', 'acc-1', staleSeq)).toBe(false);
    expect(isQuotaRequestSequenceCurrent('codex', 'acc-1', newerSeq)).toBe(true);

    const freshState = { status: 'success' as const, windows: [], planType: 'pro' };
    const { nextState, committedStates } = applyBatchQuotaResults(
      { 'acc-1': freshState },
      'codex',
      [
        {
          name: 'acc-1.json',
          cacheKey: 'acc-1',
          seq: staleSeq,
          status: 'success',
          data: { planType: 'stale' },
        },
      ],
      (data) => ({
        status: 'success',
        windows: [],
        planType: (data as { planType: string }).planType,
      }),
      { silent: true }
    );

    expect(nextState['acc-1']).toBe(freshState);
    expect(committedStates.size).toBe(0);
  });

  test('isResetCreditStillSelectable verifies live credit ID instead of object identity', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const refreshedQuota: CodexQuotaState = {
      status: 'success',
      windows: [],
      rateLimitResetCredits: [
        {
          id: 'credit-1',
          status: 'available',
          expiresAt: new Date(now + DAY_MS).toISOString(),
        },
      ],
    };

    expect(isResetCreditStillSelectable(refreshedQuota, 'credit-1', now)).toBe(true);
    expect(isResetCreditStillSelectable(refreshedQuota, 'missing-credit', now)).toBe(false);
    expect(
      isResetCreditStillSelectable(
        {
          status: 'success',
          windows: [],
          rateLimitResetCredits: [
            {
              id: 'credit-1',
              status: 'available',
              expiresAt: new Date(now - 1000).toISOString(),
            },
          ],
        },
        'credit-1',
        now
      )
    ).toBe(false);
  });

  test('Antigravity throws error when 2xx endpoints return missing/unusable groups instead of empty array', async () => {
    antigravitySubscriptionApi.get = async () => null;
    apiCallApi.request = async (): Promise<ApiCallResult> => ({
      statusCode: 200,
      header: {},
      body: { unexpected: true },
      bodyText: '{"unexpected":true}',
    });

    await expect(
      ANTIGRAVITY_CONFIG.fetchQuota(
        { name: 'ag.json', auth_index: 'ag-1', project_id: 'proj-1' },
        t
      )
    ).rejects.toThrow('antigravity_quota.empty_models');
  });

  test('a background refresh never claims xAI chat access it did not check', async () => {
    const requestedUrls: string[] = [];
    apiCallApi.request = async (req): Promise<ApiCallResult> => {
      requestedUrls.push(req.url);
      const ok = req.url === XAI_API_ME_URL || req.url === XAI_API_CHAT_URL;
      return { statusCode: ok ? 200 : 500, header: {}, body: {}, bodyText: '{}' };
    };
    const paid = { name: 'paid.json', auth_index: 'x1', using_api: true, prefix: 'paid' };
    const free = { name: 'free.json', auth_index: 'x2' };
    const target = (file: AuthFileItem, status: 'success' | 'error' | undefined, silent: boolean) =>
      isBatchTarget(XAI_CONFIG, file, status && { status }, silent);

    // Known paid cards, failed ones included, keep their state; only a new card is probed once.
    expect(target(paid, 'error', true)).toBe(false);
    expect(target(paid, 'success', true)).toBe(false);
    expect(target(paid, undefined, true)).toBe(true);
    expect(target(paid, 'error', false)).toBe(true);
    expect(target(free, 'success', true)).toBe(true);

    // A free account whose billing fails is not shown as paid without a probe.
    await expect(XAI_CONFIG.fetchQuota(free, t, { allowChatProbe: false })).rejects.toThrow();
    expect(requestedUrls).not.toContain(XAI_API_CHAT_URL);

    await XAI_CONFIG.fetchQuota(paid, t);
    expect(requestedUrls).toContain(XAI_API_CHAT_URL);
  });

  test('a batch leaves cards alone while their reset is running', () => {
    const file = { name: 'codex.json', auth_index: 'c1' };
    const adapter = { type: 'codex' as const };
    const key = getQuotaCacheKey(file);
    beginQuotaReset('codex', key);
    expect(isBatchTarget(adapter, file, { status: 'success' }, true)).toBe(false);
    expect(isBatchTarget(adapter, file, { status: 'success' }, false)).toBe(false);
    endQuotaReset('codex', key);
    expect(isBatchTarget(adapter, file, { status: 'success' }, true)).toBe(true);
  });

  test('Kimi timeline preserves labelKey and Kimi builder drops rows with missing used/limit', () => {
    expect(buildKimiQuotaRows({ limits: [{ detail: { used: 10 } }] })).toEqual([]);
    expect(buildKimiQuotaRows({ limits: [{ detail: { limit: 100 } }] })).toEqual([]);

    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const kimiQuota: KimiQuotaState = {
      status: 'success',
      rows: [
        {
          id: 'limit-0',
          labelKey: 'kimi_quota.weekly_limit',
          used: 25,
          limit: 100,
          resetAtMs: now + DAY_MS,
          periodHours: 168,
        },
      ],
    };

    const lane = buildTimelineLane({
      name: 'kimi.json',
      displayName: 'Kimi',
      provider: 'kimi',
      quota: kimiQuota,
    });
    expect(lane.limits).toEqual([
      {
        label: 'kimi_quota.weekly_limit',
        labelKey: 'kimi_quota.weekly_limit',
        remaining: 75,
      },
    ]);
  });

  test('timeline clamps percentages without floating-point residue and respects locale in formatInstantShort', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const lane = buildTimelineLane({
      name: 'claude.json',
      displayName: 'Claude',
      provider: 'claude',
      quota: {
        status: 'success',
        windows: [
          {
            id: 'seven-day',
            label: 'Weekly',
            usedPercent: 99.9,
            resetAtMs: now + DAY_MS,
            periodHours: 168,
          },
        ],
      },
    });
    expect(lane.remaining).toBe(0.1);
    expect(lane.limits[0].remaining).toBe(0.1);

    const formattedDe = formatInstantShort(now, 'de');
    const formattedEn = formatInstantShort(now, 'en-US');
    expect(formattedDe).not.toBe('-');
    expect(formattedEn).not.toBe('-');
  });
});

describe('Wave 3D: Overview fixes', () => {
  test('reduceAuthFilesFetch preserves existing accounts on refresh error and exposes error on initial failure', () => {
    const existing = [{ name: 'a.json' }];
    const afterRefreshFailure = reduceAuthFilesFetch(
      { files: existing, error: null },
      { ok: false, error: 'network down' }
    );
    expect(afterRefreshFailure.files).toBe(existing);
    expect(afterRefreshFailure.error).toBe('network down');

    const afterInitialFailure = reduceAuthFilesFetch(
      { files: null, error: null },
      { ok: false, error: '503' }
    );
    expect(afterInitialFailure.files).toBeNull();
    expect(afterInitialFailure.error).toBe('503');
  });

  test('expired windows are marked expired and excluded from scarcestStatus; Google Ultra monthly has 720h period', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const statuses = limitStatuses(
      [
        {
          id: 'five-hour',
          label: null,
          remaining: 0,
          resetAtMs: now - 60_000,
          periodHours: 5,
        },
        {
          id: 'seven-day',
          label: null,
          remaining: 40,
          resetAtMs: now + 3 * DAY_MS,
          periodHours: 168,
        },
      ],
      now
    );

    expect(isWindowExpired(statuses[0].window, now)).toBe(true);
    expect(statuses[0].expired).toBe(true);
    expect(scarcestStatus(statuses, now)?.window.id).toBe('seven-day');

    const ultraQuota: GoogleUltraQuotaState = {
      status: 'success',
      groups: [
        {
          id: 'credits',
          label: 'Credits',
          buckets: [
            {
              id: 'monthly',
              label: 'Monthly',
              remainingFraction: 0.5,
              resetAtMs: now + 10 * DAY_MS,
            },
          ],
        },
      ],
    };
    const windows = limitWindows('google-ultra', ultraQuota);
    expect(windows[0]?.periodHours).toBe(30 * 24);
  });

  test('resetAdvice honors startsAt and cooldownUntil before advising to redeem now', () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const emptyLongWindow = limitStatuses(
      [
        {
          id: 'seven-day',
          label: null,
          remaining: 0,
          resetAtMs: now + 4 * DAY_MS,
          periodHours: 168,
        },
      ],
      now
    );

    const futureStartOffers = claudeResetOffers([
      {
        id: 'g1',
        resetsLeft: 1,
        startsAt: new Date(now + 2 * HOUR_MS).toISOString(),
        endsAt: new Date(now + 5 * DAY_MS).toISOString(),
        paused: false,
        givesBackWeekly: false,
        useRequiresLimit: true,
        clears: ['seven_day'],
      },
    ]);
    expect(resetAdvice(emptyLongWindow, futureStartOffers, now)).toBeNull();

    const cooledDownOffers = claudeResetOffers(
      [
        {
          id: 'g2',
          resetsLeft: 1,
          startsAt: new Date(now - HOUR_MS).toISOString(),
          endsAt: new Date(now + 5 * DAY_MS).toISOString(),
          paused: false,
          givesBackWeekly: false,
          useRequiresLimit: true,
          clears: ['seven_day'],
        },
      ],
      { cooldownUntil: new Date(now + HOUR_MS).toISOString() }
    );
    expect(resetAdvice(emptyLongWindow, cooledDownOffers, now)).toBeNull();

    const activeOffers = claudeResetOffers([
      {
        id: 'g3',
        resetsLeft: 1,
        startsAt: new Date(now - HOUR_MS).toISOString(),
        endsAt: new Date(now + 5 * DAY_MS).toISOString(),
        paused: false,
        givesBackWeekly: false,
        useRequiresLimit: true,
        clears: ['seven_day'],
      },
    ]);
    expect(resetAdvice(emptyLongWindow, activeOffers, now)?.kind).toBe('now');
  });

  test('createInFlightPoller never cancels slow (>3s) requests with overlapping polls', async () => {
    let resolveFetch!: (value: { count: number; requests: [] }) => void;
    let fetchCount = 0;
    const scheduled: Array<() => void> = [];
    const results: unknown[] = [];

    const poller = createInFlightPoller({
      fetchInFlight: () => {
        fetchCount += 1;
        return new Promise((resolve) => {
          resolveFetch = resolve;
        });
      },
      getRevision: () => 1,
      isVisible: () => true,
      onResult: (res) => results.push(res),
      schedule: (fn) => {
        scheduled.push(fn);
        return scheduled.length as unknown as ReturnType<typeof setTimeout>;
      },
      cancel: () => {},
    });

    poller.start();
    expect(fetchCount).toBe(1);
    expect(scheduled).toHaveLength(0);

    // Visibility change while in-flight must not start a duplicate request.
    poller.onVisibilityChange();
    expect(fetchCount).toBe(1);

    resolveFetch({ count: 2, requests: [] });
    await Promise.resolve();
    await Promise.resolve();

    expect(results).toEqual([{ count: 2, requests: [] }]);
    expect(scheduled).toHaveLength(1);
    poller.stop();
  });

  test('parseAlertMemory rejects invalid JSON and non-enum values safely', () => {
    expect(parseAlertMemory('not-json')).toEqual({});
    expect(parseAlertMemory('["ok"]')).toEqual({});
    expect(parseAlertMemory(JSON.stringify({ a: 'low', b: 'hacked', c: 42 }))).toEqual({
      a: 'low',
    });
  });
});

describe('Wave 3D: Usage fixes', () => {
  test('formatCompact keeps 1 decimal place for 1K..999K and formatChartAxisValue preserves 1.5', () => {
    expect(formatCompact(1400, 'en-US')).toBe('1.4K');
    expect(formatCompact(1500, 'en-US')).toBe('1.5K');
    expect(formatCompact(950, 'en-US')).toBe('950');
    expect(formatChartAxisValue(1.5, 'requests', 'en-US')).toBe('1.5');
    expect(formatChartAxisValue(3, 'requests', 'en-US')).toBe('3');
  });

  test('usage history stays visible across midnight rollover and preserves previous data on error', () => {
    const history = { rows: [], limits: [] };
    const day1 = Date.UTC(2026, 11, 19, 0, 0, 0);
    const day2 = Date.UTC(2026, 11, 20, 0, 0, 0);

    const prev = { fromMs: day1, history, error: null };
    expect(selectCurrentHistory(prev, day2)).toBe(prev);

    const afterErr = reduceUsageHistory(prev, day2, { history: null, error: 'timeout' });
    expect(afterErr.history).toBe(history);
    expect(afterErr.error).toBe('timeout');
  });

  test('modelName and disambiguateModelNames distinguish variants and dated snapshots', () => {
    expect(modelName('claude-sonnet-4.5')).toBe('Sonnet 4.5');
    expect(modelName('claude-opus-4.6-fast')).toBe('Opus 4.6 (fast)');
    expect(modelName('claude-haiku-4-5-thinking')).toBe('Haiku 4.5 (thinking)');
    const labels = disambiguateModelNames([
      'claude-haiku-4-5',
      'claude-haiku-4-5-20251001',
      'claude-haiku-4-5-thinking',
    ]);
    expect(labels.get('claude-haiku-4-5')).toBe('Haiku 4.5');
    expect(labels.get('claude-haiku-4-5-20251001')).toBe('Haiku 4.5 (20251001)');
    expect(labels.get('claude-haiku-4-5-thinking')).toBe('Haiku 4.5 (thinking)');
  });
});

describe('Wave 3D: Logs & O(log N) scroller fixes', () => {
  test('readErrorLog parses WebSocket HTTP Status and Gemini model from URL', () => {
    const wsLog = [
      'URL: https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent',
      'User-Agent: claude-cli/1.0',
      '',
      '=== API ERROR RESPONSE ===',
      'HTTP Status: 401',
      '{"error":{"message":"Invalid API key"}}',
    ].join('\n');

    const parsed = readErrorLog(wsLog);
    expect(parsed.cause).toBe('auth');
    expect(parsed.model).toBe('gemini-2.5-pro');
    expect(parsed.program).toBe('Claude Code');
    expect(parsed.message).toBe('Invalid API key');
  });

  test('parseLogLine does not fabricate HTTP status codes from ranges or hyphenated words', () => {
    expect(
      parseLogLine('2026-12-20 10:00:00 [info] range 128-512 bytes').statusCode
    ).toBeUndefined();
    expect(
      parseLogLine('2026-12-20 10:00:00 [info] 200-character limit reached').statusCode
    ).toBeUndefined();
    expect(parseLogLine('2026-12-20 10:00:00 [info] HTTP status=429 retry later').statusCode).toBe(
      429
    );
    expect(parseLogLine('2026-12-20 10:00:00 [info] 502 - Bad Gateway').statusCode).toBe(502);
  });

  test('summarizeErrorPreviews counts skipped large logs and getErrorSampleNotice warns at retention cap', () => {
    const summary = summarizeErrorPreviews([
      { kind: 'skipped_large' },
      { kind: 'skipped_large' },
      { kind: 'ignored' },
    ]);
    expect(summary.groups).toEqual([]);
    expect(summary.skippedLarge).toBe(2);

    expect(resolveErrorLogsRetentionLimit()).toBe(10);
    expect(resolveErrorLogsRetentionLimit({ 'error-logs-max-files': 15 })).toBe(15);
    expect(getErrorSampleNotice(10, 10)).toEqual({ key: 'sample_notice', params: { count: 10 } });
    expect(getErrorSampleNotice(25, 10)).toEqual({ key: 'sample', params: { total: 20 } });
    expect(getErrorSampleNotice(5, 10)).toBeNull();
  });

  test('O(log N) scroller lookups find exact rows in logarithmic reads', () => {
    const n = 10_000;
    const rowHeight = 20;
    let reads = 0;

    const firstVisible = findFirstVisibleRowIndex(100_005, n, (i) => {
      reads += 1;
      return (i + 1) * rowHeight;
    });
    expect(firstVisible).toBe(5000);
    expect(reads).toBeLessThanOrEqual(20);

    let idReads = 0;
    const found = findRowIndexById(n, 7777, (i) => {
      idReads += 1;
      return i + 1000;
    });
    expect(found).toBe(6777);
    expect(idReads).toBeLessThanOrEqual(20);

    let pendingReads = 0;
    const pending = countPendingRowsById(n, 10_500, (i) => {
      pendingReads += 1;
      return i + 1000;
    });
    expect(pending).toBe(499);
    expect(pendingReads).toBeLessThanOrEqual(20);
  });
});
