/**
 * Keeps limits current without a click: on open and every five minutes, but
 * only while the page is visible. Shared bookkeeping stops the overview and
 * the limits page from asking the provider twice.
 */

import { useCallback, useEffect } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { useQuotaStore } from '@/stores';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import type { QuotaFileEntry } from '../logic';
import { createQuotaSnapshots } from '../quotaSnapshot';

const REFRESH_MS = 5 * 60_000;
const CHECK_MS = 30_000;
/** Bigger installations keep click-to-load, so no provider sees a burst of requests. */
const MAX_AUTO_ACCOUNTS = 12;

const requestedAt = new Map<string, number>();
const snapshots = createQuotaSnapshots();

const requestKey = (entry: QuotaFileEntry) => {
  const { cacheGeneration, fileGenerations } = useQuotaStore.getState();
  const generation = `${cacheGeneration}.${fileGenerations[entry.file.name] ?? 0}`;
  return `${generation}:${entry.type}:${getQuotaCacheKey(entry.file)}`;
};

export const loadsAutomatically = (entries: QuotaFileEntry[]) =>
  entries.length <= MAX_AUTO_ACCOUNTS;

/** Neither asked for nor refreshed by hand within the last five minutes. */
const isDue = (entry: QuotaFileEntry, now: number) =>
  now - Math.max(requestedAt.get(requestKey(entry)) ?? 0, snapshots.loadedAt(entry) ?? 0) >=
  REFRESH_MS;

const dueEntries = (entries: QuotaFileEntry[], now: number): QuotaFileEntry[] =>
  loadsAutomatically(entries) ? entries.filter((entry) => isDue(entry, now)) : [];

export const markRequested = (entries: QuotaFileEntry[], now: number) =>
  entries.forEach((entry) => requestedAt.set(requestKey(entry), now));

export function useQuotaAutoLoad(
  entries: QuotaFileEntry[],
  loadQuota: (entries: QuotaFileEntry[], options: { silent: boolean }) => Promise<void>,
  isBusy: () => boolean,
  enabled: boolean
) {
  const loadDue = useCallback(() => {
    // A busy loader drops the call; the next check picks these accounts up.
    if (!enabled || isBusy() || document.visibilityState !== 'visible') return;
    // The account list is still loading; restoring now would find no match.
    if (entries.length === 0) return;
    const now = Date.now();
    snapshots.start(entries, REFRESH_MS);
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

  useInterval(loadDue, enabled ? CHECK_MS : null);
}
