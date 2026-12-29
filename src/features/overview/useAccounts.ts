import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, authFilesApi } from '@/services/api';
import { useAuthStore, useConfigStore } from '@/stores';
import type { AuthFileItem } from '@/types/authFile';

export interface AuthFilesState {
  files: AuthFileItem[] | null;
  error: string | null;
}

export type AuthFilesFetchResult =
  | { ok: true; files: AuthFileItem[] }
  | { ok: false; error: string };

/** Keep previously loaded accounts on a transient refresh error instead of clearing the page. */
export function reduceAuthFilesFetch(
  previous: AuthFilesState,
  result: AuthFilesFetchResult
): AuthFilesState {
  if (result.ok) return { files: result.files, error: null };
  return { files: previous.files, error: result.error };
}

const EMPTY_STATE: AuthFilesState = { files: null, error: null };

/** The signed-in accounts and the configuration, loaded once and again on refresh. */
export function useAccounts() {
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const config = useConfigStore((state) => state.config);
  const fetchConfig = useConfigStore((state) => state.fetchConfig);
  const connected = connectionStatus === 'connected';

  const [state, setState] = useState<AuthFilesState>(EMPTY_STATE);
  const requestRef = useRef(0);

  const loadAuthFiles = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!connected) {
      setState(EMPTY_STATE);
      return;
    }
    const revision = apiClient.getConnectionRevision();
    const result: AuthFilesFetchResult = await authFilesApi.list().then(
      (response) => ({ ok: true as const, files: response.files }),
      (err: unknown) => ({
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    if (requestId === requestRef.current && revision === apiClient.getConnectionRevision()) {
      setState((previous) => reduceAuthFilesFetch(previous, result));
    }
  }, [connected]);

  useEffect(() => {
    void loadAuthFiles();
    if (connected) void fetchConfig().catch(() => undefined);
  }, [connected, fetchConfig, loadAuthFiles]);

  const refresh = useCallback(async () => {
    if (connected) await Promise.allSettled([fetchConfig(true), loadAuthFiles()]);
  }, [connected, fetchConfig, loadAuthFiles]);

  return {
    connected,
    connectionStatus,
    authFiles: state.files,
    authFilesError: state.error,
    config,
    refresh,
  };
}
