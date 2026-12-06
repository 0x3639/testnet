import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateChainActivity,
  attributeBlockBasePlasma,
  ChainActivityService,
  coalesceHeights,
  computeStandardTxCosts,
  normalizeChainRpcUrl,
  parseWholeTokens,
  type RawChainData
} from "./chain-activity.js";
import { QSR_ZTS } from "./constants.js";
import type { ChainActivitySnapshot } from "../shared/types.js";

test("normalizeChainRpcUrl validates http/https and allows disabling", () => {
  assert.equal(normalizeChainRpcUrl(undefined), "https://rpc.testnet.zenon.info");
  assert.equal(normalizeChainRpcUrl("  "), "https://rpc.testnet.zenon.info");
  assert.equal(normalizeChainRpcUrl("disabled"), undefined);
  assert.equal(normalizeChainRpcUrl("OFF"), undefined);
  assert.equal(normalizeChainRpcUrl("http://127.0.0.1:35997"), "http://127.0.0.1:35997/");
  assert.throws(() => normalizeChainRpcUrl("ftp://rpc.testnet.zenon.info"), /http or https/i);
  assert.throws(() => normalizeChainRpcUrl("not a url"), /not a valid URL/i);
});

test("computeStandardTxCosts scales fused QSR and PoW difficulty accurately", () => {
  const floor = computeStandardTxCosts(1000, 1000);
  assert.equal(floor.fusionMultiplier, 1);
  assert.equal(floor.workMultiplier, 1);
  assert.equal(floor.standardTxFusedPlasma, 21_000);
  assert.equal(floor.standardTxFusedQsr, 10);
  assert.equal(floor.standardTxPowDifficulty, 31_500_000);

  const surge = computeStandardTxCosts(2500, 1500);
  assert.equal(surge.fusionMultiplier, 2.5);
  assert.equal(surge.workMultiplier, 1.5);
  assert.equal(surge.standardTxFusedPlasma, 52_500);
  assert.equal(surge.standardTxFusedQsr, 25);
  assert.equal(surge.standardTxPowDifficulty, 47_250_000);

  // Prices below floor clamp to MinResourcePrice (1000).
  const clamped = computeStandardTxCosts(0, 500);
  assert.equal(clamped.nextFusionPrice, 1000);
  assert.equal(clamped.nextWorkPrice, 1000);
});

test("attributeBlockBasePlasma splits fused, pow, hybrid, and contract blocks", () => {
  assert.deepEqual(
    attributeBlockBasePlasma({ basePlasma: 21_000, fusedPlasma: 21_000, difficulty: 0 }, 1000),
    { fusedBase: 21_000, powBase: 0, paymentMode: "fused" }
  );

  assert.deepEqual(
    attributeBlockBasePlasma({ basePlasma: 21_000, fusedPlasma: 0, difficulty: 31_500_000 }, 1000),
    { fusedBase: 0, powBase: 21_000, paymentMode: "pow" }
  );

  // At 2.0x fusion price, 21,000 fused plasma covers half the base plasma and PoW covers the rest.
  assert.deepEqual(
    attributeBlockBasePlasma({ basePlasma: 21_000, fusedPlasma: 21_000, difficulty: 15_750_000 }, 2000),
    { fusedBase: 10_500, powBase: 10_500, paymentMode: "hybrid" }
  );

  assert.deepEqual(
    attributeBlockBasePlasma({ basePlasma: 0, fusedPlasma: 0, difficulty: 0 }, 1000),
    { fusedBase: 0, powBase: 0, paymentMode: "contract" }
  );
});

