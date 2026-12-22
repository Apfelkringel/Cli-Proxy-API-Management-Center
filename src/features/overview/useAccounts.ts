import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, authFilesApi } from '@/services/api';
import { useAuthStore, useConfigStore } from '@/stores';
import type { AuthFileItem } from '@/types/authFile';

/** The signed-in accounts and the configuration, loaded once and again on refresh. */
export function useAccounts() {
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const config = useConfigStore((state) => state.config);
  const fetchConfig = useConfigStore((state) => state.fetchConfig);
  const connected = connectionStatus === 'connected';

  const [authFiles, setAuthFiles] = useState<AuthFileItem[] | null>(null);
  const requestRef = useRef(0);

  const loadAuthFiles = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!connected) {
      setAuthFiles(null);
      return;
    }
    const revision = apiClient.getConnectionRevision();
    const files = await authFilesApi.list().then(
      (response) => response.files,
      () => null
    );
    if (requestId === requestRef.current && revision === apiClient.getConnectionRevision()) {
      setAuthFiles(files);
    }
  }, [connected]);

  useEffect(() => {
    void loadAuthFiles();
    if (connected) void fetchConfig().catch(() => undefined);
  }, [connected, fetchConfig, loadAuthFiles]);

  const refresh = useCallback(async () => {
    if (connected) await Promise.allSettled([fetchConfig(true), loadAuthFiles()]);
  }, [connected, fetchConfig, loadAuthFiles]);

  return { connected, connectionStatus, authFiles, config, refresh };
}
