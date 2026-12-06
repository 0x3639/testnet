import type { ChainPlasmaVariables } from "./types.js";

// Placeholder spork ID compiled into go-zenon common/types/spork.go (DynamicPlasmaSpork).
export const DYNAMIC_PLASMA_SPORK_ID = "0000000000000000000000000000000000000000000000000000000000000002";

// Protocol math (go-zenon-v1 spec/06 §2.2):
// 1 simple send = 21,000 base plasma; 1 momentum = 10s => 1 TPS = 210,000 base plasma/momentum.
export const PLASMA_BASE_PER_SIMPLE_SEND = 21_000;
export const PLASMA_MOMENTUM_DURATION_SEC = 10;
export const PLASMA_BASE_PER_TPS = PLASMA_BASE_PER_SIMPLE_SEND * PLASMA_MOMENTUM_DURATION_SEC;

export const PLASMA_MIN_TPS = 1;
export const PLASMA_MAX_TPS = 10_000;
export const PLASMA_MIN_MAX_BASE = PLASMA_MIN_TPS * PLASMA_BASE_PER_TPS; // 210_000
export const PLASMA_MAX_MAX_BASE = PLASMA_MAX_TPS * PLASMA_BASE_PER_TPS; // 2_100_000_000

export const PLASMA_DEFAULT_POW_TARGET = 1_050_000;
export const PLASMA_MIN_PRICE_CHANGE_PERCENT = 1;
export const PLASMA_MAX_PRICE_CHANGE_PERCENT = 100;
export const PLASMA_DEFAULT_PRICE_CHANGE_PERCENT = 10;
export const PLASMA_MIN_PRICE_CHANGE_DENOMINATOR = 1;
export const PLASMA_MAX_PRICE_CHANGE_DENOMINATOR = 100;
export const PLASMA_DEFAULT_PRICE_CHANGE_DENOMINATOR = 20;

export type PlasmaPresetId = "default" | "100tps-flat" | "100tps-stress" | "150tps" | "200tps";

export interface PlasmaPreset {
  id: PlasmaPresetId;
  label: string;
  summary: string;
  variables: ChainPlasmaVariables | undefined;
}

export const PLASMA_PRESETS: readonly PlasmaPreset[] = [
  {
    id: "default",
    label: "Default 20 TPS",
    summary: "20 TPS cap / 5 TPS fused target (omits PlasmaConfig.Variables)",
    variables: undefined
  },
  {
    id: "100tps-flat",
    label: "100 TPS Flat",
    summary: "120 TPS cap / 100 TPS fused target",
    variables: {
      maxBasePlasmaInMomentum: 25_200_000,
      fusedPlasmaTarget: 21_000_000,
      powPlasmaTarget: 1_050_000,
      maxPriceChangePercent: 10,
      priceChangeDenominator: 20
    }
  },
  {
    id: "100tps-stress",
    label: "100 TPS Stress",
    summary: "120 TPS cap / 50 TPS fused target (triggers DP surges at 100 TPS)",
    variables: {
      maxBasePlasmaInMomentum: 25_200_000,
      fusedPlasmaTarget: 10_500_000,
      powPlasmaTarget: 1_050_000,
      maxPriceChangePercent: 10,
      priceChangeDenominator: 20
    }
  },
  {
    id: "150tps",
    label: "150 TPS",
    summary: "150 TPS cap / 120 TPS fused target",
    variables: {
      maxBasePlasmaInMomentum: 31_500_000,
      fusedPlasmaTarget: 25_200_000,
      powPlasmaTarget: 1_050_000,
      maxPriceChangePercent: 10,
      priceChangeDenominator: 20
    }
  },
  {
    id: "200tps",
    label: "200 TPS",
    summary: "200 TPS cap / 160 TPS fused target",
    variables: {
      maxBasePlasmaInMomentum: 42_000_000,
      fusedPlasmaTarget: 33_600_000,
      powPlasmaTarget: 1_050_000,
      maxPriceChangePercent: 10,
      priceChangeDenominator: 20
    }
  }
] as const;

