import { QuotaErrorMessage } from '@/features/quota/components/QuotaErrorMessage';
import { useCallback } from 'react';
import { useQuotaActions } from '@/features/quota/hooks/useQuotaActions';
import { useTranslation } from 'react-i18next';
import {
  captureQuotaCacheGeneration,
  commitIfQuotaCacheCurrent,
  useNotificationStore,
  useQuotaStore,
} from '@/stores';
import type { AuthFileItem, ClaudeQuotaState } from '@/types';
import { getStatusFromError } from '@/utils/quota';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import type { QuotaProviderType } from '@/features/authFiles/constants';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tooltip } from '@/components/ui/Tooltip';
import { IconRefreshCw } from '@/components/ui/icons';
import { quotaSnapshots } from '@/features/quota/quotaSnapshot';
import { bindQuotaClasses } from '@/features/quota/types';
import { QUOTA_ADAPTERS, type QuotaCardState } from '@/features/quota/providers';
import { hasClaudeUsageData } from '@/features/quota/providers/claude/data';
import styles from './AuthFileQuota.module.scss';

/** Bind the auth-file host's compact styles to the quota rendering contract. */
const compactQuotaClasses = bindQuotaClasses(styles, 'AuthFileQuota.module.scss');

const assertNever = (value: never): never => {
  throw new Error(`Unsupported quota type: ${value}`);
};

type QuotaMapUpdater = (
  updater: (prev: Record<string, QuotaCardState>) => Record<string, QuotaCardState>
) => void;

export type AuthFileQuotaSectionProps = {
  file: AuthFileItem;
  quotaType: QuotaProviderType;
  disableControls: boolean;
  /** Limits are about to load without a click. */
  autoLoad: boolean;
};

