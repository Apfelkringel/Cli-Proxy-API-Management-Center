/**
 * Start page: how much is left, does it last, and what runs right now.
 */

import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { BRAND_NAME } from '@/brand';
import { ThroughputChart } from '@/features/dashboard/components/ThroughputChart';
import { useDashboardOverview } from '@/features/dashboard/hooks/useDashboardOverview';
import { providerLabel } from '@/features/dashboard/utils';
import {
  loadsAutomatically,
  markRequested,
  useQuotaAutoLoad,
} from '@/features/quota/hooks/useQuotaAutoLoad';
import { useQuotaBatchLoader } from '@/features/quota/hooks/useQuotaBatchLoader';
import { classifyQuotaFiles, type QuotaFileEntry } from '@/features/quota/logic';
import { QUOTA_ADAPTERS } from '@/features/quota/providers';
import type { QuotaStore } from '@/features/quota/providers/types';
import { useRevealGroup } from '@/hooks/motion';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useInterval } from '@/hooks/useInterval';
import { useNow } from '@/hooks/useNow';
import { useAuthStore, useNotificationStore, useQuotaStore } from '@/stores';
import { copyToClipboard } from '@/utils/clipboard';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { MINUTE_MS } from '@/utils/time/durations';
import { AccountCard } from './AccountCard';
import {
  decisiveStatuses,
  elapsedShare,
  limitStatuses,
  limitWindows,
  overallVerdict,
  scarcestStatus,
} from './limitModel';
import { formatDuration, formatMoment } from './time';
import { useInFlight } from './useInFlight';
import { windowName } from './windowName';
import styles from './OverviewPage.module.scss';

const EMPTY_FILES: never[] = [];

const setTabTitle = (title: string) => {
  document.title = title;
};

