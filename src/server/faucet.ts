import { randomUUID } from "node:crypto";
import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import { Address, KeyStore, type KeyPair } from "znn-typescript-sdk";
import { z } from "zod";
import { rateLimitKey } from "./client-ip.js";
import { QSR_ZTS, ZNN_ZTS } from "./constants.js";
import { errorMessage, NodeFaucetGateway, type FaucetBalances, type FaucetGateway, type PublishedBlock } from "./faucet-node.js";
import { DATA_DIR, writeAtomic } from "./storage.js";
import type { FaucetClaimResult, FaucetStatus } from "../shared/types.js";

const HOUR_MS = 3_600_000;
const COIN = 100_000_000n;
// The landing page polls the status; this keeps a busy page from turning into an RPC flood.
const STATUS_CACHE_MS = 15_000;
const GENESIS_CACHE_MS = 60_000;
// Claims are paid one at a time. These keep a rush from holding visitors past the point where a
// proxy gives up on the request (Cloudflare: 100 seconds).
const MAX_PENDING_CLAIMS = 10;
const MAX_QUEUE_WAIT_MS = 30_000;
const BUSY_RETRY_SECONDS = 60;
const CLAIM_IN_PROGRESS_RETRY_SECONDS = 15;
// Transfers to the faucet must be received before they can be spent. Each receive costs plasma, so
// dust is left alone and only a few are received per sweep.
const RECEIVE_INTERVAL_MS = 5 * 60_000;
const MAX_RECEIVES_PER_SWEEP = 5;
const MIN_RECEIVE_AMOUNT = COIN;

export interface FaucetConfig {
  mnemonic: string;
  addressIndex: number;
  /** Amounts in base units. An asset with a drip of 0 is not given out. */
  dripZnn: bigint;
  dripQsr: bigint;
  minBalanceZnn: bigint;
  minBalanceQsr: bigint;
  cooldownHours: number;
  ipLimit: number;
  ipWindowHours: number;
}

/** Parses a coin amount such as "10" or "0.5" into base units (10^8 per coin). */
export function parseCoinAmount(value: string, name: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,8}))?$/.exec(value.trim());
  if (!match) throw new Error(`${name} must be a non-negative coin amount with at most 8 decimals`);
  return BigInt(match[1]) * COIN + BigInt((match[2] ?? "").padEnd(8, "0"));
}

function intSetting(value: string | undefined, fallback: number, name: string, min: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min) throw new Error(`${name} must be an integer of at least ${min}`);
  return parsed;
}

/**
 * Reads the faucet settings from the environment. Returns undefined when FAUCET_MNEMONIC is unset,
 * which leaves the faucet off. Throws on any invalid value so a misconfigured faucet fails at startup.
 */
export function loadFaucetConfig(env: NodeJS.ProcessEnv): FaucetConfig | undefined {
  const mnemonic = env.FAUCET_MNEMONIC?.trim();
  if (!mnemonic) return undefined;
  try {
    KeyStore.fromMnemonic(mnemonic);
  } catch {
    throw new Error("FAUCET_MNEMONIC is not a valid BIP39 mnemonic");
  }
  const coins = (name: string, fallback: string) => parseCoinAmount(env[name]?.trim() || fallback, name);
  const config: FaucetConfig = {
    mnemonic,
    addressIndex: intSetting(env.FAUCET_ADDRESS_INDEX, 0, "FAUCET_ADDRESS_INDEX", 0),
    dripZnn: coins("FAUCET_DRIP_ZNN", "10"),
    dripQsr: coins("FAUCET_DRIP_QSR", "100"),
    minBalanceZnn: coins("FAUCET_MIN_BALANCE_ZNN", "100"),
    minBalanceQsr: coins("FAUCET_MIN_BALANCE_QSR", "1000"),
    cooldownHours: intSetting(env.FAUCET_COOLDOWN_HOURS, 24, "FAUCET_COOLDOWN_HOURS", 1),
    ipLimit: intSetting(env.FAUCET_IP_LIMIT, 5, "FAUCET_IP_LIMIT", 1),
    ipWindowHours: intSetting(env.FAUCET_IP_WINDOW_HOURS, 24, "FAUCET_IP_WINDOW_HOURS", 1)
  };
  if (config.dripZnn === 0n && config.dripQsr === 0n) {
    throw new Error("FAUCET_DRIP_ZNN and FAUCET_DRIP_QSR cannot both be 0");
  }
  return config;
}

