import { useCallback, useEffect, useRef, useState } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { apiClient, usageHistoryApi, type UsageHistory } from '@/services/api';
import { useAuthStore } from '@/stores';
import { MINUTE_MS } from '@/utils/time/durations';

const LONG_ROWS = 4000;

interface HistoryState {
  fromMs: number;
  history: UsageHistory | null;
  error: string | null;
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
    setState((previous) => ({
      fromMs,
      // A failed refresh keeps the numbers that are already on the screen.
      history: result.history ?? (previous?.fromMs === fromMs ? previous.history : null),
      error: result.error,
    }));
  }, [connected, fromMs]);

  useEffect(() => {
    void load();
  }, [load]);

  const current = state?.fromMs === fromMs ? state : null;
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
