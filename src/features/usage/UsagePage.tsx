/**
 * Usage page: how much was used, what it was worth, and which models and
 * programs caused it.
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@/components/ui/Tooltip';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';
import { useAuthStore } from '@/stores';
import { UsageChart } from './UsageChart';
import { UsageTiles } from './UsageTiles';
import { WeekHeatmap } from './WeekHeatmap';
import { formatCompact, formatDollars, formatNumber } from './format';
import { usageModelId } from './prices';
import {
  USAGE_METRICS,
  USAGE_RANGES,
  cacheHitRate,
  changeDrivers,
  compareRange,
  disambiguateModelNames,
  familyOf,
  modelName,
  programName,
  rangeStart,
  rankBy,
  rowsOfRange,
  splitTail,
  sumRows,
  tokensPerSecond,
  usageBuckets,
  weekHours,
  type Ranked,
  type Totals,
  type UsageMetric,
  type UsageRange,
} from './usageModel';
import { useUsageHistory } from './useUsageHistory';
import chartStyles from './UsageChart.module.scss';
import styles from './UsagePage.module.scss';

/** Rows a table shows before it sums up the rest. */
const TABLE_ROWS = 15;

const RANGE_KEY = 'usagePage.range';

const readRange = (): UsageRange => {
  const stored = optionalLocalStorage.getItem(RANGE_KEY);
  return USAGE_RANGES.find((range) => range === stored) ?? 'week';
};

const writeRange = (range: UsageRange) => {
  optionalLocalStorage.setItem(RANGE_KEY, range);
};

interface ChoiceProps<T extends string> {
  label: string;
  options: readonly T[];
  value: T;
  nameOf: (option: T) => string;
  onChange: (option: T) => void;
}

function Choice<T extends string>({ label, options, value, nameOf, onChange }: ChoiceProps<T>) {
  return (
    <div className={styles.choice} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
        >
          {nameOf(option)}
        </button>
      ))}
    </div>
  );
}

