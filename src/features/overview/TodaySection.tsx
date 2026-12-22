import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { UsageHistory } from '@/services/api';
import { UsageChart } from '@/features/usage/UsageChart';
import { UsageTiles } from '@/features/usage/UsageTiles';
import { compareRange, rowsOfRange, sumRows, usageBuckets } from '@/features/usage/usageModel';
import styles from './OverviewPage.module.scss';

export function TodaySection({ history, now }: { history: UsageHistory; now: number }) {
  const { t } = useTranslation(['overview', 'usage']);
  const { totals, comparison, buckets } = useMemo(() => {
    const rows = rowsOfRange(history.rows, 'today', now);
    return {
      totals: sumRows(rows),
      comparison: compareRange(history.rows, 'today', now, history.sinceMs),
      buckets: usageBuckets(rows, 'today', now),
    };
  }, [history, now]);

  return (
    <section aria-labelledby="overview-today">
      <div className={styles.sectionHead} data-reveal>
        <h2 id="overview-today">{t('today_title')}</h2>
        <Link to="/usage" className={styles.textButton}>
          {t('usage_link')}
        </Link>
      </div>
      {totals.requests === 0 ? (
        <p className={styles.note}>{t('today_empty')}</p>
      ) : (
        <div data-reveal>
          <UsageTiles totals={totals} comparison={comparison} range="today" />
          <div className={`${styles.panel} ${styles.todayChart}`}>
            <UsageChart buckets={buckets} range="today" metric="cost" compact />
          </div>
          {comparison && <p className={styles.legend}>{t('usage:compared_today')}</p>}
        </div>
      )}
    </section>
  );
}
