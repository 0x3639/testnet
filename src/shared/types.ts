export type Role = "user" | "admin";

export interface StoredUser {
  id: string;
  username: string;
  passwordHash: string;
  role: Role;
  createdAt: string;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

export interface StoredWallet {
  address: string;
  keyFile: unknown;
  passwordCipher: string;
}

export interface PillarRecord {
  id: string;
  userId: string;
  pillarName: string;
  pillarWallet: StoredWallet;
  rewardWallet: StoredWallet;
  producerWallet: StoredWallet;
  producerIndex: number;
  statusTokenHash?: string;
  statusTokenCipher?: string;
  nodeStatus?: PillarNodeStatus;
  packageDownloadedAt?: string;
  createdAt: string;
}

export interface SeedNodeRecord {
  id: string;
  userId: string;
  nodeName: string;
  publicIp: string;
  p2pPort: number;
  publicKey: string;
  enode: string;
  multiaddr: string;
  networkPrivateKeyCipher: string;
  statusTokenHash?: string;
  statusTokenCipher?: string;
  nodeStatus?: PillarNodeStatus;
  packageDownloadedAt?: string;
  createdAt: string;
}

export interface GenesisFundRecord {
  address: string;
  znn: number;
  qsr: number;
  fusedQsr: number;
}

export interface SporkRecord {
  id: string;
  name: string;
  description: string;
  activated: boolean;
  enforcementHeight: number;
}

export interface NetworkSettings {
  chainIdentifier: number;
  extraData: string;
  expectedPillars: number;
  minPillars: number;
  genesisTimestampSec: number;
  goZenonRepo: string;
  goZenonRef: string;
  goZenonCommit?: string;
  deploymentRepo: string;
  deploymentRef: string;
  deploymentCommit?: string;
  releaseApplyAtSec?: number;
  wipeDataOnPublish: boolean;
  sporkAddress: string;
  sporkWallet?: StoredWallet;
  seeders: string[];
  bootstrapPeers: string[];
  sporks: SporkRecord[];
  genesisFunds: GenesisFundRecord[];
  plasmaVariables?: ChainPlasmaVariables;
}

export type PublicNetworkSettings = Omit<NetworkSettings, "sporkWallet"> & {
  sporkWalletAddress?: string;
};

export type NetworkSettingsSnapshot = Omit<NetworkSettings, "sporkWallet">;

export interface AppState {
  users: StoredUser[];
  sessions: StoredSession[];
  pillars: PillarRecord[];
  seedNodes: SeedNodeRecord[];
  settings: NetworkSettings;
  defaultSporksVersion?: number;
  finalizedGenesis?: {
    finalizedAt: string;
    genesis: unknown;
  };
  publishedArtifacts?: PublishedArtifacts;
}

export interface AuthUser {
  id: string;
  username: string;
  role: Role;
}

export interface ManagedUser extends AuthUser {
  createdAt: string;
  pillarName?: string;
  nodeName?: string;
  nodeType?: "pillar" | "seed";
}

export interface PublicPillar {
  id: string;
  pillarName: string;
  pillarAddress: string;
  rewardAddress: string;
  producerAddress: string;
  producerIndex: number;
  createdAt: string;
  packageDownloadedAt?: string;
  nodeStatus?: PublicNodeStatus;
}

export interface PublicSeedNode {
  id: string;
  userId: string;
  nodeName: string;
  publicIp: string;
  p2pPort: number;
  publicKey: string;
  enode: string;
  multiaddr: string;
  createdAt: string;
  packageDownloadedAt?: string;
  nodeStatus?: PublicNodeStatus;
}

export interface ReadinessCheck {
  label: string;
  ok: boolean;
  detail: string;
}

export interface ReleaseTarget {
  goZenon: {
    repoUrl: string;
    ref: string;
    commit?: string;
  };
  deployment: {
    repoUrl: string;
    ref: string;
    commit?: string;
  };
}

export interface ReleaseActions {
  wipeData: boolean;
  applyAt?: string;
}

export interface PublishedNodePlan extends ReleaseTarget {
  schemaVersion: number;
  eventId: string;
  publishedAt: string;
  finalizedAt?: string;
  genesisStartAt: string;
  actions: ReleaseActions;
}

export interface PublishedArtifacts {
  publishedAt: string;
  genesis: unknown;
  config: unknown;
  nodePlan?: PublishedNodePlan;
  settings?: NetworkSettingsSnapshot;
  chainIdentifier: number;
  seeders: string[];
  bootstrapPeers: string[];
}

export interface PublishedArtifactsInfo {
  publishedAt: string;
  genesisPath: string;
  configPath: string;
  nodePlanPath?: string;
  chainIdentifier: number;
  seeders: string[];
  bootstrapPeers: string[];
  genesisStartAt?: string;
  release?: ReleaseTarget;
  actions?: ReleaseActions;
}

export interface NodePeerSummary {
  publicKey?: string;
  ip?: string;
  name?: string;
  version?: string;
}

export interface NodeProcessInfo {
  version?: string;
  commit?: string;
}

export interface NodeStatusReport {
  eventId?: string;
  reportedAt?: string;
  receivedAt: string;
  remoteAddress?: string;
  node?: {
    hostname?: string;
    serviceActive?: boolean;
    waitingForRelease?: boolean;
    installedRepo?: string;
    installedRef?: string;
    installedCommit?: string;
    genesisSha256?: string;
    configSha256?: string;
    /** Set by the bootstrap agent when the last release could not be applied, e.g. a commit mismatch. */
    lastError?: string;
  };
  sync?: {
    state?: number;
    currentHeight?: number;
    targetHeight?: number;
  };
  network?: {
    peerCount?: number;
    selfPublicKey?: string;
    selfIp?: string;
    peers?: NodePeerSummary[];
  };
  process?: NodeProcessInfo;
  logs?: {
    errorCountLastMinute?: number;
    warningCountLastMinute?: number;
    recent?: string[];
  };
}

export interface PillarNodeStatus {
  latest?: NodeStatusReport;
  history: NodeStatusReport[];
}

export interface PublicNodeStatus {
  latest?: NodeStatusReport;
  historyCount: number;
}

export interface RepoPolicyInfo {
  allowedHosts: string[];
  allowedRepos?: string[];
}

export interface AdminOverview {
  user: AuthUser;
  settings: PublicNetworkSettings;
  repoPolicy: RepoPolicyInfo;
  users: ManagedUser[];
  pillars: PublicPillar[];
  seedNodes: PublicSeedNode[];
  readiness: ReadinessCheck[];
  genesis: unknown;
  configTemplate: unknown;
  finalizedAt?: string;
  published?: PublishedArtifactsInfo;
}

export interface UserOverview {
  user: AuthUser;
  pillar?: PublicPillar;
  seedNode?: PublicSeedNode;
  bootstrap?: {
    statusToken: string;
  };
}

export interface PublicStats {
  chainIdentifier: number;
  genesisTimestampSec: number;
  goZenonRepo: string;
  goZenonRef: string;
  goZenonCommit?: string;
  pillarCount: number;
  expectedPillars: number;
  seedNodeCount: number;
  activeNodes: number;
  totalNodes: number;
  publishedAt?: string;
}

/** Token amounts in base units (10^8 per coin), as decimal strings so they survive JSON. */
export interface FaucetAmounts {
  znn: string;
  qsr: string;
}

export type FaucetStatus =
  | { enabled: false }
  | {
      enabled: true;
      address: string;
      /** False when the faucet could not read its balance from the node. */
      online: boolean;
      /** True when at least one asset can be dripped without going below the balance floor. */
      available: boolean;
      balances: FaucetAmounts;
      /** Amounts sent per claim; "0" for an asset the faucet does not give out. */
      drip: FaucetAmounts;
      cooldownHours: number;
    };

export interface FaucetClaimResult {
  /**
   * "partial": one of the assets could not be sent. "unconfirmed": a transfer was handed to the node,
   * which stopped answering before saying whether it went through.
   */
  status: "sent" | "partial" | "unconfirmed";
  address: string;
  /** Amounts known to be sent; "0" for an asset that was not sent or is unconfirmed. */
  amounts: FaucetAmounts;
  /** Includes the hash of an unconfirmed transfer. */
  txHashes: { znn?: string; qsr?: string };
}

export interface SeedNodeProbeResult {
  ip: string;
  rpcPort: number;
  p2pPort: number;
  publicKey: string;
  enode: string;
  multiaddr: string;
}

export type ChainHealthStatus = "healthy" | "degraded" | "stalled" | "offline";

export type ChainPillarStatus = "producing" | "degraded" | "missed";

export type ChainTxPaymentMode = "fused" | "pow" | "hybrid" | "contract";

export interface ChainPlasmaVariables {
  maxBasePlasmaInMomentum: number;
  fusedPlasmaTarget: number;
  powPlasmaTarget: number;
  maxPriceChangePercent: number;
  priceChangeDenominator: number;
}

export interface ChainMomentumPoint {
  height: number;
  timestamp: number;
  intervalSec: number | null;
  txCount: number;
  nextFusionPrice: number;
  nextWorkPrice: number;
  producer: string;
  producerName?: string;
  version: number;
  basePlasma?: number;
  fusedBasePlasma?: number;
  powBasePlasma?: number;
}

export interface ChainTransactionSummary {
  hash: string;
  momentumHeight: number;
  timestamp: number;
  blockType: number;
  blockTypeLabel: string;
  address: string;
  toAddress: string;
  amount: string;
  tokenSymbol?: string;
  tokenDecimals?: number;
  basePlasma: number;
  fusedPlasma: number;
  usedPlasma: number;
  difficulty: number;
  paymentMode: ChainTxPaymentMode;
}

export interface ChainPillarHealth {
  name: string;
  rank: number;
  producerAddress: string;
  ownerAddress: string;
  weightZnn: number;
  producedMomentums: number;
  expectedMomentums: number;
  efficiencyPct: number | null;
  recentProduced: number;
  lastProducedHeight?: number;
  lastProducedAgeSec?: number;
  status: ChainPillarStatus;
}

export interface ChainSporkStatus {
  id: string;
  name: string;
  description: string;
  activated: boolean;
  enforcementHeight: number;
  enforced: boolean;
}

export interface ChainActivitySnapshot {
  available: boolean;
  stale?: boolean;
  error?: string;
  rpcUrl: string;
  fetchedAt: string;
  health: {
    status: ChainHealthStatus;
    summary: string;
    reasons: string[];
  };
  chain?: {
    chainIdentifier: number;
    frontierHeight: number;
    frontierHash: string;
    frontierTimestamp: number;
    frontierAgeSec: number;
    momentumVersion: number;
    dynamicPlasmaActive: boolean;
    syncState?: number;
    targetHeight?: number;
    peerCount?: number;
    nodeVersion?: string;
    nodeCommit?: string;
    totalFusedQsr?: number;
    activeSentinels?: number;
  };
  cadence?: {
    windowMomentums: number;
    windowDurationSec: number;
    targetIntervalSec: number;
    avgIntervalSec: number | null;
    minIntervalSec: number | null;
    maxIntervalSec: number | null;
    missedSlots: number;
    onTimeRatePct: number | null;
  };
  activity?: {
    txCountWindow: number;
    txPerMinute: number;
    txPerSecond: number;
    peakTxInMomentum: number;
    peakTxPerSecond: number;
    nonEmptyMomentums: number;
    detailedWindowMomentums: number;
    fusedBasePlasmaWindow: number;
    powBasePlasmaWindow: number;
    totalBasePlasmaWindow: number;
    fusedTxCountDetailed: number;
    powTxCountDetailed: number;
    contractTxCountDetailed: number;
    recentTransactions: ChainTransactionSummary[];
  };
  plasma?: {
    nextFusionPrice: number;
    nextWorkPrice: number;
    fusionMultiplier: number;
    workMultiplier: number;
    priceScaleFactor: number;
    minResourcePrice: number;
    standardTxBasePlasma: number;
    standardTxFusedPlasma: number;
    standardTxFusedQsr: number;
    standardTxPowDifficulty: number;
    fusionPriceHigh: number;
    workPriceHigh: number;
    variables?: ChainPlasmaVariables;
    lastMomentumBasePlasma: number;
    lastMomentumFusedBasePlasma: number;
    lastMomentumPowBasePlasma: number;
    peakBasePlasmaUtilizationPct: number | null;
  };
  pillars?: {
    total: number;
    activeInEpoch: number;
    activeInWindow: number;
    epochProducedTotal: number;
    epochExpectedTotal: number;
    epochEfficiencyPct: number | null;
    list: ChainPillarHealth[];
  };
  sporks: ChainSporkStatus[];
  series: ChainMomentumPoint[];
}
