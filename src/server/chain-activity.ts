import { DECIMALS, PLASMA_CONTRACT, QSR_ZTS } from "./constants.js";
import { redactUrl } from "./repo-policy.js";
import type {
  ChainActivitySnapshot,
  ChainHealthStatus,
  ChainMomentumPoint,
  ChainPillarHealth,
  ChainPillarStatus,
  ChainPlasmaVariables,
  ChainSporkStatus,
  ChainTransactionSummary,
  ChainTxPaymentMode
} from "../shared/types.js";

export const DEFAULT_CHAIN_RPC_URL = "https://rpc.testnet.zenon.info";
export const TARGET_MOMENTUM_INTERVAL_SEC = 10;
export const MOMENTUM_WINDOW_SIZE = 120;
export const PRICE_SCALE_FACTOR = 1000;
export const MIN_RESOURCE_PRICE = 1000;
export const ACCOUNT_BLOCK_BASE_PLASMA = 21_000;
export const PLASMA_PER_FUSION_UNIT = 2_100;
export const POW_DIFFICULTY_PER_PLASMA = 1_500;
export const DYNAMIC_PLASMA_MOMENTUM_VERSION = 2;

const MAX_DETAILED_NON_EMPTY = 12;
const MAX_DETAILED_RANGE_COUNT = 3;
const MAX_DETAILED_RANGES = 5;
const MAX_DETAILED_BLOCKS_PER_RANGE = 1_200;
const MAX_DETAILED_TOTAL_BLOCKS = 2_500;
const MAX_RECENT_TRANSACTIONS = 15;
const RPC_TIMEOUT_MS = 6_000;
const CACHE_TTL_MS = 8_000;
const STALE_GRACE_MS = 120_000;

interface JsonRpcResponse<T = unknown> {
  error?: {
    code?: number;
    message?: string;
  };
  result?: T;
}

export interface RpcMomentum {
  version?: number;
  chainIdentifier?: number;
  hash?: string;
  height?: number;
  timestamp?: number;
  content?: unknown[];
  nextFusionPrice?: number;
  nextWorkPrice?: number;
  producer?: string;
}

export interface RpcAccountBlock {
  hash?: string;
  blockType?: number;
  address?: string;
  toAddress?: string;
  amount?: string;
  basePlasma?: number;
  fusedPlasma?: number;
  usedPlasma?: number;
  difficulty?: number;
  token?: {
    symbol?: string;
    decimals?: number;
  } | null;
}

export interface RpcDetailedMomentum {
  momentum?: RpcMomentum;
  blocks?: RpcAccountBlock[];
}

export interface RpcSyncInfo {
  state?: number;
  currentHeight?: number;
  targetHeight?: number;
}

export interface RpcNetworkInfo {
  numPeers?: number;
  peers?: unknown[];
}

export interface RpcProcessInfo {
  version?: string;
  commit?: string;
}

export interface RpcPillar {
  name?: string;
  rank?: number;
  ownerAddress?: string;
  producerAddress?: string;
  weight?: string;
  currentStats?: {
    producedMomentums?: number;
    expectedMomentums?: number;
  };
}

export interface RpcSpork {
  id?: string;
  name?: string;
  description?: string;
  activated?: boolean;
  enforcementHeight?: number;
}

export interface RpcPlasmaVariables {
  MaxBasePlasmaInMomentum?: number;
  FusedPlasmaTarget?: number;
  PowPlasmaTarget?: number;
  MaxPriceChangePercent?: number;
  PriceChangeDenominator?: number;
  maxBasePlasmaInMomentum?: number;
  fusedPlasmaTarget?: number;
  powPlasmaTarget?: number;
  maxPriceChangePercent?: number;
  priceChangeDenominator?: number;
}

export interface RpcAccountInfo {
  balanceInfoMap?: Record<
    string,
    {
      balance?: string;
    }
  >;
}

export interface RawChainData {
  rpcUrl: string;
  momentums: RpcMomentum[];
  detailedMomentums: RpcDetailedMomentum[];
  syncInfo?: RpcSyncInfo;
  networkInfo?: RpcNetworkInfo;
  processInfo?: RpcProcessInfo;
  pillars?: RpcPillar[];
  sporks?: RpcSpork[];
  plasmaVariables?: RpcPlasmaVariables;
  plasmaContractAccount?: RpcAccountInfo;
  activeSentinelCount?: number;
}

