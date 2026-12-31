import { AccountBlockTemplate, Address, Hash, TokenStandard, Zenon, type KeyPair } from "znn-typescript-sdk";
import { QSR_ZTS, ZNN_ZTS } from "./constants.js";
import { generatePow } from "./faucet-pow.js";

export interface FaucetBalances {
  znn: bigint;
  qsr: bigint;
}

export interface PublishedBlock {
  hash: string;
  /** False when the block was handed to the node but the node never said whether it has it. */
  confirmed: boolean;
}

/** A transfer to the faucet that it has not received into its balance yet. */
export interface IncomingTransfer {
  hash: string;
  tokenStandard: string;
  amount: bigint;
}

/**
 * The node operations the faucet needs. Calls that publish must not overlap: each block builds on
 * the account's previous one.
 */
export interface FaucetGateway {
  getBalances(address: string): Promise<FaucetBalances>;
  /** Identifies the chain, so claims made before a relaunch can be told apart. */
  getGenesisHash(): Promise<string>;
  /** Publishes a transfer. Rejects only when the transfer is certain not to have gone out. */
  send(keyPair: KeyPair, toAddress: string, tokenStandard: string, amount: bigint): Promise<PublishedBlock>;
  getIncoming(address: string): Promise<IncomingTransfer[]>;
  /** Receives one incoming transfer. Rejects only when it is certain not to have been received. */
  receive(keyPair: KeyPair, transferHash: string): Promise<PublishedBlock>;
}

export interface NodeFaucetGatewayTimeouts {
  readMs: number;
  /** Must leave room for powMs. */
  prepareMs: number;
  powMs: number;
  publishMs: number;
  /** How long to keep looking for a block whose publish call gave no clear answer. */
  lookupMs: number;
  lookupIntervalMs: number;
}

const DEFAULT_TIMEOUTS: NodeFaucetGatewayTimeouts = {
  readMs: 20_000,
  prepareMs: 120_000,
  powMs: 90_000,
  publishMs: 20_000,
  lookupMs: 30_000,
  lookupIntervalMs: 2_000
};

const INCOMING_PAGE_SIZE = 50;
// Nodes look at no more than the first 500 unreceived blocks.
const INCOMING_MAX_PAGES = 10;

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * True when the node itself answered with a JSON-RPC error, which means it did not take the block.
 * Dropped connections, gateway errors and unreadable replies carry other codes and say nothing
 * about the block.
 */
function isNodeRejection(error: unknown): boolean {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === "number" && code >= -32768 && code <= -32000;
}

/** Reaches a Zenon node over JSON-RPC through the SDK. */
export class NodeFaucetGateway implements FaucetGateway {
  private readonly zenon = Zenon.getInstance();
  private readonly timeouts: NodeFaucetGatewayTimeouts;
  private ready?: Promise<void>;

  constructor(
    private readonly rpcUrl: string,
    timeouts: Partial<NodeFaucetGatewayTimeouts> = {}
  ) {
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...timeouts };
  }

  private connect(): Promise<void> {
    this.ready ??= this.zenon
      .initialize(this.rpcUrl)
      .then(() => Zenon.setPowProvider((hash, difficulty) => generatePow(hash, difficulty, this.timeouts.powMs)))
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    return this.ready;
  }

  private async read<T>(what: string, call: () => Promise<T>): Promise<T> {
    await this.connect();
    return withTimeout(call(), this.timeouts.readMs, what);
  }

  async getBalances(address: string): Promise<FaucetBalances> {
    const info = await this.read("Balance lookup", () => this.zenon.ledger.getAccountInfoByAddress(Address.parse(address)));
    const balances = info?.balanceInfoMap ?? {};
    return { znn: balances[ZNN_ZTS]?.balance ?? 0n, qsr: balances[QSR_ZTS]?.balance ?? 0n };
  }

  async getGenesisHash(): Promise<string> {
    const momentums = await this.read("Genesis lookup", () => this.zenon.ledger.getMomentumsByHeight(1, 1));
    const genesis = momentums.list[0];
    if (!genesis) throw new Error("The node returned no genesis momentum");
    return genesis.hash.toString();
  }

  send(keyPair: KeyPair, toAddress: string, tokenStandard: string, amount: bigint): Promise<PublishedBlock> {
    return this.publish(keyPair, () =>
      AccountBlockTemplate.send(Address.parse(toAddress), TokenStandard.parse(tokenStandard), amount)
    );
  }

  async getIncoming(address: string): Promise<IncomingTransfer[]> {
    const parsed = Address.parse(address);
    const incoming: IncomingTransfer[] = [];
    for (let page = 0; page < INCOMING_MAX_PAGES; page += 1) {
      const { list } = await this.read("Incoming transfer lookup", () =>
        this.zenon.ledger.getUnreceivedBlocksByAddress(parsed, page, INCOMING_PAGE_SIZE)
      );
      for (const block of list) {
        incoming.push({ hash: block.hash.toString(), tokenStandard: block.tokenStandard.toString(), amount: BigInt(block.amount.toString()) });
      }
      if (list.length < INCOMING_PAGE_SIZE) break;
    }
    return incoming;
  }

  receive(keyPair: KeyPair, transferHash: string): Promise<PublishedBlock> {
    return this.publish(keyPair, () => AccountBlockTemplate.receive(Hash.parse(transferHash)));
  }

  /**
   * Preparing (which includes any proof-of-work) and publishing are separate steps because only the
   * second one can move funds: giving up on the first is always safe, while giving up on the second
   * leaves a block that may still land.
   */
  private async publish(keyPair: KeyPair, buildTemplate: () => AccountBlockTemplate): Promise<PublishedBlock> {
    // Blocks are signed for one chain identifier. Reading it from the node keeps the faucet working
    // when the testnet is relaunched under a new identifier. The SDK holds it globally and copies it
    // into each new template.
    const frontier = await this.read("Frontier lookup", () => this.zenon.ledger.getFrontierMomentum());
    Zenon.setChainID(frontier.chainIdentifier);
    const block = await withTimeout(
      this.zenon.prepareBlock(buildTemplate(), keyPair),
      this.timeouts.prepareMs,
      "Preparing the block"
    );

    const hash = block.hash.toString();
    try {
      await withTimeout(this.zenon.ledger.publishRawTransaction(block), this.timeouts.publishMs, "Publishing the block");
      return { hash, confirmed: true };
    } catch (error) {
      if (isNodeRejection(error)) throw error;
      console.warn(`Faucet block ${hash} got no clear answer from the node (${errorMessage(error)}); looking for it.`);
      return { hash, confirmed: await this.waitForBlock(hash) };
    }
  }

  private async waitForBlock(hash: string): Promise<boolean> {
    const giveUpAt = Date.now() + this.timeouts.lookupMs;
    for (;;) {
      const block = await this.read("Block lookup", () => this.zenon.ledger.getAccountBlockByHash(Hash.parse(hash))).catch(
        () => undefined
      );
      if (block) return true;
      if (Date.now() + this.timeouts.lookupIntervalMs > giveUpAt) return false;
      await new Promise((resolve) => setTimeout(resolve, this.timeouts.lookupIntervalMs));
    }
  }
}