test("coalesceHeights groups contiguous heights and caps ranges", () => {
  assert.deepEqual(coalesceHeights([]), []);
  assert.deepEqual(coalesceHeights([105, 104, 103, 100, 99, 80]), [
    { height: 80, count: 1 },
    { height: 99, count: 2 },
    { height: 103, count: 3 }
  ]);
  // Respects maxHeights and splits runs longer than maxRangeCount.
  assert.deepEqual(coalesceHeights([20, 19, 18, 17, 16, 15, 14], 6, 4, 5), [
    { height: 15, count: 4 },
    { height: 19, count: 2 }
  ]);

  // Under high-TPS bursts (1,000 blocks/momentum), caps both total and per-range block budgets
  // while still fetching at least the newest burst momentum on its own.
  const highTpsCounts = new Map([
    [500, 1_000],
    [499, 1_000],
    [498, 1_000],
    [497, 1_000]
  ]);
  assert.deepEqual(coalesceHeights([500, 499, 498, 497], 12, 3, 5, highTpsCounts, 1_200, 2_500), [
    { height: 499, count: 1 },
    { height: 500, count: 1 }
  ]);

  const hugeSingle = new Map([
    [600, 3_000],
    [599, 500]
  ]);
  assert.deepEqual(coalesceHeights([600, 599], 12, 3, 5, hugeSingle, 1_200, 2_500), [{ height: 600, count: 1 }]);

  // An older momentum that exceeds maxBlocksPerRange is excluded even when total blocks fit.
  const olderOversized = new Map([
    [600, 100],
    [599, 2_000]
  ]);
  assert.deepEqual(coalesceHeights([600, 599], 12, 3, 5, olderOversized, 1_200, 2_500), [{ height: 600, count: 1 }]);

  // Moderate traffic (200 blocks/momentum) batches up to 3 momentums (600 blocks) per call.
  const twentyTpsCounts = new Map([
    [10, 200],
    [9, 200],
    [8, 200],
    [7, 200],
    [6, 200],
    [5, 200]
  ]);
  assert.deepEqual(coalesceHeights([10, 9, 8, 7, 6, 5], 12, 3, 5, twentyTpsCounts, 1_200, 2_500), [
    { height: 5, count: 3 },
    { height: 8, count: 3 }
  ]);
});

test("parseWholeTokens converts big-integer base units safely", () => {
  assert.equal(parseWholeTokens("5000000000000"), 50_000);
  assert.equal(parseWholeTokens("3111000000000"), 31_110);
  assert.equal(parseWholeTokens("125000000"), 1.25);
  assert.equal(parseWholeTokens(undefined), 0);
  assert.equal(parseWholeTokens("invalid"), 0);
});

