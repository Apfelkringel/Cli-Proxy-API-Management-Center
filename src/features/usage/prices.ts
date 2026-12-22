/**
 * What the recorded tokens would have cost through the providers' APIs.
 * Dollars per million tokens, list prices from models.dev on 2026-12-22.
 */

import type { UsageRow } from '@/services/api/usageHistory';

interface Price {
  input: number;
  output: number;
  cacheRead: number;
  /** Entries kept for five minutes; the hour variant costs twice the input. */
  cacheWrite: number;
}

const price = (input: number, output: number, cacheRead: number, cacheWrite = input): Price => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});

/** The first match wins, so special versions stand before their family. */
const PRICES: [RegExp, Price][] = [
  [/^claude-opus-5-[56]/, price(4, 20, 0.2, 5)],
  [/^claude-opus-(4-[5-9]|5)/, price(5, 25, 0.5, 6.25)],
  [/^claude-sonnet-5-[56]/, price(2, 10, 0.1, 2.5)],
  [/^claude-sonnet-5/, price(2, 10, 0.2, 2.5)],
  [/^claude-sonnet-4-[56]/, price(3, 15, 0.3, 3.75)],
  [/^claude-haiku-5-5/, price(0.1, 0.5, 0.01, 0.125)],
  [/^claude-haiku-4-5/, price(1, 5, 0.1, 1.25)],
  [/^claude-fable-5-2/, price(8, 40, 0.2, 10)],
  [/^claude-fable-5-1/, price(10, 50, 0.25, 12.5)],
  [/^gpt-6-luna/, price(0.1, 0.5, 0.01, 0.125)],
  [/^gpt-5\.6-terra/, price(2, 12, 0.2, 2.5)],
  [/^gpt-5\.6-luna/, price(0.2, 1.2, 0.02, 0.25)],
  [/^gpt-5\.(5$|6-sol)/, price(5, 30, 0.5, 6.25)],
  [/^gpt-6\.[12]-sol/, price(2, 10, 0.1, 2.5)],
  [/^gpt-6\.1-terra/, price(1, 5, 0.05, 1.25)],
  [/^minimax-m4/, price(0.8, 3.1, 0.05)],
  [/^minimax-m3\.1-flash/, price(0.15, 0.6, 0.015)],
  [/^minimax-m3/, price(0.3, 1.2, 0.06)],
  [/^deepseek-flash/, price(0.15, 0.6, 0.003)],
];

export const priceOf = (model: string): Price | null =>
  PRICES.find(([pattern]) => pattern.test(model.toLowerCase()))?.[1] ?? null;

export interface Value {
  /** Dollars at API prices. */
  cost: number;
  /** Dollars the cache saved against sending everything as fresh input. */
  saved: number;
}

/** Null when the model has no known price. */
export function valueOf(row: UsageRow): Value | null {
  const known = priceOf(row.model);
  if (!known) return null;
  const long = 2 * known.input;
  const cost =
    row.input * known.input +
    row.output * known.output +
    row.cacheRead * known.cacheRead +
    (row.cacheWrite - row.cacheWriteLong) * known.cacheWrite +
    row.cacheWriteLong * long;
  const uncached =
    (row.input + row.cacheRead + row.cacheWrite) * known.input + row.output * known.output;
  return { cost: cost / 1e6, saved: (uncached - cost) / 1e6 };
}
