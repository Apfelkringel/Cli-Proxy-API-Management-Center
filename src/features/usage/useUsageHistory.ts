import { useCallback, useEffect, useRef, useState } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { apiClient, usageHistoryApi, type UsageHistory } from '@/services/api';
import { useAuthStore } from '@/stores';
import { MINUTE_MS } from '@/utils/time/durations';

const LONG_ROWS = 4000;

export interface HistoryState {
  fromMs: number;
  history: UsageHistory | null;
  error: string | null;
}

/**
 * A cached history fetched from an earlier or equal start instant already covers
 * `[fromMs, now]`, e.g. when midnight moves `fromMs` forward by one day.
 */
export function selectCurrentHistory(
  state: HistoryState | null,
  fromMs: number
): HistoryState | null {
  if (!state) return null;
  if (state.fromMs === fromMs) return state;
  if (state.history !== null && state.fromMs < fromMs) return state;
  return null;
}

/** Merge a fetch result while preserving cached coverage across midnight rollovers. */
export function reduceUsageHistory(
  previous: HistoryState | null,
  fromMs: number,
  result: { history: UsageHistory | null; error: string | null }
): HistoryState {
  if (result.history !== null) {
    return { fromMs, history: result.history, error: null };
  }
  const reusable = previous && previous.history !== null && previous.fromMs <= fromMs;
  return {
    fromMs: reusable ? previous.fromMs : fromMs,
    history: reusable ? previous.history : null,
    error: result.error,
  };
}

/** Hourly usage since fromMs, kept current while the page is visible. */
export function useUsageHistory(fromMs: number) {
  const connected = useAuthStore((state) => state.connectionStatus === 'connected');
  const [state, setState] = useState<HistoryState | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!connected) {
      setState(null);
      return;
    }
    const revision = apiClient.getConnectionRevision();
    const result = await usageHistoryApi.get(fromMs).then(
      (history) => ({ history, error: null }),
      (error: unknown) => ({
        history: null,
        error: error instanceof Error ? error.message : String(error),
      })
    );
    if (requestId !== requestRef.current || revision !== apiClient.getConnectionRevision()) return;
    setState((previous) => reduceUsageHistory(previous, fromMs, result));
  }, [connected, fromMs]);

  useEffect(() => {
    void load();
  }, [load]);

  const current = selectCurrentHistory(state, fromMs);
  // Long ranges are big to load and barely move within minutes.
  const isLong = (current?.history?.rows.length ?? 0) > LONG_ROWS;
  useInterval(
    () => {
      if (document.visibilityState === 'visible') void load();
    },
    connected ? (isLong ? 5 : 1) * MINUTE_MS : null
  );

  return {
    history: current?.history ?? null,
    error: current?.error ?? null,
    loading: connected && current === null,
    reload: load,
  };
}