test("aggregateChainActivity computes cadence, dynamic plasma, pillar health, sporks, and txs", () => {
  const nowSec = 1_800_000_100;
  const raw: RawChainData = {
    rpcUrl: "https://user:secret@rpc.testnet.zenon.info",
    momentums: [
      {
        version: 2,
        chainIdentifier: 73404,
        hash: "h100",
        height: 100,
        timestamp: nowSec - 45,
        content: [],
        nextFusionPrice: 1000,
        nextWorkPrice: 1000,
        producer: "z1producerA"
      },
      {
        version: 2,
        chainIdentifier: 73404,
        hash: "h101",
        height: 101,
        timestamp: nowSec - 35,
        content: [{ hash: "tx1" }, { hash: "tx2" }],
        nextFusionPrice: 1200,
        nextWorkPrice: 1100,
        producer: "z1producerB"
      },
      {
        version: 2,
        chainIdentifier: 73404,
        hash: "h102",
        height: 102,
        timestamp: nowSec - 15, // 20s gap -> 1 missed slot
        content: [],
        nextFusionPrice: 1150,
        nextWorkPrice: 1050,
        producer: "z1producerA"
      },
      {
        version: 2,
        chainIdentifier: 73404,
        hash: "h103",
        height: 103,
        timestamp: nowSec - 5,
        content: [{ hash: "tx3" }],
        nextFusionPrice: 1250,
        nextWorkPrice: 1000,
        producer: "z1producerB"
      }
    ],
    detailedMomentums: [
      {
        momentum: { height: 101, timestamp: nowSec - 35 },
        blocks: [
          {
            hash: "tx1",
            blockType: 2,
            address: "z1alice",
            toAddress: "z1bob",
            amount: "1000000000",
            basePlasma: 21_000,
            fusedPlasma: 21_000,
            usedPlasma: 21_000,
            difficulty: 0,
            token: { symbol: "ZNN", decimals: 8 }
          },
          {
            hash: "tx2",
            blockType: 2,
            address: "z1carol",
            toAddress: "z1qxemdeddedxplasmaxxxxxxxxxxxxxxxxsctrp",
            amount: "10000000000",
            basePlasma: 52_500,
            fusedPlasma: 0,
            usedPlasma: 52_500,
            difficulty: 78_750_000,
            token: { symbol: "QSR", decimals: 8 }
          }
        ]
      },
      {
        momentum: { height: 103, timestamp: nowSec - 5 },
        blocks: [
          {
            hash: "tx3",
            blockType: 3,
            address: "z1bob",
            toAddress: "z1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqsggv2f",
            amount: "0",
            basePlasma: 21_000,
            fusedPlasma: 24_150,
            usedPlasma: 24_150,
            difficulty: 0,
            token: null
          }
        ]
      }
    ],
    syncInfo: { state: 2, currentHeight: 103, targetHeight: 103 },
    networkInfo: { numPeers: 6 },
    processInfo: { version: "v0.0.8", commit: "abcdef123456" },
    pillars: [
      {
        name: "Alpha",
        rank: 0,
        producerAddress: "z1producerA",
        ownerAddress: "z1ownerA",
        weight: "5000000000000",
        currentStats: { producedMomentums: 50, expectedMomentums: 50 }
      },
      {
        name: "Beta",
        rank: 1,
        producerAddress: "z1producerB",
        ownerAddress: "z1ownerB",
        weight: "5000000000000",
        currentStats: { producedMomentums: 48, expectedMomentums: 50 }
      },
      {
        name: "Silent",
        rank: 2,
        producerAddress: "z1producerC",
        ownerAddress: "z1ownerC",
        weight: "5000000000000",
        currentStats: { producedMomentums: 0, expectedMomentums: 50 }
      }
    ],
    sporks: [
      { id: "0000000000000000000000000000000000000000000000000000000000000002", name: "dynamic-plasma", description: "DP", activated: true, enforcementHeight: 10 },
      { id: "0000000000000000000000000000000000000000000000000000000000000001", name: "libp2p", description: "P2P", activated: true, enforcementHeight: 200 },
      { id: "0000000000000000000000000000000000000000000000000000000000000003", name: "governance", description: "Gov", activated: false, enforcementHeight: 30 }
    ],
    plasmaVariables: {
      MaxBasePlasmaInMomentum: 4_200_000,
      FusedPlasmaTarget: 1_050_000,
      PowPlasmaTarget: 1_050_000,
      MaxPriceChangePercent: 10,
      PriceChangeDenominator: 20
    },
    plasmaContractAccount: {
      balanceInfoMap: {
        [QSR_ZTS]: { balance: "3111000000000" }
      }
    },
    activeSentinelCount: 2
  };

  const snap = aggregateChainActivity(raw, nowSec * 1000);
  assert.equal(snap.available, true);
  assert.equal(snap.rpcUrl, "https://rpc.testnet.zenon.info/");
  assert.equal(snap.health.status, "degraded");
  assert.ok(snap.health.reasons.some((r) => r.includes("Silent")));

  assert.equal(snap.chain?.frontierHeight, 103);
  assert.equal(snap.chain?.frontierAgeSec, 5);
  assert.equal(snap.chain?.dynamicPlasmaActive, true);
  assert.equal(snap.chain?.totalFusedQsr, 31_110);
  assert.equal(snap.chain?.activeSentinels, 2);

  assert.equal(snap.cadence?.missedSlots, 1);
  assert.equal(snap.cadence?.minIntervalSec, 10);
  assert.equal(snap.cadence?.maxIntervalSec, 20);
  assert.ok(Math.abs((snap.cadence?.avgIntervalSec ?? 0) - 40 / 3) < 0.01);

  assert.equal(snap.activity?.txCountWindow, 3);
  assert.equal(snap.activity?.peakTxInMomentum, 2);
  assert.equal(snap.activity?.peakTxPerSecond, 0.2);
  assert.equal(snap.activity?.nonEmptyMomentums, 2);
  assert.equal(snap.activity?.fusedBasePlasmaWindow, 42_000);
  assert.equal(snap.activity?.powBasePlasmaWindow, 52_500);
  assert.equal(snap.activity?.recentTransactions.length, 3);
  assert.equal(snap.activity?.recentTransactions[0]?.hash, "tx3");

  assert.equal(snap.plasma?.nextFusionPrice, 1250);
  assert.equal(snap.plasma?.fusionMultiplier, 1.25);
  assert.equal(snap.plasma?.fusionPriceHigh, 1250);
  assert.equal(snap.plasma?.workPriceHigh, 1100);
  assert.equal(snap.plasma?.lastMomentumBasePlasma, 21_000);

  assert.equal(snap.pillars?.total, 3);
  assert.equal(snap.pillars?.activeInEpoch, 2);
  assert.equal(snap.pillars?.list[2]?.status, "missed");

  assert.equal(snap.sporks.find((s) => s.name === "dynamic-plasma")?.enforced, true);
  assert.equal(snap.sporks.find((s) => s.name === "libp2p")?.enforced, false);
  assert.equal(snap.sporks.find((s) => s.name === "governance")?.activated, false);
});

