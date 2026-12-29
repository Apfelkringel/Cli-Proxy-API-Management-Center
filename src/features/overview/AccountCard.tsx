import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { QuotaCardState } from '@/features/quota/providers';
import type { QuotaFileEntry } from '@/features/quota/logic';
import { modelShares } from '@/features/usage/usageModel';
import type { LimitReading, UsageRow } from '@/services/api';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { providerLabel } from '@/utils/providerLabel';
import { HOUR_MS } from '@/utils/time/durations';
import type { ResetOffer } from './advice';
import { AppleRing } from './AppleRing';
import { LimitCurve } from './LimitCurve';
import {
  elapsedShare,
  decisiveStatuses,
  freeResets,
  isWindowExpired,
  limitStatuses,
  knownWindows,
  scarcestStatus,
  type LimitStatus,
  type LimitWindow,
} from './limitModel';
import { formatDuration, formatEstimate, formatMoment } from './time';
import { windowName } from './windowName';
import styles from './OverviewPage.module.scss';

interface AccountCardProps {
  entry: QuotaFileEntry;
  quota: QuotaCardState | undefined;
  /** Recorded limit readings of this account. */
  readings: LimitReading[];
  /** Recorded usage of all accounts. */
  usage: UsageRow[];
  resetOffers: ResetOffer[];
  now: number;
  /** Limits are loading or about to. */
  pending: boolean;
  /** Shown only when a provider has several accounts. */
  accountName: string | null;
}

export function AccountCard({
  entry,
  quota,
  readings,
  usage,
  resetOffers,
  now,
  pending,
  accountName,
}: AccountCardProps) {
  const { t, i18n } = useTranslation('overview');
  const language = i18n.language;

  const statuses = useMemo(
    () => limitStatuses(knownWindows(entry.type, quota, readings, now), now),
    [entry.type, quota, readings, now]
  );
  const main = decisiveStatuses(statuses);
  const headline = scarcestStatus(main, now);
  const resets = freeResets(resetOffers, now);
  const others = statuses.filter((status) => !main.includes(status));

  /** The longest window decides the week, so it gets the curve. */
  const longest = main[main.length - 1];

  const authIndex = normalizeAuthIndex(entry.file.auth_index ?? entry.file.authIndex);
  const { resetAtMs, periodHours } = longest?.window ?? {};
  // Longer windows began before the recording that is loaded here.
  const windowStartMs =
    resetAtMs && periodHours && periodHours <= 168 ? resetAtMs - periodHours * HOUR_MS : null;
  const shares = useMemo(
    () => (windowStartMs === null ? [] : modelShares(usage, authIndex, windowStartMs)),
    [usage, authIndex, windowStartMs]
  );

  const resetText = (window: LimitWindow) => {
    if (window.resetAtMs === null) return t('resets_unknown');
    if (window.resetAtMs <= now) return t('reset_passed');
    return t('resets', {
      time: formatMoment(window.resetAtMs, now, language, t),
      duration: formatDuration(window.resetAtMs - now, t),
    });
  };

  const forecastText = ({ forecast }: LimitStatus) => {
    switch (forecast.kind) {
      case 'unknown':
        return t('forecast_unknown');
      case 'empty':
        return t('forecast_empty');
      case 'lasts':
        return t('forecast_lasts', { percent: forecast.leftover });
      case 'runsOut':
        return t('forecast_runs_out', { time: formatEstimate(forecast.atMs, now, language, t) });
    }
  };

  const renderRow = (status: LimitStatus) => {
    const { window, forecast } = status;
    const expired = isWindowExpired(window, now);
    const elapsed = elapsedShare(window, now);
    return (
      <li key={window.id} className={`${styles.limit} ${styles[`tone-${forecast.kind}`]}`}>
        <div className={styles.limitHead}>
          <span className={styles.limitName}>{windowName(window, t)}</span>
          <b>{expired ? '–' : `${Math.round(window.remaining)} %`}</b>
        </div>
        <div className={styles.bar}>
          {!expired && <span className={styles.barFill} style={{ width: `${window.remaining}%` }} />}
          {elapsed !== null && (
            <i className={styles.barPace} style={{ left: `${(1 - elapsed) * 100}%` }} />
          )}
        </div>
        {status === longest && <LimitCurve status={status} readings={readings} now={now} />}
        <p className={styles.limitForecast}>{forecastText(status)}</p>
        <p className={styles.limitReset}>{resetText(window)}</p>
      </li>
    );
  };

  const name = providerLabel(entry.type, entry.type);
  const plan = (quota as { planType?: string | null } | undefined)?.planType ?? null;
  const planKey = `${entry.type}_quota.${entry.type === 'codex' ? `plan_${plan}` : plan}`;
  const planLabel = plan && (i18n.exists(planKey) ? i18n.t(planKey) : plan);

  const state = entry.file.unavailable
    ? t('account_unavailable')
    : quota?.status === 'error' && statuses.length > 0
      ? t('account_stale')
      : null;

  const emptyText =
    quota?.status === 'error'
      ? quota.errorStatus === 429
        ? t('account_rate_limited', { account: name })
        : t('account_error', { message: quota.error ?? '' })
      : quota?.status === 'success'
        ? t('account_no_limits')
        : pending
          ? t('account_loading')
          : t('account_idle');

  return (
    <article className={styles.account} data-reveal>
      <AppleRing
        remaining={headline?.window.remaining ?? null}
        tone={headline?.forecast.kind ?? 'unknown'}
        caption={headline ? `% ${t('left')}` : ''}
        label={
          headline
            ? `${name}, ${windowName(headline.window, t)}: ${Math.round(headline.window.remaining)} % ${t('left')}`
            : name
        }
      />
      <div className={styles.accountBody}>
        <header className={styles.accountHead}>
          <h3>
            <Link to="/quota">{name}</Link>
          </h3>
          {planLabel && <span className={styles.plan}>{planLabel}</span>}
          {state && <span className={styles.state}>{state}</span>}
          {accountName && <p className={styles.accountName}>{accountName}</p>}
        </header>
        {statuses.length === 0 ? (
          <p className={styles.note}>{emptyText}</p>
        ) : (
          <ul className={styles.limits}>{main.map(renderRow)}</ul>
        )}
        {shares.length > 0 && (
          <p className={styles.shares}>
            {t('used_by', {
              models: shares
                .map(({ name, percent }) => `${name} (${Math.round(percent)}\u00a0%)`)
                .join(', '),
            })}
          </p>
        )}
        {resets && (
          <p className={styles.resets}>
            <Link to="/quota">{t('free_resets', { count: resets.count })}</Link>
            {resets.nextExpiryMs !== null &&
              `, ${t('free_resets_until', {
                count: resets.count,
                time: formatMoment(resets.nextExpiryMs, now, language, t),
              })}`}
          </p>
        )}
        {others.length > 0 && (
          <details className={styles.more}>
            <summary>{t('models')}</summary>
            <ul className={styles.limits}>{others.map(renderRow)}</ul>
          </details>
        )}
      </div>
    </article>
  );
}
