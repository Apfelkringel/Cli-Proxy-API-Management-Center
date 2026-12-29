/**
 * Quota windows timeline.
 *
 * The cards answer "how much is left"; this answers "when does it come back,
 * and does it all come back at once". Four credentials resetting the same
 * evening is a very different position from four staggered across a week, and
 * no per-card percentage shows that.
 *
 * All projection maths lives in quotaTimelineModel.ts — this file is layout
 * only. (The model is named ...Model rather than matching this component,
 * because a case-insensitive filesystem cannot hold both QuotaTimeline.tsx and
 * quotaTimeline.ts.)
 */

import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import i18n from 'i18next';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatRelativeInstant, TYPE_COLORS } from '@/utils/quota';
import { getQuotaCacheKey, getQuotaDisplayName } from '@/utils/quota/identity';
import { getTypeLabel } from '@/features/authFiles/constants';
import { useNow } from '@/hooks/useNow';
import { InfoTip, Tooltip } from '@/components/ui/Tooltip';
import type { ResolvedTheme, ThemeColors } from '@/types';
import {
  buildTimelineLanes,
  isSessionLane,
  laneHasWindow,
  projectLane,
  projectResetCredits,
  timelineCells,
  timelineSpan,
  HOUR_MS,
} from '../quotaTimelineModel';
import type { TimelineLane, TimelineLimit, TimelineMode } from '../quotaTimelineModel';
import type { QuotaFileEntry } from '../logic';
import type { QuotaCardState } from '../providers';
import {
  resolveAntigravityBucketLabelKey,
  resolveAntigravityGroupLabelKey,
} from '../providers/antigravity/labels';
import { MINIMAX_WINDOW_LABELS } from '../providers/minimax/data';
import styles from './QuotaTimeline.module.scss';

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

const pad = (value: number) => String(value).padStart(2, '0');
const formatDay = (ms: number) =>
  new Intl.DateTimeFormat(i18n.language, { day: '2-digit', month: '2-digit' }).format(ms);
const formatTime = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export interface QuotaTimelineProps {
  entries: QuotaFileEntry[];
  /**
   * Quota state for an entry. An entry carries only the file and its provider —
   * loaded quota lives in the store — so the lookup is injected rather than read
   * off the entry, and lanes see exactly what the cards see.
   */
  quotaFor: (entry: QuotaFileEntry) => QuotaCardState | undefined;
  resolvedTheme: ResolvedTheme;
  /** Injectable for tests/screenshots; defaults to the real clock. */
  now?: number;
  /** Injectable initial zoom for tests/screenshots; defaults to the weekly view. */
  initialMode?: TimelineMode;
  /** Injectable initial date offset for tests/screenshots; defaults to the current period. */
  initialOffset?: number;
}

/** One mail address can have accounts at several providers, so both are named. */
function laneName({ type, file }: QuotaTimelineProps['entries'][number], t: TFunction): string {
  const provider = getTypeLabel(t, type === 'plugin' ? (file.provider ?? type) : type);
  const account = getQuotaDisplayName(file);
  return account === provider ? account : `${provider} · ${account}`;
}

function limitLabel(provider: string, limit: TimelineLimit, t: TFunction): string {
  if (limit.labelKey) {
    return t(limit.labelKey, (limit.labelParams ?? {}) as Record<string, string | number>);
  }
  const { label } = limit;
  if (provider === 'meta') return t(label);
  if (label === 'five-hour' || label === 'weekly') return t(MINIMAX_WINDOW_LABELS[label]);
  const key = provider === 'antigravity' && resolveAntigravityBucketLabelKey(label, undefined);
  return key ? t(`antigravity_quota.${key}`) : label;
}

