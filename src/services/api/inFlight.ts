import { isRecord } from '@/utils/helpers';
import { apiClient } from './client';

export interface InFlightRequests {
  count: number;
  oldestStartedAtMs: number | null;
  byProvider: Record<string, number>;
}

export const normalizeInFlight = (payload: unknown): InFlightRequests => {
  const body = isRecord(payload) ? payload : {};
  const oldest = Date.parse(String(body.oldest_started_at ?? ''));
  const byProvider = isRecord(body.by_provider) ? body.by_provider : {};
  return {
    count: Math.max(0, Number(body.in_flight) || 0),
    oldestStartedAtMs: Number.isFinite(oldest) ? oldest : null,
    byProvider: Object.fromEntries(
      Object.entries(byProvider)
        .map(([provider, count]) => [provider, Number(count) || 0] as const)
        .filter(([, count]) => count > 0)
    ),
  };
};

export const inFlightApi = {
  get: async (): Promise<InFlightRequests> =>
    normalizeInFlight(await apiClient.get('/observability/requests/in-flight')),
};
