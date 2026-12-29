/**
 * Start page: how much is left, does it last, and what runs right now.
 */

import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { BRAND_NAME } from '@/brand';
import {
  loadsAutomatically,
  markRequested,
  useQuotaAutoLoad,
} from '@/features/quota/hooks/useQuotaAutoLoad';
import { useQuotaBatchLoader } from '@/features/quota/hooks/useQuotaBatchLoader';
import { classifyQuotaFiles, type QuotaFileEntry } from '@/features/quota/logic';
import { QUOTA_ADAPTERS } from '@/features/quota/providers';
import { minimaxAccounts } from '@/features/quota/providers/minimax/data';
import { useDisplayOnlyAccounts } from '@/features/quota/displayOnlyAccounts';
import type { QuotaStore } from '@/features/quota/providers/types';
import { formatNumber } from '@/features/usage/format';
import { busiestAuthIndex, rangeStart } from '@/features/usage/usageModel';
import { useUsageHistory } from '@/features/usage/useUsageHistory';
import { useRevealGroup } from '@/hooks/motion';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useInterval } from '@/hooks/useInterval';
import { useNow } from '@/hooks/useNow';
import { useAuthStore, useNotificationStore, useQuotaStore } from '@/stores';
import type { LimitReading, UsageRow } from '@/services/api';
import type { CodexQuotaState } from '@/types';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { copyToClipboard } from '@/utils/clipboard';
import { providerLabel } from '@/utils/providerLabel';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { DAY_MS, MINUTE_MS } from '@/utils/time/durations';
import { AccountCard } from './AccountCard';
import {
  claudeResetOffers,
  codexResetOffers,
  modelSwitch,
  resetAdvice,
  type ResetOffer,
} from './advice';
import { LOW_PERCENT, type LimitAlert } from './alerts';
import {
  decisiveStatuses,
  elapsedShare,
  limitStatuses,
  knownWindows,
  overallVerdict,
  paceBudget,
  scarcestStatus,
  type LimitStatus,
  type LimitWindow,
  type Verdict,
} from './limitModel';
import { TodaySection } from './TodaySection';
import { formatDuration, formatEstimate, formatMoment, formatRoughDuration } from './time';
import { useAccounts } from './useAccounts';
import { useClaudeResetGrants } from './useClaudeResetGrants';
import { useInFlight } from './useInFlight';
import { useAlertSwitch, useLimitAlerts } from './useLimitAlerts';
import { windowName } from './windowName';
import styles from './OverviewPage.module.scss';

const HISTORY_DAYS = 8;
const NO_READINGS: LimitReading[] = [];
const NO_USAGE: UsageRow[] = [];