export function QuotaTimeline({
  entries,
  quotaFor,
  resolvedTheme,
  now: nowProp,
  initialMode = 'weekly',
  initialOffset = 0,
}: QuotaTimelineProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<TimelineMode>(initialMode);
  const [offset, setOffset] = useState(initialOffset);

  // The clock has to advance on its own: bars are classified past/live/next
  // against it and the marker is positioned by it, so a long-lived tab would
  // quietly go stale. Shared app-wide so the cards above tick in lockstep with
  // the chart rather than each running its own timer.
  const tick = useNow(nowProp === undefined); // fixed clock: tests and screenshots
  const now = nowProp ?? tick;

  const span = useMemo(() => timelineSpan(mode, offset, now), [mode, offset, now]);
  const todayLabel = t('quota_management.windows_today', { defaultValue: 'Today' });
  // This button doubles as the selected-period indicator and the shortcut back
  // to the current period. Keeping its visible text hard-coded to "Today" made
  // successful previous/next navigation look as though the date never changed.
  const navigationLabel = offset === 0 ? todayLabel : formatDay(span.startMs);

  const laneInputs = useMemo(
    () =>
      entries.map((entry) => ({
        name: getQuotaCacheKey(entry.file),
        displayName: laneName(entry, t),
        provider: entry.type,
        quota: quotaFor(entry),
      })),
    [entries, quotaFor, t]
  );

  // Keep the timeline hidden until at least one loaded credential exposes a
  // real quota window. Once there is timeline data, however, changing zoom must
  // never remove the whole panel just because that mode has no matching lanes.
  const hasAnyLane = useMemo(
    () => laneInputs.some((input) => buildTimelineLanes(input).some(laneHasWindow)),
    [laneInputs]
  );

  const lanes = useMemo(
    () =>
      laneInputs
        .flatMap((input) =>
          buildTimelineLanes(
            {
              ...input,
              // Select a window independently within each quota group.
              // Session mode must not reinterpret longer periods as 5-hour resets.
              maxPeriodHours: mode === 'session' ? 5 : span.days * 24,
            },
            (label) => {
              const key = resolveAntigravityGroupLabelKey(label);
              return key ? t(`antigravity_quota.${key}`, { defaultValue: label }) : label;
            }
          )
        )
        .filter((lane) => laneHasWindow(lane) && (mode !== 'session' || isSessionLane(lane))),
    [laneInputs, mode, span.days, t]
  );

  /** Weekly: one cell per day. Session: one per 6 hours. */
  const cells = useMemo(() => {
    const zoomed = mode === 'session';
    const todayStart = new Date(now).setHours(0, 0, 0, 0);

    return timelineCells(mode, span).map(({ at, durationMs }, index) => {
      const date = new Date(at);
      const isDayStart = !zoomed || index % 4 === 0;
      return {
        at,
        durationMs,
        isDayStart,
        isToday: new Date(at).setHours(0, 0, 0, 0) === todayStart,
        isWeekend: date.getDay() === 0 || date.getDay() === 6,
        weekday: t(`quota_management.weekday_${WEEKDAY_KEYS[date.getDay()]}`, {
          defaultValue: WEEKDAY_KEYS[date.getDay()],
        }),
        label: isDayStart ? formatDay(at) : `${pad(date.getHours())}:00`,
      };
    });
  }, [mode, span, now, t]);

  // Only draw the marker when the current moment is actually on screen.
  const nowPercent =
    now >= span.startMs && now < span.endMs
      ? ((now - span.startMs) / (span.endMs - span.startMs)) * 100
      : null;

  if (!hasAnyLane) return null;

  const windowsTitle = t('quota_management.windows_title', { defaultValue: 'Quota windows' });
  // How the bars are drawn: occasional knowledge, so it sits behind the title, not under the chart.
  const chartNote =
    mode === 'weekly'
      ? t('quota_management.windows_note_weekly', {
          defaultValue:
            'Each bar is one full quota window, drawn from when it opened to when it resets. Lanes ending together compete for the same days.',
        })
      : t('quota_management.windows_note_session', {
          defaultValue:
            'Each bar is one 5-hour window. Only credentials with a window counting down can be projected; the rest stay empty rather than invented.',
        });

  return (
    <section className={styles.timeline}>
      <header className={styles.head}>
        <div>
          <div className={styles.titleRow}>
            <h2 className={styles.title}>{windowsTitle}</h2>
            {lanes.length > 0 && <InfoTip content={chartNote} label={windowsTitle} />}
          </div>
          <p className={styles.range}>
            {formatDay(span.startMs)} – {formatDay(span.endMs - 1)}
            {' · '}
            {mode === 'weekly'
              ? t('quota_management.windows_span_weekly', { defaultValue: 'two weeks' })
              : t('quota_management.windows_span_session', { defaultValue: 'three days' })}
            {offset === 0 &&
              ` · ${t('quota_management.windows_current', { defaultValue: 'current' })}`}
          </p>
        </div>

        <div className={styles.controls}>
          <div className={styles.nav}>
            <button
              type="button"
              onClick={() => setOffset((value) => value - 1)}
              aria-label={t('quota_management.windows_prev', { defaultValue: 'Previous' })}
            >
              ‹
            </button>
            <Tooltip content={offset === 0 ? null : todayLabel}>
              <button
                type="button"
                onClick={() => setOffset(0)}
                disabled={offset === 0}
                aria-label={todayLabel}
              >
                {navigationLabel}
              </button>
            </Tooltip>
            <button
              type="button"
              onClick={() => setOffset((value) => value + 1)}
              aria-label={t('quota_management.windows_next', { defaultValue: 'Next' })}
            >
              ›
            </button>
          </div>

          <div className={styles.modes} role="group">
            {(['weekly', 'session'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value);
                  setOffset(0); // spans differ in size; an old offset means nothing
                }}
              >
                {value === 'weekly'
                  ? t('quota_management.windows_mode_weekly', { defaultValue: 'Weekly' })
                  : t('quota_management.windows_mode_session', { defaultValue: '5-hour' })}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div
        className={styles.chart}
        style={
          {
            '--timeline-columns': cells
              .map((cell) => `minmax(0, ${cell.durationMs / HOUR_MS}fr)`)
              .join(' '),
          } as CSSProperties
        }
      >
        {lanes.length === 0 ? (
          <div className={styles.empty} role="status">
            {t('quota_management.windows_empty_session', {
              defaultValue: 'No credentials on this page report a 5-hour quota window.',
            })}
          </div>
        ) : (
          <>
            <div className={styles.axis}>
              <div className={styles.axisLabel}>
                {t('quota_management.windows_credential', { defaultValue: 'Credential' })}
              </div>
              <div className={styles.axisCells}>
                {cells.map((cell) => (
                  <div
                    key={cell.at}
                    className={styles.axisCell}
                    data-today={cell.isToday ? 1 : 0}
                    data-weekend={cell.isWeekend ? 1 : 0}
                    data-daystart={cell.isDayStart ? 1 : 0}
                  >
                    <span className={styles.axisWeekday}>
                      {cell.isDayStart ? cell.weekday : ''}
                    </span>
                    <span className={styles.axisDate}>{cell.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {lanes.map((lane) => (
              <Lane
                key={lane.name}
                lane={lane}
                span={span}
                now={now}
                mode={mode}
                cells={cells}
                nowPercent={nowPercent}
                resolvedTheme={resolvedTheme}
              />
            ))}
          </>
        )}
      </div>

      {lanes.length > 0 && (
        <footer className={styles.legend}>
          <span className={styles.legendItem}>
            <span className={`${styles.swatch} ${styles.swatchLive}`} />
            {t('quota_management.windows_legend_current', { defaultValue: 'current window' })}
          </span>
          <span className={styles.legendItem}>
            <span className={`${styles.swatch} ${styles.swatchNext}`} />
            {t('quota_management.windows_legend_upcoming', { defaultValue: 'upcoming' })}
          </span>
          <span className={styles.legendItem}>
            <span className={`${styles.swatch} ${styles.swatchPast}`} />
            {t('quota_management.windows_legend_elapsed', { defaultValue: 'elapsed' })}
          </span>
          <span className={styles.legendItem}>
            <span className={styles.swatchCredit} />
            {t('quota_management.windows_legend_reset_credit', {
              defaultValue: 'manual reset expiry',
            })}
          </span>
        </footer>
      )}
    </section>
  );
}

interface LaneProps {
  lane: TimelineLane;
  span: { startMs: number; endMs: number; days: number };
  now: number;
  mode: TimelineMode;
  cells: { at: number; isWeekend: boolean; isDayStart: boolean }[];
  nowPercent: number | null;
  resolvedTheme: ResolvedTheme;
}

function Lane({ lane, span, now, mode, cells, nowPercent, resolvedTheme }: LaneProps) {
  const { t, i18n } = useTranslation();

  const windows = useMemo(
    () => projectLane(lane, span.startMs, span.endMs, now, mode),
    [lane, span, now, mode]
  );
  const resetCredits = useMemo(
    () => projectResetCredits(lane, span.startMs, span.endMs, now),
    [lane, span, now]
  );

  const colorSet = TYPE_COLORS[lane.provider] || TYPE_COLORS.unknown;
  const color: ThemeColors =
    resolvedTheme === 'dark' && colorSet.dark ? colorSet.dark : colorSet.light;

  // Sub-day windows are labelled in hours — rounding 5h to days gives "0d".
  const periodLabel =
    mode === 'session'
      ? '5h'
      : !lane.periodHours
        ? ''
        : lane.periodHours < 24
          ? `${Math.round(lane.periodHours)}h`
          : `${Math.round(lane.periodHours / 24)}d`;

  return (
    <div className={styles.lane} style={{ '--provider-accent': color.text } as CSSProperties}>
      <div className={styles.laneHead}>
        <div className={styles.laneTop}>
          <span className={styles.laneDot} />
          <Tooltip content={lane.accountName ?? lane.displayName}>
            <span className={styles.laneName} tabIndex={0}>
              {lane.accountName ?? lane.displayName}
            </span>
          </Tooltip>
          {periodLabel && <span className={styles.lanePeriod}>{periodLabel}</span>}
        </div>
        {lane.groupName && (
          <Tooltip content={lane.groupName}>
            <span className={styles.laneGroupName} tabIndex={0}>
              {lane.groupName}
            </span>
          </Tooltip>
        )}
        <div className={styles.laneLimits}>
          {lane.limits.map((limit, index) => (
            <span
              key={`${limit.labelKey ?? limit.label}-${index}`}
              className={styles.laneLimit}
            >
              {limitLabel(lane.provider, limit, t)} <b>{limit.remaining}%</b>
            </span>
          ))}
        </div>
      </div>

      <div className={styles.track}>
        <div className={styles.trackGrid}>
          {cells.map((cell) => (
            <span
              key={cell.at}
              data-weekend={cell.isWeekend ? 1 : 0}
              data-daystart={cell.isDayStart ? 1 : 0}
            />
          ))}
        </div>

        {nowPercent !== null && (
          <div className={styles.nowLine} style={{ left: `${nowPercent}%` }} />
        )}

        {windows.length === 0 ? (
          <span className={styles.laneIdle}>
            {t('quota_management.windows_idle', {
              defaultValue: 'no window counting down',
            })}
          </span>
        ) : (
          windows.map((window) => {
            // A label needs room to read; below that the bar speaks for itself
            // and the detail lives in the tooltip.
            const showLabel = window.widthPercent > (mode === 'session' ? 4.5 : 9);
            const endText =
              mode === 'session'
                ? formatTime(window.endMs)
                : `${formatDay(window.endMs)} ${formatTime(window.endMs)}`;

            const remainingLine =
              window.remaining !== null
                ? t('quota_timeline.remaining_percent', { percent: window.remaining })
                : null;
            const rangeLine = `${formatDay(window.startMs)} ${formatTime(window.startMs)} → ${formatDay(window.endMs)} ${formatTime(window.endMs)}`;
            const tooltipLines = [lane.displayName, rangeLine, remainingLine].filter(
              (line): line is string => line !== null
            );

            return (
              <Tooltip
                key={window.startMs}
                content={
                  <>
                    {tooltipLines.map((line, index) => (
                      <div key={index}>{line}</div>
                    ))}
                  </>
                }
              >
                <div
                  className={`${styles.window} ${styles[`window${capitalize(window.state)}`]}`}
                  style={{ left: `${window.leftPercent}%`, width: `${window.widthPercent}%` }}
                  tabIndex={0}
                  aria-label={tooltipLines.join(', ')}
                >
                  {/* Only the API-reported current window has meaningful usage;
                      projected windows intentionally have no fill. */}
                  {window.usedFillPercent !== null && window.usedFillPercent > 0 && (
                    <span
                      className={styles.windowFill}
                      style={{ width: `${window.usedFillPercent}%` }}
                    />
                  )}
                  {showLabel && (
                    <span className={styles.windowLabel}>
                      {window.remaining !== null ? `${window.remaining}% · ` : ''}
                      {endText}
                    </span>
                  )}
                </div>
              </Tooltip>
            );
          })
        )}

        {resetCredits.map((credit, index) => {
          const grantedLabel = t('quota_management.windows_credit_granted', {
            defaultValue: 'Granted',
          });
          const expiresLabel = t('quota_management.windows_credit_expires', {
            defaultValue: 'Expires',
          });
          const creditLines = [
            t('quota_management.windows_reset_credit', { defaultValue: 'Manual reset' }),
            credit.grantedAtMs !== null
              ? `${grantedLabel}: ${formatDay(credit.grantedAtMs)} ${formatTime(credit.grantedAtMs)}`
              : null,
            `${expiresLabel}: ${formatDay(credit.expiresAtMs)} ${formatTime(credit.expiresAtMs)}`,
            formatRelativeInstant(credit.expiresAtMs, now, i18n.resolvedLanguage),
          ].filter((line): line is string => line !== null);

          return (
            <Tooltip
              key={credit.id || `${credit.expiresAtMs}-${index}`}
              content={
                <>
                  {creditLines.map((line, lineIndex) => (
                    <div key={lineIndex}>{line}</div>
                  ))}
                </>
              }
            >
              <span
                className={styles.resetCreditTick}
                style={{ left: `${credit.leftPercent}%` }}
                tabIndex={0}
                role="img"
                aria-label={creditLines.join(', ')}
              />
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
