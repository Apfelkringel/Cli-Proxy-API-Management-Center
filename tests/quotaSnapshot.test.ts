import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { QuotaFileEntry } from '@/features/quota/logic';
import { QUOTA_REFRESH_MS, createQuotaSnapshots } from '@/features/quota/quotaSnapshot';
import { useAuthStore, useQuotaStore } from '@/stores';

const KEY = 'cli-proxy-limits';
const entry = { type: 'codex', file: { name: 'a.json' } } as unknown as QuotaFileEntry;
const success = (planType: string) => ({ status: 'success' as const, windows: [], planType });
const shown = () => useQuotaStore.getState().codexQuota['a.json'];
const put = (state: object) => useQuotaStore.getState().setCodexQuota({ 'a.json': state } as never);

const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
let stored: Map<string, string>;
let closePage = () => {};
const authBefore = useAuthStore.getState();

const signIn = (accepted = true) => {
  useAuthStore.setState({ connectionStatus: 'connecting' });
  useQuotaStore.getState().clearQuotaCache();
  useAuthStore.setState({
    isAuthenticated: accepted,
    connectionStatus: accepted ? 'connected' : 'error',
  });
};

/** A new page starts signed out with an empty store but finds the tab's storage. */
const openPage = () => {
  closePage();
  useQuotaStore.getState().clearQuotaCache();
  useAuthStore.setState({ isAuthenticated: false, connectionStatus: 'disconnected' });
  const page = createQuotaSnapshots();
  closePage = page.start();
  return page;
};

const reloadPage = () => {
  const page = openPage();
  signIn();
  return page;
};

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
  closePage();
  closePage = () => {};
  useAuthStore.setState(authBefore, true);
  useQuotaStore.getState().clearQuotaCache();
  if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
  else Reflect.deleteProperty(globalThis, 'sessionStorage');
});

const edit = (change: (item: { at: unknown }) => void) => {
  const parsed = JSON.parse(stored.get(KEY) as string);
  change(parsed.items['codex:a.json']);
  stored.set(KEY, JSON.stringify(parsed));
};

test('fresh numbers come back after a reload with their age', () => {
  reloadPage();
  put(success('plus'));
  const at = Date.now() - 60_000;
  edit((item) => (item.at = at));
  const page = reloadPage();
  expect(shown()?.planType).toBe('plus');
  expect(page.loadedAt(entry)).toBe(at);
});

test('updates elsewhere do not make old numbers look new', () => {
  reloadPage();
  put(success('plus'));
  const at = Date.now() - 60_000;
  edit((item) => (item.at = at));
  const page = reloadPage();
  useQuotaStore.getState().setKimiQuota({ b: { status: 'loading', rows: [] } });
  expect(page.loadedAt(entry)).toBe(at);
  expect(JSON.parse(stored.get(KEY) as string).items['codex:a.json'].at).toBe(at);
});

test('a failed reload, a replaced account and a sign-out drop the copy', () => {
  reloadPage();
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
  for (const at of [Date.now() - QUOTA_REFRESH_MS, Date.now() + 60_000, 'x', null]) {
    reloadPage();
    put(success('plus'));
    edit((item) => (item.at = at));
    reloadPage();
    expect(shown()).toBeUndefined();
  }
  stored.set(KEY, '{broken');
  expect(reloadPage).not.toThrow();
});

test('a rejected sign-in drops the copy', () => {
  reloadPage();
  put(success('plus'));
  openPage();
  signIn(false);
  signIn();
  expect(shown()).toBeUndefined();
});
