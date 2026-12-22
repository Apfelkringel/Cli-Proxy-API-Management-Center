/**
 * Limits of accounts that are signed in on the proxy's machine but that the
 * proxy itself does not use. Older servers answer 404.
 */

import type { AntigravityQuotaSummaryPayload } from '@/types';
import { isRecord } from '@/utils/helpers';
import { apiClient } from './client';

export const limitSourcesApi = {
  list: async (): Promise<string[]> => {
    const body: unknown = await apiClient.get('/observability/limits');
    const sources = isRecord(body) && Array.isArray(body.sources) ? body.sources : [];
    return sources.filter((source): source is string => typeof source === 'string');
  },
  antigravity: () =>
    apiClient.get<AntigravityQuotaSummaryPayload>('/observability/limits/antigravity'),
};
