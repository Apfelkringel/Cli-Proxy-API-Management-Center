import { useTranslation } from 'react-i18next';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';
import type { LimitReading } from '@/services/api';
import { limitCurve, type LimitStatus } from './limitModel';
import styles from './OverviewPage.module.scss';

const WIDTH = 300;
const HEIGHT = 72;

interface LimitCurveProps {
  status: LimitStatus;
  /** Readings of this account. */
  readings: LimitReading[];
  now: number;
}

/** How a limit has shrunk since its last reset, against an even pace. */
export function LimitCurve({ status, readings, now }: LimitCurveProps) {
  const { t, i18n } = useTranslation('overview');
  const curve = limitCurve(status, readings, now);
  if (!curve) return null;

  const { startMs, endMs, points, projection } = curve;
  const x = (ms: number) => ((ms - startMs) / (endMs - startMs)) * WIDTH;
  const y = (remaining: number) => (1 - remaining / 100) * HEIGHT;
  const line = points.map(({ atMs, remaining }) => `${x(atMs)},${y(remaining)}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];

  const days: number[] = [];
  const midnight = new Date(startMs);
  midnight.setHours(24, 0, 0, 0);
  while (midnight.getTime() < endMs) {
    days.push(midnight.getTime());
    midnight.setDate(midnight.getDate() + 1);
  }
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: 'short' });

  return (
    <div className={`${styles.curve} ${styles[`tone-${status.forecast.kind}`]}`}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={t('curve', { percent: Math.round(status.window.remaining) })}
      >
        {days.map((day) => (
          <line key={day} className={styles.curveDay} x1={x(day)} x2={x(day)} y1={0} y2={HEIGHT} />
        ))}
        <line className={styles.curvePace} x1={0} y1={0} x2={WIDTH} y2={HEIGHT} />
        <polygon
          className={styles.curveArea}
          points={`${x(first.atMs)},${HEIGHT} ${line} ${x(last.atMs)},${HEIGHT}`}
        />
        <polyline className={styles.curveLine} points={line} />
        {projection && (
          <line
            className={styles.curveAhead}
            x1={x(last.atMs)}
            y1={y(last.remaining)}
            x2={x(projection.atMs)}
            y2={y(projection.remaining)}
          />
        )}
      </svg>
      <p aria-hidden="true">
        {days
          .filter((day) => endMs - day > 12 * HOUR_MS)
          .map((day) => (
            <span
              key={day}
              style={{
                left: `${((Math.min(day + DAY_MS / 2, endMs) - startMs) / (endMs - startMs)) * 100}%`,
              }}
            >
              {weekday.format(day)}
            </span>
          ))}
      </p>
    </div>
  );
}
