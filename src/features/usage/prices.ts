/**
 * What the recorded tokens would have cost through the providers' APIs.
 * Dollars per million tokens, list prices from models.dev in December 2026.
 */

import type { UsageRow } from '@/services/api/usageHistory';

interface Price {
  input: number;
  output: number;
  cacheRead: number;
  /** Entries kept for five minutes; the hour variant costs twice the input. */
  cacheWrite: number;
  /** For requests whose whole prompt is longer than `over` tokens. */
  long?: Price & { over: number };
}

const price = (input: number, output: number, cacheRead: number, cacheWrite = input): Price => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});

/** OpenAI charges double input and 1.5 times the output beyond 272,000 tokens. */
const openai = (input: number, output: number, cacheRead: number, cacheWrite = input): Price => ({
  ...price(input, output, cacheRead, cacheWrite),
  long: { over: 272_000, ...price(2 * input, 1.5 * output, 2 * cacheRead, 2 * cacheWrite) },
});

const aliases = new Map([
  ['antigravity-model-1537', 'orchestrator-neon'],
  ['antigravity-model-1556', 'gemini-helium'],
  ['antigravity-model-1559', 'gemini-helium'],
  ['antigravity-model-1669', 'gemini-4-hydrogen'],
  ['gemini-carbon', 'gemini-4-carbon'],
]);

export const usageModelId = (id: string) => aliases.get(id.toLowerCase()) ?? id;