export const PLASMA_PRESETS_BY_ID: Record<PlasmaPresetId, PlasmaPreset> = Object.fromEntries(
  PLASMA_PRESETS.map((preset) => [preset.id, preset])
) as Record<PlasmaPresetId, PlasmaPreset>;

/** Canonicalizes field order and normalizes null/undefined to undefined. */
export function normalizePlasmaVariables(variables?: ChainPlasmaVariables | null): ChainPlasmaVariables | undefined {
  if (!variables) return undefined;
  return {
    maxBasePlasmaInMomentum: variables.maxBasePlasmaInMomentum,
    fusedPlasmaTarget: variables.fusedPlasmaTarget,
    powPlasmaTarget: variables.powPlasmaTarget,
    maxPriceChangePercent: variables.maxPriceChangePercent,
    priceChangeDenominator: variables.priceChangeDenominator
  };
}

export function clonePlasmaPresetVariables(id: PlasmaPresetId): ChainPlasmaVariables | undefined {
  const preset = PLASMA_PRESETS_BY_ID[id];
  return preset.variables ? { ...preset.variables } : undefined;
}

export function matchPlasmaPreset(variables?: ChainPlasmaVariables | null): PlasmaPresetId | "custom" {
  if (!variables) return "default";
  for (const preset of PLASMA_PRESETS) {
    const candidate = preset.variables;
    if (
      candidate &&
      candidate.maxBasePlasmaInMomentum === variables.maxBasePlasmaInMomentum &&
      candidate.fusedPlasmaTarget === variables.fusedPlasmaTarget &&
      candidate.powPlasmaTarget === variables.powPlasmaTarget &&
      candidate.maxPriceChangePercent === variables.maxPriceChangePercent &&
      candidate.priceChangeDenominator === variables.priceChangeDenominator
    ) {
      return preset.id;
    }
  }
  return "custom";
}

export function plasmaToTps(basePlasma: number): number {
  return basePlasma / PLASMA_BASE_PER_TPS;
}

