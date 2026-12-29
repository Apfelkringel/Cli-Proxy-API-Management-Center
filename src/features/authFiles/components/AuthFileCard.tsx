import { useState, type CSSProperties } from 'react';
import { getAuthFileRefreshKey } from '@/features/authFiles/manualRefresh';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { SelectionCheckbox } from '@/components/ui/SelectionCheckbox';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  IconDownload,
  IconInfo,
  IconModelCluster,
  IconRefreshCw,
  IconSettings,
  IconTrash2,
} from '@/components/ui/icons';
import { ProviderArtwork } from '@/components/common/ProviderArtwork';
import { ProviderStatusBar } from '@/components/providers/ProviderStatusBar';
import type { AuthFileItem } from '@/types';
import { statusBarDataFromRecentRequests } from '@/utils/recentRequests';
import { formatDateTimeValue, formatFileSize } from '@/utils/format';
import {
  formatModified,
  getAuthFileIcon,
  getAuthFileStatusMessage,
  getThemeSurfaceIconBackground,
  hasAuthFileStatusWarning,
  getTypeLabel,
  isConfigKeyAccount,
  isRuntimeOnlyAuthFile,
  isThemeSurfaceIconProvider,
  normalizeProviderKey,
  supportsAuthFileManualRefresh,
  type AuthFileQuotaFilter,
  type ResolvedTheme,
} from '@/features/authFiles/constants';
import { deriveAuthFileIdentity } from '@/features/authFiles/identity';
import { readStatusMessage, resolveAuthFileQuotaType } from '@/features/authFiles/logic';
import type { AuthFileStatusBarData } from '@/features/authFiles/hooks/useAuthFilesStatusBarCache';
import { AuthFileQuotaSection } from '@/features/authFiles/components/AuthFileQuotaSection';
import { InfoTip, Tooltip } from '@/components/ui/Tooltip';
import { needsRecoverySignIn, recoverySignInLabel } from '../recoveryValue';
import { AuthFileCooldownSection } from './AuthFileCooldownSection';
import { getSiwcBindingStatus, supportsSiwcBinding } from '@/features/oauth/siwcBinding';
import { SiwcStatusBadge } from '@/features/oauth/components/SiwcStatusBadge';
import styles from './AuthFileCard.module.scss';

export type AuthFileCardProps = {
  file: AuthFileItem;
  compact: boolean;
  autoLoadQuota: boolean;
  /** Another card has the same account name. */
  showFileName: boolean;
  selected: boolean;
  resolvedTheme: ResolvedTheme;
  disableControls: boolean;
  deleting: string | null;
  statusUpdating: Record<string, boolean>;
  manualRefreshing: Record<string, boolean>;
  cooldownResetting: Record<string, boolean>;
  quotaFilterType: AuthFileQuotaFilter;
  statusBarCache: Map<string, AuthFileStatusBarData>;
  /** One-time entrance delay; null/undefined disables entrance motion. */
  entranceDelayMs?: number | null;
  onRecovery?: (file: AuthFileItem) => void;
  onShowModels: (file: AuthFileItem) => void;
  onDownload: (name: string) => void;
  onManualRefresh: (file: AuthFileItem) => void;
  onCooldownReset: (file: AuthFileItem) => void;
  onOpenPrefixProxyEditor: (file: AuthFileItem) => void;
  onDelete: (name: string) => void;
  onToggleStatus: (file: AuthFileItem, enabled: boolean) => void;
  onToggleSelect: (name: string) => void;
};

