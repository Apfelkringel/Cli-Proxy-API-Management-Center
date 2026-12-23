import { describe, expect, test } from 'bun:test';
import i18next, { type TFunction } from 'i18next';
import de from '@/i18n/locales/overview.de.json';
import { formatEstimate, formatRoughDuration } from '@/features/overview/time';
import { DAY_MS, HOUR_MS } from '@/utils/time/durations';

const i18n = i18next.createInstance();
await i18n.init({ lng: 'de', defaultNS: 'overview', resources: { de: { overview: de } } });
const t = i18n.t as unknown as TFunction<'overview'>;

/** A day in December 2026; the 23rd is a Wednesday. */
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).getTime();
const estimate = (ms: number, now = at(23, 13, 30)) => formatEstimate(ms, now, 'de', t);

describe('formatEstimate', () => {
  test('gets coarser the further away the moment is', () => {
    expect(estimate(at(23, 13, 40))).toBe('in etwa 1 Stunde');
    expect(estimate(at(23, 15, 16))).toBe('in etwa 2 Stunden');
    expect(estimate(at(23, 21))).toBe('heute Abend');
    expect(estimate(at(24, 3, 34))).toBe('in der Nacht auf Donnerstag');
    expect(estimate(at(24, 16, 51))).toBe('morgen Nachmittag');
    expect(estimate(at(25, 9))).toBe('am Freitagvormittag');
    expect(estimate(at(26, 9))).toBe('am Samstag');
    expect(estimate(at(43, 9))).toBe('am 12. Januar');
  });

  test('names the coming day for the night right after midnight', () => {
    expect(estimate(at(25, 0, 5), at(24, 0, 10))).toBe('in der Nacht auf Freitag');
    expect(estimate(at(24, 8), at(24, 0, 10))).toBe('heute Vormittag');
  });
});

test('formatRoughDuration switches from hours to days', () => {
  expect(formatRoughDuration(3 * DAY_MS + 7 * HOUR_MS, t)).toBe('etwa 3 Tage');
  expect(formatRoughDuration(20 * HOUR_MS, t)).toBe('etwa 20 Stunden');
  expect(formatRoughDuration(HOUR_MS / 4, t)).toBe('etwa 1 Stunde');
});
