import { useCallback, useEffect, useRef, useState } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { apiClient, inFlightApi, type InFlightRequests } from '@/services/api';

const POLL_MS = 3_000;

/** Requests the proxy is working on right now; null while unknown. */
export function useInFlight(enabled: boolean): InFlightRequests | null {
  const [requests, setRequests] = useState<InFlightRequests | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (!enabled) {
      requestRef.current += 1;
      setRequests(null);
      return;
    }
    if (document.visibilityState !== 'visible') return;
    const requestId = ++requestRef.current;
    const revision = apiClient.getConnectionRevision();
    const result = await inFlightApi.get().catch(() => null);
    if (requestId === requestRef.current && revision === apiClient.getConnectionRevision()) {
      setRequests(result);
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);
  useInterval(() => void load(), enabled ? POLL_MS : null);

  return enabled ? requests : null;
}
