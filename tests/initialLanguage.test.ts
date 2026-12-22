import { afterEach, expect, test } from 'bun:test';
import { STORAGE_KEY_LANGUAGE } from '@/utils/constants';
import { getInitialLanguage } from '@/utils/language';

const originalWindow = globalThis.window;
const originalStorage = globalThis.localStorage;

const store = (entries: Record<string, string>) => {
  Object.assign(globalThis, {
    window: {},
    localStorage: { getItem: (key: string) => entries[key] ?? null },
  });
};

afterEach(() => {
  Object.assign(globalThis, { window: originalWindow, localStorage: originalStorage });
});

test('the panel starts in German, also after upstream saved the browser language', () => {
  store({});
  expect(getInitialLanguage()).toBe('de');
  store({ 'cli-proxy-language': '{"state":{"language":"en"},"version":0}' });
  expect(getInitialLanguage()).toBe('de');
});

test('a language chosen in the panel stays', () => {
  store({ [STORAGE_KEY_LANGUAGE]: '{"state":{"language":"en"},"version":0}' });
  expect(getInitialLanguage()).toBe('en');
});
