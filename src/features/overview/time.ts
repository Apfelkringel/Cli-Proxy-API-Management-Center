import type { TFunction } from 'i18next';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '@/utils/time/durations';

const dayOf = (ms: number) => new Date(ms).toDateString();

const isTomorrow = (ms: number, now: number) => {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return dayOf(ms) === tomorrow.toDateString();
};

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

/** "etwa 3 Tage" or "etwa 20 Stunden", for a span that rests on a forecast. */
export function formatRoughDuration(ms: number, t: TFunction<'overview'>): string {
  return ms >= 1.5 * DAY_MS
    ? t('rough_days', { count: Math.round(ms / DAY_MS) })
    : t('rough_hours', { count: Math.max(1, Math.round(ms / HOUR_MS)) });
}

/**
 * When a forecast comes true: "in etwa 3 Stunden", "morgen Nachmittag", "am Samstag".
 * Replayed on seven recorded weeks, forecasts missed by 4 hours within half a day,
 * by 10 within a day and by 15 to 21 beyond, so a clock time would be made up.
 */
export function formatEstimate(
  ms: number,
  now: number,
  language: string,
  t: TFunction<'overview'>
): string {
  const ahead = ms - now;
  if (ahead < 6 * HOUR_MS) {
    return t('estimate_hours', { count: Math.max(1, Math.round(ahead / HOUR_MS)) });
  }
  const date = new Date(ms);
  const format: Intl.DateTimeFormatOptions =
    ahead < 6 * DAY_MS ? { weekday: 'long' } : { day: 'numeric', month: 'long' };
  const day = new Intl.DateTimeFormat(language, format).format(date);
  if (ahead >= 2 * DAY_MS) return t('estimate_day', { day });

  const hour = date.getHours();
  if (hour < 6) return t('estimate_night', { day });
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
  if (dayOf(ms) === dayOf(now)) return t(`estimate_${part}_today`);
  return isTomorrow(ms, now) ? t(`estimate_${part}_tomorrow`) : t(`estimate_${part}`, { day });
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
  if (isTomorrow(ms, now)) return t('tomorrow', { time });
  const day: Intl.DateTimeFormatOptions =
    Math.abs(ms - now) < 6 * DAY_MS ? { weekday: 'short' } : { day: 'numeric', month: 'short' };
  return `${new Intl.DateTimeFormat(language, day).format(date)}, ${time}`;
}
