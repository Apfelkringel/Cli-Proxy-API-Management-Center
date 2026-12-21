import type { TFunction } from 'i18next';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '@/utils/time/durations';

const dayOf = (ms: number) => new Date(ms).toDateString();

export function formatDuration(ms: number, t: TFunction<'overview'>): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE_MS));
  if (minutes * MINUTE_MS >= DAY_MS) {
    const hours = Math.round((minutes * MINUTE_MS) / HOUR_MS);
    return t('duration_dh', { count: Math.floor(hours / 24), hours: hours % 24 });
  }
  if (minutes >= 60) {
    return t('duration_hm', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
  }
  return t('duration_m', { minutes });
}

/** "heute um 14:20", "morgen um 09:00", "Mi., 14:20", "3. Jan., 14:20" */
export function formatMoment(
  ms: number,
  now: number,
  language: string,
  t: TFunction<'overview'>
): string {
  const date = new Date(ms);
  const time = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(
    date
  );
  if (dayOf(ms) === dayOf(now)) return t('today', { time });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (dayOf(ms) === tomorrow.toDateString()) return t('tomorrow', { time });
  const day: Intl.DateTimeFormatOptions =
    Math.abs(ms - now) < 6 * DAY_MS ? { weekday: 'short' } : { day: 'numeric', month: 'short' };
  return `${new Intl.DateTimeFormat(language, day).format(date)}, ${time}`;
}
