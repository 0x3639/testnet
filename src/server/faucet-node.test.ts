import assert from "node:assert/strict";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { KeyStore } from "znn-typescript-sdk";
import { QSR_ZTS, ZNN_ZTS } from "./constants.js";
import { NodeFaucetGateway } from "./faucet-node.js";
import { generatePow } from "./faucet-pow.js";

const HASH = "31be176083f8df9f416786d2d5519d9b3df4f467839e9015568307b040fa54f9";
const COIN = 100_000_000n;
const keyPair = KeyStore.newRandom().getKeyPair(0);
const faucetAddress = keyPair.getAddress().toString();
const recipient = KeyStore.newRandom().getBaseAddress().toString();

interface RpcRequest {
  id: string;
  method: string;
  params: unknown[];
}
type Block = Record<string, unknown> & { hash: string };

const momentum = {
  version: 1,
  chainIdentifier: 73404,
  hash: HASH,
  previousHash: "0".repeat(64),
  height: 1,
  timestamp: 1_798_287_480,
  data: "",
  content: [],
  changesHash: HASH,
  publicKey: "",
  signature: "",
  producer: faucetAddress
};

/** A JSON-RPC node that keeps the blocks it accepts. Tests replace `onPublish` to misbehave. */
class FakeNode {
  accepted: Block[] = [];
  unreceived: Block[] = [];
  requiredDifficulty = 0;
  lookups = 0;
  onPublish: (request: RpcRequest, response: ServerResponse) => void = this.accept;
  private server?: Server;
  url = "";

  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => this.handle(JSON.parse(body) as RpcRequest, response));
    });
    await new Promise<void>((resolve) => this.server?.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): void {
    this.server?.closeAllConnections();
    this.server?.close();
  }

  accept(request: RpcRequest, response: ServerResponse): void {
    this.accepted.push(request.params[0] as Block);
    this.reply(request, response, { result: null });
  }

  reply(request: RpcRequest, response: ServerResponse, body: object): void {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...body }));
  }

  private handle(request: RpcRequest, response: ServerResponse): void {
    const result = (value: unknown) => this.reply(request, response, { result: value });
    switch (request.method) {
      case "ledger.getFrontierMomentum":
        return result(momentum);
      case "ledger.getMomentumsByHeight":
        return result({ count: 1, list: [momentum] });
      case "ledger.getFrontierAccountBlock":
        return result(this.accepted.at(-1) ?? null);
      case "ledger.getAccountInfoByAddress":
        return result({ address: request.params[0], accountHeight: 0, balanceInfoMap: {} });
      case "embedded.plasma.getRequiredPoWForAccountBlock":
        return result({ availablePlasma: 0, basePlasma: 21000, requiredDifficulty: this.requiredDifficulty });
      case "ledger.getUnreceivedBlocksByAddress": {
        const [, page, size] = request.params as [string, number, number];
        const list = this.unreceived.slice(page * size, (page + 1) * size);
        return result({ count: this.unreceived.length, list, more: false });
      }
      case "ledger.getAccountBlockByHash":
        this.lookups += 1;
        return result([...this.accepted, ...this.unreceived].find((block) => block.hash === request.params[0]) ?? null);
      case "ledger.publishRawTransaction":
        return this.onPublish(request, response);
      default:
        return this.reply(request, response, { error: { code: -32601, message: `no ${request.method}` } });
    }
  }
}

function incomingBlock(index: number): Block {
  return {
    version: 1,
    chainIdentifier: 73404,
    blockType: 2,
    hash: index.toString(16).padStart(64, "0"),
    previousHash: "0".repeat(64),
    height: 1,
    momentumAcknowledged: { hash: HASH, height: 1 },
    address: recipient,
    toAddress: faucetAddress,
    amount: (BigInt(index) * COIN).toString(),
    tokenStandard: index % 2 ? ZNN_ZTS : QSR_ZTS,
    fromBlockHash: "0".repeat(64),
    data: "",
    fusedPlasma: 21000,
    difficulty: 0,
    nonce: "0".repeat(16),
    publicKey: "",
    signature: "",
    descendantBlocks: [],
    basePlasma: 21000,
    usedPlasma: 21000,
    changesHash: HASH,
    token: null,
    confirmationDetail: null,
    pairedAccountBlock: null
  };
}