export function AuthFileQuotaSection(props: AuthFileQuotaSectionProps) {
  const { file, quotaType, disableControls, autoLoad } = props;
  const { t, i18n } = useTranslation();
  const showNotification = useNotificationStore((state) => state.showNotification);
  const { resetQuota, resettingQuotaName } = useQuotaActions(disableControls);
  const adapter = QUOTA_ADAPTERS[quotaType];
  const cacheKey = getQuotaCacheKey(file);
  const resettingQuota = resettingQuotaName === cacheKey;

  const quota = useQuotaStore((state) => {
    if (quotaType === 'antigravity')
      return state.antigravityQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'claude') return state.claudeQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'codex') return state.codexQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'devin') return state.devinQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'kimi') return state.kimiQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'copilot') return state.copilotQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'google-ultra') return state.googleUltraQuota[cacheKey];
    if (quotaType === 'meta') return state.metaQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'minimax') return state.minimaxQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'plugin') return state.pluginQuota[cacheKey] as QuotaCardState | undefined;
    if (quotaType === 'xai') return state.xaiQuota[cacheKey] as QuotaCardState | undefined;
    return assertNever(quotaType);
  });
  const retainedClaudeUsage =
    quotaType === 'claude' && hasClaudeUsageData(quota as ClaudeQuotaState | undefined);

  const updateQuotaState = useQuotaStore(
    (state) => state[adapter.storeSetter] as unknown as QuotaMapUpdater
  );

  const refreshQuotaForFile = useCallback(async () => {
    if (disableControls) return;
    if (file.disabled) return;
    if (quota?.status === 'loading' || resettingQuota) return;

    const cacheGeneration = captureQuotaCacheGeneration(file.name);

    updateQuotaState((prev) => ({
      ...prev,
      [cacheKey]: adapter.buildLoadingState(),
    }));

    try {
      const data = await adapter.fetchQuota(file, t);
      commitIfQuotaCacheCurrent(cacheGeneration, () => {
        updateQuotaState((prev) => ({
          ...prev,
          [cacheKey]: adapter.buildSuccessState(data),
        }));
        showNotification(t('auth_files.quota_refresh_success', { name: file.name }), 'success');
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t('common.unknown_error');
      const status = getStatusFromError(err);
      commitIfQuotaCacheCurrent(cacheGeneration, () => {
        updateQuotaState((prev) => ({
          ...prev,
          [cacheKey]: adapter.buildErrorState(message, status, err),
        }));
        showNotification(
          t('auth_files.quota_refresh_failed', { name: file.name, message }),
          'error'
        );
      });
    }
  }, [
    adapter,
    cacheKey,
    disableControls,
    file,
    quota?.status,
    resettingQuota,
    showNotification,
    t,
    updateQuotaState,
  ]);

  const pending = !quota && autoLoad && !file.disabled;
  const quotaStatus = pending ? 'loading' : (quota?.status ?? 'idle');
  const loadedAt = quotaSnapshots.loadedAt({ type: quotaType, file });
  const canRefreshQuota = !disableControls && !file.disabled && !resettingQuota;
  const canUseResetQuota = canRefreshQuota && quotaStatus !== 'loading';
  // Idle state already renders a clickable "click to refresh" prompt; only offer the
  // explicit refresh button once quota has been requested so it can be refreshed again.
  const showRefreshQuotaAction = quotaStatus !== 'idle';
  const showResetQuotaAction = quota !== undefined && Boolean(adapter.canResetQuota?.(quota));
  const resetQuotaAction =
    adapter.resetQuota && showResetQuotaAction ? (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className={styles.quotaResetCreditButton}
        onClick={() => resetQuota(file, adapter)}
        disabled={!canUseResetQuota}
        loading={resettingQuota}
        aria-label={t('codex_quota.reset_button')}
      >
        {!resettingQuota && <IconRefreshCw size={14} />}
        {t('codex_quota.reset_button')}
      </Button>
    ) : undefined;

  return (
    <div className={styles.quotaSection}>
      {quotaStatus === 'loading' ? (
        !retainedClaudeUsage && (
          <div role="status" aria-label={t(`${adapter.i18nPrefix}.loading`)}>
            <Skeleton height={64} rounded={8} />
          </div>
        )
      ) : quotaStatus === 'idle' ? (
        <button
          type="button"
          className={`${styles.quotaMessage} ${styles.quotaMessageAction}`}
          onClick={() => void refreshQuotaForFile()}
          disabled={!canRefreshQuota}
        >
          {t(`${adapter.i18nPrefix}.idle`)}
        </button>
      ) : quotaStatus === 'error' && quota ? (
        <div className={styles.quotaError}>
          <QuotaErrorMessage quota={quota} i18nPrefix={adapter.i18nPrefix} />
        </div>
      ) : quota && !retainedClaudeUsage ? (
        <adapter.Body quota={quota} classes={compactQuotaClasses} />
      ) : !retainedClaudeUsage ? (
        <div className={styles.quotaMessage}>{t(`${adapter.i18nPrefix}.idle`)}</div>
      ) : null}
      {retainedClaudeUsage && quota && <adapter.Body quota={quota} classes={compactQuotaClasses} />}
      {(showRefreshQuotaAction || resetQuotaAction) && (
        <div className={styles.quotaCardActions}>
          {resetQuotaAction}
          {loadedAt !== null && (
            <span className={styles.quotaAge}>
              {t('auth_files.cooldown_observed')}{' '}
              <time dateTime={new Date(loadedAt).toISOString()}>
                {new Date(loadedAt).toLocaleTimeString(i18n.language, {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            </span>
          )}
          {showRefreshQuotaAction && (
            <Tooltip content={t('auth_files.quota_refresh_hint')}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={styles.quotaRefreshButton}
                onClick={() => void refreshQuotaForFile()}
                disabled={!canRefreshQuota || quotaStatus === 'loading'}
                loading={quotaStatus === 'loading'}
                aria-label={t('auth_files.quota_refresh_single')}
              >
                {quotaStatus !== 'loading' && <IconRefreshCw size={14} />}
              </Button>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}
