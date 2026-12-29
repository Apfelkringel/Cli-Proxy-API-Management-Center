/**
 * 单卡额度操作：刷新 + Codex 重置积分。
 * 流程 1:1 移植旧 QuotaSection（confirm modal、resetting Set 再入守卫、
 * generation + per-key sequence 守卫提交、成功/失败通知），仅把 config 换成 adapter。
 */

import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  captureQuotaCacheGeneration,
  commitIfQuotaCacheCurrent,
  useNotificationStore,
} from '@/stores';
import { confirmResetCredit } from '../providers/codex/confirmResetCredit';
import type { AuthFileItem, CodexQuotaState } from '@/types';
import { getStatusFromError } from '@/utils/quota';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { selectableResetCredits } from '@/utils/quota/resetCredits';
import { enrichQuotaInBackground } from '../quotaEnrichment';
import { getQuotaMap, getQuotaSetter, type QuotaAdapter, type QuotaCardState } from '../providers';
import { claimQuotaRequestSequence, isQuotaRequestSequenceCurrent } from './useQuotaBatchLoader';

const getQuotaState = (adapter: QuotaAdapter, file: AuthFileItem): QuotaCardState | undefined =>
  getQuotaMap(adapter)[getQuotaCacheKey(file)];

/**
 * Verify that the chosen credit is still selectable in the live quota state,
 * rather than comparing whole-object identity (which breaks after a silent refresh).
 */
export const isResetCreditStillSelectable = (
  quota: QuotaCardState | undefined,
  creditId: string,
  nowMs = Date.now()
): boolean => {
  if (!quota || quota.status !== 'success') return false;
  const credits = (quota as CodexQuotaState).rateLimitResetCredits ?? [];
  return selectableResetCredits(credits, nowMs).some(({ id }) => id === creditId);
};

export function useQuotaActions(disableControls: boolean) {
  const { t } = useTranslation();
  const showNotification = useNotificationStore((state) => state.showNotification);
  const [resettingQuotaKeys, setResettingQuotaKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const resettingKeysRef = useRef<Set<string>>(new Set());

  const startResetting = useCallback((cacheKey: string) => {
    resettingKeysRef.current.add(cacheKey);
    setResettingQuotaKeys((prev) => {
      if (prev.has(cacheKey)) return prev;
      const next = new Set(prev);
      next.add(cacheKey);
      return next;
    });
  }, []);

  const stopResetting = useCallback((cacheKey: string) => {
    resettingKeysRef.current.delete(cacheKey);
    setResettingQuotaKeys((prev) => {
      if (!prev.has(cacheKey)) return prev;
      const next = new Set(prev);
      next.delete(cacheKey);
      return next;
    });
  }, []);

  const refreshQuota = useCallback(
    async (file: AuthFileItem, adapter: QuotaAdapter) => {
      if (disableControls || file.disabled) return;
      const cacheKey = getQuotaCacheKey(file);
      if (resettingKeysRef.current.has(cacheKey)) return;
      if (getQuotaState(adapter, file)?.status === 'loading') return;
      const cacheGeneration = captureQuotaCacheGeneration(file.name);
      const seq = claimQuotaRequestSequence(adapter.type, cacheKey);
      const setQuota = getQuotaSetter(adapter);

      setQuota((prev) => ({
        ...prev,
        [cacheKey]: adapter.buildLoadingState(),
      }));

      try {
        const data = await adapter.fetchQuota(file, t, { silent: false, allowChatProbe: true });
        if (!isQuotaRequestSequenceCurrent(adapter.type, cacheKey, seq)) return;
        commitIfQuotaCacheCurrent(cacheGeneration, () => {
          const successState = adapter.buildSuccessState(data);
          setQuota((prev) => ({
            ...prev,
            [cacheKey]: successState,
          }));
          void enrichQuotaInBackground(adapter, file, data, successState, t);
          showNotification(t('auth_files.quota_refresh_success', { name: file.name }), 'success');
        });
      } catch (err: unknown) {
        if (!isQuotaRequestSequenceCurrent(adapter.type, cacheKey, seq)) return;
        const message = err instanceof Error ? err.message : t('common.unknown_error');
        const status = getStatusFromError(err);
        commitIfQuotaCacheCurrent(cacheGeneration, () => {
          setQuota((prev) => ({
            ...prev,
            [cacheKey]: adapter.buildErrorState(message, status, err),
          }));
          showNotification(
            t('auth_files.quota_refresh_failed', { name: file.name, message }),
            'error'
          );
        });
      }
    },
    [disableControls, showNotification, t]
  );

  const resetQuota = useCallback(
    (file: AuthFileItem, adapter: QuotaAdapter) => {
      const resetQuotaFn = adapter.resetQuota;
      if (!resetQuotaFn) return;
      if (disableControls || file.disabled) return;
      const cacheKey = getQuotaCacheKey(file);
      const quota = getQuotaState(adapter, file);
      if (quota?.status === 'loading' || resettingKeysRef.current.has(cacheKey)) return;

      confirmResetCredit(file, quota, t, async (creditId) => {
        if (resettingKeysRef.current.has(cacheKey)) return;
        // Recheck that the chosen credit is still available and unexpired in live state.
        if (!isResetCreditStillSelectable(getQuotaState(adapter, file), creditId)) {
          showNotification(t('codex_quota.reset_credit_unavailable'), 'warning');
          return;
        }
        const cacheGeneration = captureQuotaCacheGeneration(file.name);
        const seq = claimQuotaRequestSequence(adapter.type, cacheKey);
        const setQuota = getQuotaSetter(adapter);
        startResetting(cacheKey);
        try {
          const state = await resetQuotaFn(file, t, creditId);
          if (!isQuotaRequestSequenceCurrent(adapter.type, cacheKey, seq)) return;
          commitIfQuotaCacheCurrent(cacheGeneration, () => {
            setQuota((prev) => ({
              ...prev,
              [cacheKey]: state,
            }));
            if (state.status === 'error') {
              showNotification(state.error ?? t('common.unknown_error'), 'warning');
            } else {
              showNotification(t('codex_quota.reset_success', { name: file.name }), 'success');
            }
          });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : t('common.unknown_error');
          commitIfQuotaCacheCurrent(cacheGeneration, () => {
            showNotification(t('codex_quota.reset_failed', { name: file.name, message }), 'error');
          });
        } finally {
          stopResetting(cacheKey);
        }
      });
    },
    [disableControls, showNotification, startResetting, stopResetting, t]
  );

  const resettingQuotaName = resettingQuotaKeys.values().next().value ?? null;

  return { resettingQuotaKeys, resettingQuotaName, refreshQuota, resetQuota };
}
