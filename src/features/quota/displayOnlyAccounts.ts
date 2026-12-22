/**
 * Accounts whose limits are shown although the proxy sends them no requests.
 * There is no credential behind them, so they are runtime-only.
 */

import { useEffect, useState } from 'react';
import { apiClient } from '@/services/api/client';
import { limitSourcesApi } from '@/services/api/limitSources';
import { useAuthStore } from '@/stores';
import type { AuthFileItem } from '@/types';

const NONE: AuthFileItem[] = [];

export const displayOnlyAccounts = (sources: string[]): AuthFileItem[] =>
  sources.includes('antigravity')
    ? [
        {
          name: 'Antigravity',
          type: 'antigravity',
          provider: 'antigravity',
          runtimeOnly: true,
          displayOnly: true,
        },
      ]
    : NONE;

let cache: { revision: number; accounts: Promise<AuthFileItem[]> } | null = null;

/** Asked once per connection; without an answer there is just nothing to show. */
const loadAccounts = (): Promise<AuthFileItem[]> => {
  const revision = apiClient.getConnectionRevision();
  if (cache?.revision !== revision) {
    cache = {
      revision,
      accounts: limitSourcesApi.list().then(displayOnlyAccounts, () => NONE),
    };
  }
  return cache.accounts;
};

export function useDisplayOnlyAccounts(): AuthFileItem[] {
  const connected = useAuthStore((state) => state.connectionStatus === 'connected');
  const [accounts, setAccounts] = useState(NONE);

  useEffect(() => {
    if (!connected) return;
    let current = true;
    void loadAccounts().then((loaded) => {
      if (current) setAccounts(loaded);
    });
    return () => {
      current = false;
    };
  }, [connected]);

  return connected ? accounts : NONE;
}
