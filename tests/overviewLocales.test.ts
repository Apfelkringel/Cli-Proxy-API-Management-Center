import { expect, test } from 'bun:test';
import de from '@/i18n/locales/overview.de.json';
import en from '@/i18n/locales/overview.en.json';
import { normalizeInFlight } from '@/services/api/inFlight';

const tokens = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort().join();

test('overview texts match in both languages', () => {
  expect(Object.keys(de).sort()).toEqual(Object.keys(en).sort());
  for (const [key, text] of Object.entries(en)) {
    expect([key, tokens(de[key as keyof typeof de])]).toEqual([key, tokens(text)]);
  }
});

test('normalizeInFlight tolerates idle and malformed payloads', () => {
  expect(normalizeInFlight({ in_flight: 0, by_provider: {} })).toEqual({
    count: 0,
    oldestStartedAtMs: null,
    byProvider: {},
  });
  expect(normalizeInFlight(null).count).toBe(0);
  expect(
    normalizeInFlight({
      in_flight: 2,
      oldest_started_at: '2026-12-22T00:00:00Z',
      by_provider: { claude: 2, codex: 0 },
    })
  ).toEqual({
    count: 2,
    oldestStartedAtMs: Date.UTC(2026, 11, 22),
    byProvider: { claude: 2 },
  });
});
