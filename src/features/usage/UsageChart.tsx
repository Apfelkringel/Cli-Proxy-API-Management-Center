import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatChartAxisValue,
  formatCompact,
  formatDollars,
  formatNumber,
  niceCeil,
} from './format';
import {
  FAMILIES,
  bucketModels,
  drawnParts,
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
  const readoutId = useId();
  const details = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);

  const valueText = (value: number) =>
    metric === 'cost'
      ? formatDollars(value, language)
      : metric === 'tokens'
        ? formatCompact(value, language)
        : formatNumber(value, language);
  const axisText = (value: number) => formatChartAxisValue(value, metric, language);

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

  const scrollModels = (event: KeyboardEvent<HTMLButtonElement>) => {
    const list = details.current;
    if (!list || list.scrollHeight <= list.clientHeight) return;
    const offsets = new Map([
      ['Home', 0],
      ['End', list.scrollHeight],
      ['PageUp', list.scrollTop - list.clientHeight],
      ['PageDown', list.scrollTop + list.clientHeight],
    ]);
    const offset = offsets.get(event.key);
    if (offset !== undefined) {
      event.preventDefault();
      list.scrollTop = offset;
    }
  };

  const modelLabel = (name: string) => {
    if (name === 'gemini-helium') return 'Gemini Helium';
    if (name === 'orchestrator-neon') return 'Gemini 4 Neon (Orchestrator)';
    const match = /^(gpt|gemini)-(\d+(?:\.\d+)?)(?:-(.+))?$/i.exec(name);
    if (!match) return name || t('family_other');
    const [, family, version, variant] = match;
    const brand = family.toLowerCase() === 'gpt' ? `${t('family_gpt')}-` : `${t('family_gemini')} `;
    const suffix = variant ? ` ${variant[0].toUpperCase()}${variant.slice(1)}` : '';
    return `${brand}${version}${suffix}`;
  };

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
      <div
        className={styles.plot}
        onPointerLeave={() => setActive(null)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setActive(null);
        }}
      >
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
              aria-describedby={active === index ? readoutId : undefined}
              onPointerEnter={() => setActive(index)}
              onClick={() => setActive(index)}
              onFocus={() => setActive(index)}
              onKeyDown={active === index ? scrollModels : undefined}
            >
              <span
                className={styles.stack}
                style={{ height: `${(bucket.totals[metric] / max) * 100}%` }}
              >
                {drawnParts(partsOf(bucket), max).map(([family, value]) => (
                  <i key={family} className={styles[family]} style={{ flexGrow: value }} />
                ))}
              </span>
            </button>
          ))}
        </div>
        {activeBucket && (
          <div
            key={activeBucket.startMs}
            id={readoutId}
            role="tooltip"
            className={styles.readout}
            style={{ left: `${activeAt * 100}%`, transform: `translateX(-${activeAt * 100}%)` }}
          >
            <div ref={details} tabIndex={-1} className={styles.details}>
              <p>{nameOf(activeBucket)}</p>
              <strong>{valueText(activeBucket.totals[metric])}</strong>
              {bucketModels(activeBucket, metric).map(({ family, name, value }) => (
                <span key={name}>
                  <i className={styles[family]} />
                  {modelLabel(name)}
                  <b>{value === null ? t('no_price') : valueText(value)}</b>
                </span>
              ))}
            </div>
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
