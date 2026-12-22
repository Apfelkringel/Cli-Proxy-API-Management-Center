export const formatCompact = (value: number, language: string) =>
  new Intl.NumberFormat(language, {
    notation: 'compact',
    maximumFractionDigits: value >= 1e6 ? 1 : 0,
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
