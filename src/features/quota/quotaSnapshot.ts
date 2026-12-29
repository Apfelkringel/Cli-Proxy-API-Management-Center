/**
 * Limits survive a page reload within this tab. Providers answer frequent
 * limit queries with 429, so a reload must not ask again right away.
 *
 * The stored copy always mirrors the successful states in the quota store, so
 * whatever clears or fails there (sign-out, a replaced account, a failed
 * reload) disappears here too. It is read once, at the first sign-in after the
 * page loaded, so every route changes the copy and not only the limit pages.
 */

import { optionalSessionStorage } from '@/services/storage/optionalLocalStorage';
import { useAuthStore, useQuotaStore } from '@/stores';
import { isRecord } from '@/utils/helpers';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { QUOTA_TAB_ORDER } from './constants';
import type { QuotaFileEntry } from './logic';
import { QUOTA_ADAPTERS, getQuotaMap, getQuotaSetter, type QuotaCardState } from './providers';

const STORAGE_KEY = 'cli-proxy-limits';
/** Limits younger than this are not asked for again. */
export const QUOTA_REFRESH_MS = 5 * 60_000;
/** Devin loads once per page and would never replace a restored number. */
const KEPT_TYPES = QUOTA_TAB_ORDER.filter((type) => type !== 'devin');

const snapshotKey = (type: string, cacheKey: string) => `${type}:${cacheKey}`;

const readItems = (server: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(optionalSessionStorage.getItem(STORAGE_KEY) ?? 'null');
    return isRecord(parsed) && parsed.server === server && isRecord(parsed.items)
      ? parsed.items
      : {};
  } catch {
    return {};
  }
};

const writeItems = (server: string, items: Record<string, unknown>) => {
  try {
    optionalSessionStorage.setItem(STORAGE_KEY, JSON.stringify({ server, items }));
  } catch {
    // Without storage a reload simply asks the provider again.
  }
};

export function createQuotaSnapshots() {
  /** When a state object arrived; a state that stays in place keeps its age. */
  const arrivedAt = new WeakMap<object, number>();

  const mirror = () => {
    const items: Record<string, { at: number; state: QuotaCardState }> = {};
    for (const type of KEPT_TYPES) {
      for (const [cacheKey, state] of Object.entries(getQuotaMap(QUOTA_ADAPTERS[type]))) {
        if (state.status !== 'success') continue;
        const at = arrivedAt.get(state) ?? Date.now();
        arrivedAt.set(state, at);
        items[snapshotKey(type, cacheKey)] = { at, state };
      }
    }
    writeItems(useAuthStore.getState().apiBase, items);
  };

  const restore = () => {
    const now = Date.now();
    const items = Object.entries(readItems(useAuthStore.getState().apiBase));
    for (const type of KEPT_TYPES) {
      const prefix = snapshotKey(type, '');
      const restored: Record<string, QuotaCardState> = {};
      for (const [key, item] of items) {
        if (!key.startsWith(prefix) || !isRecord(item)) continue;
        const { at, state } = item;
        if (!isRecord(state) || state.status !== 'success') continue;
        if (typeof at !== 'number' || at > now || now - at >= QUOTA_REFRESH_MS) continue;
        arrivedAt.set(state, at);
        restored[key.slice(prefix.length)] = state as unknown as QuotaCardState;
      }
      if (Object.keys(restored).length > 0) {
        getQuotaSetter(QUOTA_ADAPTERS[type])((prev) => ({ ...prev, ...restored }));
      }
    }
  };

  return {
    /** Call before the first sign-in, which empties the store. Returns the cleanup. */
    start() {
      let stopMirror: (() => void) | null = null;
      const stopAuth = useAuthStore.subscribe((auth, previous) => {
        if (stopMirror) return;
        const failed =
          previous.connectionStatus === 'connecting' && auth.connectionStatus !== 'connecting';
        if (auth.isAuthenticated) restore();
        // A rejected sign-in ends the old session, so its numbers go as well.
        else if (!failed) return;
        mirror();
        stopMirror = useQuotaStore.subscribe(mirror);
      });
      return () => {
        stopAuth();
        stopMirror?.();
      };
    },

    /** Arrival of the numbers shown for this account, or null without any. */
    loadedAt({ type, file }: QuotaFileEntry): number | null {
      const state = getQuotaMap(QUOTA_ADAPTERS[type])[getQuotaCacheKey(file)];
      return state ? (arrivedAt.get(state) ?? null) : null;
    },
  };
}

export const quotaSnapshots = createQuotaSnapshots();