export function OverviewPage() {
  const { t, i18n } = useTranslation('overview');
  const language = i18n.language;
  const now = useNow();
  const apiBase = useAuthStore((state) => state.apiBase);
  const showNotification = useNotificationStore((state) => state.showNotification);
  const quotaStore = useQuotaStore() as unknown as QuotaStore;
  const revealRef = useRevealGroup<HTMLDivElement>();

  const { connected, connectionStatus, authFiles, traffic, refresh } = useDashboardOverview();
  const running = useInFlight(connected);

  const entries = useMemo(() => classifyQuotaFiles(authFiles ?? EMPTY_FILES), [authFiles]);
  const { batchLoading, isBusy, loadQuota } = useQuotaBatchLoader();
  useQuotaAutoLoad(entries, loadQuota, isBusy, connected);

  const reload = useCallback(async () => {
    if (!isBusy()) markRequested(entries, Date.now());
    await Promise.all([refresh(), loadQuota(entries, { silent: true })]);
  }, [entries, isBusy, loadQuota, refresh]);
  useHeaderRefresh(reload, connected);

  // Request counts come from the proxy itself, so a minute's rhythm costs nothing.
  useInterval(
    () => {
      if (document.visibilityState === 'visible') void refresh();
    },
    connected ? MINUTE_MS : null
  );

  const quotaOf = (entry: QuotaFileEntry) =>
    QUOTA_ADAPTERS[entry.type].storeSelector(quotaStore)[getQuotaCacheKey(entry.file)];

  const accounts = entries.map((entry) => ({
    name: providerLabel(entry.type, entry.type),
    failed: quotaOf(entry)?.status === 'error',
    statuses: decisiveStatuses(limitStatuses(limitWindows(entry.type, quotaOf(entry)), now)),
  }));
  /** An account whose numbers failed to load must not hide behind the others. */
  const missing = accounts.find((account) => account.failed && account.statuses.length === 0);
  const allStatuses = accounts.flatMap((account) => account.statuses);
  const verdict = overallVerdict(allStatuses);
  const isPending = (entry: QuotaFileEntry) => {
    const status = quotaOf(entry)?.status ?? 'idle';
    return status === 'loading' || (connected && status === 'idle' && loadsAutomatically(entries));
  };
  const waiting =
    connectionStatus === 'connecting' ||
    (connected && (authFiles === null || entries.some(isPending)));

  const headline = (() => {
    if (verdict.kind === 'none') {
      if (waiting) return { title: t('verdict_loading'), sub: null };
      if (!connected) return { title: t('verdict_offline'), sub: null };
      return { title: t('verdict_none'), sub: entries.length === 0 ? t('sub_none') : null };
    }
    if (missing && (verdict.kind === 'unknown' || verdict.kind === 'good')) {
      return {
        title: t('verdict_incomplete'),
        sub: t('sub_incomplete', { account: missing.name }),
      };
    }
    if (verdict.kind === 'unknown') return { title: t('verdict_unknown'), sub: t('sub_unknown') };
    if (verdict.kind === 'good') return { title: t('verdict_good'), sub: t('sub_good') };

    const { status } = verdict;
    const account = accounts.find((item) => item.statuses.includes(status))?.name ?? '';
    const window = windowName(status.window, t);
    const resetAtMs = status.window.resetAtMs;
    if (verdict.kind === 'empty') {
      return {
        title: t('verdict_empty', { account }),
        sub:
          resetAtMs === null
            ? null
            : t('sub_empty', { window, time: formatMoment(resetAtMs, now, language, t) }),
      };
    }
    return {
      title: t('verdict_runs_out', {
        account,
        time: formatMoment(verdict.atMs, now, language, t),
      }),
      sub: t('sub_runs_out', {
        window,
        duration: formatDuration((resetAtMs ?? verdict.atMs) - verdict.atMs, t),
      }),
    };
  })();

  // The scarcest limit stays readable in the browser tab.
  const scarcest = scarcestStatus(allStatuses)?.window.remaining ?? null;
  useEffect(() => {
    if (scarcest === null) return;
    setTabTitle(`${Math.round(scarcest)} % · ${BRAND_NAME}`);
    return () => setTabTitle(BRAND_NAME);
  }, [scarcest]);

  const accountsPerType = new Map<string, number>();
  entries.forEach(({ type }) => accountsPerType.set(type, (accountsPerType.get(type) ?? 0) + 1));

  const address = `${apiBase.replace(/\/+$/, '')}/v1`;
  const copyAddress = async () => {
    const copied = await copyToClipboard(address);
    showNotification(t(copied ? 'copied' : 'copy_failed'), copied ? 'success' : 'error');
  };

  return (
    <div className={styles.page} ref={revealRef}>
      <header className={styles.intro} data-reveal>
        <h1 className={styles[`verdict-${verdict.kind}`]}>{headline.title}</h1>
        {headline.sub && <p className={styles.lead}>{headline.sub}</p>}
        {running && (
          <p className={styles.running}>
            <i className={running.count > 0 ? styles.dotLive : styles.dot} aria-hidden="true" />
            <b>{running.count > 0 ? t('running', { count: running.count }) : t('running_none')}</b>
            {running.count > 0 && (
              <span>
                {Object.entries(running.byProvider)
                  .map(([provider, count]) => `${providerLabel(provider, provider)} ${count}`)
                  .join(' · ')}
              </span>
            )}
            {running.oldestStartedAtMs !== null && now - running.oldestStartedAtMs > MINUTE_MS && (
              <span>
                {t('running_oldest', {
                  duration: formatDuration(now - running.oldestStartedAtMs, t),
                })}
              </span>
            )}
          </p>
        )}
      </header>

      <section aria-labelledby="overview-accounts">
        <div className={styles.sectionHead} data-reveal>
          <h2 id="overview-accounts">{t('accounts')}</h2>
          <button
            type="button"
            className={styles.textButton}
            onClick={() => void reload()}
            disabled={!connected || batchLoading}
          >
            {batchLoading ? t('refreshing') : t('refresh')}
          </button>
          <Link to="/oauth" className={styles.textButton}>
            {t('add_account')}
          </Link>
        </div>
        <div className={styles.accounts}>
          {entries.map((entry) => (
            <AccountCard
              key={`${entry.type}:${getQuotaCacheKey(entry.file)}`}
              entry={entry}
              quota={quotaOf(entry)}
              now={now}
              pending={isPending(entry)}
              accountName={
                (accountsPerType.get(entry.type) ?? 0) > 1
                  ? entry.file.email || entry.file.name
                  : null
              }
            />
          ))}
        </div>
        {allStatuses.some(({ window }) => elapsedShare(window, now) !== null) && (
          <p className={styles.legend}>{t('pace_hint')}</p>
        )}
      </section>

      <section aria-labelledby="overview-traffic">
        <div className={styles.sectionHead} data-reveal>
          <h2 id="overview-traffic">
            {t('traffic', {
              duration: formatDuration((traffic.windowMinutes || 200) * MINUTE_MS, t),
            })}
          </h2>
          <Link to="/dashboard" className={styles.textButton}>
            {t('details')}
          </Link>
        </div>
        <div className={styles.panel} data-reveal>
          <ThroughputChart traffic={traffic} />
        </div>
      </section>

      <footer className={styles.address} data-reveal>
        <span>{t('address')}</span>
        <code>{address}</code>
        <button type="button" className={styles.textButton} onClick={() => void copyAddress()}>
          {t('copy')}
        </button>
      </footer>
    </div>
  );
}
