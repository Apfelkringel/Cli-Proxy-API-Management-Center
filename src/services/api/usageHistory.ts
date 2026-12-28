import { isRecord } from '@/utils/helpers';
import { apiClient } from './client';

/** Totals of one hour, provider, credential, model and program. Input excludes the cache. */
export interface UsageRow {
  hourMs: number;
  provider: string;
  authIndex: string;
  model: string;
  client: string;
  /** Every prompt of this row was longer than this many tokens; 0 for short ones. */
  promptOver: number;
  requests: number;
  failed: number;
  input: number;
  cacheRead: number;
  /** Includes cacheWriteLong. */
  cacheWrite: number;
  cacheWriteLong: number;
  output: number;
  firstTokenMs: number;
  firstTokenCount: number;
  streamedTokens: number;
  streamedMs: number;
}

/** What an upstream reported about a limit at one moment. */
export interface LimitReading {
  atMs: number;
  authIndex: string;
  periodHours: number;
  usedPercent: number;
  resetAtMs: number;
}

export interface UsageHistory {
  rows: UsageRow[];
  limits: LimitReading[];
  /** Start of the recording; null while it is empty. */
  sinceMs: number | null;
}

const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const records = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);

export const normalizeUsageHistory = (payload: unknown): UsageHistory => {
  const body = isRecord(payload) ? payload : {};
  return {
    rows: records(body.rows).map((row) => ({
      hourMs: count(row.h) * 1000,
      provider: text(row.p),
      authIndex: text(row.a),
      model: text(row.m),
      client: text(row.c),
      promptOver: count(row.l),
      requests: count(row.n),
      failed: count(row.f),
      input: count(row.i),
      cacheRead: count(row.r),
      cacheWrite: count(row.w),
      cacheWriteLong: count(row.wl),
      output: count(row.o),
      firstTokenMs: count(row.fm),
      firstTokenCount: count(row.fn),
      streamedTokens: count(row.fo),
      streamedMs: count(row.sm),
    })),
    limits: records(body.limits).map((limit) => ({
      atMs: count(limit.at) * 1000,
      authIndex: text(limit.a),
      periodHours: count(limit.ph),
      usedPercent: Math.min(100, count(limit.u)),
      resetAtMs: count(limit.ra) * 1000,
    })),
    sinceMs: count(body.since) * 1000 || null,
  };
};

export const usageHistoryApi = {
  get: async (fromMs: number): Promise<UsageHistory> =>
    normalizeUsageHistory(
      await apiClient.get('/observability/usage/history', {
        params: { from: Math.floor(fromMs / 1000) },
      })
    ),
};
