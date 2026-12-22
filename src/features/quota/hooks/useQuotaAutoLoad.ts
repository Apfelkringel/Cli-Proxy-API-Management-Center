/**
 * Keeps limits current without a click: on open and every five minutes, but
 * only while the page is visible, unless someone waits for a notification.
 * Shared bookkeeping stops the overview and the limits page from asking the
 * provider twice.
 */

import { useCallback, useEffect } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { useQuotaStore } from '@/stores';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import type { QuotaFileEntry } from '../logic';
import type { useQuotaBatchLoader } from './useQuotaBatchLoader';
import { QUOTA_REFRESH_MS, quotaSnapshots } from '../quotaSnapshot';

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

/** Neither asked for nor refreshed by hand within the last five minutes. */
const isDue = (entry: QuotaFileEntry, now: number) =>
  now - Math.max(requestedAt.get(requestKey(entry)) ?? 0, quotaSnapshots.loadedAt(entry) ?? 0) >=
  QUOTA_REFRESH_MS;

const dueEntries = (entries: QuotaFileEntry[], now: number): QuotaFileEntry[] =>
  loadsAutomatically(entries) ? entries.filter((entry) => isDue(entry, now)) : [];

export const markRequested = (entries: QuotaFileEntry[], now: number) =>
  entries.forEach((entry) => requestedAt.set(requestKey(entry), now));

export function useQuotaAutoLoad(
  entries: QuotaFileEntry[],
  { batchLoading, isBusy, loadQuota }: ReturnType<typeof useQuotaBatchLoader>,
  enabled: boolean,
  inBackground = false
) {
  const loadDue = useCallback(() => {
    // A busy loader drops the call; the effect below runs again once it is done.
    if (!enabled || isBusy()) return;
    if (!inBackground && document.visibilityState !== 'visible') return;
    const now = Date.now();
    const due = dueEntries(entries, now);
    if (due.length === 0) return;
    markRequested(due, now);
    void loadQuota(due, { silent: true });
  }, [enabled, entries, inBackground, isBusy, loadQuota]);

  // A changed account drops its numbers while the list itself may stay the same.
  const cacheGeneration = useQuotaStore((state) => state.cacheGeneration);
  const fileGenerations = useQuotaStore((state) => state.fileGenerations);

  // Accounts arrive from two sources, so some may turn up while others load.
  useEffect(() => {
    if (!batchLoading) loadDue();
  }, [batchLoading, cacheGeneration, fileGenerations, loadDue]);

  useEffect(() => {
    document.addEventListener('visibilitychange', loadDue);
    return () => document.removeEventListener('visibilitychange', loadDue);
  }, [loadDue]);

  useInterval(loadDue, enabled ? CHECK_MS : null);
}
