import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { QuotaFileEntry } from '@/features/quota/logic';
import { createQuotaSnapshots } from '@/features/quota/quotaSnapshot';
import { useQuotaStore } from '@/stores';

const KEY = 'cli-proxy-limits';
const MAX_AGE = 5 * 60_000;
const entry = { type: 'codex', file: { name: 'a.json' } } as unknown as QuotaFileEntry;
const success = (planType: string) => ({ status: 'success' as const, windows: [], planType });
const shown = () => useQuotaStore.getState().codexQuota['a.json'];
const put = (state: object) => useQuotaStore.getState().setCodexQuota({ 'a.json': state } as never);

const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    },
  });
  useQuotaStore.getState().clearQuotaCache();
});

afterEach(() => {
  useQuotaStore.getState().clearQuotaCache();
  if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
  else Reflect.deleteProperty(globalThis, 'sessionStorage');
});

/** A new page starts with an empty store but finds the tab's storage. */
const reloadPage = () => {
  const kept = stored.get(KEY);
  useQuotaStore.getState().clearQuotaCache();
  if (kept !== undefined) stored.set(KEY, kept);
  const page = createQuotaSnapshots();
  page.start([entry], MAX_AGE);
  return page;
};

const edit = (change: (item: { at: unknown }) => void) => {
  const parsed = JSON.parse(stored.get(KEY) as string);
  change(parsed.items['codex:a.json']);
  stored.set(KEY, JSON.stringify(parsed));
};

test('fresh numbers come back after a reload with their age', () => {
  createQuotaSnapshots().start([entry], MAX_AGE);
  put(success('plus'));
  const at = Date.now() - 60_000;
  edit((item) => (item.at = at));
  const page = reloadPage();
  expect(shown()?.planType).toBe('plus');
  expect(page.loadedAt(entry)).toBe(at);
});

test('updates elsewhere do not make old numbers look new', () => {
  createQuotaSnapshots().start([entry], MAX_AGE);
  put(success('plus'));
  const at = Date.now() - 60_000;
  edit((item) => (item.at = at));
  const page = reloadPage();
  useQuotaStore.getState().setKimiQuota({ b: { status: 'loading', rows: [] } });
  expect(page.loadedAt(entry)).toBe(at);
  expect(JSON.parse(stored.get(KEY) as string).items['codex:a.json'].at).toBe(at);
});

test('a failed reload, a replaced account and a sign-out drop the copy', () => {
  createQuotaSnapshots().start([entry], MAX_AGE);
  const { clearQuotaCache } = useQuotaStore.getState();
  for (const drop of [
    () => put({ status: 'error', windows: [] }),
    () => clearQuotaCache(['a.json']),
    () => clearQuotaCache(),
  ]) {
    put(success('plus'));
    drop();
    reloadPage();
    expect(shown()).toBeUndefined();
  }
});

test('old, future and malformed copies are ignored', () => {
  for (const at of [Date.now() - MAX_AGE, Date.now() + 60_000, 'x', null]) {
    createQuotaSnapshots().start([entry], MAX_AGE);
    put(success('plus'));
    edit((item) => (item.at = at));
    reloadPage();
    expect(shown()).toBeUndefined();
  }
  stored.set(KEY, '{broken');
  expect(reloadPage).not.toThrow();
});
