/**
 * 混合提供商批量额度加载（原 useQuotaLoader 的跨分区泛化）。
 *
 * 保留的守卫：
 * - loadingRef：并发批量加载去重；
 * - requestIdRef + per-key sequence：防止旧批量/自动刷新覆盖较新的单卡刷新或重置；
 * - cacheGeneration：断线重连后过期请求不得写入新会话缓存；
 * - silent 错误保留：静默刷新失败时保留已展示的成功额度。
 * 提交按 provider 分组进行 —— 快的提供商先落地，不等慢的。
 */

import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { captureQuotaCacheGeneration, commitIfQuotaCacheCurrent } from '@/stores';
import { getStatusFromError } from '@/utils/quota';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import type { QuotaFileEntry } from '../logic';
import {
  QUOTA_ADAPTERS,
  getQuotaMap,
  getQuotaSetter,
  type QuotaAdapter,
  type QuotaCardState,
} from '../providers';
import type { AuthFileItem } from '@/types';
import { enrichQuotaInBackground } from '../quotaEnrichment';
import type { QuotaProviderType } from '../providers/types';

/** Monotonic per-(provider, cacheKey) sequence so stale responses never overwrite newer writes. */
const quotaKeySequences = new Map<string, number>();

const sequenceKey = (type: QuotaProviderType, cacheKey: string) => `${type}:${cacheKey}`;

export const claimQuotaRequestSequence = (type: QuotaProviderType, cacheKey: string): number => {
  const key = sequenceKey(type, cacheKey);
  const next = (quotaKeySequences.get(key) ?? 0) + 1;
  quotaKeySequences.set(key, next);
  return next;
};

export const isQuotaRequestSequenceCurrent = (
  type: QuotaProviderType,
  cacheKey: string,
  seq: number
): boolean => quotaKeySequences.get(sequenceKey(type, cacheKey)) === seq;

export const resetQuotaRequestSequences = () => {
  quotaKeySequences.clear();
};

/** Resets in flight. A refresh started meanwhile would supersede the reset and lose its result. */
const runningQuotaResets = new Set<string>();

export const beginQuotaReset = (type: QuotaProviderType, cacheKey: string) =>
  runningQuotaResets.add(sequenceKey(type, cacheKey));

export const endQuotaReset = (type: QuotaProviderType, cacheKey: string) =>
  runningQuotaResets.delete(sequenceKey(type, cacheKey));

export const isQuotaResetRunning = (type: QuotaProviderType, cacheKey: string) =>
  runningQuotaResets.has(sequenceKey(type, cacheKey));

const isSettled = (state: QuotaCardState | undefined) =>
  state?.status === 'success' || state?.status === 'error';

/** Whether a batch may refresh this card now. */
export const isBatchTarget = (
  adapter: Pick<QuotaAdapter, 'type' | 'refreshesSilently'>,
  file: AuthFileItem,
  state: QuotaCardState | undefined,
  silent: boolean
): boolean => {
  if (isQuotaResetRunning(adapter.type, getQuotaCacheKey(file))) return false;
  if (!silent) return true;
  if (state?.status === 'loading') return false;
  return !isSettled(state) || (adapter.refreshesSilently?.(file) ?? true);
};

export type BatchFetchResult = {
  name: string;
  cacheKey: string;
  seq: number;
} & ({ status: 'success'; data: unknown } | { status: 'error'; errorState: QuotaCardState });

export function applyBatchQuotaResults(
  prev: Record<string, QuotaCardState>,
  type: QuotaProviderType,
  results: readonly BatchFetchResult[],
  buildSuccessState: (data: unknown) => QuotaCardState,
  {
    silent,
    canCommit = () => true,
    isCurrentSequence = isQuotaRequestSequenceCurrent,
  }: {
    silent: boolean;
    canCommit?: (fileName: string) => boolean;
    isCurrentSequence?: (provider: QuotaProviderType, cacheKey: string, seq: number) => boolean;
  }
): {
  nextState: Record<string, QuotaCardState>;
  committedStates: Map<string, QuotaCardState>;
} {
  const nextState = { ...prev };
  const committedStates = new Map<string, QuotaCardState>();

  results.forEach((result) => {
    if (!isCurrentSequence(type, result.cacheKey, result.seq)) return;
    if (!canCommit(result.name)) return;
    if (silent && result.status === 'error' && prev[result.cacheKey]?.status === 'success') {
      return;
    }
    const next = result.status === 'success' ? buildSuccessState(result.data) : result.errorState;
    nextState[result.cacheKey] = next;
    committedStates.set(result.cacheKey, next);
  });

  return { nextState, committedStates };
}