export function normalizeChainRpcUrl(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return DEFAULT_CHAIN_RPC_URL;
  const lowered = trimmed.toLowerCase();
  if (lowered === "disabled" || lowered === "off" || lowered === "none") return undefined;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`CHAIN_RPC_URL is not a valid URL: ${trimmed}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("CHAIN_RPC_URL must use http or https");
  }
  return url.toString();
}

export function blockTypeLabel(blockType: number): string {
  switch (blockType) {
    case 1:
      return "Genesis";
    case 2:
      return "Send";
    case 3:
      return "Receive";
    case 4:
      return "Contract Send";
    case 5:
      return "Contract Receive";
    default:
      return `Block #${blockType}`;
  }
}

export function parseWholeTokens(raw: string | undefined, decimals = DECIMALS): number {
  if (!raw || !/^\d+$/.test(raw)) return 0;
  try {
    const scaled = (BigInt(raw) * 100n) / BigInt(decimals);
    return Number(scaled) / 100;
  } catch {
    return 0;
  }
}

export function effectiveResourcePrice(rawPrice: number | undefined, momentumVersion: number): number {
  if (momentumVersion < DYNAMIC_PLASMA_MOMENTUM_VERSION) return MIN_RESOURCE_PRICE;
  if (typeof rawPrice !== "number" || !Number.isFinite(rawPrice) || rawPrice < MIN_RESOURCE_PRICE) {
    return MIN_RESOURCE_PRICE;
  }
  return Math.round(rawPrice);
}

export function computeStandardTxCosts(nextFusionPrice: number, nextWorkPrice: number) {
  const fusionPrice = Math.max(MIN_RESOURCE_PRICE, Math.round(nextFusionPrice));
  const workPrice = Math.max(MIN_RESOURCE_PRICE, Math.round(nextWorkPrice));
  const standardTxFusedPlasma = Math.ceil((ACCOUNT_BLOCK_BASE_PLASMA * fusionPrice) / PRICE_SCALE_FACTOR);
  const standardTxFusedQsr = standardTxFusedPlasma / PLASMA_PER_FUSION_UNIT;
  const standardTxPowPlasma = Math.ceil((ACCOUNT_BLOCK_BASE_PLASMA * workPrice) / PRICE_SCALE_FACTOR);
  const standardTxPowDifficulty = standardTxPowPlasma * POW_DIFFICULTY_PER_PLASMA;

  return {
    nextFusionPrice: fusionPrice,
    nextWorkPrice: workPrice,
    fusionMultiplier: fusionPrice / PRICE_SCALE_FACTOR,
    workMultiplier: workPrice / PRICE_SCALE_FACTOR,
    standardTxBasePlasma: ACCOUNT_BLOCK_BASE_PLASMA,
    standardTxFusedPlasma,
    standardTxFusedQsr,
    standardTxPowDifficulty
  };
}

export function attributeBlockBasePlasma(
  block: Pick<RpcAccountBlock, "basePlasma" | "fusedPlasma" | "difficulty">,
  fusionPrice: number
): { fusedBase: number; powBase: number; paymentMode: ChainTxPaymentMode } {
  const basePlasma = Math.max(0, Math.round(block.basePlasma ?? 0));
  const fusedPlasma = Math.max(0, Math.round(block.fusedPlasma ?? 0));
  const difficulty = Math.max(0, Math.round(block.difficulty ?? 0));
  const safeFusionPrice = Math.max(MIN_RESOURCE_PRICE, Math.round(fusionPrice));

  if (basePlasma === 0) {
    return { fusedBase: 0, powBase: 0, paymentMode: "contract" };
  }

  let paymentMode: ChainTxPaymentMode;
  if (fusedPlasma > 0 && difficulty > 0) {
    paymentMode = "hybrid";
  } else if (fusedPlasma > 0) {
    paymentMode = "fused";
  } else if (difficulty > 0) {
    paymentMode = "pow";
  } else {
    paymentMode = "contract";
  }

  const fusedBase = Math.min(basePlasma, Math.floor((fusedPlasma * PRICE_SCALE_FACTOR) / safeFusionPrice));
  const powBase = difficulty > 0 ? Math.max(0, basePlasma - fusedBase) : 0;
  return { fusedBase, powBase, paymentMode };
}

