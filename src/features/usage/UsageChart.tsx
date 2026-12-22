import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { niceCeil } from '@/features/dashboard/utils';
import { formatCompact, formatDollars, formatNumber } from './format';
import {
  FAMILIES,
  type Family,
  type UsageBucket,
  type UsageMetric,
  type UsageRange,
} from './usageModel';
import styles from './UsageChart.module.scss';

const TICKS = [1, 0.5, 0];

const BUCKET_FORMATS: Record<UsageRange, Intl.DateTimeFormatOptions> = {
  today: { hour: '2-digit', minute: '2-digit' },
  week: { weekday: 'long', day: 'numeric', month: 'long' },
  month: { weekday: 'long', day: 'numeric', month: 'long' },
  year: { month: 'long', year: 'numeric' },
};

const AXIS_FORMATS: Record<UsageRange, Intl.DateTimeFormatOptions> = {
  today: { hour: '2-digit' },
  week: { weekday: 'short' },
  month: { day: 'numeric', month: 'short' },
  year: { month: 'short' },
};

/** Every how many buckets the axis carries a label. */
const LABEL_STEPS: Record<UsageRange, number> = { today: 6, week: 1, month: 7, year: 2 };

interface UsageChartProps {
  buckets: UsageBucket[];
  range: UsageRange;
  metric: UsageMetric;
  compact?: boolean;
}

/** Stacked columns per model family with a readout for the pointed-at column. */
export function UsageChart({ buckets, range, metric, compact = false }: UsageChartProps) {
  const { t, i18n } = useTranslation('usage');
  const language = i18n.language;
  const [active, setActive] = useState<number | null>(null);

  const valueText = (value: number) =>
    metric === 'cost'
      ? formatDollars(value, language)
      : metric === 'tokens'
        ? formatCompact(value, language)
        : formatNumber(value, language);
  const axisText = (value: number) =>
    metric === 'cost' && (value === 0 || value >= 1)
      ? `${formatCompact(value, language)} $`
      : valueText(value);

  const max = niceCeil(Math.max(0, ...buckets.map(({ totals }) => totals[metric])));
  const shown = FAMILIES.filter((family) =>
    buckets.some(({ byFamily }) => (byFamily[family]?.[metric] ?? 0) > 0)
  );
  const partsOf = (bucket: UsageBucket): [Family, number][] =>
    shown
      .map((family): [Family, number] => [family, bucket.byFamily[family]?.[metric] ?? 0])
      .filter(([, value]) => value > 0);

  const nameOf = ({ startMs }: UsageBucket) => {
    const text = new Intl.DateTimeFormat(language, BUCKET_FORMATS[range]).format(startMs);
    return range === 'today' ? t('from_hour', { time: text }) : text;
  };
  const axis = new Intl.DateTimeFormat(language, AXIS_FORMATS[range]);
  const activeBucket = active === null ? null : buckets[active];
  const activeAt = active === null ? 0 : (active + 0.5) / buckets.length;

  return (
    <figure className={compact ? `${styles.chart} ${styles.compact}` : styles.chart}>
      <figcaption className={styles.legend}>
        {shown.map((family) => (
          <span key={family}>
            <i className={styles[family]} />
            {t(`family_${family}`)}
          </span>
        ))}
      </figcaption>
      <div className={styles.plot} onPointerLeave={() => setActive(null)}>
        {TICKS.map((share) => (
          <span key={share} className={styles.grid} style={{ bottom: `${share * 100}%` }}>
            <span>{axisText(max * share)}</span>
          </span>
        ))}
        <div className={styles.columns}>
          {buckets.map((bucket, index) => (
            <button
              key={bucket.startMs}
              type="button"
              className={styles.column}
              aria-label={`${nameOf(bucket)}: ${valueText(bucket.totals[metric])}`}
              onPointerEnter={() => setActive(index)}
              onClick={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
            >
              <span
                className={styles.stack}
                style={{ height: `${(bucket.totals[metric] / max) * 100}%` }}
              >
                {partsOf(bucket).map(([family, value]) => (
                  <i key={family} className={styles[family]} style={{ flexGrow: value }} />
                ))}
              </span>
            </button>
          ))}
        </div>
        {activeBucket && (
          <div
            className={styles.readout}
            style={{ left: `${activeAt * 100}%`, transform: `translateX(-${activeAt * 100}%)` }}
            aria-hidden="true"
          >
            <p>{nameOf(activeBucket)}</p>
            <strong>{valueText(activeBucket.totals[metric])}</strong>
            {partsOf(activeBucket).map(([family, value]) => (
              <span key={family}>
                <i className={styles[family]} />
                {t(`family_${family}`)}
                <b>{valueText(value)}</b>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className={styles.axis} aria-hidden="true">
        {buckets.map(({ startMs }, index) =>
          index % LABEL_STEPS[range] === 0 ? (
            <span key={startMs} style={{ left: `${((index + 0.5) / buckets.length) * 100}%` }}>
              {axis.format(startMs)}
            </span>
          ) : null
        )}
      </div>
    </figure>
  );
}
