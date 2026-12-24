export interface EngineConfig {
  scanIntervalMinutes: number;
  minLeverage: number;
  maxLeverage: number;
  riskPct: number;
  minMarginUsd: number;
  maxPortfolioMarginPct: number;
  maxOpenPositions: number;
  maxHoldMinutes: number;
  takerFeeRate: number;
  tp1R: number;
  tp2R: number;
  trailAtrMult: number;
  stopAtrMult: number;
  minConviction: number;
  dailyLossHaltPct: number;
  maxDrawdownHaltPct: number;
  cooldownMinutes: number;
}

export const STARTING_BALANCE = 10_000;

export const DEFAULT_CONFIG: Readonly<EngineConfig> = Object.freeze({
  scanIntervalMinutes: 5,
  minLeverage: 20,
  maxLeverage: 30,
  riskPct: 0.06,
  minMarginUsd: 200,
  maxPortfolioMarginPct: 0.6,
  maxOpenPositions: 3,
  maxHoldMinutes: 60,
  takerFeeRate: 0.0005,
  tp1R: 1,
  tp2R: 2,
  trailAtrMult: 0.6,
  stopAtrMult: 1.2,
  minConviction: 60,
  dailyLossHaltPct: 0.1,
  maxDrawdownHaltPct: 0.25,
  cooldownMinutes: 15,
});

/**
 * Hard limits. Settings may tighten risk inside these bounds but no request,
 * stored setting or agent can go past them. Changing them takes a code change.
 */
export const HARD_LIMITS: Readonly<Record<keyof EngineConfig, readonly [min: number, max: number]>> =
  Object.freeze({
    scanIntervalMinutes: [1, 60],
    minLeverage: [1, 30],
    maxLeverage: [1, 30],
    riskPct: [0.001, 0.06],
    minMarginUsd: [10, 5_000],
    maxPortfolioMarginPct: [0.05, 0.6],
    maxOpenPositions: [1, 3],
    maxHoldMinutes: [5, 60],
    takerFeeRate: [0.0002, 0.002],
    tp1R: [0.3, 3],
    tp2R: [0.5, 6],
    trailAtrMult: [0.2, 3],
    stopAtrMult: [0.5, 4],
    minConviction: [60, 95],
    dailyLossHaltPct: [0.01, 0.1],
    maxDrawdownHaltPct: [0.05, 0.25],
    cooldownMinutes: [0, 240],
  });

const INTEGER_KEYS = new Set<keyof EngineConfig>([
  "scanIntervalMinutes", "minLeverage", "maxLeverage", "maxOpenPositions", "maxHoldMinutes", "cooldownMinutes",
]);

export type ConfigResult = { ok: true; config: EngineConfig } | { ok: false; errors: string[] };

export function validateConfig(patch: unknown, base: EngineConfig = DEFAULT_CONFIG): ConfigResult {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    return { ok: false, errors: ["Settings must be an object."] };
  }
  const errors: string[] = [];
  const next: EngineConfig = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(HARD_LIMITS, key)) { errors.push(`Unknown setting: ${key}`); continue; }
    const k = key as keyof EngineConfig;
    const [min, max] = HARD_LIMITS[k];
    if (typeof value !== "number" || !Number.isFinite(value)) errors.push(`${k} must be a number.`);
    else if (value < min || value > max) errors.push(`${k} must be between ${min} and ${max}.`);
    else if (INTEGER_KEYS.has(k) && !Number.isInteger(value)) errors.push(`${k} must be a whole number.`);
    else next[k] = value;
  }
  if (next.minLeverage > next.maxLeverage) errors.push("minLeverage cannot be above maxLeverage.");
  if (next.tp1R >= next.tp2R) errors.push("tp1R must be below tp2R.");
  return errors.length ? { ok: false, errors } : { ok: true, config: next };
}