const claimRecordSchema = z.object({
  id: z.string(),
  address: z.string(),
  /** Rate-limit key of the claimant's address; see rateLimitKey. */
  ip: z.string(),
  /** Genesis hash of the chain the claim was paid on. */
  chain: z.string(),
  /**
   * "pending" until the claim is settled. "unconfirmed" means a transfer may have gone out, so the
   * claim still counts. A claim that certainly sent nothing is removed instead.
   */
  status: z.enum(["pending", "sent", "partial", "unconfirmed"]),
  createdAt: z.number(),
  /** Base units known to be sent. */
  znnAmount: z.string(),
  qsrAmount: z.string(),
  znnTxHash: z.string().optional(),
  qsrTxHash: z.string().optional()
});

export type FaucetClaimRecord = z.infer<typeof claimRecordSchema>;

/**
 * Claim history held in memory and mirrored to a JSON file. Only claims that still fall inside the
 * cooldown or the IP window matter, so each save drops older ones and the file stays small.
 */
export class FaucetClaimStore {
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    public claims: FaucetClaimRecord[] = [],
    private readonly file?: string
  ) {}

  /**
   * Reads the claim file. The whole site starts through here, so a damaged file is set aside and
   * whatever can still be read from it is kept, rather than refusing to start.
   */
  static async load(file: string): Promise<FaucetClaimStore> {
    let content: string;
    try {
      content = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return new FaucetClaimStore([], file);
      throw error;
    }

    let entries: unknown;
    try {
      entries = JSON.parse(content);
    } catch {
      entries = undefined;
    }
    const parsed = Array.isArray(entries) ? entries.map((entry) => claimRecordSchema.safeParse(entry)) : [];
    const claims = parsed.flatMap((entry) => (entry.success ? [entry.data] : []));
    if (!Array.isArray(entries) || claims.length < entries.length) {
      const backup = file.replace(/(\.json)?$/, `.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
      await rename(file, backup);
      console.warn(`${file} was damaged; kept ${claims.length} readable claim(s). Original moved to ${backup}.`);
    }
    // The process that was paying these claims is gone, and it may have got as far as sending.
    for (const claim of claims) {
      if (claim.status === "pending") claim.status = "unconfirmed";
    }
    return new FaucetClaimStore(claims, file);
  }

  remove(id: string): void {
    this.claims = this.claims.filter((claim) => claim.id !== id);
  }

  /** Drops claims created before cutoffMs and writes the rest. Writes run one at a time, in call order. */
  save(cutoffMs: number): Promise<void> {
    this.claims = this.claims.filter((claim) => claim.createdAt >= cutoffMs);
    const file = this.file;
    if (!file) return Promise.resolve();
    const write = () => writeAtomic(file, `${JSON.stringify(this.claims, null, 2)}\n`);
    const next = this.writeQueue.then(write, write);
    this.writeQueue = next.catch(() => undefined);
    return next;
  }
}

export type FaucetErrorCode =
  | "INVALID_ADDRESS"
  | "ADDRESS_ON_COOLDOWN"
  | "CLAIM_IN_PROGRESS"
  | "IP_RATE_LIMITED"
  | "FAUCET_BUSY"
  | "FAUCET_LOW_BALANCE"
  | "NODE_UNAVAILABLE"
  | "SEND_FAILED";

/** A claim refusal whose message is safe to show to the person claiming. */
export class FaucetError extends Error {
  constructor(
    readonly code: FaucetErrorCode,
    readonly httpStatus: number,
    message: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "FaucetError";
  }
}

function busyError(): FaucetError {
  return new FaucetError("FAUCET_BUSY", 503, "The faucet is busy right now. Please try again in a minute.", BUSY_RETRY_SECONDS);
}

function nodeUnavailableError(): FaucetError {
  return new FaucetError("NODE_UNAVAILABLE", 503, "The faucet cannot reach the network right now. Please try again later.");
}

export function formatWait(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${Math.max(1, seconds)}s`;
}

function canonicalAddress(value: string): string | undefined {
  try {
    return Address.parse(value.trim()).toString();
  } catch {
    return undefined;
  }
}

export interface FaucetServiceOptions {
  config: FaucetConfig;
  gateway: FaucetGateway;
  store: FaucetClaimStore;
  now?: () => number;
  /** How long a claim may wait for its turn before it is refused. */
  maxQueueWaitMs?: number;
}

export class FaucetService {
  readonly address: string;
  private readonly keyPair: KeyPair;
  private readonly config: FaucetConfig;
  private readonly gateway: FaucetGateway;
  private readonly store: FaucetClaimStore;
  private readonly now: () => number;
  private readonly maxQueueWaitMs: number;
  private publishQueue: Promise<unknown> = Promise.resolve();
  private receiving = false;
  private statusCache?: { expiresAt: number; value: Promise<FaucetStatus> };
  private genesisCache?: { expiresAt: number; value: Promise<string> };

  constructor(options: FaucetServiceOptions) {
    this.config = options.config;
    this.gateway = options.gateway;
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.maxQueueWaitMs = options.maxQueueWaitMs ?? MAX_QUEUE_WAIT_MS;
    this.keyPair = KeyStore.fromMnemonic(this.config.mnemonic).getKeyPair(this.config.addressIndex);
    this.address = this.keyPair.getAddress().toString();
  }

  status(): Promise<FaucetStatus> {
    const now = this.now();
    if (!this.statusCache || this.statusCache.expiresAt <= now) {
      this.statusCache = { expiresAt: now + STATUS_CACHE_MS, value: this.readStatus() };
    }
    return this.statusCache.value;
  }

  async claim(rawAddress: string, clientAddress: string): Promise<FaucetClaimResult> {
    const address = canonicalAddress(rawAddress);
    if (!address) throw new FaucetError("INVALID_ADDRESS", 400, "That is not a valid Zenon address.");
    const chain = await this.genesisHash();
    const now = this.now();
    // Checking the limits and recording the claim happen with no await in between, so concurrent
    // requests for one address or IP cannot all pass the checks before any of them is recorded.
    const record = this.reserve(address, rateLimitKey(clientAddress), chain, now);
    try {
      // Recorded before any send, so a crash mid-send still leaves the address on cooldown.
      await this.store.save(this.retentionCutoff(now));
      const result = await this.enqueueClaim(() => this.payOut(record));
      await this.store.save(this.retentionCutoff(this.now())).catch((error: unknown) => {
        console.error(`Could not save faucet claim ${record.id}: ${errorMessage(error)}`);
      });
      return result;
    } catch (error) {
      // Nothing was sent, so the claim must not count against the address or IP.
      this.store.remove(record.id);
      await this.store.save(this.retentionCutoff(this.now())).catch(() => undefined);
      throw error;
    } finally {
      this.statusCache = undefined;
    }
  }

  /** Receives transfers sent to the faucet now and every few minutes, so top-ups become spendable. */
  startReceiving(): void {
    void this.receiveIncoming();
    setInterval(() => void this.receiveIncoming(), RECEIVE_INTERVAL_MS).unref();
  }

  /** Receives the largest waiting ZNN and QSR transfers. Gives way to claims; the next sweep takes the rest. */
  async receiveIncoming(): Promise<void> {
    if (this.receiving) return;
    this.receiving = true;
    try {
      const incoming = (await this.gateway.getIncoming(this.address))
        .filter(({ tokenStandard, amount }) => amount >= MIN_RECEIVE_AMOUNT && [ZNN_ZTS, QSR_ZTS].includes(tokenStandard))
        .sort((a, b) => (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1))
        .slice(0, MAX_RECEIVES_PER_SWEEP);
      for (const transfer of incoming) {
        if (this.pendingClaims().length > 0) return;
        await this.enqueue(() => this.gateway.receive(this.keyPair, transfer.hash)).catch((error: unknown) => {
          console.warn(`Faucet could not receive ${transfer.hash}: ${errorMessage(error)}`);
        });
        this.statusCache = undefined;
      }
    } catch (error) {
      console.warn(`Faucet could not look up incoming transfers: ${errorMessage(error)}`);
    } finally {
      this.receiving = false;
    }
  }

  private pendingClaims(): FaucetClaimRecord[] {
    return this.store.claims.filter((claim) => claim.status === "pending");
  }

  private async genesisHash(): Promise<string> {
    const now = this.now();
    if (!this.genesisCache || this.genesisCache.expiresAt <= now) {
      this.genesisCache = { expiresAt: now + GENESIS_CACHE_MS, value: this.gateway.getGenesisHash() };
    }
    const cached = this.genesisCache;
    try {
      return await cached.value;
    } catch (error) {
      if (this.genesisCache === cached) this.genesisCache = undefined;
      console.warn(`Faucet genesis lookup failed: ${errorMessage(error)}`);
      throw nodeUnavailableError();
    }
  }

  private reserve(address: string, ip: string, chain: string, now: number): FaucetClaimRecord {
    const { cooldownHours, ipLimit, ipWindowHours } = this.config;
    // Balances do not survive a relaunch of the testnet, so claims on an earlier chain do not count.
    const claims = this.store.claims.filter((claim) => claim.chain === chain);

    const fromAddress = claims.filter((claim) => claim.address === address);
    if (fromAddress.some((claim) => claim.status === "pending")) {
      throw new FaucetError(
        "CLAIM_IN_PROGRESS",
        409,
        "A claim for this address is still being sent. Check its balance in a minute.",
        CLAIM_IN_PROGRESS_RETRY_SECONDS
      );
    }
    const cooldownMs = cooldownHours * HOUR_MS;
    const lastClaimAt = Math.max(-Infinity, ...fromAddress.map((claim) => claim.createdAt));
    if (now - lastClaimAt < cooldownMs) {
      const retryAfterSeconds = Math.ceil((lastClaimAt + cooldownMs - now) / 1000);
      throw new FaucetError(
        "ADDRESS_ON_COOLDOWN",
        429,
        `This address already claimed. Try again in ${formatWait(retryAfterSeconds)}.`,
        retryAfterSeconds
      );
    }

    const windowMs = ipWindowHours * HOUR_MS;
    const fromIp = claims.filter((claim) => claim.ip === ip && claim.createdAt > now - windowMs);
    if (fromIp.length >= ipLimit) {
      const oldest = Math.min(...fromIp.map((claim) => claim.createdAt));
      const retryAfterSeconds = Math.ceil((oldest + windowMs - now) / 1000);
      throw new FaucetError(
        "IP_RATE_LIMITED",
        429,
        `Too many claims from your network. Try again in ${formatWait(retryAfterSeconds)}.`,
        retryAfterSeconds
      );
    }

    if (this.pendingClaims().length >= MAX_PENDING_CLAIMS) throw busyError();

    const record: FaucetClaimRecord = {
      id: randomUUID(),
      address,
      ip,
      chain,
      status: "pending",
      createdAt: now,
      znnAmount: "0",
      qsrAmount: "0"
    };
    this.store.claims.push(record);
    return record;
  }

  /** Pays a claim. Throws only when nothing was sent. */
  private async payOut(record: FaucetClaimRecord): Promise<FaucetClaimResult> {
    const { dripZnn, dripQsr } = this.config;
    let balances: FaucetBalances;
    try {
      balances = await this.gateway.getBalances(this.address);
    } catch (error) {
      console.warn(`Faucet balance lookup failed: ${errorMessage(error)}`);
      throw nodeUnavailableError();
    }

    // Each asset is checked on its own so a shortage of one does not block a drip of the other.
    const { znnOk, qsrOk } = this.canDrip(balances);
    if (!znnOk && !qsrOk) {
      throw new FaucetError("FAUCET_LOW_BALANCE", 503, "The faucet is low on funds. Please try again later.");
    }

    const znn = znnOk ? await this.trySend(record.address, ZNN_ZTS, dripZnn, "ZNN") : undefined;
    // When the node stops answering, the next transfer would only end up in the same doubtful state.
    const nodeLost = znn?.confirmed === false;
    const qsr = qsrOk && !nodeLost ? await this.trySend(record.address, QSR_ZTS, dripQsr, "QSR") : undefined;
    if (!znn && !qsr) {
      throw new FaucetError("SEND_FAILED", 502, "The faucet could not send the transaction. Please try again.");
    }

    const unconfirmed = znn?.confirmed === false || qsr?.confirmed === false;
    const complete = (dripZnn === 0n || znn) && (dripQsr === 0n || qsr);
    const status = unconfirmed ? "unconfirmed" : complete ? "sent" : "partial";
    record.status = status;
    record.znnAmount = znn?.confirmed ? dripZnn.toString() : "0";
    record.qsrAmount = qsr?.confirmed ? dripQsr.toString() : "0";
    record.znnTxHash = znn?.hash;
    record.qsrTxHash = qsr?.hash;
    return {
      status,
      address: record.address,
      amounts: { znn: record.znnAmount, qsr: record.qsrAmount },
      txHashes: { znn: znn?.hash, qsr: qsr?.hash }
    };
  }

  private async trySend(toAddress: string, tokenStandard: string, amount: bigint, label: string): Promise<PublishedBlock | undefined> {
    try {
      const block = await this.gateway.send(this.keyPair, toAddress, tokenStandard, amount);
      if (!block.confirmed) console.error(`Faucet ${label} send to ${toAddress} is unconfirmed: ${block.hash}`);
      return block;
    } catch (error) {
      console.error(`Faucet ${label} send to ${toAddress} failed: ${errorMessage(error)}`);
      return undefined;
    }
  }

  private canDrip(balances: FaucetBalances): { znnOk: boolean; qsrOk: boolean } {
    const { dripZnn, dripQsr, minBalanceZnn, minBalanceQsr } = this.config;
    return {
      znnOk: dripZnn > 0n && balances.znn - dripZnn >= minBalanceZnn,
      qsrOk: dripQsr > 0n && balances.qsr - dripQsr >= minBalanceQsr
    };
  }

  private async readStatus(): Promise<FaucetStatus> {
    const balances = await this.gateway.getBalances(this.address).catch(() => undefined);
    const drip = this.canDrip(balances ?? { znn: 0n, qsr: 0n });
    return {
      enabled: true,
      address: this.address,
      online: Boolean(balances),
      available: Boolean(balances) && (drip.znnOk || drip.qsrOk),
      balances: { znn: (balances?.znn ?? 0n).toString(), qsr: (balances?.qsr ?? 0n).toString() },
      drip: { znn: this.config.dripZnn.toString(), qsr: this.config.dripQsr.toString() },
      cooldownHours: this.config.cooldownHours
    };
  }

  /** Blocks from one account must not overlap: each builds on the previous account-chain height. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.publishQueue.then(task, task);
    this.publishQueue = next.catch(() => undefined);
    return next;
  }

  /** Queues a claim, and refuses it if its turn has not come in time. Once started it always finishes. */
  private enqueueClaim(task: () => Promise<FaucetClaimResult>): Promise<FaucetClaimResult> {
    return new Promise((resolve, reject) => {
      let refused = false;
      const timer = setTimeout(() => {
        refused = true;
        reject(busyError());
      }, this.maxQueueWaitMs);
      void this.enqueue(async () => {
        if (refused) return;
        clearTimeout(timer);
        await task().then(resolve, reject);
      });
    });
  }

  private retentionCutoff(now: number): number {
    return now - Math.max(this.config.cooldownHours, this.config.ipWindowHours) * HOUR_MS;
  }
}

/** Builds the faucet from the environment, or returns undefined when it is not configured. */
export async function createFaucetService(env: NodeJS.ProcessEnv, rpcUrl: string | undefined): Promise<FaucetService | undefined> {
  const config = loadFaucetConfig(env);
  if (!config) return undefined;
  if (!rpcUrl) {
    console.warn("FAUCET_MNEMONIC is set but CHAIN_RPC_URL is disabled; the faucet stays off.");
    return undefined;
  }
  const store = await FaucetClaimStore.load(path.join(DATA_DIR, "faucet-claims.json"));
  const service = new FaucetService({ config, gateway: new NodeFaucetGateway(rpcUrl), store });
  service.startReceiving();
  console.log(`Faucet enabled for ${service.address}`);
  return service;
}
