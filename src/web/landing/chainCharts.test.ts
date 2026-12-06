import assert from "node:assert/strict";
import test from "node:test";
import type { ChainMomentumPoint } from "../../shared/types";
import {
  buildActivityBars,
  buildCadenceBars,
  buildPlasmaChartGeometry,
  formatCompactNumber,
  formatDurationSeconds,
  formatMultiplier,
  formatTokenAmount,
  formatTps,
  knownAddressLabel,
  pillarColor
} from "./chainCharts";

function samplePoint(overrides: Partial<ChainMomentumPoint> = {}): ChainMomentumPoint {
  return {
    height: 100,
    timestamp: 1_800_000_000,
    intervalSec: 10,
    txCount: 0,
    nextFusionPrice: 1000,
    nextWorkPrice: 1000,
    producer: "z1producer",
    version: 2,
    ...overrides
  };
}

test("number, multiplier, duration, and token amount formatters", () => {
  assert.equal(formatCompactNumber(4_200_000), "4.20M");
  assert.equal(formatCompactNumber(31_500_000), "31.5M");
  assert.equal(formatCompactNumber(21_000), "21.0k");
  assert.equal(formatCompactNumber(420), "420");

  assert.equal(formatMultiplier(1000), "1.00×");
  assert.equal(formatMultiplier(1425), "1.43×");
  assert.equal(formatMultiplier(12_500), "12.5×");

  assert.equal(formatDurationSeconds(8), "8s");
  assert.equal(formatDurationSeconds(125), "2m 5s");
  assert.equal(formatDurationSeconds(3660), "1h 1m");

  assert.equal(formatTokenAmount("0", 8), "0");
  assert.equal(formatTokenAmount("10000000000", 8), "100");
  assert.equal(formatTokenAmount("125000000", 8), "1.25");
  assert.equal(formatTokenAmount("100050000", 8), "1.0005");

  assert.equal(formatTps(0), "0");
  assert.equal(formatTps(0.004), "<0.01");
  assert.equal(formatTps(0.04), "0.04");
  assert.equal(formatTps(0.2), "0.2");
  assert.equal(formatTps(20), "20");
  assert.equal(formatTps(20.5), "20.5");
  assert.equal(formatTps(100), "100");
  assert.equal(formatTps(123.4), "123.4");
  assert.equal(formatTps(1000.1), "1,000.1");
  assert.equal(formatTps(1200), "1,200");
});

test("knownAddressLabel identifies embedded contracts and pillarColor is deterministic", () => {
  assert.equal(knownAddressLabel("z1qxemdeddedxplasmaxxxxxxxxxxxxxxxxsctrp"), "Plasma");
  assert.equal(knownAddressLabel("z1qxemdeddedxpyllarxxxxxxxxxxxxxxxsy3fmg"), "Pillar");
  assert.equal(knownAddressLabel("z1qq448qe3qu2uf5yetz3katgqywda3538ptv009"), undefined);
  assert.equal(pillarColor("Testnet-P1"), pillarColor("Testnet-P1"));
  assert.notEqual(pillarColor("A", 0), pillarColor("B", 1));
});

test("buildPlasmaChartGeometry keeps floor visible at 1.00x and scales up on spikes", () => {
  const flat = buildPlasmaChartGeometry([samplePoint({ height: 1 }), samplePoint({ height: 2 })], 520, 160);
  assert.equal(flat.maxY, 2.0);
  assert.equal(flat.points.length, 2);
  assert.ok(flat.fusionPath.startsWith("M"));
  assert.ok(flat.workPath.startsWith("M"));
  assert.equal(flat.ticks[0]?.label, "1.00×");

  const spiked = buildPlasmaChartGeometry(
    [samplePoint({ height: 1, nextFusionPrice: 1000 }), samplePoint({ height: 2, nextFusionPrice: 3200, nextWorkPrice: 1800 })],
    520,
    160
  );
  assert.ok(spiked.maxY > 3.2);
  assert.ok(spiked.points[1].fusionY < spiked.points[0].fusionY);
});

test("buildActivityBars classifies fused, pow, mixed, and empty bars", () => {
  const geom = buildActivityBars(
    [
      samplePoint({ height: 1, txCount: 0 }),
      samplePoint({ height: 2, txCount: 4, fusedBasePlasma: 84_000, powBasePlasma: 0 }),
      samplePoint({ height: 3, txCount: 2, fusedBasePlasma: 0, powBasePlasma: 42_000 }),
      samplePoint({ height: 4, txCount: 6, fusedBasePlasma: 63_000, powBasePlasma: 63_000 })
    ],
    520,
    104
  );
  assert.equal(geom.maxTx, 6);
  assert.deepEqual(
    geom.bars.map((bar) => bar.tone),
    ["empty", "fused", "pow", "mixed"]
  );
  assert.ok(geom.bars[3].height > geom.bars[1].height);
});

test("buildCadenceBars classifies ontime, slip, stall, and initial muted bars", () => {
  const geom = buildCadenceBars(
    [
      samplePoint({ height: 1, intervalSec: null }),
      samplePoint({ height: 2, intervalSec: 10 }),
      samplePoint({ height: 3, intervalSec: 20 }),
      samplePoint({ height: 4, intervalSec: 30 })
    ],
    520,
    82,
    10
  );
  assert.deepEqual(
    geom.bars.map((bar) => bar.tone),
    ["muted", "ontime", "slip", "stall"]
  );
  assert.ok(geom.targetY < geom.baselineY);
});
