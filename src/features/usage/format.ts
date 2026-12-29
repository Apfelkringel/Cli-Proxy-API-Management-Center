export const formatCompact = (value: number, language: string) =>
  new Intl.NumberFormat(language, {
    notation: 'compact',
    maximumFractionDigits: Math.abs(value) >= 1e3 ? 1 : 0,
  }).format(value);

export const formatDollars = (value: number, language: string) => {
  const digits = value < 100 ? 2 : 0;
  return new Intl.NumberFormat(language, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    ...(value > 0 && value < 0.01
      ? { maximumSignificantDigits: 2 }
      : { minimumFractionDigits: digits, maximumFractionDigits: digits }),
  }).format(value);
};

export const formatNumber = (value: number, language: string, digits = 0) =>
  new Intl.NumberFormat(language, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

/** "+12 %", with a real minus sign. */
export const formatChange = (percent: number, language: string) =>
  `${new Intl.NumberFormat(language, { maximumFractionDigits: 0, signDisplay: 'exceptZero' })
    .format(Math.round(percent))
    .replace('-', '−')} %`;

/** Finer than 1/2/5, so a peak of 112 does not leave half the chart empty. */
const STEP_LADDER = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] as const;

/** Rounds up to a value that reads well on an axis. */
export function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = STEP_LADDER.find((candidate) => normalized <= candidate) ?? 10;
  return step * magnitude;
}

/** Format a Y-axis tick without rounding fractional values (e.g. 1.5 -> 2). */
export function formatChartAxisValue(
  value: number,
  metric: 'tokens' | 'requests' | 'cost',
  language: string
): string {
  if (metric === 'cost') {
    if (value === 0) return `${formatCompact(0, language)} $`;
    if (value < 1) return formatDollars(value, language);
    if (value >= 1e3) return `${formatCompact(value, language)} $`;
    return `${new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value)} $`;
  }
  if (metric === 'tokens' && Math.abs(value) >= 1e3) {
    return formatCompact(value, language);
  }
  if (Number.isInteger(value)) {
    return formatNumber(value, language);
  }
  return new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value);
}