export function formatPlasmaTps(basePlasma: number): string {
  if (!Number.isFinite(basePlasma)) return "—";
  const tps = plasmaToTps(basePlasma);
  if (Math.abs(tps - Math.round(tps)) < 1e-9) return String(Math.round(tps));
  return tps.toFixed(2).replace(/\.?0+$/, "");
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Computes valid ChainPlasmaVariables for a requested TPS cap:
 *   maxBasePlasmaInMomentum = tps * 210_000
 *   fusedPlasmaTarget       = Math.round(tps * 0.8) * 210_000
 * clamped to go-zenon-v1 spec/06 §2.2 bounds so fused + pow <= maxBase always holds.
 */
export function plasmaVariablesForTargetTps(targetTps: number, current?: ChainPlasmaVariables): ChainPlasmaVariables {
  const clampedTps = Number.isFinite(targetTps) ? Math.min(PLASMA_MAX_TPS, Math.max(PLASMA_MIN_TPS, targetTps)) : PLASMA_MIN_TPS;
  const maxBasePlasmaInMomentum = clampInt(clampedTps * PLASMA_BASE_PER_TPS, PLASMA_MIN_MAX_BASE, PLASMA_MAX_MAX_BASE);
  const roundedFused = Math.round(clampedTps * 0.8) * PLASMA_BASE_PER_TPS;
  const fusedPlasmaTarget =
    roundedFused >= maxBasePlasmaInMomentum
      ? clampInt(Math.floor(maxBasePlasmaInMomentum * 0.8), 1, maxBasePlasmaInMomentum - 1)
      : clampInt(roundedFused, 1, maxBasePlasmaInMomentum - 1);
  const headroom = maxBasePlasmaInMomentum - fusedPlasmaTarget;
  const powPlasmaTarget = clampInt(Math.min(PLASMA_DEFAULT_POW_TARGET, headroom), 1, headroom);

  const maxPriceChangePercent =
    current && Number.isSafeInteger(current.maxPriceChangePercent)
      ? clampInt(current.maxPriceChangePercent, PLASMA_MIN_PRICE_CHANGE_PERCENT, PLASMA_MAX_PRICE_CHANGE_PERCENT)
      : PLASMA_DEFAULT_PRICE_CHANGE_PERCENT;
  const priceChangeDenominator =
    current && Number.isSafeInteger(current.priceChangeDenominator)
      ? clampInt(current.priceChangeDenominator, PLASMA_MIN_PRICE_CHANGE_DENOMINATOR, PLASMA_MAX_PRICE_CHANGE_DENOMINATOR)
      : PLASMA_DEFAULT_PRICE_CHANGE_DENOMINATOR;

  return {
    maxBasePlasmaInMomentum,
    fusedPlasmaTarget,
    powPlasmaTarget,
    maxPriceChangePercent,
    priceChangeDenominator
  };
}

/**
 * Validates ChainPlasmaVariables against go-zenon-v1 spec/06 §2.2 bounds.
 * Returns [] when valid or undefined.
 */
export function plasmaVariablesErrors(variables?: ChainPlasmaVariables | null): string[] {
  if (!variables) return [];
  const errors: string[] = [];
  const {
    maxBasePlasmaInMomentum,
    fusedPlasmaTarget,
    powPlasmaTarget,
    maxPriceChangePercent,
    priceChangeDenominator
  } = variables;

  const maxBaseValid =
    Number.isSafeInteger(maxBasePlasmaInMomentum) &&
    maxBasePlasmaInMomentum >= PLASMA_MIN_MAX_BASE &&
    maxBasePlasmaInMomentum <= PLASMA_MAX_MAX_BASE;
  if (!maxBaseValid) {
    errors.push(
      `plasmaVariables.maxBasePlasmaInMomentum must be an integer in [${PLASMA_MIN_MAX_BASE}, ${PLASMA_MAX_MAX_BASE}]`
    );
  }

  const fusedIntValid = Number.isSafeInteger(fusedPlasmaTarget) && fusedPlasmaTarget >= 1;
  if (!fusedIntValid) {
    errors.push("plasmaVariables.fusedPlasmaTarget must be an integer >= 1");
  } else if (maxBaseValid && fusedPlasmaTarget > maxBasePlasmaInMomentum) {
    errors.push("plasmaVariables.fusedPlasmaTarget must be <= maxBasePlasmaInMomentum");
  }

  const powIntValid = Number.isSafeInteger(powPlasmaTarget) && powPlasmaTarget >= 1;
  if (!powIntValid) {
    errors.push("plasmaVariables.powPlasmaTarget must be an integer >= 1");
  } else if (maxBaseValid && fusedIntValid && fusedPlasmaTarget <= maxBasePlasmaInMomentum && fusedPlasmaTarget + powPlasmaTarget > maxBasePlasmaInMomentum) {
    errors.push("plasmaVariables.fusedPlasmaTarget + powPlasmaTarget must be <= maxBasePlasmaInMomentum");
  }

  if (
    !Number.isSafeInteger(maxPriceChangePercent) ||
    maxPriceChangePercent < PLASMA_MIN_PRICE_CHANGE_PERCENT ||
    maxPriceChangePercent > PLASMA_MAX_PRICE_CHANGE_PERCENT
  ) {
    errors.push(
      `plasmaVariables.maxPriceChangePercent must be an integer in [${PLASMA_MIN_PRICE_CHANGE_PERCENT}, ${PLASMA_MAX_PRICE_CHANGE_PERCENT}]`
    );
  }

  if (
    !Number.isSafeInteger(priceChangeDenominator) ||
    priceChangeDenominator < PLASMA_MIN_PRICE_CHANGE_DENOMINATOR ||
    priceChangeDenominator > PLASMA_MAX_PRICE_CHANGE_DENOMINATOR
  ) {
    errors.push(
      `plasmaVariables.priceChangeDenominator must be an integer in [${PLASMA_MIN_PRICE_CHANGE_DENOMINATOR}, ${PLASMA_MAX_PRICE_CHANGE_DENOMINATOR}]`
    );
  }

  return errors;
}