export function AuthFileCard(props: AuthFileCardProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    file,
    compact,
    autoLoadQuota,
    showFileName,
    selected,
    resolvedTheme,
    disableControls,
    deleting,
    statusUpdating,
    manualRefreshing,
    cooldownResetting,
    quotaFilterType,
    statusBarCache,
    entranceDelayMs,
    onShowModels,
    onDownload,
    onManualRefresh,
    onCooldownReset,
    onOpenPrefixProxyEditor,
    onDelete,
    onToggleStatus,
    onToggleSelect,
  } = props;

  const isRuntimeOnly = isRuntimeOnlyAuthFile(file);
  const isConfigKey = isConfigKeyAccount(file);
  const isDisplayOnly = file.displayOnly === true;
  const providerKey = normalizeProviderKey(String(file.type ?? file.provider ?? 'unknown'));
  const isAistudio = providerKey === 'aistudio';
  const showModelsButton = !isRuntimeOnly || isAistudio;
  const showManualRefreshButton = !isRuntimeOnly && supportsAuthFileManualRefresh(providerKey);
  const isManualRefreshing = manualRefreshing[getAuthFileRefreshKey(file)] === true;
  const typeLabel = getTypeLabel(t, providerKey);

  const quotaType = resolveAuthFileQuotaType(file, quotaFilterType);
  const showQuotaLayout =
    Boolean(quotaType) && (!isRuntimeOnly || isConfigKey || isDisplayOnly) && !compact;

  const successCount = file.successCount ?? 0;
  const failureCount = file.failureCount ?? 0;
  const authIndexKey = typeof file.authIndex === 'string' ? file.authIndex : null;
  const isCooldownResetting = Boolean(authIndexKey && cooldownResetting[authIndexKey]);
  const statusData =
    (authIndexKey && statusBarCache.get(authIndexKey)) ||
    statusBarDataFromRecentRequests(file.recentRequests ?? []);

  const rawStatusMessage = getAuthFileStatusMessage(file);
  const hasStatusWarning = hasAuthFileStatusWarning(file);
  // Only the backend's sign-in verdict earns a prompt. Its technical reason (the status
  // message) moves into the prompt's tip instead of a second warning above it.
  const needsSignIn = needsRecoverySignIn(file.recovery);
  const signInLabel = needsSignIn ? recoverySignInLabel(t, file.recovery) : '';
  const statusMessage = readStatusMessage(rawStatusMessage);
  // The pause and the limit below already say this; compact cards show no limit.
  const explainedByPause =
    !compact && statusMessage.usageLimit && Boolean(file.cooldownSnapshot?.records?.length);
  const showStatusWarning = Boolean(
    rawStatusMessage && hasStatusWarning && !needsSignIn && !explainedByPause
  );

  const priorityValue = Number.isSafeInteger(file.priority) ? file.priority : undefined;
  const weightValue = Number.isSafeInteger(file.weight) ? file.weight : undefined;
  const noteValue = typeof file.note === 'string' ? file.note.trim() : '';
  // Lead with account identity and use the file name as secondary text.
  const identity = deriveAuthFileIdentity(file);
  const accountLabel = identity.primary || file.name;
  const accountTitle = [
    identity.fullName,
    !isConfigKey && file.size ? formatFileSize(file.size) : '',
    isConfigKey || isDisplayOnly ? '' : `${t('auth_files.file_modified')}: ${formatModified(file)}`,
  ]
    .filter(Boolean)
    .join('\n');
  const hasTraffic = statusData.totalSuccess + statusData.totalFailure > 0;
  const siwcStatus = supportsSiwcBinding(file) ? getSiwcBindingStatus(file) : 'unbound';
  const siwcExpires = file.siwcExpiresAt
    ? formatDateTimeValue(file.siwcExpiresAt, i18n.language)
    : '';

  // Capture the entrance delay once so subsequent updates do not interrupt it.
  const [mountEntranceDelayMs] = useState<number | null>(entranceDelayMs ?? null);
  const cardClasses = [
    styles.card,
    compact ? styles.cardCompact : '',
    selected ? styles.cardSelected : '',
    file.disabled === true ? styles.cardDisabled : '',
    mountEntranceDelayMs != null ? styles.cardEnter : '',
  ]
    .filter(Boolean)
    .join(' ');
  const cardStyle =
    mountEntranceDelayMs != null
      ? ({ '--card-delay': `${mountEntranceDelayMs}ms` } as CSSProperties)
      : undefined;

  return (
    <article className={cardClasses} style={cardStyle}>
      <header className={styles.head}>
        <span
          className={styles.logo}
          style={
            isThemeSurfaceIconProvider(providerKey)
              ? { background: getThemeSurfaceIconBackground(resolvedTheme) }
              : undefined
          }
        >
          <ProviderArtwork
            provider={providerKey}
            src={getAuthFileIcon(providerKey, resolvedTheme)}
            className={styles.logoImage}
          >
            <span aria-hidden="true">{typeLabel.slice(0, 1).toUpperCase()}</span>
          </ProviderArtwork>
        </span>
        <div className={styles.identity}>
          <h3 className={styles.provider}>{typeLabel}</h3>
          {identity.primary !== typeLabel && (
            <Tooltip content={accountTitle}>
              <p className={styles.account}>{identity.primary}</p>
            </Tooltip>
          )}
          {isRuntimeOnly && (
            <p className={styles.account}>
              {t(
                isDisplayOnly
                  ? 'auth_files.type_display_only'
                  : isConfigKey
                    ? 'common.api_key'
                    : 'auth_files.type_virtual'
              )}
            </p>
          )}
          {showFileName && identity.secondary && (
            <p className={styles.fileName}>{identity.secondary}</p>
          )}
        </div>
        {!isRuntimeOnly && (
          <ToggleSwitch
            ariaLabel={t('auth_files.card_toggle', { name: file.name })}
            checked={!file.disabled}
            disabled={
              disableControls ||
              statusUpdating[getAuthFileRefreshKey(file)] === true ||
              isManualRefreshing
            }
            onChange={(value) => onToggleStatus(file, value)}
          />
        )}
      </header>

      {!compact && noteValue && (
        <Tooltip content={noteValue}>
          <p className={styles.note}>{noteValue}</p>
        </Tooltip>
      )}

      {showStatusWarning && (
        <Tooltip content={rawStatusMessage}>
          <div className={styles.warning}>
            <IconInfo className={styles.warningIcon} size={14} />
            <span>{statusMessage.text}</span>
          </div>
        </Tooltip>
      )}

      {needsSignIn && (
        <div className={styles.signIn}>
          <span className={styles.signInStatus}>
            <span className={styles.signInDot} aria-hidden="true" />
            {signInLabel}
          </span>
          {rawStatusMessage && <InfoTip content={rawStatusMessage} label={signInLabel} />}
          <button
            type="button"
            className={styles.signInAction}
            disabled={disableControls || !props.onRecovery}
            onClick={() => props.onRecovery?.(file)}
            aria-haspopup="dialog"
          >
            {t('recovery.sign_in')}
          </button>
        </div>
      )}

      <AuthFileCooldownSection
        snapshot={file.cooldownSnapshot}
        resetting={isCooldownResetting}
        resetDisabled={
          disableControls ||
          statusUpdating[getAuthFileRefreshKey(file)] === true ||
          isManualRefreshing
        }
        onReset={authIndexKey ? () => onCooldownReset(file) : undefined}
      />

      {siwcStatus !== 'unbound' && (
        <div className={styles.siwcRow}>
          <SiwcStatusBadge status={siwcStatus} />
          {siwcExpires && (
            <Tooltip content={file.siwcExpiresAt}>
              <span className={styles.siwcExpires}>
                {t('siwc.expires', { date: siwcExpires })}
              </span>
            </Tooltip>
          )}
        </div>
      )}

      {showQuotaLayout && quotaType && (
        <AuthFileQuotaSection
          file={file}
          quotaType={quotaType}
          disableControls={disableControls}
          autoLoad={autoLoadQuota}
        />
      )}

      {!isDisplayOnly && (
        <>
          <div className={styles.health}>
            <div className={styles.healthHead}>
              <span>{t('auth_files.card_requests')}</span>
              <span className={styles.healthCounts}>
                {successCount > 0 && (
                  <span className={styles.countOk}>
                    {t('stats.success')} {successCount.toLocaleString(i18n.language)}
                  </span>
                )}
                {failureCount > 0 && (
                  <span className={styles.countFail}>
                    {t('stats.failure')} {failureCount.toLocaleString(i18n.language)}
                  </span>
                )}
                {successCount + failureCount === 0 && <span>0</span>}
              </span>
            </div>
            {hasTraffic && <ProviderStatusBar statusData={statusData} styles={styles} />}
            {(priorityValue !== undefined || weightValue !== undefined) && (
              <div className={styles.metaRow}>
                {priorityValue !== undefined && (
                  <Tooltip content={t('auth_files.priority_hint')}>
                    <span className={styles.metaPriority}>
                      <span className={styles.metaMetricLabel}>
                        {t('auth_files.priority_display')}
                      </span>
                      <span>{priorityValue}</span>
                    </span>
                  </Tooltip>
                )}
                {weightValue !== undefined && (
                  <Tooltip content={t('auth_files.weight_tooltip')}>
                    <span className={styles.metaWeight}>
                      <span className={styles.metaMetricLabel}>
                        {t('auth_files.weight_display')}
                      </span>
                      <span>{weightValue}</span>
                    </span>
                  </Tooltip>
                )}
              </div>
            )}
          </div>

          <footer className={styles.actions}>
            <div className={styles.actionsMain}>
              {isConfigKey && (
                <Tooltip content={t('nav_meta.ai_providers')}>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate('/ai-providers')}
                  >
                    <IconSettings size={14} />
                    {t('nav.ai_providers')}
                  </Button>
                </Tooltip>
              )}
              {showModelsButton && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onShowModels(file)}
                  disabled={disableControls}
                >
                  <IconModelCluster size={14} />
                  {t('auth_files.models_button')}
                </Button>
              )}
              {!isRuntimeOnly && (
                <div className={styles.utilityActions}>
                  {showManualRefreshButton && (
                    <Tooltip content={t('auth_files.manual_refresh_button')}>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onManualRefresh(file)}
                        className={styles.iconButton}
                        aria-label={`${t('auth_files.manual_refresh_button')}: ${accountLabel}`}
                        disabled={
                          disableControls ||
                          file.disabled ||
                          statusUpdating[getAuthFileRefreshKey(file)] === true ||
                          isManualRefreshing
                        }
                      >
                        {isManualRefreshing ? (
                          <LoadingSpinner size={14} />
                        ) : (
                          <IconRefreshCw size={16} />
                        )}
                      </Button>
                    </Tooltip>
                  )}
                  <Tooltip content={t('auth_files.download_button')}>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onDownload(file.name)}
                      className={styles.iconButton}
                      aria-label={`${t('auth_files.download_button')}: ${accountLabel}`}
                      disabled={disableControls}
                    >
                      <IconDownload size={16} />
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('auth_files.prefix_proxy_button')}>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onOpenPrefixProxyEditor(file)}
                      className={styles.iconButton}
                      aria-label={`${t('auth_files.prefix_proxy_button')}: ${accountLabel}`}
                      disabled={disableControls || isManualRefreshing}
                    >
                      <IconSettings size={16} />
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('auth_files.delete_button')}>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => onDelete(file.name)}
                      className={styles.iconButton}
                      aria-label={`${t('auth_files.delete_button')}: ${accountLabel}`}
                      disabled={disableControls || deleting === file.name || isManualRefreshing}
                    >
                      {deleting === file.name ? (
                        <LoadingSpinner size={14} />
                      ) : (
                        <IconTrash2 size={16} />
                      )}
                    </Button>
                  </Tooltip>
                </div>
              )}
            </div>
            {!isRuntimeOnly && (
              <SelectionCheckbox
                checked={selected}
                onChange={() => onToggleSelect(file.name)}
                className={styles.selection}
                ariaLabel={t('auth_files.card_select', { name: file.name })}
                title={t('auth_files.card_select', { name: file.name })}
              />
            )}
          </footer>
        </>
      )}
    </article>
  );
}