export function coalesceHeights(
  heightsDescending: number[],
  maxHeights = MAX_DETAILED_NON_EMPTY,
  maxRangeCount = MAX_DETAILED_RANGE_COUNT,
  maxRanges = MAX_DETAILED_RANGES,
  blockCounts?: ReadonlyMap<number, number>,
  maxBlocksPerRange = MAX_DETAILED_BLOCKS_PER_RANGE,
  maxTotalBlocks = MAX_DETAILED_TOTAL_BLOCKS
): Array<{ height: number; count: number }> {
  const uniqueDescending = Array.from(new Set(heightsDescending.filter((height) => Number.isInteger(height) && height > 0))).sort(
    (a, b) => b - a
  );

  if (uniqueDescending.length === 0) return [];

  const selected: number[] = [];
  let selectedBlocks = 0;
  for (const height of uniqueDescending) {
    if (selected.length >= maxHeights) break;
    const blocks = Math.max(0, blockCounts?.get(height) ?? 0);
    // Always include at least the newest non-empty momentum even if a single burst exceeds the budget;
    // any older momentum must stay within both the per-range and total block budgets.
    if (blockCounts && selected.length > 0 && (blocks > maxBlocksPerRange || selectedBlocks + blocks > maxTotalBlocks)) {
      break;
    }
    selected.push(height);
    selectedBlocks += blocks;
  }

  const ascending = selected.sort((a, b) => a - b);
  const ranges: Array<{ height: number; count: number; blocks: number }> = [];

  for (const height of ascending) {
    const blocks = Math.max(0, blockCounts?.get(height) ?? 0);
    const current = ranges.at(-1);
    const fitsBlockBudget = !blockCounts || current === undefined || current.blocks + blocks <= maxBlocksPerRange;
    if (current && current.height + current.count === height && current.count < maxRangeCount && fitsBlockBudget) {
      current.count += 1;
      current.blocks += blocks;
    } else {
      ranges.push({ height, count: 1, blocks });
    }
  }

  return ranges.slice(-maxRanges).map(({ height, count }) => ({ height, count }));
}

function normalizePlasmaVariables(raw?: RpcPlasmaVariables): ChainPlasmaVariables | undefined {
  if (!raw) return undefined;
  const maxBasePlasmaInMomentum = raw.MaxBasePlasmaInMomentum ?? raw.maxBasePlasmaInMomentum;
  const fusedPlasmaTarget = raw.FusedPlasmaTarget ?? raw.fusedPlasmaTarget;
  const powPlasmaTarget = raw.PowPlasmaTarget ?? raw.powPlasmaTarget;
  const maxPriceChangePercent = raw.MaxPriceChangePercent ?? raw.maxPriceChangePercent;
  const priceChangeDenominator = raw.PriceChangeDenominator ?? raw.priceChangeDenominator;

  if (
    typeof maxBasePlasmaInMomentum !== "number" ||
    typeof fusedPlasmaTarget !== "number" ||
    typeof powPlasmaTarget !== "number" ||
    typeof maxPriceChangePercent !== "number" ||
    typeof priceChangeDenominator !== "number"
  ) {
    return undefined;
  }

  return {
    maxBasePlasmaInMomentum,
    fusedPlasmaTarget,
    powPlasmaTarget,
    maxPriceChangePercent,
    priceChangeDenominator
  };
}

