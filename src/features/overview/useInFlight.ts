import { useEffect, useState } from 'react';
import { apiClient, inFlightApi, type InFlightRequests } from '@/services/api';

const POLL_MS = 3_000;

export interface InFlightPollerDeps {
  fetchInFlight: () => Promise<InFlightRequests | null>;
  getRevision: () => number;
  isVisible: () => boolean;
  onResult: (result: InFlightRequests | null) => void;
  pollMs?: number;
  schedule?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancel?: (id: ReturnType<typeof setTimeout>) => void;
}

/**
 * Non-overlapping poller: waits for each request to settle before scheduling
 * the next tick, so responses slower than POLL_MS are never cancelled by overlap.
 */
export function createInFlightPoller({
  fetchInFlight,
  getRevision,
  isVisible,
  onResult,
  pollMs = POLL_MS,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (id) => clearTimeout(id),
}: InFlightPollerDeps) {
  let disposed = false;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  };

  const scheduleNext = () => {
    if (disposed) return;
    clearTimer();
    timer = schedule(() => {
      timer = null;
      void poll();
    }, pollMs);
  };

  const poll = async () => {
    if (disposed || inFlight) return;
    if (!isVisible()) return;
    clearTimer();
    inFlight = true;
    const revision = getRevision();
    let result: InFlightRequests | null;
    try {
      result = await fetchInFlight();
    } catch {
      result = null;
    } finally {
      inFlight = false;
    }
    if (disposed) return;
    if (revision === getRevision()) {
      onResult(result);
    }
    if (isVisible()) scheduleNext();
  };

  return {
    start() {
      void poll();
    },
    onVisibilityChange() {
      if (disposed) return;
      if (isVisible()) {
        if (!inFlight) void poll();
      } else {
        clearTimer();
      }
    },
    stop() {
      disposed = true;
      clearTimer();
    },
  };
}

/** Requests the proxy is working on right now; null while unknown. */
export function useInFlight(enabled: boolean): InFlightRequests | null {
  const [requests, setRequests] = useState<InFlightRequests | null>(null);

  useEffect(() => {
    if (!enabled) {
      setRequests(null);
      return;
    }
    const poller = createInFlightPoller({
      fetchInFlight: () => inFlightApi.get(),
      getRevision: () => apiClient.getConnectionRevision(),
      isVisible: () => document.visibilityState === 'visible',
      onResult: setRequests,
    });
    const handleVisibility = () => poller.onVisibilityChange();
    document.addEventListener('visibilitychange', handleVisibility);
    poller.start();
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      poller.stop();
    };
  }, [enabled]);

  return enabled ? requests : null;
}
