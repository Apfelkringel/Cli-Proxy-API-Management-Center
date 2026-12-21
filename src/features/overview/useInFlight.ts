import { useCallback, useEffect, useState } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { inFlightApi, type InFlightRequests } from '@/services/api';

const POLL_MS = 3_000;

/** Requests the proxy is working on right now; null while unknown. */
export function useInFlight(enabled: boolean): InFlightRequests | null {
  const [requests, setRequests] = useState<InFlightRequests | null>(null);

  const load = useCallback(async () => {
    if (!enabled || document.visibilityState !== 'visible') return;
    try {
      setRequests(await inFlightApi.get());
    } catch {
      setRequests(null);
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);
  useInterval(() => void load(), enabled ? POLL_MS : null);

  return enabled ? requests : null;
}