function formatAgeBrief(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h`;
}

function classifyPillarStatus(
  produced: number,
  expected: number,
  recentProduced: number,
  totalPillars: number
): ChainPillarStatus {
  if (expected > 0 && produced === 0 && recentProduced === 0) return "missed";
  if (expected > 0) {
    // Election ticks allocate 30 slots upfront per 5-minute window, so early in an epoch
    // `expected` includes upcoming slots for the in-progress tick that cannot be produced yet.
    const inFlightAllowance = Math.ceil(30 / Math.max(1, totalPillars)) + 1;
    const elapsedExpected = Math.max(0, expected - inFlightAllowance);
    if (elapsedExpected > 0) {
      const adjustedEfficiency = (produced / elapsedExpected) * 100;
      if (adjustedEfficiency < 90) return "degraded";
    }
  }
  return "producing";
}

export function aggregateChainActivity(raw: RawChainData, nowMs = Date.now()): ChainActivitySnapshot {
  const fetchedAt = new Date(nowMs).toISOString();
  const safeRpcUrl = redactUrl(raw.rpcUrl) || raw.rpcUrl;

  const sortedMomentums = [...raw.momentums]
    .filter((item): item is RpcMomentum & { height: number; timestamp: number } => typeof item.height === "number" && typeof item.timestamp === "number")
    .sort((a, b) => a.height - b.height);

  const frontier = sortedMomentums.at(-1);
  if (!frontier) {
    return {
      available: false,
      error: "RPC returned no momentums",
      rpcUrl: safeRpcUrl,
      fetchedAt,
      health: {
        status: "offline",
        summary: "Chain data unavailable",
        reasons: ["RPC returned no momentums"]
      },
      sporks: [],
      series: []
    };
  }

  const nowSec = Math.floor(nowMs / 1000);
  const frontierHeight = frontier.height;
  const frontierTimestamp = frontier.timestamp;
  const frontierAgeSec = Math.max(0, nowSec - frontierTimestamp);
  const momentumVersion = frontier.version ?? 1;

  const producerNames = new Map<string, string>();
  for (const pillar of raw.pillars ?? []) {
    if (pillar.producerAddress && pillar.name) {
      producerNames.set(pillar.producerAddress, pillar.name);
    }
  }

  const detailedByHeight = new Map<number, RpcAccountBlock[]>();
  for (const detailed of raw.detailedMomentums) {
    const height = detailed.momentum?.height;
    if (typeof height === "number") {
      detailedByHeight.set(height, detailed.blocks ?? []);
    }
  }

  const series: ChainMomentumPoint[] = [];
  const intervals: number[] = [];
  let missedSlots = 0;
  let onTimeCount = 0;
  let txCountWindow = 0;
  let peakTxInMomentum = 0;
  let nonEmptyMomentums = 0;
  let fusionPriceHigh = MIN_RESOURCE_PRICE;
  let workPriceHigh = MIN_RESOURCE_PRICE;

  const windowProducerCount = new Map<string, number>();
  const windowProducerLast = new Map<string, { height: number; timestamp: number }>();

  let fusedBasePlasmaWindow = 0;
  let powBasePlasmaWindow = 0;
  let totalBasePlasmaWindow = 0;
  let fusedTxCountDetailed = 0;
  let powTxCountDetailed = 0;
  let contractTxCountDetailed = 0;
  let peakBasePlasma = 0;

  const recentTransactions: ChainTransactionSummary[] = [];

  for (let index = 0; index < sortedMomentums.length; index += 1) {
    const momentum = sortedMomentums[index];
    const previous = index > 0 ? sortedMomentums[index - 1] : undefined;
    const intervalSec = previous ? Math.max(0, momentum.timestamp - previous.timestamp) : null;
    if (intervalSec !== null) {
      intervals.push(intervalSec);
      const slotsSkipped = Math.max(0, Math.round(intervalSec / TARGET_MOMENTUM_INTERVAL_SEC) - 1);
      missedSlots += slotsSkipped;
      if (intervalSec <= TARGET_MOMENTUM_INTERVAL_SEC + 2) {
        onTimeCount += 1;
      }
    }

    const version = momentum.version ?? 1;
    const nextFusionPrice = effectiveResourcePrice(momentum.nextFusionPrice, version);
    const nextWorkPrice = effectiveResourcePrice(momentum.nextWorkPrice, version);
    fusionPriceHigh = Math.max(fusionPriceHigh, nextFusionPrice);
    workPriceHigh = Math.max(workPriceHigh, nextWorkPrice);

    const txCount = Array.isArray(momentum.content) ? momentum.content.length : 0;
    txCountWindow += txCount;
    peakTxInMomentum = Math.max(peakTxInMomentum, txCount);
    if (txCount > 0) nonEmptyMomentums += 1;

    const producer = momentum.producer ?? "";
    if (producer) {
      windowProducerCount.set(producer, (windowProducerCount.get(producer) ?? 0) + 1);
      windowProducerLast.set(producer, { height: momentum.height, timestamp: momentum.timestamp });
    }

    let basePlasma: number | undefined;
    let fusedBasePlasma: number | undefined;
    let powBasePlasma: number | undefined;

    const detailedBlocks = detailedByHeight.get(momentum.height);
    if (detailedBlocks) {
      let mBase = 0;
      let mFused = 0;
      let mPow = 0;
      // Blocks in this momentum were priced by the previous momentum's NextFusionPrice.
      const prevPrice = previous ? effectiveResourcePrice(previous.nextFusionPrice, previous.version ?? 1) : nextFusionPrice;
      for (const block of detailedBlocks) {
        const blockBase = Math.max(0, Math.round(block.basePlasma ?? 0));
        const attribution = attributeBlockBasePlasma(block, prevPrice);
        mBase += blockBase;
        mFused += attribution.fusedBase;
        mPow += attribution.powBase;
        if (attribution.paymentMode === "fused") fusedTxCountDetailed += 1;
        else if (attribution.paymentMode === "pow") powTxCountDetailed += 1;
        else if (attribution.paymentMode === "hybrid") {
          fusedTxCountDetailed += 1;
          powTxCountDetailed += 1;
        } else {
          contractTxCountDetailed += 1;
        }

        recentTransactions.push({
          hash: block.hash ?? "",
          momentumHeight: momentum.height,
          timestamp: momentum.timestamp,
          blockType: block.blockType ?? 0,
          blockTypeLabel: blockTypeLabel(block.blockType ?? 0),
          address: block.address ?? "",
          toAddress: block.toAddress ?? "",
          amount: block.amount ?? "0",
          tokenSymbol: block.token?.symbol || undefined,
          tokenDecimals: typeof block.token?.decimals === "number" ? block.token.decimals : undefined,
          basePlasma: blockBase,
          fusedPlasma: Math.max(0, Math.round(block.fusedPlasma ?? 0)),
          usedPlasma: Math.max(0, Math.round(block.usedPlasma ?? 0)),
          difficulty: Math.max(0, Math.round(block.difficulty ?? 0)),
          paymentMode: attribution.paymentMode
        });
      }
      basePlasma = mBase;
      fusedBasePlasma = mFused;
      powBasePlasma = mPow;
      totalBasePlasmaWindow += mBase;
      fusedBasePlasmaWindow += mFused;
      powBasePlasmaWindow += mPow;
      peakBasePlasma = Math.max(peakBasePlasma, mBase);
    } else if (txCount === 0) {
      basePlasma = 0;
      fusedBasePlasma = 0;
      powBasePlasma = 0;
    }

    series.push({
      height: momentum.height,
      timestamp: momentum.timestamp,
      intervalSec,
      txCount,
      nextFusionPrice,
      nextWorkPrice,
      producer,
      producerName: producer ? producerNames.get(producer) : undefined,
      version,
      basePlasma,
      fusedBasePlasma,
      powBasePlasma
    });
  }

  recentTransactions.sort((a, b) => b.momentumHeight - a.momentumHeight || b.timestamp - a.timestamp);
  const latestTransactions = recentTransactions.slice(0, MAX_RECENT_TRANSACTIONS);

  const windowDurationSec =
    sortedMomentums.length >= 2 ? Math.max(0, frontierTimestamp - sortedMomentums[0].timestamp) : 0;
  const avgIntervalSec = intervals.length ? intervals.reduce((sum, value) => sum + value, 0) / intervals.length : null;
  const minIntervalSec = intervals.length ? Math.min(...intervals) : null;
  const maxIntervalSec = intervals.length ? Math.max(...intervals) : null;
  const onTimeRatePct = intervals.length ? (onTimeCount / intervals.length) * 100 : null;

  const effectiveDurationSec = Math.max(windowDurationSec, TARGET_MOMENTUM_INTERVAL_SEC);
  const txPerSecond = txCountWindow / effectiveDurationSec;
  const txPerMinute = txPerSecond * 60;
  const peakTxPerSecond = peakTxInMomentum / TARGET_MOMENTUM_INTERVAL_SEC;

  const sporks: ChainSporkStatus[] = (raw.sporks ?? [])
    .filter((spork): spork is RpcSpork & { id: string; name: string } => Boolean(spork.id && spork.name))
    .map((spork) => {
      const activated = Boolean(spork.activated);
      const enforcementHeight = typeof spork.enforcementHeight === "number" ? spork.enforcementHeight : 0;
      return {
        id: spork.id,
        name: spork.name,
        description: spork.description ?? "",
        activated,
        enforcementHeight,
        enforced: activated && frontierHeight >= enforcementHeight
      };
    })
    .sort((a, b) => a.enforcementHeight - b.enforcementHeight || a.name.localeCompare(b.name));

  const dynamicPlasmaSpork = sporks.find(
    (spork) => spork.name.toLowerCase() === "dynamic-plasma" || spork.id === "0000000000000000000000000000000000000000000000000000000000000002"
  );
  const dynamicPlasmaActive = momentumVersion >= DYNAMIC_PLASMA_MOMENTUM_VERSION || Boolean(dynamicPlasmaSpork?.enforced);

  const frontierFusionPrice = effectiveResourcePrice(frontier.nextFusionPrice, momentumVersion);
  const frontierWorkPrice = effectiveResourcePrice(frontier.nextWorkPrice, momentumVersion);
  const standardCosts = computeStandardTxCosts(frontierFusionPrice, frontierWorkPrice);
  const variables = normalizePlasmaVariables(raw.plasmaVariables);

  const lastPoint = series.at(-1);
  const lastMomentumBasePlasma = lastPoint?.basePlasma ?? 0;
  const lastMomentumFusedBasePlasma = lastPoint?.fusedBasePlasma ?? 0;
  const lastMomentumPowBasePlasma = lastPoint?.powBasePlasma ?? 0;
  const peakBasePlasmaUtilizationPct =
    variables && variables.maxBasePlasmaInMomentum > 0
      ? Math.min(100, (peakBasePlasma / variables.maxBasePlasmaInMomentum) * 100)
      : null;

  const validPillars = (raw.pillars ?? []).filter((pillar): pillar is RpcPillar & { name: string } => Boolean(pillar.name));
  const pillarList: ChainPillarHealth[] = validPillars
    .map((pillar) => {
      const producerAddress = pillar.producerAddress ?? "";
      const producedMomentums = pillar.currentStats?.producedMomentums ?? 0;
      const expectedMomentums = pillar.currentStats?.expectedMomentums ?? 0;
      const efficiencyPct = expectedMomentums > 0 ? (producedMomentums / expectedMomentums) * 100 : null;
      const recentProduced = producerAddress ? windowProducerCount.get(producerAddress) ?? 0 : 0;
      const lastProduced = producerAddress ? windowProducerLast.get(producerAddress) : undefined;
      return {
        name: pillar.name,
        rank: pillar.rank ?? 0,
        producerAddress,
        ownerAddress: pillar.ownerAddress ?? "",
        weightZnn: parseWholeTokens(pillar.weight),
        producedMomentums,
        expectedMomentums,
        efficiencyPct,
        recentProduced,
        lastProducedHeight: lastProduced?.height,
        lastProducedAgeSec: lastProduced ? Math.max(0, nowSec - lastProduced.timestamp) : undefined,
        status: classifyPillarStatus(producedMomentums, expectedMomentums, recentProduced, validPillars.length)
      };
    })
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));

  const epochProducedTotal = pillarList.reduce((sum, pillar) => sum + pillar.producedMomentums, 0);
  const epochExpectedTotal = pillarList.reduce((sum, pillar) => sum + pillar.expectedMomentums, 0);
  const epochEfficiencyPct = epochExpectedTotal > 0 ? (epochProducedTotal / epochExpectedTotal) * 100 : null;
  const activeInEpoch = pillarList.filter((pillar) => pillar.producedMomentums > 0).length;
  const activeInWindow = pillarList.filter((pillar) => pillar.recentProduced > 0).length;

  const peerCount =
    typeof raw.networkInfo?.numPeers === "number"
      ? raw.networkInfo.numPeers
      : Array.isArray(raw.networkInfo?.peers)
        ? raw.networkInfo.peers.length
        : undefined;

  const fusedQsrRaw = raw.plasmaContractAccount?.balanceInfoMap?.[QSR_ZTS]?.balance;
  const totalFusedQsr = fusedQsrRaw ? parseWholeTokens(fusedQsrRaw) : undefined;

  // Evaluate overall testnet health and collect actionable diagnostics.
  const reasons: string[] = [];
  let status: ChainHealthStatus = "healthy";

  if (frontierAgeSec > 60) {
    status = "stalled";
    reasons.push(`No new momentum for ${formatAgeBrief(frontierAgeSec)}`);
  } else if (frontierAgeSec > 25) {
    status = "degraded";
    reasons.push(`Latest momentum is ${frontierAgeSec}s old (target 10s)`);
  }

  if (raw.syncInfo?.state !== undefined && raw.syncInfo.state !== 2) {
    if (status === "healthy") status = "degraded";
    if (raw.syncInfo.state === 1) {
      reasons.push(
        `RPC node syncing (${(raw.syncInfo.currentHeight ?? frontierHeight).toLocaleString("en-US")} / ${(raw.syncInfo.targetHeight ?? frontierHeight).toLocaleString("en-US")})`
      );
    } else if (raw.syncInfo.state === 3) {
      reasons.push("RPC node has too few peers");
    } else {
      reasons.push("RPC node sync state unknown");
    }
  }

  const missedPillars = pillarList.filter((pillar) => pillar.status === "missed");
  const degradedPillars = pillarList.filter((pillar) => pillar.status === "degraded");
  if (missedPillars.length > 0) {
    if (pillarList.length > 0 && missedPillars.length === pillarList.length) {
      status = "stalled";
    } else if (status === "healthy") {
      status = "degraded";
    }
    const sampleNames = missedPillars.slice(0, 3).map((pillar) => pillar.name).join(", ");
    const suffix = missedPillars.length > 3 ? ` +${missedPillars.length - 3}` : "";
    reasons.push(`${missedPillars.length} pillar${missedPillars.length === 1 ? "" : "s"} not producing (${sampleNames}${suffix})`);
  } else if (degradedPillars.length > 0) {
    if (status === "healthy") status = "degraded";
    reasons.push(`${degradedPillars.length} pillar${degradedPillars.length === 1 ? "" : "s"} under 90% epoch efficiency`);
  }

  if (avgIntervalSec !== null && avgIntervalSec > 12.5) {
    if (status === "healthy") status = "degraded";
    reasons.push(`Avg cadence ${avgIntervalSec.toFixed(1)}s vs ${TARGET_MOMENTUM_INTERVAL_SEC}.0s target`);
  }

  if (standardCosts.fusionMultiplier > 1.5 || standardCosts.workMultiplier > 1.5) {
    if (status === "healthy") status = "degraded";
    reasons.push(
      `Dynamic plasma elevated (${standardCosts.fusionMultiplier.toFixed(2)}× fusion, ${standardCosts.workMultiplier.toFixed(2)}× PoW)`
    );
  }

  let summary: string;
  if (status === "stalled") {
    summary = `Chain stalled · last momentum ${formatAgeBrief(frontierAgeSec)} ago`;
  } else if (status === "degraded") {
    summary = `Degraded · ${reasons[0] ?? "check telemetry"}`;
  } else {
    const parts = ["Healthy"];
    if (pillarList.length > 0) parts.push(`${activeInEpoch}/${pillarList.length} pillars producing`);
    if (avgIntervalSec !== null) parts.push(`${avgIntervalSec.toFixed(1)}s cadence`);
    summary = parts.join(" · ");
  }

  return {
    available: true,
    rpcUrl: safeRpcUrl,
    fetchedAt,
    health: {
      status,
      summary,
      reasons
    },
    chain: {
      chainIdentifier: frontier.chainIdentifier ?? 0,
      frontierHeight,
      frontierHash: frontier.hash ?? "",
      frontierTimestamp,
      frontierAgeSec,
      momentumVersion,
      dynamicPlasmaActive,
      syncState: raw.syncInfo?.state,
      targetHeight: raw.syncInfo?.targetHeight,
      peerCount,
      nodeVersion: raw.processInfo?.version,
      nodeCommit: raw.processInfo?.commit,
      totalFusedQsr,
      activeSentinels: raw.activeSentinelCount
    },
    cadence: {
      windowMomentums: sortedMomentums.length,
      windowDurationSec,
      targetIntervalSec: TARGET_MOMENTUM_INTERVAL_SEC,
      avgIntervalSec,
      minIntervalSec,
      maxIntervalSec,
      missedSlots,
      onTimeRatePct
    },
    activity: {
      txCountWindow,
      txPerMinute,
      txPerSecond,
      peakTxInMomentum,
      peakTxPerSecond,
      nonEmptyMomentums,
      detailedWindowMomentums: detailedByHeight.size,
      fusedBasePlasmaWindow,
      powBasePlasmaWindow,
      totalBasePlasmaWindow,
      fusedTxCountDetailed,
      powTxCountDetailed,
      contractTxCountDetailed,
      recentTransactions: latestTransactions
    },
    plasma: {
      ...standardCosts,
      priceScaleFactor: PRICE_SCALE_FACTOR,
      minResourcePrice: MIN_RESOURCE_PRICE,
      fusionPriceHigh,
      workPriceHigh,
      variables,
      lastMomentumBasePlasma,
      lastMomentumFusedBasePlasma,
      lastMomentumPowBasePlasma,
      peakBasePlasmaUtilizationPct
    },
    pillars:
      pillarList.length > 0
        ? {
            total: pillarList.length,
            activeInEpoch,
            activeInWindow,
            epochProducedTotal,
            epochExpectedTotal,
            epochEfficiencyPct,
            list: pillarList
          }
        : undefined,
    sporks,
    series
  };
}

async function rpcCall<T>(rpcUrl: string, method: string, params: unknown[] = []): Promise<T> {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params
    }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS)
  });

  if (!response.ok) {
    throw new Error(`RPC ${method} returned HTTP ${response.status}`);
  }

  const json = (await response.json()) as JsonRpcResponse<T>;
  if (json.error) {
    throw new Error(json.error.message ?? `RPC ${method} failed (${json.error.code ?? "unknown"})`);
  }
  return json.result as T;
}

function settledValue<T>(result: PromiseSettledResult<T>): T | undefined {
  return result.status === "fulfilled" ? result.value : undefined;
}

export async function fetchChainActivity(rpcUrl: string): Promise<ChainActivitySnapshot> {
  const [
    momentumsPageResult,
    syncResult,
    networkResult,
    processResult,
    pillarsResult,
    sporksResult,
    plasmaVarsResult,
    sentinelsResult,
    plasmaAccountResult
  ] = await Promise.allSettled([
    rpcCall<{ list?: RpcMomentum[] }>(rpcUrl, "ledger.getMomentumsByPage", [0, MOMENTUM_WINDOW_SIZE]),
    rpcCall<RpcSyncInfo>(rpcUrl, "stats.syncInfo"),
    rpcCall<RpcNetworkInfo>(rpcUrl, "stats.networkInfo"),
    rpcCall<RpcProcessInfo>(rpcUrl, "stats.processInfo"),
    rpcCall<{ list?: RpcPillar[] }>(rpcUrl, "embedded.pillar.getAll", [0, 100]),
    rpcCall<{ list?: RpcSpork[] }>(rpcUrl, "embedded.spork.getAll", [0, 50]),
    rpcCall<RpcPlasmaVariables>(rpcUrl, "embedded.plasma.getVariables"),
    rpcCall<{ count?: number; list?: unknown[] }>(rpcUrl, "embedded.sentinel.getAllActive", [0, 100]),
    rpcCall<RpcAccountInfo>(rpcUrl, "ledger.getAccountInfoByAddress", [PLASMA_CONTRACT])
  ]);

  if (momentumsPageResult.status === "rejected") {
    throw momentumsPageResult.reason;
  }

  const momentums = momentumsPageResult.value?.list ?? [];
  const blockCounts = new Map<number, number>();
  const nonEmptyHeights: number[] = [];
  for (const momentum of momentums) {
    if (Array.isArray(momentum.content) && momentum.content.length > 0 && typeof momentum.height === "number") {
      nonEmptyHeights.push(momentum.height);
      blockCounts.set(momentum.height, momentum.content.length);
    }
  }

  const detailedRanges = coalesceHeights(nonEmptyHeights, undefined, undefined, undefined, blockCounts);
  const detailedMomentums: RpcDetailedMomentum[] = [];

  if (detailedRanges.length > 0) {
    const detailedResults = await Promise.allSettled(
      detailedRanges.map((range) =>
        rpcCall<{ list?: RpcDetailedMomentum[] }>(rpcUrl, "ledger.getDetailedMomentumsByHeight", [range.height, range.count])
      )
    );
    for (const result of detailedResults) {
      if (result.status === "fulfilled" && Array.isArray(result.value?.list)) {
        detailedMomentums.push(...result.value.list);
      }
    }
  }

  const sentinelsValue = settledValue(sentinelsResult);
  const activeSentinelCount =
    typeof sentinelsValue?.count === "number"
      ? sentinelsValue.count
      : Array.isArray(sentinelsValue?.list)
        ? sentinelsValue.list.length
        : undefined;

  return aggregateChainActivity({
    rpcUrl,
    momentums,
    detailedMomentums,
    syncInfo: settledValue(syncResult),
    networkInfo: settledValue(networkResult),
    processInfo: settledValue(processResult),
    pillars: settledValue(pillarsResult)?.list,
    sporks: settledValue(sporksResult)?.list,
    plasmaVariables: settledValue(plasmaVarsResult),
    plasmaContractAccount: settledValue(plasmaAccountResult),
    activeSentinelCount
  });
}

export class ChainActivityService {
  private cached?: { snapshot: ChainActivitySnapshot; storedAt: number };
  private inFlight?: Promise<ChainActivitySnapshot>;

  constructor(
    private readonly rpcUrl: string | undefined,
    private readonly fetcher: (url: string) => Promise<ChainActivitySnapshot> = fetchChainActivity,
    private readonly cacheTtlMs = CACHE_TTL_MS,
    private readonly staleGraceMs = STALE_GRACE_MS
  ) {}

  async getSnapshot(options: { force?: boolean } = {}): Promise<ChainActivitySnapshot> {
    if (!this.rpcUrl) {
      return {
        available: false,
        error: "Chain RPC monitoring is disabled",
        rpcUrl: "",
        fetchedAt: new Date().toISOString(),
        health: {
          status: "offline",
          summary: "Chain RPC monitoring disabled",
          reasons: ["CHAIN_RPC_URL is disabled"]
        },
        sporks: [],
        series: []
      };
    }

    const now = Date.now();
    if (!options.force && this.cached && now - this.cached.storedAt < this.cacheTtlMs) {
      return this.cached.snapshot;
    }

    if (this.inFlight) {
      return this.inFlight;
    }

    const url = this.rpcUrl;
    const task: Promise<ChainActivitySnapshot> = (async (): Promise<ChainActivitySnapshot> => {
      try {
        const snapshot = await this.fetcher(url);
        this.cached = { snapshot, storedAt: Date.now() };
        return snapshot;
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Failed to reach testnet RPC";
        if (this.cached && Date.now() - this.cached.storedAt < this.staleGraceMs) {
          return {
            ...this.cached.snapshot,
            stale: true,
            error: message
          };
        }
        return {
          available: false,
          error: message,
          rpcUrl: redactUrl(url) || url,
          fetchedAt: new Date().toISOString(),
          health: {
            status: "offline",
            summary: "Unable to reach testnet RPC",
            reasons: [message]
          },
          sporks: [],
          series: []
        };
      } finally {
        this.inFlight = undefined;
      }
    })();

    this.inFlight = task;
    return task;
  }
}