test("aggregateChainActivity forgives in-progress 5-minute election tick slots early in an epoch", () => {
  const nowSec = 1_800_000_600;
  const pillars = [
    { name: "P1", rank: 0, producerAddress: "z1p1", currentStats: { producedMomentums: 8, expectedMomentums: 12 } },
    { name: "P2", rank: 1, producerAddress: "z1p2", currentStats: { producedMomentums: 7, expectedMomentums: 11 } },
    { name: "P3", rank: 2, producerAddress: "z1p3", currentStats: { producedMomentums: 6, expectedMomentums: 10 } },
    { name: "P4", rank: 3, producerAddress: "z1p4", currentStats: { producedMomentums: 7, expectedMomentums: 12 } },
    { name: "P5", rank: 4, producerAddress: "z1p5", currentStats: { producedMomentums: 7, expectedMomentums: 11 } },
    { name: "P6", rank: 5, producerAddress: "z1p6", currentStats: { producedMomentums: 8, expectedMomentums: 12 } },
    { name: "Flaky", rank: 6, producerAddress: "z1flaky", currentStats: { producedMomentums: 2, expectedMomentums: 12 } },
    { name: "Offline", rank: 7, producerAddress: "z1off", currentStats: { producedMomentums: 0, expectedMomentums: 10 } }
  ];

  const snap = aggregateChainActivity(
    {
      rpcUrl: "https://rpc.testnet.zenon.info",
      momentums: [
        { version: 2, chainIdentifier: 73404, hash: "h50", height: 50, timestamp: nowSec - 15, content: [], producer: "z1p1" },
        { version: 2, chainIdentifier: 73404, hash: "h51", height: 51, timestamp: nowSec - 5, content: [], producer: "z1p2" }
      ],
      detailedMomentums: [],
      pillars
    },
    nowSec * 1000
  );

  assert.equal(snap.pillars?.list.find((p) => p.name === "P1")?.status, "producing");
  assert.equal(snap.pillars?.list.find((p) => p.name === "P2")?.status, "producing");
  assert.equal(snap.pillars?.list.find((p) => p.name === "P3")?.status, "producing");
  assert.equal(snap.pillars?.list.find((p) => p.name === "Flaky")?.status, "degraded");
  assert.equal(snap.pillars?.list.find((p) => p.name === "Offline")?.status, "missed");
});

test("aggregateChainActivity marks stalled chain when frontier momentum is stale", () => {
  const nowSec = 1_800_000_200;
  const snap = aggregateChainActivity(
    {
      rpcUrl: "https://rpc.testnet.zenon.info",
      momentums: [
        { version: 2, chainIdentifier: 73404, hash: "h1", height: 10, timestamp: nowSec - 120, content: [], producer: "z1a" }
      ],
      detailedMomentums: []
    },
    nowSec * 1000
  );
  assert.equal(snap.health.status, "stalled");
  assert.match(snap.health.summary, /stalled/i);
});

test("ChainActivityService caches responses, coalesces concurrent requests, and serves stale fallback on error", async () => {
  let calls = 0;
  let shouldFail = false;
  const fakeSnapshot = (): ChainActivitySnapshot => ({
    available: true,
    rpcUrl: "https://rpc.testnet.zenon.info",
    fetchedAt: new Date().toISOString(),
    health: { status: "healthy", summary: "Healthy", reasons: [] },
    sporks: [],
    series: []
  });

  const service = new ChainActivityService(
    "https://rpc.testnet.zenon.info",
    async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      if (shouldFail) throw new Error("RPC down");
      return fakeSnapshot();
    },
    50,
    5_000
  );

  // Concurrent calls coalesce into one fetch.
  const [a, b] = await Promise.all([service.getSnapshot(), service.getSnapshot()]);
  assert.equal(calls, 1);
  assert.equal(a.available, true);
  assert.equal(b.available, true);

  // Within TTL, returns cached snapshot without fetching again.
  await service.getSnapshot();
  assert.equal(calls, 1);

  // After TTL expires and fetcher fails, serves stale cached snapshot with error context.
  await new Promise((resolve) => setTimeout(resolve, 60));
  shouldFail = true;
  const fallback = await service.getSnapshot();
  assert.equal(calls, 2);
  assert.equal(fallback.available, true);
  assert.equal(fallback.stale, true);
  assert.equal(fallback.error, "RPC down");
});
