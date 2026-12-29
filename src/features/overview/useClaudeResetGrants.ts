import { useEffect, useState } from 'react';
import {
  readResetGrantsForCard,
  scheduleResetGrantRead,
} from '@/features/quota/providers/claude/resetGrantReads';
import type { AnthropicResetGrantStatus } from '@/services/api/claudeResetGrants';
import { useQuotaStore } from '@/stores';

type GrantStatuses = ReadonlyMap<string, AnthropicResetGrantStatus>;

const NO_GRANTS: GrantStatuses = new Map();

/** Unused manual resets by Claude account. Read-only: they are redeemed on the limits page. */
export function useClaudeResetGrants(authIndexes: string[]): GrantStatuses {
  const session = useQuotaStore((state) => state.cacheGeneration);
  const [grants, setGrants] = useState(NO_GRANTS);
  const key = authIndexes.join('\n');

  useEffect(() => {
    setGrants(NO_GRANTS);
    if (!key) return;
    let current = true;
    const cancel = scheduleResetGrantRead(
      () => {
        for (const authIndex of key.split('\n')) {
          void readResetGrantsForCard(authIndex).then(
            (status) => {
              if (current) setGrants((known) => new Map(known).set(authIndex, status));
            },
            // The hint is optional; the limits page reports read errors.
            () => undefined
          );
        }
      },
      () => current
    );
    return () => {
      current = false;
      cancel();
    };
  }, [key, session]);

  return grants;
}
