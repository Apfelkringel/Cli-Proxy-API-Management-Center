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

export function WeekHeatmap({ cells, format }: WeekHeatmapProps) {
  const { t, i18n } = useTranslation('usage');
  const max = Math.max(...cells.flat());
  const dayName = (day: number, weekday: 'short' | 'long') =>
    new Intl.DateTimeFormat(i18n.language, { weekday }).format(
      new Date(MONDAY.getFullYear(), MONDAY.getMonth(), MONDAY.getDate() + day)
    );

  return (
    <table className={styles.heatmap} aria-label={t('rhythm')}>
      <tbody>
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
                      tabIndex={0}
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
