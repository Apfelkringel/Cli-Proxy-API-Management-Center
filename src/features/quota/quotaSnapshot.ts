/**
 * Limits survive a page reload within this tab. Providers answer frequent
 * limit queries with 429, so a reload must not ask again right away.
 *
 * The stored copy always mirrors the successful states in the quota store, so
 * whatever clears or fails there (sign-out, a replaced account, a failed
 * reload) disappears here too. It is read once, right after the page loaded.
 */

import { useAuthStore, useQuotaStore } from '@/stores';
import { isRecord } from '@/utils/helpers';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { QUOTA_TAB_ORDER } from './constants';
import type { QuotaFileEntry } from './logic';
import { QUOTA_ADAPTERS, getQuotaMap, getQuotaSetter, type QuotaCardState } from './providers';

const STORAGE_KEY = 'cli-proxy-limits';

const snapshotKey = (type: string, cacheKey: string) => `${type}:${cacheKey}`;

const readItems = (server: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    return isRecord(parsed) && parsed.server === server && isRecord(parsed.items)
      ? parsed.items
      : {};
  } catch {
    return {};
  }
};

const writeItems = (server: string, items: Record<string, unknown>) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ server, items }));
  } catch {
    // Without storage a reload simply asks the provider again.
  }
};

export function createQuotaSnapshots() {
  let started = false;
  /** When a state object arrived; a state that stays in place keeps its age. */
  const arrivedAt = new WeakMap<object, number>();

  const mirror = () => {
    const items: Record<string, { at: number; state: QuotaCardState }> = {};
    for (const type of QUOTA_TAB_ORDER) {
      for (const [cacheKey, state] of Object.entries(getQuotaMap(QUOTA_ADAPTERS[type]))) {
        if (state.status !== 'success') continue;
        const at = arrivedAt.get(state) ?? Date.now();
        arrivedAt.set(state, at);
        items[snapshotKey(type, cacheKey)] = { at, state };
      }
    }
    writeItems(useAuthStore.getState().apiBase, items);
  };

  return {
    /** Restores numbers younger than `maxAgeMs` and keeps the copy current from then on. */
    start(entries: QuotaFileEntry[], maxAgeMs: number) {
      if (started) return;
      started = true;
      const now = Date.now();
      const items = readItems(useAuthStore.getState().apiBase);
      for (const { type, file } of entries) {
        const cacheKey = getQuotaCacheKey(file);
        const item = items[snapshotKey(type, cacheKey)];
        if (!isRecord(item) || !isRecord(item.state) || item.state.status !== 'success') continue;
        const at = item.at;
        if (typeof at !== 'number' || at > now || now - at >= maxAgeMs) continue;
        if (getQuotaMap(QUOTA_ADAPTERS[type])[cacheKey]) continue;
        const state = item.state as unknown as QuotaCardState;
        arrivedAt.set(state, at);
        getQuotaSetter(QUOTA_ADAPTERS[type])((prev) => ({ ...prev, [cacheKey]: state }));
      }
      mirror();
      useQuotaStore.subscribe(mirror);
    },

    /** Arrival of the numbers shown for this account, or null without any. */
    loadedAt({ type, file }: QuotaFileEntry): number | null {
      const state = getQuotaMap(QUOTA_ADAPTERS[type])[getQuotaCacheKey(file)];
      return state ? (arrivedAt.get(state) ?? null) : null;
    },
  };
}
