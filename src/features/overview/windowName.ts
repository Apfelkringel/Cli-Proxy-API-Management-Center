import type { TFunction } from 'i18next';
import { resolveAntigravityGroupLabelKey } from '@/features/quota/providers/antigravity/labels';
import type { LimitWindow } from './limitModel';

export function windowName(window: LimitWindow, t: TFunction<'overview'>): string {
  if (window.label) {
    const key = resolveAntigravityGroupLabelKey(window.label);
    return key ? t(`antigravity_quota.${key}`, { ns: 'translation' }) : window.label;
  }
  // The last MiniMax window of a day ends after four hours.
  if (window.periodHours === 5 || window.id === 'five-hour') return t('window_five_hour');
  if (window.periodHours === 168 || window.id === 'weekly' || window.id === 'seven-day') {
    return t('window_week');
  }
  if (
    window.id === 'monthly' ||
    (window.periodHours !== null && window.periodHours >= 28 * 24)
  ) {
    return t('window_month');
  }
  return t('window_other');
}
