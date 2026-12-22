/**
 * Keeps limits current without a click: on open and every five minutes, but
 * only while the page is visible. Shared bookkeeping stops the overview and
 * the limits page from asking the provider twice.
 */

import { useCallback, useEffect } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { useAuthStore, useQuotaStore } from '@/stores';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import type { QuotaFileEntry } from '../logic';
import { QUOTA_ADAPTERS, getQuotaMap, getQuotaSetter } from '../providers';
import { readSnapshots, writeSnapshots } from '../quotaSnapshot';

const REFRESH_MS = 5 * 60_000;
const CHECK_MS = 30_000;
/** Bigger installations keep click-to-load, so no provider sees a burst of requests. */
const MAX_AUTO_ACCOUNTS = 12;

const requestedAt = new Map<string, number>();

const requestKey = (entry: QuotaFileEntry) => {
  const { cacheGeneration, fileGenerations } = useQuotaStore.getState();
  const generation = `${cacheGeneration}.${fileGenerations[entry.file.name] ?? 0}`;
  return `${generation}:${entry.type}:${getQuotaCacheKey(entry.file)}`;
};

export const loadsAutomatically = (entries: QuotaFileEntry[]) =>
  entries.length <= MAX_AUTO_ACCOUNTS;

const dueEntries = (entries: QuotaFileEntry[], now: number): QuotaFileEntry[] =>
  !loadsAutomatically(entries)
    ? []
    : entries.filter(
        (entry) => now - (requestedAt.get(requestKey(entry)) ?? -Infinity) >= REFRESH_MS
      );

export const markRequested = (entries: QuotaFileEntry[], now: number) =>
  entries.forEach((entry) => requestedAt.set(requestKey(entry), now));

const snapshotKey = (entry: QuotaFileEntry) => `${entry.type}:${getQuotaCacheKey(entry.file)}`;

/** After a page reload, puts numbers that are still fresh back instead of asking again. */
const restoreFresh = (entries: QuotaFileEntry[], now: number) => {
  const snapshots = readSnapshots(useAuthStore.getState().apiBase);
  for (const entry of entries) {
    const snapshot = snapshots[snapshotKey(entry)];
    const adapter = QUOTA_ADAPTERS[entry.type];
    const cacheKey = getQuotaCacheKey(entry.file);
    if (!snapshot || now - snapshot.at >= REFRESH_MS || getQuotaMap(adapter)[cacheKey]) continue;
    requestedAt.set(requestKey(entry), snapshot.at);
    getQuotaSetter(adapter)((prev) => ({ ...prev, [cacheKey]: snapshot.state }));
  }
};

const saveLoaded = (entries: QuotaFileEntry[]) => {
  const server = useAuthStore.getState().apiBase;
  const snapshots = { ...readSnapshots(server) };
  for (const entry of entries) {
    const state = getQuotaMap(QUOTA_ADAPTERS[entry.type])[getQuotaCacheKey(entry.file)];
    const at = requestedAt.get(requestKey(entry));
    if (state?.status === 'success' && at !== undefined) {
      snapshots[snapshotKey(entry)] = { at, state };
    }
  }
  writeSnapshots(server, snapshots);
};

export function useQuotaAutoLoad(
  entries: QuotaFileEntry[],
  loadQuota: (entries: QuotaFileEntry[], options: { silent: boolean }) => Promise<void>,
  isBusy: () => boolean,
  enabled: boolean
) {
  const loadDue = useCallback(() => {
    // A busy loader drops the call; the next check picks these accounts up.
    if (!enabled || isBusy() || document.visibilityState !== 'visible') return;
    const now = Date.now();
    restoreFresh(entries, now);
    const due = dueEntries(entries, now);
    if (due.length === 0) return;
    markRequested(due, now);
    void loadQuota(due, { silent: true });
  }, [enabled, entries, isBusy, loadQuota]);

  useEffect(() => {
    loadDue();
    document.addEventListener('visibilitychange', loadDue);
    return () => document.removeEventListener('visibilitychange', loadDue);
  }, [loadDue]);

  useEffect(
    () => (enabled ? useQuotaStore.subscribe(() => saveLoaded(entries)) : undefined),
    [enabled, entries]
  );

  useInterval(loadDue, enabled ? CHECK_MS : null);
}