const authIndexOf = ({ file }: QuotaFileEntry) =>
  normalizeAuthIndex(file.auth_index ?? file.authIndex);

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

  const { connected, connectionStatus, authFiles, authFilesError, config, refresh } = useAccounts();
  const running = useInFlight(connected);
  // A week of limits for the curves, which covers today and yesterday as well.
  const {
    history,
    error: historyError,
    reload: reloadHistory,
  } = useUsageHistory(rangeStart('today', now) - HISTORY_DAYS * DAY_MS);

  const displayOnly = useDisplayOnlyAccounts();
  const entries = useMemo(
    () => classifyQuotaFiles([...(authFiles ?? []), ...minimaxAccounts(config), ...displayOnly]),
    [authFiles, config, displayOnly]
  );
  const loader = useQuotaBatchLoader();
  const { batchLoading, isBusy, loadQuota } = loader;
  const alertSwitch = useAlertSwitch();
  useQuotaAutoLoad(entries, loader, connected, alertSwitch.enabled);

  const reload = useCallback(async () => {
    if (!isBusy()) markRequested(entries, Date.now());
    await Promise.all([refresh(), reloadHistory(), loadQuota(entries, { silent: true })]);
  }, [entries, isBusy, loadQuota, refresh, reloadHistory]);
  useHeaderRefresh(reload, connected);

  // Request counts come from the proxy itself, so a minute's rhythm costs nothing.
  useInterval(
    () => {
      if (document.visibilityState === 'visible') void refresh();
    },
    connected ? MINUTE_MS : null
  );

  const quotaOf = useCallback(
    (entry: QuotaFileEntry) =>
      QUOTA_ADAPTERS[entry.type].storeSelector(quotaStore)[getQuotaCacheKey(entry.file)],
    [quotaStore]
  );

  const readingsByAccount = useMemo(() => {
    const groups = new Map<string | null, LimitReading[]>();
    for (const reading of history?.limits ?? []) {
      const group = groups.get(reading.authIndex);
      if (group) group.push(reading);
      else groups.set(reading.authIndex, [reading]);
    }
    return groups;
  }, [history]);
  const readingsOf = useCallback(
    (entry: QuotaFileEntry) => readingsByAccount.get(authIndexOf(entry)) ?? NO_READINGS,
    [readingsByAccount]
  );

  const claudeGrants = useClaudeResetGrants(
    connected
      ? entries.flatMap((entry) => (entry.type === 'claude' ? (authIndexOf(entry) ?? []) : []))
      : []
  );
  const resetOffersOf = useCallback(
    (entry: QuotaFileEntry): ResetOffer[] => {
      if (entry.type === 'claude') {
        const status = claudeGrants.get(authIndexOf(entry) ?? '');
        return status
          ? claudeResetOffers(status.grants, {
              eligible: status.eligible,
              cooldownUntil: status.cooldownUntil,
            })
          : [];
      }
      if (entry.type === 'codex') {
        const quota = quotaOf(entry) as unknown as CodexQuotaState | undefined;
        return codexResetOffers(quota?.rateLimitResetCredits ?? []);
      }
      return [];
    },
    [claudeGrants, quotaOf]
  );

  const accounts = useMemo(
    () =>
      entries.map((entry) => {
        const statuses = decisiveStatuses(
          limitStatuses(knownWindows(entry.type, quotaOf(entry), readingsOf(entry), now), now)
        );
        const offers = resetOffersOf(entry);
        return {
          key: `${entry.type}:${getQuotaCacheKey(entry.file)}`,
          name: providerLabel(entry.type, entry.type),
          authIndex: authIndexOf(entry),
          displayOnly: entry.file.displayOnly === true,
          failed: quotaOf(entry)?.status === 'error',
          statuses,
          verdict: overallVerdict(statuses),
          offers,
          advice: resetAdvice(statuses, offers, now),
        };
      }),
    [entries, now, quotaOf, readingsOf, resetOffersOf]
  );
  /** An account whose numbers failed to load must not hide behind the others. */
  const missing = accounts.find(
    (account) => account.failed && account.statuses.length === 0 && !account.displayOnly
  );

  const isPending = (entry: QuotaFileEntry) => {
    const status = quotaOf(entry)?.status ?? 'idle';
    return status === 'loading' || (connected && status === 'idle' && loadsAutomatically(entries));
  };
  const waiting =
    connectionStatus === 'connecting' ||
    (connected && ((authFiles === null && !authFilesError) || entries.some(isPending)));

  // The headline speaks for the account that does the work; a side account
  // that runs dry only gets a note.
  const busiest = useMemo(() => busiestAuthIndex(history?.rows ?? []), [history]);
  const isBusiest = (authIndex: string | null) => busiest !== null && authIndex === busiest;
  const sortedEntries = [...entries].sort(
    (a, b) =>
      Number(isBusiest(authIndexOf(b))) - Number(isBusiest(authIndexOf(a))) ||
      Number(a.file.displayOnly === true) - Number(b.file.displayOnly === true)
  );
  const known = accounts.filter((account) => account.statuses.length > 0);
  // While its numbers are missing, another account must not take its place.
  const main =
    accounts.find((account) => isBusiest(account.authIndex)) ??
    (waiting ? undefined : known.find((account) => !account.displayOnly));
  const verdict: Verdict = main?.verdict ?? { kind: 'none' };
  // Accounts without a shared limit have separate pools; the others may still have room.
  const nameWithPool = (name: string, window: LimitWindow | null) =>
    window?.label ? `${name} (${windowName(window, t)})` : name;
  const notes = known
    .filter((account) => account !== main)
    .flatMap(({ name, statuses, verdict: side }) => {
      const poolName = ({ window }: LimitStatus) => nameWithPool(name, window);
      if (side.kind === 'empty') {
        const { resetAtMs } = side.status.window;
        return resetAtMs === null
          ? t('note_empty', { account: poolName(side.status) })
          : t('note_empty_until', {
              account: poolName(side.status),
              time: formatMoment(resetAtMs, now, language, t),
            });
      }
      if (side.kind === 'runsOut') {
        const { remaining, resetAtMs } = side.status.window;
        // So close to the end, the number says more than a forecast.
        return remaining <= LOW_PERCENT && resetAtMs !== null
          ? t('note_low', {
              account: poolName(side.status),
              percent: Math.round(remaining),
              time: formatMoment(resetAtMs, now, language, t),
            })
          : t('note_runs_out', {
              account: poolName(side.status),
              time: formatEstimate(side.atMs, now, language, t),
            });
      }
      const left = scarcestStatus(statuses, now)?.window.remaining;
      return verdict.kind === 'empty' && left
        ? t('note_alternative', { account: name, percent: Math.round(left) })
        : [];
    });

  // What can be done right away comes first.
  const advised = [...accounts].sort(
    (a, b) => Number(b.advice?.kind === 'now') - Number(a.advice?.kind === 'now')
  );
  const tips = advised.flatMap(({ name, advice }) => {
    if (!advice) return [];
    const moment = (ms: number) => formatMoment(ms, now, language, t);
    const time =
      advice.kind === 'whenEmpty'
        ? formatEstimate(advice.atMs, now, language, t)
        : moment(advice.atMs);
    const text = t(`advice_${advice.kind}`, { account: name, time });
    return advice.kind === 'beforeExpiry' || advice.expiresAtMs === null
      ? text
      : `${text} ${t('advice_expires', { time: moment(advice.expiresAtMs) })}`;
  });

  const cheaper =
    main?.verdict.kind === 'runsOut'
      ? modelSwitch(
          main.verdict.status,
          (history?.rows ?? NO_USAGE).filter((row) => row.authIndex === main.authIndex),
          now
        )
      : null;
  const switchTip =
    main &&
    cheaper &&
    (cheaper.kind === 'lasts'
      ? t('switch_lasts', { account: main.name, percent: cheaper.percent })
      : t('switch_longer', {
          account: main.name,
          time: formatEstimate(cheaper.atMs, now, language, t),
        }));

  const alertText = ({ kind, accountKey, window, atMs }: LimitAlert) => {
    const name = accounts.find(({ key }) => key === accountKey)?.name ?? '';
    const account = nameWithPool(name, window);
    const time = atMs === null ? null : formatMoment(atMs, now, language, t);
    return kind === 'empty' && time
      ? t('alert_empty_until', { account, time })
      : t(`alert_${kind}`, { account, time });
  };
  useLimitAlerts(accounts, now, alertSwitch.enabled, alertText);
  const toggleAlerts = async () => {
    const state = await alertSwitch.toggle();
    showNotification(
      t({ on: 'alerts_enabled', off: 'alerts_disabled', blocked: 'alerts_blocked' }[state]),
      state === 'blocked' ? 'warning' : 'success'
    );
  };

  const headline = (() => {
    if (verdict.kind === 'none' && waiting) return { title: t('verdict_loading'), sub: null };
    if (verdict.kind === 'none' && !connected) return { title: t('verdict_offline'), sub: null };
    if (missing && ['none', 'unknown', 'good'].includes(verdict.kind)) {
      return {
        title: t('verdict_incomplete'),
        sub: t('sub_incomplete', { account: missing.name }),
      };
    }
    if (!main || verdict.kind === 'none') {
      return { title: t('verdict_none'), sub: entries.length === 0 ? t('sub_none') : null };
    }
    if (verdict.kind === 'unknown') return { title: t('verdict_unknown'), sub: t('sub_unknown') };
    if (verdict.kind === 'good') {
      return notes.length === 0
        ? { title: t('verdict_good'), sub: t('sub_good') }
        : { title: t('verdict_main_good', { account: main.name }), sub: t('sub_main_good') };
    }

    const { status } = verdict;
    const window = windowName(status.window, t);
    const resetAtMs = status.window.resetAtMs;
    if (verdict.kind === 'empty') {
      return {
        title: t('verdict_empty', { account: main.name }),
        sub:
          resetAtMs === null
            ? null
            : t('sub_empty', { window, time: formatMoment(resetAtMs, now, language, t) }),
      };
    }
    const budget = paceBudget(status.window, now);
    const percent = (value: number) => formatNumber(value, language, value < 10 ? 1 : 0);
    return {
      title: t('verdict_runs_out', {
        account: main.name,
        time: formatEstimate(verdict.atMs, now, language, t),
      }),
      sub: [
        t('sub_runs_out', {
          window,
          duration: formatRoughDuration((resetAtMs ?? verdict.atMs) - verdict.atMs, t),
        }),
        budget &&
          t(`budget_${budget.unit}`, {
            allowed: percent(budget.allowed),
            actual: percent(budget.actual),
          }),
      ]
        .filter(Boolean)
        .join(' '),
    };
  })();

  // The scarcest limit stays readable in the browser tab.
  const scarcest = scarcestStatus(main?.statuses ?? [], now)?.window.remaining ?? null;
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
        {notes.length > 0 && (
          <ul className={styles.notes}>
            {/* Several keys of one plan say the same. */}
            {[...new Set(notes)].map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {(tips.length > 0 || switchTip) && (
          <ul className={styles.tips}>
            {[...new Set(tips)].map((tip) => (
              <li key={tip}>
                {tip} <Link to="/quota">{t('advice_link')}</Link>
              </li>
            ))}
            {switchTip && <li>{switchTip}</li>}
          </ul>
        )}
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
          {alertSwitch.supported && (
            <button type="button" className={styles.textButton} onClick={() => void toggleAlerts()}>
              {t(alertSwitch.enabled ? 'alerts_on' : 'alerts_off')}
            </button>
          )}
          <Link to="/oauth" className={styles.textButton}>
            {t('add_account')}
          </Link>
        </div>
        {authFilesError && (
          <p className={styles.note} role="alert">
            {t('account_error', { message: authFilesError })}
          </p>
        )}
        <div className={styles.accounts}>
          {sortedEntries.map((entry) => (
            <AccountCard
              key={`${entry.type}:${getQuotaCacheKey(entry.file)}`}
              entry={entry}
              quota={quotaOf(entry)}
              readings={readingsOf(entry)}
              usage={history?.rows ?? NO_USAGE}
              resetOffers={resetOffersOf(entry)}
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
        {known.some(({ statuses }) =>
          statuses.some(({ window }) => elapsedShare(window, now) !== null)
        ) && <p className={styles.legend}>{t('pace_hint')}</p>}
      </section>

      {history && <TodaySection history={history} now={now} />}
      {historyError && !history && (
        <p className={styles.note}>{t('today_failed', { message: historyError })}</p>
      )}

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
