import type { ChainMomentumPoint } from "../../shared/types";

// Fluid Plasma ramp steps, ordered so any two of the first eight stay apart on the ink surface,
// including under simulated protanopia and deuteranopia.
export const PILLAR_PALETTE = [
  "var(--fp-zen-5)",
  "var(--fp-plasma-7)",
  "var(--fp-plasma-4)",
  "var(--fp-zen-9)",
  "var(--fp-quasar-8)",
  "var(--fp-silica-12)",
  "var(--fp-amber-6)",
  "var(--fp-quasar-5)",
  "var(--fp-amber-8)",
  "var(--fp-quasar-4)"
] as const;

const KNOWN_CONTRACTS: Record<string, string> = {
  z1qxemdeddedxplasmaxxxxxxxxxxxxxxxxsctrp: "Plasma",
  z1qxemdeddedxpyllarxxxxxxxxxxxxxxxsy3fmg: "Pillar",
  z1qxemdeddedxt0kenxxxxxxxxxxxxxxxxh9amk0: "Token",
  z1qxemdeddedxstakexxxxxxxxxxxxxxxxjv8v62: "Stake",
  z1qxemdeddedxsentynelxxxxxxxxxxxxxwy0r2r: "Sentinel",
  z1qxemdeddedxswapxxxxxxxxxxxxxxxxxxl4yww: "Swap",
  z1qxemdeddedxsp0rkxxxxxxxxxxxxxxxxjjfp22: "Spork",
  z1qxemdeddedxaccelerat0rxxxxxxxxxxp4xv22: "Accelerator",
  z1qxemdeddedxhtlcxxxxxxxxxxxxxxxxxjh54f4: "HTLC",
  z1qxemdeddedxbridgexxxxxxxxxxxxxxxsender: "Bridge",
  z1qxemdeddedxlyquydytyxxxxxxxxxxxxjh446p: "Liquidity",
  z1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsggv2f: "Zero"
};

export function knownAddressLabel(address: string): string | undefined {
  if (!address) return undefined;
  return KNOWN_CONTRACTS[address.toLowerCase()];
}

export function pillarColor(key: string, index?: number): string {
  if (typeof index === "number" && index >= 0) {
    return PILLAR_PALETTE[index % PILLAR_PALETTE.length];
  }
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return PILLAR_PALETTE[hash % PILLAR_PALETTE.length];
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`;
  if (abs >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(2)}k`;
  if (Number.isInteger(value)) return value.toLocaleString("en-US");
  return value.toFixed(1);
}

export function formatMultiplier(rawPrice: number, scale = 1000): string {
  if (!Number.isFinite(rawPrice) || scale <= 0) return "—";
  const mult = rawPrice / scale;
  if (mult >= 100) return `${mult.toFixed(0)}×`;
  if (mult >= 10) return `${mult.toFixed(1)}×`;
  return `${mult.toFixed(2)}×`;
}