/** The first match wins, so special versions stand before their family. */
const PRICES: [RegExp, Price][] = [
  // Offered for free, whatever the model costs elsewhere.
  [/[:-]free$/, price(0, 0, 0)],
  [/^claude-opus-5-[56]/, price(4, 20, 0.2, 5)],
  [/^claude-opus-(4-[5-9]|5)/, price(5, 25, 0.5, 6.25)],
  [/^claude-sonnet-5-[56]/, price(2, 10, 0.1, 2.5)],
  [/^claude-sonnet-5/, price(2, 10, 0.2, 2.5)],
  [/^claude-sonnet-4-[56]/, price(3, 15, 0.3, 3.75)],
  [
    /^claude-haiku-5-5/,
    {
      ...price(0.1, 0.5, 0.01, 0.125),
      long: { over: 100_000, ...price(0.5, 2.5, 0.05, 0.625) },
    },
  ],
  [/^claude-haiku-4-5/, price(1, 5, 0.1, 1.25)],
  [/^claude-fable-5-2/, price(8, 40, 0.2, 10)],
  [/^claude-fable-5-1/, price(10, 50, 0.25, 12.5)],
  [/^claude-fable-5/, price(10, 50, 1, 12.5)],
  [/^claude-opus-4-(1|2025)/, price(15, 75, 1.5, 18.75)],
  [/^claude-(sonnet-4-2025|3-7-sonnet)/, price(3, 15, 0.3, 3.75)],
  [/^claude-3-5-haiku/, price(0.8, 4, 0.08, 1)],
  [/^gpt-6-luna/, openai(0.1, 0.5, 0.01, 0.125)],
  [/^gpt-5\.6-terra/, openai(2, 12, 0.2, 2.5)],
  [/^gpt-5\.6-luna/, openai(0.2, 1.2, 0.02, 0.25)],
  [/^gpt-5\.(5$|6-sol)/, openai(5, 30, 0.5, 6.25)],
  [/^gpt-6\.[12]-sol/, openai(2, 10, 0.1, 2.5)],
  [/^gpt-6\.1-terra/, openai(1, 5, 0.05, 1.25)],
  [/^gpt-6-sol/, openai(2, 10, 0.2, 2.5)],
  [/^gpt-6\.3-astra$/, openai(8, 40, 0.4, 10)],
  [/^gpt-6-astra/, openai(10, 50, 1, 12.5)],
  [/^gpt-5\.4-mini/, price(0.75, 4.5, 0.075)],
  [/^gpt-5\.4/, openai(2.5, 15, 0.25)],
  [/^gpt-5\.1-codex-mini/, price(0.25, 2, 0.025)],
  [/^gpt-5\.[23]/, price(1.75, 14, 0.175)],
  [/^gpt-oss-120b/, price(0.15, 0.6, 0.15)],
  // Text input and image output; the history does not tell image input ($8) apart.
  [/^gpt-image-2/, price(5, 30, 1.25)],
  [/^minimax-m4/, price(0.8, 3.1, 0.05)],
  [/^minimax-m3\.1-flash/, price(0.15, 0.6, 0.015)],
  // MiniMax Code did not record the model from August to October 2026, when M3 was current.
  [
    /^minimax(-m3|$)/,
    { ...price(0.3, 1.2, 0.06), long: { over: 512_000, ...price(0.6, 2.4, 0.12) } },
  ],
  [/^minimax-m2\.7/, price(0.3, 1.2, 0.06, 0.375)],
  [/^minimax-m2\.5/, price(0.3, 1.2, 0.03, 0.375)],
  [/^gemini-4-(argon|carbon)/, price(4, 20, 0.2)],
  [/^(gemini-4-neon|orchestrator-neon)/, price(3, 15, 0.15)],
  [/^gemini-(4-hydrogen|helium)/, price(1.5, 7.5, 0.075)],
  [/^gemini-3\.5-flash-lite/, price(0.3, 2.5, 0.03)],
  [/^gemini-(3\.[5-8]-flash|flash-latest)/, price(1.5, 7.5, 0.15)],
  [/^gemini-3\.1-flash-lite/, price(0.25, 1.5, 0.025)],
  [/^gemini-3\.1-pro/, { ...price(2, 12, 0.2), long: { over: 200_000, ...price(4, 18, 0.4) } }],
  [/^gemini-3-flash/, price(0.5, 3, 0.05)],
  [/^gemini-2\.5-flash-lite/, price(0.1, 0.4, 0.01)],
  [/^gemini-2\.5-flash$/, price(0.3, 2.5, 0.03)],
  [/^gemma-4-31b/, price(0.14, 0.4, 0.034)],
  [/^mistral-large-4/, price(0.7, 2.1, 0.07)],
  [/^mistral-5(-0)?-flash/, price(0.21, 0.6, 0.025)],
  [/^mistral-5(-0)?-nano/, price(0.105, 0.3, 0.0125)],
  [/^mistral-medium/, price(1.5, 7.5, 0.15)],
  [/^deepseek-(v4-)?flash/, price(0.15, 0.6, 0.003)],
  [/^deepseek-v4-pro/, price(0.66, 1.98, 0.022)],
  [/^deepseek-v3\.2/, price(0.26, 0.38, 0.13)],
  [/^deepseek-v4[.-]1-flash-1214$/, price(0.25, 1, 0.005)],
  [/^deepseek-v4[.-]1-flash(-1017)?(:tee)?$/, price(0.3, 1.2, 0.007)],
  [/^(zai-)?glm-5[.-]3-flash/, price(0.15, 0.5, 0.03)],
  [/^zai-glm-5-3/, price(1.4, 4.4, 0.14)],
  [/^glm-5[.-][1-3]/, price(1.4, 4.4, 0.26)],
  [/^kimi-k3\.1-pro/, price(2, 10, 0.2)],
  [/^kimi-k2\.5/, price(0.6, 3, 0.1)],
  [/^inkling-2-mini/, price(0.02475, 0.099, 0.01176)],
  [/^inkling-2-small/, price(0.15, 0.5, 0.03)],
  [/^step-3\.7-flash/, price(0.20175, 1.21052, 0.04035)],
  [/^step-3\.5-flash/, price(0.10461, 0.31384, 0.02092)],
  [/^step-5/, price(1, 2.7, 0.1)],
  [/^nemotron-3-ultra/, price(0.6, 2.4, 0.12)],
  [/^nemotron-3\.5-super-vl/, price(0.2, 0.5, 0.04)],
  [/^nemotron-3\.5-lightning/, price(0.06, 0.16, 0.03)],
  [/^qwen3\.8-max/, price(2, 6, 0.25, 2.5)],
  [/^qwen4-35b/, price(0.06, 0.36, 0.003)],
  [/^muse-wonder/, price(4, 20, 0.2)],
  [/^muse-glimmer-30b/, price(0.35, 1.5, 0.04)],
  [/^ergo-1\.0:tee/, price(1.6, 5.05, 0.0544)],
  // Copilot reports zero for every token category of its bundled search agent.
  [/^copilot-search-a$/, price(0, 0, 0)],
  // Free wherever they are offered, or run on this computer.
  [
    /^(laguna-xs|glyph-cluster|(tinsel|crouton|owl|elephant)-alpha|big-pickle|nemotron-3\.5-bolt|qwopus)/,
    price(0, 0, 0),
  ],
  [/-mlx-|-4bit$/, price(0, 0, 0)],
];

export const priceOf = (model: string): Price | null => {
  const id = usageModelId(model.toLowerCase());
  return PRICES.find(([pattern]) => pattern.test(id))?.[1] ?? null;
};

export interface Value {
  /** Dollars at API prices. */
  cost: number;
  /** Dollars the cache saved against sending everything as fresh input. */
  saved: number;
}

/** Null when the model has no known price. */
export function valueOf(row: UsageRow): Value | null {
  const base = priceOf(row.model);
  if (!base) return null;
  const known = base.long && row.promptOver >= base.long.over ? base.long : base;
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
