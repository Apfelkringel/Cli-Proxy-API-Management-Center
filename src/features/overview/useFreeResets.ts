import { useEffect, useMemo, useState } from 'react';
import type { QuotaFileEntry } from '@/features/quota/logic';
import type { QuotaCardState } from '@/features/quota/providers';
import {
  readResetGrantsForCard,
  scheduleResetGrantRead,
} from '@/features/quota/providers/claude/resetGrantReads';
import type { AnthropicResetGrant } from '@/services/api/claudeResetGrants';
import type { CodexQuotaState } from '@/types';
import { useAuthStore, useQuotaStore } from '@/stores';
import { normalizeAuthIndex } from '@/utils/quota';
import { freeResets, type FreeResets } from './limitModel';

const NO_GRANTS: AnthropicResetGrant[] = [];

/** Unused manual resets of an account. Read-only: they are redeemed on the limits page. */
export function useFreeResets(
  entry: QuotaFileEntry,
  quota: QuotaCardState | undefined,
  now: number
): FreeResets | null {
  const connected = useAuthStore((state) => state.connectionStatus === 'connected');
  const session = useQuotaStore((state) => state.cacheGeneration);
  const claudeIndex =
    connected && entry.type === 'claude'
      ? normalizeAuthIndex(entry.file.auth_index ?? entry.file.authIndex)
      : null;
  const [grants, setGrants] = useState<AnthropicResetGrant[]>(NO_GRANTS);

  useEffect(() => {
    setGrants(NO_GRANTS);
    if (!claudeIndex) return;
    let current = true;
    const cancel = scheduleResetGrantRead(
      () => {
        void readResetGrantsForCard(claudeIndex).then(
          (status) => {
            if (current) setGrants(status.grants);
          },
          // The hint is optional; the limits page reports read errors.
          () => undefined
        );
      },
      () => current
    );
    return () => {
      current = false;
      cancel();
    };
  }, [claudeIndex, session]);

  return useMemo(() => {
    if (entry.type === 'claude') {
      return freeResets(
        grants.map((grant) => ({ count: grant.resetsLeft, expiresAt: grant.endsAt })),
        now
      );
    }
    if (entry.type === 'codex') {
      const credits = (quota as unknown as CodexQuotaState | undefined)?.rateLimitResetCredits;
      return freeResets(
        (credits ?? []).map((credit) => ({
          count: credit.status === 'available' ? 1 : 0,
          expiresAt: credit.expiresAt,
        })),
        now
      );
    }
    return null;
  }, [entry.type, grants, quota, now]);
}
