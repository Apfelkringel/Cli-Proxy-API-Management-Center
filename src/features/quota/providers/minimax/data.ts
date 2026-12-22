/**
 * MiniMax token plan limits. React-free / SCSS-free.
 *
 * MiniMax signs in with an API key from the config instead of an account file,
 * so its accounts are derived from the OpenAI-compatible providers.
 */

import type { TFunction } from 'i18next';
import type { AuthFileItem, Config, MinimaxQuotaState, MinimaxQuotaWindow } from '@/types';
import {
  getProviderRecentUsageEntry,
  type ProviderRecentUsageMap,
} from '@/components/providers/utils';
import { apiCallApi, getApiCallErrorMessage } from '@/services/api/apiCall';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { isRecord } from '@/utils/helpers';
import { createStatusError, isDisabledAuthFile, resolveAuthProvider } from '@/utils/quota';
import { HOUR_MS } from '@/utils/time/durations';
import type { QuotaProviderData } from '../types';

export const MINIMAX_WINDOW_LABELS: Record<MinimaxQuotaWindow['id'], string> = {
  'five-hour': 'minimax_quota.five_hour',
  weekly: 'minimax_quota.weekly',
};

const MINIMAX_HOST = /^api\.(minimax\.io|minimaxi\.com)$/;

const minimaxOrigin = (baseUrl: string): string | null => {
  try {
    const { protocol, hostname, origin } = new URL(baseUrl);
    return protocol === 'https:' && MINIMAX_HOST.test(hostname) ? origin : null;
  } catch {
    return null;
  }
};

/**
 * One account per MiniMax key in the config. There is no file behind it, so it is
 * runtime-only: it can be neither selected nor deleted.
 */
export function minimaxAccounts(
  config: Config | null,
  usage: ProviderRecentUsageMap = new Map()
): AuthFileItem[] {
  const keys = (config?.openaiCompatibility ?? []).flatMap((provider) => {
    const origin = minimaxOrigin(provider.baseUrl);
    return origin && !provider.disabled
      ? provider.apiKeyEntries
          .filter((entry) => entry.authIndex)
          .map(({ apiKey, authIndex }) => ({
            origin,
            authIndex,
            usage: getProviderRecentUsageEntry(usage, provider.name, apiKey, provider.baseUrl),
          }))
      : [];
  });
  return keys.map(({ origin, authIndex, usage: { success, failed, recentRequests } }, index) => ({
    name: keys.length > 1 ? `MiniMax ${index + 1}` : 'MiniMax',
    type: 'minimax',
    provider: 'minimax',
    authIndex,
    runtimeOnly: true,
    minimaxOrigin: origin,
    successCount: success,
    failureCount: failed,
    recentRequests,
  }));
}

interface WindowFields {
  id: MinimaxQuotaWindow['id'];
  remaining: string;
  start: string;
  end: string;
}

const WINDOW_FIELDS: WindowFields[] = [
  {
    id: 'five-hour',
    remaining: 'current_interval_remaining_percent',
    start: 'start_time',
    end: 'end_time',
  },
  {
    id: 'weekly',
    remaining: 'current_weekly_remaining_percent',
    start: 'weekly_start_time',
    end: 'weekly_end_time',
  },
];

/** The text models share the "general" pool; the others are media quotas. */
export function parseMinimaxWindows(payload: unknown): MinimaxQuotaWindow[] {
  const pools =
    isRecord(payload) && Array.isArray(payload.model_remains) ? payload.model_remains : [];
  const pool: unknown = pools.find((item) => isRecord(item) && item.model_name === 'general');
  if (!isRecord(pool)) return [];

  return WINDOW_FIELDS.flatMap(({ id, remaining, start, end }) => {
    const left = pool[remaining];
    const startMs = pool[start];
    const endMs = pool[end];
    if (typeof left !== 'number' || typeof startMs !== 'number' || typeof endMs !== 'number') {
      return [];
    }
    return [
      {
        id,
        usedPercent: Math.min(100, Math.max(0, 100 - left)),
        resetAtMs: endMs,
        periodHours: Math.round((endMs - startMs) / HOUR_MS),
      },
    ];
  });
}

const fetchMinimaxQuota = async (
  file: AuthFileItem,
  t: TFunction
): Promise<MinimaxQuotaWindow[]> => {
  const authIndex = normalizeAuthIndex(file.authIndex);
  if (!authIndex) throw new Error(t('minimax_quota.missing_auth_index'));

  const result = await apiCallApi.request({
    authIndex,
    method: 'GET',
    url: `${String(file.minimaxOrigin)}/v1/token_plan/remains`,
    header: { Authorization: 'Bearer $TOKEN$' },
  });
  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw createStatusError(getApiCallErrorMessage(result), result.statusCode);
  }
  // MiniMax reports its own errors with HTTP 200.
  const status = isRecord(result.body) ? result.body.base_resp : null;
  if (isRecord(status) && status.status_code !== 0) {
    throw new Error(String(status.status_msg ?? status.status_code));
  }
  const windows = parseMinimaxWindows(result.body);
  if (windows.length === 0) throw new Error(t('minimax_quota.empty_data'));
  return windows;
};

export const MINIMAX_CONFIG: QuotaProviderData<MinimaxQuotaState, MinimaxQuotaWindow[]> = {
  type: 'minimax',
  i18nPrefix: 'minimax_quota',
  filterFn: (file) =>
    resolveAuthProvider(file) === 'minimax' &&
    typeof file.minimaxOrigin === 'string' &&
    !isDisabledAuthFile(file),
  fetchQuota: fetchMinimaxQuota,
  storeSelector: (state) => state.minimaxQuota,
  storeSetter: 'setMinimaxQuota',
  buildLoadingState: () => ({ status: 'loading', windows: [] }),
  buildSuccessState: (windows) => ({ status: 'success', windows }),
  buildErrorState: (message, status) => ({
    status: 'error',
    windows: [],
    error: message,
    errorStatus: status,
  }),
};
