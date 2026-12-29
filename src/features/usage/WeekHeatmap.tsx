import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@/components/ui/Tooltip';
import styles from './UsagePage.module.scss';

/** A Monday, to name the weekdays. */
const MONDAY = new Date(2024, 0, 1);

interface WeekHeatmapProps {
  /** [weekday from Monday][hour] */
  cells: number[][];
  format: (value: number) => string;
}

const ARROWS: Record<string, [day: number, hour: number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

export function WeekHeatmap({ cells, format }: WeekHeatmapProps) {
  const { t, i18n } = useTranslation('usage');
  // One tab stop for all 168 cells; the arrow keys move within the grid.
  const [active, setActive] = useState({ day: 0, hour: 0 });
  const handleKeyDown = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const step = ARROWS[event.key];
    if (!step) return;
    event.preventDefault();
    const day = Math.min(6, Math.max(0, active.day + step[0]));
    const hour = Math.min(23, Math.max(0, active.hour + step[1]));
    setActive({ day, hour });
    event.currentTarget.rows[day]?.querySelectorAll<HTMLElement>('[role="img"]')[hour]?.focus();
  };
  const max = Math.max(...cells.flat());
  const dayName = (day: number, weekday: 'short' | 'long') =>
    new Intl.DateTimeFormat(i18n.language, { weekday }).format(
      new Date(MONDAY.getFullYear(), MONDAY.getMonth(), MONDAY.getDate() + day)
    );

  return (
    <table className={styles.heatmap} aria-label={t('rhythm')}>
      <tbody onKeyDown={handleKeyDown}>
        {cells.map((hours, day) => (
          <tr key={day}>
            <th scope="row">{dayName(day, 'short')}</th>
            {hours.map((value, hour) => {
              const label = t('rhythm_cell', {
                day: dayName(day, 'long'),
                from: hour,
                to: hour + 1,
                value: format(value),
              });
              return (
                <td key={hour}>
                  <Tooltip content={label}>
                    <span
                      role="img"
                      tabIndex={active.day === day && active.hour === hour ? 0 : -1}
                      onFocus={() => setActive({ day, hour })}
                      aria-label={label}
                      style={{
                        opacity: value > 0 ? 0.14 + 0.86 * Math.sqrt(value / max) : undefined,
                      }}
                      className={value > 0 ? styles.cellUsed : styles.cell}
                    />
                  </Tooltip>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
      <tfoot aria-hidden="true">
        <tr>
          <th />
          {[0, 6, 12, 18].map((hour) => (
            <td key={hour} colSpan={6}>
              {t('hour', { hour })}
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}
