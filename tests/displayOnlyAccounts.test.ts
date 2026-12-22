import { afterEach, expect, test } from 'bun:test';
import type { TFunction } from 'i18next';
import { getAuthFileListResults } from '@/features/authFiles/logic';
import { limitWindows } from '@/features/overview/limitModel';
import { windowName } from '@/features/overview/windowName';
import i18n from '@/i18n';
import { displayOnlyAccounts } from '@/features/quota/displayOnlyAccounts';
import { classifyQuotaFiles } from '@/features/quota/logic';
import { ANTIGRAVITY_CONFIG } from '@/features/quota/providers/antigravity/data';
import { apiCallApi } from '@/services/api';
import { apiClient } from '@/services/api/client';
import { limitSourcesApi } from '@/services/api/limitSources';

const originalGet = apiClient.get;
const originalRequest = apiCallApi.request;
const t = ((key: string) => key) as unknown as TFunction;

afterEach(() => {
  apiClient.get = originalGet;
  apiCallApi.request = originalRequest;
});

const answer = (body: unknown) => {
  const urls: string[] = [];
  apiClient.get = (async (url: string) => {
    urls.push(url);
    return body;
  }) as typeof apiClient.get;
  return urls;
};

test('only known sources become accounts', async () => {
  answer({ sources: ['antigravity', 7, 'something-new'] });
  const accounts = displayOnlyAccounts(await limitSourcesApi.list());
  expect(accounts.map(({ name }) => name)).toEqual(['Antigravity']);
  expect(classifyQuotaFiles(accounts)).toEqual([{ file: accounts[0], type: 'antigravity' }]);

  answer(undefined);
  expect(displayOnlyAccounts(await limitSourcesApi.list())).toEqual([]);
});

test('a display-only account cannot be selected for deletion', () => {
  const [account] = displayOnlyAccounts(['antigravity']);
  const { sorted, selectableNames } = getAuthFileListResults([account], 'all', '', 'default');
  expect(sorted).toEqual([account]);
  expect(selectableNames).toEqual([]);
});

test('its limits come from the proxy machine, never from a request to Google', async () => {
  const urls = answer({
    groups: [
      {
        displayName: 'Gemini Models',
        buckets: [
          {
            bucketId: 'gemini-weekly',
            displayName: 'Weekly Limit Remaining',
            window: 'weekly',
            remainingFraction: 0,
            resetTime: '2026-12-24T09:00:08Z',
          },
        ],
      },
    ],
  });
  apiCallApi.request = async () => {
    throw new Error('must not call Google');
  };

  const [account] = displayOnlyAccounts(['antigravity']);
  const quota = ANTIGRAVITY_CONFIG.buildSuccessState(
    await ANTIGRAVITY_CONFIG.fetchQuota(account, t)
  );
  expect(urls).toEqual(['/observability/limits/antigravity']);
  expect(limitWindows('antigravity', quota)).toMatchObject([
    { remaining: 0, resetAtMs: Date.parse('2026-12-24T09:00:08Z'), periodHours: 168 },
  ]);
  await i18n.changeLanguage('de');
  expect(windowName(limitWindows('antigravity', quota)[0], i18n.getFixedT('de', 'overview'))).toBe(
    'Gemini-Modelle'
  );
});
