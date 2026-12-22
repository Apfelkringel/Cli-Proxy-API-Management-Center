import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { IconEllipsis, IconRefreshCw, IconUpload } from '@/components/ui/icons';
import { useDismiss } from '@/hooks/useDismiss';
import { useRevealGroup } from '@/hooks/motion';
import styles from './VaultHeader.module.scss';

export type VaultHeaderProps = {
  syncingModelCatalog?: boolean;
  onSyncModelCatalog?: () => void;
  modelCatalogSyncDisabled?: boolean;
  totalCount: number;
  activeCount: number;
  problemCount: number;
  loading: boolean;
  refreshing: boolean;
  uploading: boolean;
  disableControls: boolean;
  onUpload: () => void;
  onRefresh: () => void;
  refreshingCredentials?: boolean;
  credentialRefreshDisabled?: boolean;
  onRefreshCredentials?: () => void;
};

/** 凭证库头部：标题 + 计数行 + 动作区；少用的动作收进「更多」菜单。 */
export function VaultHeader(props: VaultHeaderProps) {
  const {
    syncingModelCatalog = false,
    onSyncModelCatalog,
    modelCatalogSyncDisabled = false,
    totalCount,
    activeCount,
    problemCount,
    loading,
    refreshing,
    uploading,
    disableControls,
    onUpload,
    onRefresh,
    refreshingCredentials = false,
    credentialRefreshDisabled = false,
    onRefreshCredentials,
  } = props;
  const { t } = useTranslation();
  const revealRef = useRevealGroup<HTMLElement>();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(menuRef, menuOpen, () => setMenuOpen(false));
  const run = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };

  return (
    <header className={styles.header} ref={revealRef}>
      <div className={styles.copy}>
        <h1 className={styles.title} data-reveal>
          {t('auth_files.title')}
        </h1>
        <p className={styles.meta} data-reveal>
          <span className={styles.metaTotal}>
            {t('auth_files.meta_total', { count: totalCount })}
          </span>
          <span className={styles.metaDot} aria-hidden="true">
            ·
          </span>
          <span className={activeCount > 0 ? styles.metaActive : styles.metaMuted}>
            {t('auth_files.meta_active', { count: activeCount })}
          </span>
          {problemCount > 0 && (
            <>
              <span className={styles.metaDot} aria-hidden="true">
                ·
              </span>
              <span className={styles.metaProblem}>
                {t('auth_files.meta_problem', { count: problemCount })}
              </span>
            </>
          )}
        </p>
      </div>
      <div className={styles.actions} data-reveal>
        <button
          type="button"
          className={styles.ghostAction}
          onClick={onRefresh}
          disabled={loading || refreshing}
        >
          <IconRefreshCw size={14} className={refreshing ? styles.spinning : undefined} />
          {t('common.refresh')}
        </button>
        {(onSyncModelCatalog || onRefreshCredentials) && (
          <div className={styles.more} ref={menuRef}>
            <button
              type="button"
              className={styles.ghostAction}
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              aria-label={t('auth_files.more_actions')}
              title={t('auth_files.more_actions')}
            >
              {syncingModelCatalog || refreshingCredentials ? (
                <LoadingSpinner size={16} />
              ) : (
                <IconEllipsis size={16} />
              )}
            </button>
            {menuOpen && (
              <div className={styles.menu}>
                {onRefreshCredentials && (
                  <button
                    type="button"
                    onClick={run(onRefreshCredentials)}
                    disabled={
                      disableControls ||
                      loading ||
                      refreshingCredentials ||
                      credentialRefreshDisabled
                    }
                  >
                    {t('auth_files.refresh_all_button')}
                  </button>
                )}
                {onSyncModelCatalog && (
                  <button
                    type="button"
                    onClick={run(onSyncModelCatalog)}
                    disabled={modelCatalogSyncDisabled || syncingModelCatalog}
                  >
                    {t('auth_files.sync_catalog_button')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        <button
          type="button"
          className={styles.primaryAction}
          onClick={onUpload}
          disabled={disableControls || uploading}
        >
          {uploading ? <LoadingSpinner size={14} /> : <IconUpload size={15} />}
          {t('auth_files.upload_button')}
        </button>
      </div>
    </header>
  );
}
