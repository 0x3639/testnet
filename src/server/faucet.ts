import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { AccountBlockTemplate, Address, KeyStore, TokenStandard, Zenon, type KeyPair } from "znn-typescript-sdk";
import { QSR_ZTS, ZNN_ZTS } from "./constants.js";
import { DATA_DIR, writeAtomic } from "./storage.js";
import type { FaucetClaimResult, FaucetClaimStatus, FaucetStatus } from "../shared/types.js";

const HOUR_MS = 3_600_000;
const COIN = 100_000_000n;
// The landing page polls the status; this keeps a busy page from turning into an RPC flood.
const STATUS_CACHE_MS = 15_000;
const NODE_READ_TIMEOUT_MS = 20_000;
// A send includes proof-of-work when the faucet account has run out of fused plasma.
const NODE_SEND_TIMEOUT_MS = 120_000;

export interface FaucetConfig {
  mnemonic: string;
  addressIndex: number;
  /** Amounts in base units. */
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
  return {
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
}

export interface FaucetBalances {
  znn: bigint;
  qsr: bigint;
}

/** The node operations the faucet needs. */
export interface FaucetGateway {
  getBalances(address: string): Promise<FaucetBalances>;
  /** Publishes a send block and returns its hash. */
  send(keyPair: KeyPair, toAddress: string, tokenStandard: string, amount: bigint): Promise<string>;
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Reaches a Zenon node over JSON-RPC through the SDK. */
export class NodeFaucetGateway implements FaucetGateway {
  private readonly zenon = Zenon.getInstance();
  private ready?: Promise<void>;

  constructor(private readonly rpcUrl: string) {}

  private connect(): Promise<void> {
    this.ready ??= this.zenon.initialize(this.rpcUrl).catch((error: unknown) => {
      this.ready = undefined;
      throw error;
    });
    return this.ready;
  }

  async getBalances(address: string): Promise<FaucetBalances> {
    await this.connect();
    const info = await withTimeout(
      this.zenon.ledger.getAccountInfoByAddress(Address.parse(address)),
      NODE_READ_TIMEOUT_MS,
      "Balance lookup"
    );
    const balances = info?.balanceInfoMap ?? {};
    return { znn: balances[ZNN_ZTS]?.balance ?? 0n, qsr: balances[QSR_ZTS]?.balance ?? 0n };
  }

  async send(keyPair: KeyPair, toAddress: string, tokenStandard: string, amount: bigint): Promise<string> {
    await this.connect();
    // Blocks are signed for one chain identifier. Reading it from the node keeps the faucet working
    // when the testnet is relaunched under a new identifier. The SDK holds it globally, which is safe
    // because FaucetService runs one send at a time.
    const frontier = await withTimeout(this.zenon.ledger.getFrontierMomentum(), NODE_READ_TIMEOUT_MS, "Frontier lookup");
    Zenon.setChainID(frontier.chainIdentifier);
    const template = AccountBlockTemplate.send(Address.parse(toAddress), TokenStandard.parse(tokenStandard), amount);
    const block = await withTimeout(this.zenon.send(template, keyPair), NODE_SEND_TIMEOUT_MS, "Send");
    return block.hash.toString();
  }
}

export interface FaucetClaimRecord {
  id: string;
  address: string;
  ip: string;
  status: FaucetClaimStatus;
  createdAt: number;
  /** Base units actually sent; "0" until the send lands. */
  znnAmount: string;
  qsrAmount: string;
  znnTxHash?: string;
  qsrTxHash?: string;
}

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