export function formatTps(tps: number): string {
  if (!Number.isFinite(tps) || tps < 0) return "—";
  if (tps === 0) return "0";
  if (tps < 0.01) return "<0.01";
  if (tps < 1) return tps.toFixed(2).replace(/0$/, "");
  if (Math.abs(tps - Math.round(tps)) < 0.05) return Math.round(tps).toLocaleString("en-US");
  return tps.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function formatDurationSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const rounded = Math.round(seconds);
  if (rounded < 60) return `${rounded}s`;
  const minutes = Math.floor(rounded / 60);
  const remSec = rounded % 60;
  if (minutes < 60) return remSec ? `${minutes}m ${remSec}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin ? `${hours}h ${remMin}m` : `${hours}h`;
}

export function formatTokenAmount(rawAmount: string, decimals = 8): string {
  if (!rawAmount || !/^\d+$/.test(rawAmount)) return "0";
  if (rawAmount === "0") return "0";
  const safeDecimals = Math.max(0, Math.min(18, Math.floor(decimals)));
  if (safeDecimals === 0) return BigInt(rawAmount).toLocaleString("en-US");

  const value = BigInt(rawAmount);
  const divisor = 10n ** BigInt(safeDecimals);
  const whole = value / divisor;
  const fraction = value % divisor;
  if (fraction === 0n) return whole.toLocaleString("en-US");

  const fractionStr = fraction.toString().padStart(safeDecimals, "0").slice(0, 4).replace(/0+$/, "");
  if (!fractionStr) return whole.toLocaleString("en-US");
  return `${whole.toLocaleString("en-US")}.${fractionStr}`;
}

export function formatUtcTimeShort(unixSec: number): string {
  if (!Number.isFinite(unixSec) || unixSec <= 0) return "—";
  return `${new Date(unixSec * 1000).toISOString().slice(11, 19)} UTC`;
}

export interface PlasmaChartPoint {
  x: number;
  fusionY: number;
  workY: number;
  fusionMult: number;
  workMult: number;
  point: ChainMomentumPoint;
}

export interface PlasmaChartGeometry {
  minY: number;
  maxY: number;
  floorY: number;
  ticks: Array<{ value: number; label: string; y: number }>;
  points: PlasmaChartPoint[];
  fusionPath: string;
  fusionArea: string;
  workPath: string;
}

export function buildPlasmaChartGeometry(
  series: ChainMomentumPoint[],
  width: number,
  height: number,
  padding = { top: 14, right: 12, bottom: 20, left: 46 }
): PlasmaChartGeometry {
  const plotW = Math.max(1, width - padding.left - padding.right);
  const plotH = Math.max(1, height - padding.top - padding.bottom);

  let maxMult = 1;
  for (const point of series) {
    maxMult = Math.max(maxMult, point.nextFusionPrice / 1000, point.nextWorkPrice / 1000);
  }

  // Keep a small floor cushion below 1.00x so a flat baseline stays crisp and visible.
  const minY = 0.85;
  const maxY = maxMult <= 1.05 ? 2.0 : Math.ceil(maxMult * 1.15 * 4) / 4;
  const range = Math.max(0.1, maxY - minY);

  const mapY = (mult: number) => padding.top + (1 - (mult - minY) / range) * plotH;
  const mapX = (index: number) =>
    series.length <= 1 ? padding.left + plotW / 2 : padding.left + (index / (series.length - 1)) * plotW;

  const points: PlasmaChartPoint[] = series.map((point, index) => {
    const fusionMult = point.nextFusionPrice / 1000;
    const workMult = point.nextWorkPrice / 1000;
    return {
      x: mapX(index),
      fusionY: mapY(fusionMult),
      workY: mapY(workMult),
      fusionMult,
      workMult,
      point
    };
  });

  const fusionPath = points.map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.fusionY.toFixed(1)}`).join(" ");
  const workPath = points.map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.workY.toFixed(1)}`).join(" ");
  const baselineY = padding.top + plotH;
  const fusionArea =
    points.length > 0
      ? `${fusionPath} L${points[points.length - 1].x.toFixed(1)},${baselineY.toFixed(1)} L${points[0].x.toFixed(1)},${baselineY.toFixed(1)} Z`
      : "";

  const midTick = 1 + (maxY - 1) / 2;
  const tickValues = [1, midTick, maxY];
  const ticks = tickValues.map((value) => ({
    value,
    label: `${value >= 10 ? value.toFixed(1) : value.toFixed(2)}×`,
    y: mapY(value)
  }));

  return {
    minY,
    maxY,
    floorY: mapY(1),
    ticks,
    points,
    fusionPath,
    fusionArea,
    workPath
  };
}

export interface ActivityBar {
  x: number;
  width: number;
  y: number;
  height: number;
  tone: "fused" | "pow" | "mixed" | "empty";
  point: ChainMomentumPoint;
}

export interface ActivityChartGeometry {
  maxTx: number;
  bars: ActivityBar[];
  baselineY: number;
}

export function buildActivityBars(
  series: ChainMomentumPoint[],
  width: number,
  height: number,
  padding = { top: 12, right: 12, bottom: 16, left: 40 }
): ActivityChartGeometry {
  const plotW = Math.max(1, width - padding.left - padding.right);
  const plotH = Math.max(1, height - padding.top - padding.bottom);
  const baselineY = padding.top + plotH;

  let maxTx = 0;
  for (const point of series) {
    maxTx = Math.max(maxTx, point.txCount);
  }
  const scaleMax = Math.max(1, maxTx);
  const count = Math.max(1, series.length);
  const slotW = plotW / count;
  const barW = Math.max(1.5, slotW - (slotW > 4 ? 1.4 : 0.6));

  const bars: ActivityBar[] = series.map((point, index) => {
    const x = padding.left + index * slotW + (slotW - barW) / 2;
    const h = point.txCount > 0 ? Math.max(3, (point.txCount / scaleMax) * plotH) : 1.5;
    let tone: ActivityBar["tone"] = "empty";
    if (point.txCount > 0) {
      const fused = point.fusedBasePlasma ?? 0;
      const pow = point.powBasePlasma ?? 0;
      if (fused > 0 && pow === 0) tone = "fused";
      else if (pow > 0 && fused === 0) tone = "pow";
      else tone = "mixed";
    }
    return {
      x,
      width: barW,
      y: baselineY - h,
      height: h,
      tone,
      point
    };
  });

  return { maxTx, bars, baselineY };
}

export interface CadenceBar {
  x: number;
  width: number;
  y: number;
  height: number;
  tone: "ontime" | "slip" | "stall" | "muted";
  intervalSec: number | null;
  point: ChainMomentumPoint;
}

export interface CadenceChartGeometry {
  maxSec: number;
  targetY: number;
  baselineY: number;
  bars: CadenceBar[];
}

export function buildCadenceBars(
  series: ChainMomentumPoint[],
  width: number,
  height: number,
  targetSec = 10,
  padding = { top: 10, right: 12, bottom: 16, left: 40 }
): CadenceChartGeometry {
  const plotW = Math.max(1, width - padding.left - padding.right);
  const plotH = Math.max(1, height - padding.top - padding.bottom);
  const baselineY = padding.top + plotH;

  let maxObserved = targetSec * 3;
  for (const point of series) {
    if (point.intervalSec !== null) {
      maxObserved = Math.max(maxObserved, point.intervalSec);
    }
  }
  const maxSec = Math.min(120, Math.ceil(maxObserved / 10) * 10);
  const targetY = baselineY - (Math.min(targetSec, maxSec) / maxSec) * plotH;

  const count = Math.max(1, series.length);
  const slotW = plotW / count;
  const barW = Math.max(1.5, slotW - (slotW > 4 ? 1.4 : 0.6));

  const bars: CadenceBar[] = series.map((point, index) => {
    const x = padding.left + index * slotW + (slotW - barW) / 2;
    const interval = point.intervalSec;
    if (interval === null) {
      return {
        x,
        width: barW,
        y: baselineY - 2,
        height: 2,
        tone: "muted",
        intervalSec: null,
        point
      };
    }
    const clamped = Math.min(interval, maxSec);
    const barH = Math.max(2, (clamped / maxSec) * plotH);
    const tone: CadenceBar["tone"] =
      interval <= targetSec + 2 ? "ontime" : interval < targetSec * 2.5 ? "slip" : "stall";
    return {
      x,
      width: barW,
      y: baselineY - barH,
      height: barH,
      tone,
      intervalSec: interval,
      point
    };
  });

  return { maxSec, targetY, baselineY, bars };
}