describe("NodeFaucetGateway", () => {
  let node: FakeNode;
  let gateway: NodeFaucetGateway;
  const warn = console.warn;

  before(() => {
    console.warn = () => undefined;
  });
  after(() => {
    console.warn = warn;
  });
  beforeEach(async () => {
    node = new FakeNode();
    await node.start();
    gateway = new NodeFaucetGateway(node.url, { publishMs: 200, lookupMs: 200, lookupIntervalMs: 20 });
  });
  afterEach(() => node.stop());

  const send = () => gateway.send(keyPair, recipient, ZNN_ZTS, 10n * COIN);

  it("publishes a transfer signed for the node's chain", async () => {
    const block = await send();
    assert.equal(block.confirmed, true);
    assert.equal(node.accepted.length, 1);
    assert.equal(node.accepted[0].hash, block.hash);
    assert.equal(node.accepted[0].chainIdentifier, 73404);
    assert.equal(node.accepted[0].toAddress, recipient);
    assert.equal(node.accepted[0].amount, (10n * COIN).toString());
    assert.equal(node.lookups, 0);
  });

  it("rejects when the node refuses the transfer", async () => {
    node.onPublish = (request, response) => node.reply(request, response, { error: { code: -32000, message: "insufficient balance" } });
    await assert.rejects(send(), /insufficient balance/);
    assert.equal(node.accepted.length, 0);
  });

  it("finds a transfer that landed although the answer was lost", async () => {
    node.onPublish = (request, response) => {
      node.accepted.push(request.params[0] as Block);
      response.destroy();
    };
    assert.deepEqual(await send(), { hash: node.accepted[0].hash, confirmed: true });

    node.onPublish = (request) => {
      // Lands only after the caller has stopped waiting for the answer.
      setTimeout(() => node.accepted.push(request.params[0] as Block), 260);
    };
    const late = await send();
    assert.deepEqual(late, { hash: node.accepted[1].hash, confirmed: true });
    assert.equal(node.accepted[1].height, 2);
  });

  it("reports a transfer nobody can vouch for as unconfirmed instead of failed", async () => {
    node.onPublish = (_request, response) => {
      response.statusCode = 502;
      response.end("<html>Bad gateway</html>");
    };
    const block = await send();
    assert.equal(block.confirmed, false);
    assert.match(block.hash, /^[0-9a-f]{64}$/);
    assert.ok(node.lookups > 1);
  });

  it("computes proof-of-work when the account has no plasma, and gives up without publishing", async () => {
    node.requiredDifficulty = 1000;
    await send();
    assert.equal(node.accepted[0].difficulty, 1000);
    assert.match(String(node.accepted[0].nonce), /^[0-9a-f]{16}$/);
    assert.notEqual(node.accepted[0].nonce, "0".repeat(16));

    node.requiredDifficulty = 2_000_000_000;
    gateway = new NodeFaucetGateway(node.url, { powMs: 300 });
    await assert.rejects(send(), /Proof-of-work timed out/);
    assert.equal(node.accepted.length, 1);
  });

  it("lists every incoming transfer and receives one", async () => {
    node.unreceived = Array.from({ length: 60 }, (_, index) => incomingBlock(index + 1));
    const incoming = await gateway.getIncoming(faucetAddress);
    assert.equal(incoming.length, 60);
    assert.deepEqual(incoming[59], { hash: node.unreceived[59].hash, tokenStandard: QSR_ZTS, amount: 60n * COIN });

    const block = await gateway.receive(keyPair, incoming[59].hash);
    assert.equal(block.confirmed, true);
    assert.equal(node.accepted[0].fromBlockHash, incoming[59].hash);
  });

  it("reads the genesis hash and treats an unused account as empty", async () => {
    assert.equal(await gateway.getGenesisHash(), HASH);
    assert.deepEqual(await gateway.getBalances(faucetAddress), { znn: 0n, qsr: 0n });
  });
});

describe("generatePow", () => {
  it("leaves the main thread free while it works", async () => {
    let done = false;
    let ticks = 0;
    let longestGap = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      longestGap = Math.max(longestGap, now - last);
      last = now;
      ticks += 1;
    }, 10);
    const work = generatePow(HASH, 2_000_000_000, 1_500).catch((error: Error) => {
      done = true;
      return error.message;
    });
    assert.match(await work, /timed out after 1.5s/);
    clearInterval(timer);
    assert.ok(done);
    assert.ok(ticks > 50, `only ${ticks} timer ticks ran`);
    assert.ok(longestGap < 500, `the main thread stalled for ${Math.round(longestGap)}ms`);
  });
});