  static async load(file: string): Promise<FaucetClaimStore> {
    try {
      return new FaucetClaimStore(JSON.parse(await readFile(file, "utf8")) as FaucetClaimRecord[], file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return new FaucetClaimStore([], file);
      throw error;
    }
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
  | "IP_RATE_LIMITED"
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

function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") && ip.includes(".") ? ip.slice("::ffff:".length) : ip;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface FaucetServiceOptions {
  config: FaucetConfig;
  gateway: FaucetGateway;
  store: FaucetClaimStore;
  now?: () => number;
}

export class FaucetService {
  readonly address: string;
  private readonly keyPair: KeyPair;
  private readonly config: FaucetConfig;
  private readonly gateway: FaucetGateway;
  private readonly store: FaucetClaimStore;
  private readonly now: () => number;
  private sendQueue: Promise<unknown> = Promise.resolve();
  private statusCache?: { expiresAt: number; value: Promise<FaucetStatus> };

  constructor(options: FaucetServiceOptions) {
    this.config = options.config;
    this.gateway = options.gateway;
    this.store = options.store;
    this.now = options.now ?? Date.now;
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

  async claim(rawAddress: string, rawIp: string): Promise<FaucetClaimResult> {
    const address = canonicalAddress(rawAddress);
    if (!address) throw new FaucetError("INVALID_ADDRESS", 400, "That is not a valid Zenon address.");
    const now = this.now();
    // Checking the limits and recording the claim happen with no await in between, so concurrent
    // requests for one address or IP cannot all pass the checks before any of them is recorded.
    const record = this.reserve(address, normalizeIp(rawIp), now);
    try {
      // Recorded before any send, so a crash mid-send still leaves the address on cooldown.
      await this.store.save(this.retentionCutoff(now));
      const result = await this.enqueue(() => this.payOut(record));
      await this.store.save(this.retentionCutoff(this.now())).catch((error: unknown) => {
        console.error(`Could not save faucet claim ${record.id}: ${errorMessage(error)}`);
      });
      return result;
    } catch (error) {
      // Nothing was sent, so the claim must not count against the address or IP.
      if (record.status === "pending") record.status = "failed";
      await this.store.save(this.retentionCutoff(this.now())).catch(() => undefined);
      throw error;
    } finally {
      this.statusCache = undefined;
    }
  }

  private reserve(address: string, ip: string, now: number): FaucetClaimRecord {
    const { cooldownHours, ipLimit, ipWindowHours } = this.config;
    const active = this.store.claims.filter((claim) => claim.status !== "failed");

    const cooldownMs = cooldownHours * HOUR_MS;
    const lastClaimAt = Math.max(-Infinity, ...active.filter((claim) => claim.address === address).map((claim) => claim.createdAt));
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
    const fromIp = active.filter((claim) => claim.ip === ip && claim.createdAt > now - windowMs);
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

    const record: FaucetClaimRecord = {
      id: randomUUID(),
      address,
      ip,
      status: "pending",
      createdAt: now,
      znnAmount: "0",
      qsrAmount: "0"
    };
    this.store.claims.push(record);
    return record;
  }

  private async payOut(record: FaucetClaimRecord): Promise<FaucetClaimResult> {
    const { dripZnn, dripQsr } = this.config;
    let balances: FaucetBalances;
    try {
      balances = await this.gateway.getBalances(this.address);
    } catch (error) {
      console.warn(`Faucet balance lookup failed: ${errorMessage(error)}`);
      throw new FaucetError("NODE_UNAVAILABLE", 503, "The faucet cannot reach the network right now. Please try again later.");
    }

    // Each asset is checked on its own so a shortage of one does not block a drip of the other.
    const { znnOk, qsrOk } = this.canDrip(balances);
    if (!znnOk && !qsrOk) {
      throw new FaucetError("FAUCET_LOW_BALANCE", 503, "The faucet is low on funds. Please try again later.");
    }

    const znnTxHash = znnOk ? await this.trySend(record.address, ZNN_ZTS, dripZnn, "ZNN") : undefined;
    const qsrTxHash = qsrOk ? await this.trySend(record.address, QSR_ZTS, dripQsr, "QSR") : undefined;
    if (!znnTxHash && !qsrTxHash) {
      throw new FaucetError("SEND_FAILED", 502, "The faucet could not send the transaction. Please try again.");
    }

    record.status = znnTxHash && qsrTxHash ? "sent" : "partial";
    record.znnAmount = znnTxHash ? dripZnn.toString() : "0";
    record.qsrAmount = qsrTxHash ? dripQsr.toString() : "0";
    record.znnTxHash = znnTxHash;
    record.qsrTxHash = qsrTxHash;
    return {
      status: record.status,
      address: record.address,
      amounts: { znn: record.znnAmount, qsr: record.qsrAmount },
      txHashes: { znn: znnTxHash, qsr: qsrTxHash }
    };
  }

  private async trySend(toAddress: string, tokenStandard: string, amount: bigint, label: string): Promise<string | undefined> {
    try {
      return await this.gateway.send(this.keyPair, toAddress, tokenStandard, amount);
    } catch (error) {
      console.error(`Faucet ${label} send to ${toAddress} failed: ${errorMessage(error)}`);
      return undefined;
    }
  }

  private canDrip(balances: FaucetBalances): { znnOk: boolean; qsrOk: boolean } {
    const { dripZnn, dripQsr, minBalanceZnn, minBalanceQsr } = this.config;
    return {
      znnOk: balances.znn - dripZnn >= minBalanceZnn,
      qsrOk: balances.qsr - dripQsr >= minBalanceQsr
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

  /** Sends from one account must not overlap: each block builds on the previous account-chain height. */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.sendQueue.then(task, task);
    this.sendQueue = next.catch(() => undefined);
    return next;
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
  console.log(`Faucet enabled for ${service.address}`);
  return service;
}