export function useQuotaBatchLoader() {
  const { t } = useTranslation();
  const [batchLoading, setBatchLoading] = useState(false);
  const loadingRef = useRef(false);
  const requestIdRef = useRef(0);

  const loadQuota = useCallback(
    /** `silent` keeps shown numbers in place until the new ones arrive. */
    async (targets: QuotaFileEntry[], { silent = false } = {}) => {
      if (loadingRef.current) return;
      if (targets.length === 0) return;
      loadingRef.current = true;
      const requestId = ++requestIdRef.current;
      const cacheGeneration = captureQuotaCacheGeneration();
      setBatchLoading(true);

      try {
        const groups = new Map<QuotaProviderType, QuotaFileEntry[]>();
        targets.forEach((entry) => {
          const group = groups.get(entry.type) ?? [];
          group.push(entry);
          groups.set(entry.type, group);
        });

        await Promise.all(
          Array.from(groups.entries()).map(async ([type, entries]) => {
            const adapter = QUOTA_ADAPTERS[type];
            const setQuota = getQuotaSetter(adapter);
            const currentMap = getQuotaMap(adapter);
            const activeEntries = entries.filter(({ file }) =>
              isBatchTarget(adapter, file, currentMap[getQuotaCacheKey(file)], silent)
            );
            if (activeEntries.length === 0) return;

            const sequences = new Map<string, number>();
            activeEntries.forEach(({ file }) => {
              const key = getQuotaCacheKey(file);
              sequences.set(key, claimQuotaRequestSequence(type, key));
            });

            commitIfQuotaCacheCurrent(cacheGeneration, () => {
              setQuota((prev) => {
                const nextState = { ...prev };
                activeEntries.forEach(({ file }) => {
                  const key = getQuotaCacheKey(file);
                  const seq = sequences.get(key);
                  if (seq === undefined || !isQuotaRequestSequenceCurrent(type, key, seq)) return;
                  if (silent && prev[key]?.status === 'success') return;
                  nextState[key] = adapter.buildLoadingState();
                });
                return nextState;
              });
            });

            const results = await Promise.all(
              activeEntries.map(async ({ file }): Promise<BatchFetchResult> => {
                const cacheKey = getQuotaCacheKey(file);
                const seq = sequences.get(cacheKey) ?? 0;
                try {
                  const data = await adapter.fetchQuota(file, t, {
                    allowChatProbe: !silent || !isSettled(currentMap[cacheKey]),
                  });
                  return { name: file.name, cacheKey, seq, status: 'success', data };
                } catch (err: unknown) {
                  const message = err instanceof Error ? err.message : t('common.unknown_error');
                  return {
                    name: file.name,
                    cacheKey,
                    seq,
                    status: 'error',
                    errorState: adapter.buildErrorState(message, getStatusFromError(err), err),
                  };
                }
              })
            );

            if (requestId !== requestIdRef.current) return;

            let committedStates = new Map<string, QuotaCardState>();
            setQuota((prev) => {
              const applied = applyBatchQuotaResults(
                prev,
                type,
                results,
                (data) => adapter.buildSuccessState(data),
                {
                  silent,
                  canCommit: (fileName) =>
                    commitIfQuotaCacheCurrent(cacheGeneration, () => {}, fileName),
                }
              );
              committedStates = applied.committedStates;
              return applied.nextState;
            });
            results.forEach((result, index) => {
              const state = committedStates.get(result.cacheKey);
              if (result.status === 'success' && state) {
                void enrichQuotaInBackground(
                  adapter,
                  activeEntries[index].file,
                  result.data,
                  state,
                  t
                );
              }
            });
          })
        );
      } finally {
        if (requestId === requestIdRef.current) {
          setBatchLoading(false);
          loadingRef.current = false;
        }
      }
    },
    [t]
  );

  /** Unlike `batchLoading`, already true within the commit that starts a batch. */
  const isBusy = useCallback(() => loadingRef.current, []);

  return { batchLoading, isBusy, loadQuota };
}
