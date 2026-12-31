import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Tooltip } from '@/components/ui/Tooltip';
import { formatChange, formatCompact, formatDollars, formatNumber } from './format';
import {
  cacheHitRate,
  changePercent,
  firstTokenSeconds,
  tokensPerSecond,
  type Comparison,
  type Totals,
  type UsageRange,
} from './usageModel';
import styles from './UsageTiles.module.scss';

interface UsageTilesProps {
  totals: Totals;
  comparison: Comparison | null;
  range: UsageRange;
}

export function UsageTiles({ totals, comparison, range }: UsageTilesProps) {
  const { t, i18n } = useTranslation('usage');
  const language = i18n.language;

  const change = (pick: (totals: Totals) => number) => {
    if (!comparison) return null;
    const percent = changePercent(pick(comparison.current), pick(comparison.previous));
    return percent === null ? null : formatChange(percent, language);
  };

  const cacheRate = cacheHitRate(totals);
  const speed = tokensPerSecond(totals);
  const firstToken = firstTokenSeconds(totals);

  const tiles: { id: string; value: string; change?: string | null; note: ReactNode }[] = [
    {
      id: 'cost',
      value: formatDollars(totals.cost, language),
      change: change(({ cost }) => cost),
      note: t('cost_note'),
    },
    {
      id: 'tokens',
      value: formatCompact(totals.tokens, language),
      change: change(({ tokens }) => tokens),
      note: t('tokens_note', { output: formatCompact(totals.output, language) }),
    },
    {
      id: 'requests',
      value: formatNumber(totals.requests, language),
      change: change(({ requests }) => requests),
      note:
        totals.failed > 0 ? (
          <Link to="/logs?tab=errors">
            {t('requests_failed', {
              count: totals.failed,
              value: formatNumber(totals.failed, language),
            })}
          </Link>
        ) : totals.requests > 0 ? (
          t('requests_note', {
            tokens: formatCompact(totals.tokens / totals.requests, language),
          })
        ) : null,
    },
    {
      id: 'cache',
      value: cacheRate === null ? t('no_input') : `${formatNumber(cacheRate, language, 1)} %`,
      note:
        cacheRate === null
          ? null
          : t('cache_note', { value: formatDollars(Math.max(0, totals.saved), language) }),
    },
    {
      id: 'speed',
      value:
        speed === null
          ? t(totals.output > 0 ? 'not_measured' : 'no_output')
          : formatNumber(speed, language),
      note:
        firstToken === null
          ? null
          : t('speed_note', { seconds: formatNumber(firstToken, language, 1) }),
    },
  ];

  return (
    <dl className={styles.tiles}>
      {tiles.map((tile) => (
        <div key={tile.id} className={styles.tile}>
          <dt>
            {t(`tile_${tile.id}`)}
            {tile.change && (
              <Tooltip content={t(`compared_${range}`)}>
                <span tabIndex={0}>{tile.change}</span>
              </Tooltip>
            )}
          </dt>
          <dd>
            <strong>{tile.value}</strong>
            {tile.note && <p>{tile.note}</p>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
