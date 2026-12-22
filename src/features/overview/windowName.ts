import type { TFunction } from 'i18next';
import type { LimitWindow } from './limitModel';

export function windowName(window: LimitWindow, t: TFunction<'overview'>): string {
  if (window.label) return window.label;
  // The last MiniMax window of a day ends after four hours.
  if (window.periodHours === 5 || window.id === 'five-hour') return t('window_five_hour');
  if (window.periodHours === 168) return t('window_week');
  if (window.periodHours !== null && window.periodHours >= 28 * 24) return t('window_month');
  return t('window_other');
}