export function UsagePage() {
  const { t, i18n } = useTranslation('usage');
  const language = i18n.language;
  const now = useNow();
  const connected = useAuthStore((state) => state.connectionStatus === 'connected');
  const [range, setRange] = useState<UsageRange>(readRange);
  const [metric, setMetric] = useState<UsageMetric>('cost');

  // The year before is far bigger to load than its comparison is worth.
  const fromMs = rangeStart(range, now, range === 'year' ? 0 : 1);
  const { history, error, loading, reload } = useUsageHistory(fromMs);
  useHeaderRefresh(reload, connected);

  const view = useMemo(() => {
    if (!history) return null;
    const rows = rowsOfRange(history.rows, range, now);
    const sinceMs = range === 'year' ? null : history.sinceMs;
    return {
      totals: sumRows(rows),
      comparison: compareRange(history.rows, range, now, sinceMs),
      drivers: changeDrivers(history.rows, range, now, sinceMs),
      buckets: usageBuckets(rows, range, now),
      models: rankBy(rows, (row) => usageModelId(row.model), metric),
      programs: rankBy(rows, (row) => programName(row.client) ?? '', metric),
      hours: range === 'today' ? null : weekHours(rows, metric),
    };
  }, [history, metric, now, range]);

  const format = (value: number) =>
    metric === 'cost'
      ? formatDollars(value, language)
      : metric === 'tokens'
        ? formatCompact(value, language)
        : formatNumber(value, language);

  const renderCells = (totals: Totals) => {
    const cache = cacheHitRate(totals);
    const speed = tokensPerSecond(totals);
    return (
      <>
        <td>
          {totals.unpriced > 0 && totals.cost === 0
            ? t('no_price')
            : formatDollars(totals.cost, language)}
        </td>
        <td>{formatCompact(totals.tokens, language)}</td>
        <td>{formatNumber(totals.requests, language)}</td>
        <td>{cache === null ? t('no_input') : `${formatNumber(cache, language)} %`}</td>
        <td>
          {speed === null
            ? t(totals.output > 0 ? 'not_measured' : 'no_output')
            : formatNumber(speed, language)}
        </td>
      </>
    );
  };

  const renderTable = (title: string, items: Ranked[], isModels: boolean) => {
    const most = items[0]?.totals[metric] ?? 0;
    const { top, rest } = splitTail(items, TABLE_ROWS);
    const modelLabels = isModels ? disambiguateModelNames(top.map(({ name }) => name)) : null;
    return (
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{title}</th>
              <th scope="col">{t('metric_cost')}</th>
              <th scope="col">{t('metric_tokens')}</th>
              <th scope="col">{t('metric_requests')}</th>
              <th scope="col">{t('column_cache')}</th>
              <th scope="col">{t('column_speed')}</th>
            </tr>
          </thead>
          <tbody>
            {top.map(({ name, totals }) => {
              const displayLabel = isModels
                ? (modelLabels?.get(name) ?? name)
                : name || t('program_unknown');
              const showRawTooltip = isModels && displayLabel !== name;
              return (
                <tr key={name}>
                  <th scope="row">
                    <Tooltip content={showRawTooltip ? name : null}>
                      <span className={styles.name} tabIndex={showRawTooltip ? 0 : undefined}>
                        {displayLabel}
                      </span>
                    </Tooltip>
                    <span className={styles.share}>
                      <i
                        className={isModels ? chartStyles[familyOf(name)] : styles.shareFill}
                        style={{ width: `${most > 0 ? (totals[metric] / most) * 100 : 0}%` }}
                      />
                    </span>
                  </th>
                  {renderCells(totals)}
                </tr>
              );
            })}
            {rest && (
              <tr>
                <th scope="row">{t('more_rows', { count: rest.count })}</th>
                {renderCells(rest.totals)}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  };

  const message = !connected
    ? t('offline')
    : loading
      ? t('loading')
      : !view
        ? t('failed', { message: error ?? '' })
        : view.totals.requests === 0
          ? t('empty')
          : null;

  return (
    <div className={`${styles.page} ${chartStyles.chart}`}>
      <header className={styles.head}>
        <h1>{t('title')}</h1>
        <Choice
          label={t('range')}
          options={USAGE_RANGES}
          value={range}
          nameOf={(option) => t(`range_${option}`)}
          onChange={(next) => {
            setRange(next);
            writeRange(next);
          }}
        />
      </header>

      {message !== null || !view ? (
        <p className={styles.message}>{message}</p>
      ) : (
        <>
          <section>
            <UsageTiles totals={view.totals} comparison={view.comparison} range={range} />
            {(view.drivers?.up || view.drivers?.down) && (
              <p className={styles.drivers}>
                {(['up', 'down'] as const)
                  .flatMap((direction) => {
                    const driver = view.drivers?.[direction];
                    return driver
                      ? t(`driver_${direction}`, {
                          model: driver.model,
                          value: formatDollars(driver.value, language),
                        })
                      : [];
                  })
                  .join(' ')}
              </p>
            )}
            <p className={styles.hint}>
              {view.comparison && `${t(`compared_${range}`)}. `}
              {t('cost_hint')}
              {view.totals.unpriced > 0 &&
                ` ${t('unpriced_hint', {
                  tokens: formatCompact(view.totals.unpriced, language),
                  models: view.models
                    .filter(({ totals }) => totals.unpriced > 0)
                    .map(({ name }) => modelName(name))
                    .join(', '),
                })}`}
            </p>
          </section>

          <section>
            <div className={styles.sectionHead}>
              <h2>{t(`chart_${range}`)}</h2>
              <Choice
                label={t('metric')}
                options={USAGE_METRICS}
                value={metric}
                nameOf={(option) => t(`metric_${option}`)}
                onChange={setMetric}
              />
            </div>
            <div className={styles.panel}>
              <UsageChart buckets={view.buckets} range={range} metric={metric} />
            </div>
          </section>

          <section>
            {renderTable(t('models'), view.models, true)}
            {renderTable(t('programs'), view.programs, false)}
          </section>

          {view.hours && (
            <section>
              <div className={styles.sectionHead}>
                <h2>{t('rhythm')}</h2>
              </div>
              <WeekHeatmap cells={view.hours} format={format} />
            </section>
          )}

          {history?.sinceMs && (
            <p className={styles.hint}>
              {t('since', {
                date: new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(
                  history.sinceMs
                ),
              })}
            </p>
          )}
        </>
      )}
    </div>
  );
}
