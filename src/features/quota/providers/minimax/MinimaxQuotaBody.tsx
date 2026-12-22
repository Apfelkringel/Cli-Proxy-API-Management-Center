import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { MinimaxQuotaState } from '@/types';
import { buildResetDisplay } from '@/utils/quota';
import { useNow } from '@/hooks/useNow';
import { QuotaMeter } from '../../components/QuotaMeter';
import { QuotaResetLabel } from '../../components/QuotaResetLabel';
import { collectQuotaRowInstants, pickUrgentRowId } from '../../resetSchedule';
import type { QuotaBodyProps } from '../../types';

const WINDOW_LABELS = {
  'five-hour': 'minimax_quota.five_hour',
  weekly: 'minimax_quota.weekly',
} as const;

export function MinimaxQuotaBody({ quota, classes }: QuotaBodyProps<MinimaxQuotaState>) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const soonestRowId = useMemo(
    () => pickUrgentRowId(collectQuotaRowInstants('minimax', quota), now),
    [quota, now]
  );

  return (
    <>
      {quota.windows.map((window, index) => {
        const remaining = 100 - window.usedPercent;
        const resetDisplay = buildResetDisplay(null, window.resetAtMs, now, i18n.resolvedLanguage);
        const soon = window.id === soonestRowId;
        return (
          <div
            key={window.id}
            className={classes.quotaRow}
            title={soon ? t('quota_management.soonest_row_hint') : undefined}
          >
            <div className={classes.quotaRowHeader}>
              <span className={classes.quotaModel}>{t(WINDOW_LABELS[window.id])}</span>
              <div className={classes.quotaMeta}>
                <span className={classes.quotaPercent}>
                  {t('plugin_quota.remaining_percent', { percent: Math.round(remaining) })}
                </span>
                {resetDisplay && (
                  <QuotaResetLabel display={resetDisplay} classes={classes} soon={soon} />
                )}
              </div>
            </div>
            <QuotaMeter percent={remaining} classes={classes} index={index} />
          </div>
        );
      })}
    </>
  );
}
