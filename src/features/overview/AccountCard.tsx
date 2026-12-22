import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { providerLabel } from '@/features/dashboard/utils';
import type { QuotaCardState } from '@/features/quota/providers';
import type { QuotaFileEntry } from '@/features/quota/logic';
import type { LimitReading } from '@/services/api';
import { AppleRing } from './AppleRing';
import { LimitCurve } from './LimitCurve';
import {
  elapsedShare,
  decisiveStatuses,
  limitStatuses,
  knownWindows,
  scarcestStatus,
  type LimitStatus,
  type LimitWindow,
} from './limitModel';
import { formatDuration, formatMoment } from './time';
import { useFreeResets } from './useFreeResets';
import { windowName } from './windowName';
import styles from './OverviewPage.module.scss';

interface AccountCardProps {
  entry: QuotaFileEntry;
  quota: QuotaCardState | undefined;
  /** Recorded limit readings of this account. */
  readings: LimitReading[];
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
  const headline = scarcestStatus(main);
  const resets = useFreeResets(entry, quota, now);
  const others = statuses.filter((status) => !main.includes(status));

  /** The longest window decides the week, so it gets the curve. */
  const longest = main[main.length - 1];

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
        return t('forecast_runs_out', { time: formatMoment(forecast.atMs, now, language, t) });
    }
  };

  const renderRow = (status: LimitStatus) => {
    const { window, forecast } = status;
    const elapsed = elapsedShare(window, now);
    return (
      <li key={window.id} className={`${styles.limit} ${styles[`tone-${forecast.kind}`]}`}>
        <div className={styles.limitHead}>
          <span className={styles.limitName}>{windowName(window, t)}</span>
          <b>{Math.round(window.remaining)} %</b>
        </div>
        <div className={styles.bar}>
          <span className={styles.barFill} style={{ width: `${window.remaining}%` }} />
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
