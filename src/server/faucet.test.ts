import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { KeyStore, type KeyPair } from "znn-typescript-sdk";
import { QSR_ZTS, ZNN_ZTS } from "./constants.js";
import type { FaucetBalances, FaucetGateway, IncomingTransfer, PublishedBlock } from "./faucet-node.js";
import { FaucetClaimStore, FaucetError, FaucetService, formatWait, loadFaucetConfig, parseCoinAmount, type FaucetConfig } from "./faucet.js";

const HOUR_MS = 3_600_000;
const COIN = 100_000_000n;
const MNEMONIC = KeyStore.newRandom().mnemonic as string;

function newAddress(): string {
  return KeyStore.newRandom().getBaseAddress().toString();
}

class FakeGateway implements FaucetGateway {
  balances: FaucetBalances = { znn: 1_000n * COIN, qsr: 10_000n * COIN };
  balanceError?: Error;
  genesisHash = "genesis-1";
  genesisError?: Error;
  failTokens = new Set<string>();
  unconfirmedTokens = new Set<string>();
  sends: Array<{ to: string; token: string; amount: bigint }> = [];
  incoming: IncomingTransfer[] = [];
  received: string[] = [];
  publishMs = 5;
  inFlight = 0;
  maxInFlight = 0;

  async getBalances(): Promise<FaucetBalances> {
    if (this.balanceError) throw this.balanceError;
    return this.balances;
  }

  async getGenesisHash(): Promise<string> {
    if (this.genesisError) throw this.genesisError;
    return this.genesisHash;
  }

  async getIncoming(): Promise<IncomingTransfer[]> {
    return this.incoming;
  }

  async send(_keyPair: KeyPair, to: string, token: string, amount: bigint): Promise<PublishedBlock> {
    await this.publish();
    if (this.failTokens.has(token)) throw new Error("rejected by node");
    this.sends.push({ to, token, amount });
    return { hash: `hash-${this.sends.length}`, confirmed: !this.unconfirmedTokens.has(token) };
  }

  async receive(_keyPair: KeyPair, hash: string): Promise<PublishedBlock> {
    await this.publish();
    this.received.push(hash);
    return { hash: `receive-${hash}`, confirmed: true };
  }

  private async publish(): Promise<void> {
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((resolve) => setTimeout(resolve, this.publishMs));
    this.inFlight -= 1;
  }
}

function setup(overrides: Partial<FaucetConfig> = {}, options: { maxQueueWaitMs?: number } = {}) {
  const config: FaucetConfig = {
    mnemonic: MNEMONIC,
    addressIndex: 0,
    dripZnn: 10n * COIN,
    dripQsr: 100n * COIN,
    minBalanceZnn: 100n * COIN,
    minBalanceQsr: 1_000n * COIN,
    cooldownHours: 24,
    ipLimit: 5,
    ipWindowHours: 24,
    ...overrides
  };
  const clock = { now: 1_000_000_000_000 };
  const gateway = new FakeGateway();
  const store = new FaucetClaimStore();
  const faucet = new FaucetService({ config, gateway, store, now: () => clock.now, ...options });
  return { faucet, gateway, store, clock };
}

async function rejectsWith(promise: Promise<unknown>, code: string, httpStatus: number): Promise<FaucetError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof FaucetError, `expected FaucetError, got ${String(error)}`);
    assert.equal(error.code, code);
    assert.equal(error.httpStatus, httpStatus);
    return error;
  }
  assert.fail(`expected ${code}`);
}

describe("faucet config", () => {
  it("parses coin amounts into base units", () => {
    assert.equal(parseCoinAmount("10", "X"), 10n * COIN);
    assert.equal(parseCoinAmount("0.5", "X"), 50_000_000n);
    assert.equal(parseCoinAmount("1.00000001", "X"), COIN + 1n);
    for (const bad of ["", "-1", "1.123456789", "abc", "1e3"]) {
      assert.throws(() => parseCoinAmount(bad, "X"), /X must be/);
    }
  });

  it("is off without a mnemonic and fails fast on an invalid one", () => {
    assert.equal(loadFaucetConfig({}), undefined);
    assert.equal(loadFaucetConfig({ FAUCET_MNEMONIC: "  " }), undefined);
    assert.throws(() => loadFaucetConfig({ FAUCET_MNEMONIC: "not a real mnemonic" }), /not a valid BIP39 mnemonic/);
  });

  it("applies defaults and validates overrides", () => {
    const config = loadFaucetConfig({ FAUCET_MNEMONIC: MNEMONIC });
    assert.ok(config);
    assert.equal(config.dripZnn, 10n * COIN);
    assert.equal(config.dripQsr, 100n * COIN);
    assert.equal(config.minBalanceZnn, 100n * COIN);
    assert.equal(config.minBalanceQsr, 1_000n * COIN);
    assert.equal(config.cooldownHours, 24);
    assert.equal(config.ipLimit, 5);
    assert.equal(config.ipWindowHours, 24);
    assert.equal(loadFaucetConfig({ FAUCET_MNEMONIC: MNEMONIC, FAUCET_DRIP_QSR: "2.5" })?.dripQsr, 250_000_000n);
    assert.throws(() => loadFaucetConfig({ FAUCET_MNEMONIC: MNEMONIC, FAUCET_COOLDOWN_HOURS: "0" }), /FAUCET_COOLDOWN_HOURS/);
    assert.equal(loadFaucetConfig({ FAUCET_MNEMONIC: MNEMONIC, FAUCET_DRIP_QSR: "0" })?.dripQsr, 0n);
    assert.throws(
      () => loadFaucetConfig({ FAUCET_MNEMONIC: MNEMONIC, FAUCET_DRIP_ZNN: "0", FAUCET_DRIP_QSR: "0.0" }),
      /cannot both be 0/
    );
  });

  it("formats waits for people", () => {
    assert.equal(formatWait(30), "30s");
    assert.equal(formatWait(0), "1s");
    assert.equal(formatWait(5 * 60 + 10), "5m");
    assert.equal(formatWait(23 * 3600 + 59 * 60), "23h 59m");
  });
});

describe("FaucetService.claim", () => {
  it("sends both assets and reports the hashes", async () => {
    const { faucet, gateway, store } = setup();
    const address = newAddress();
    const result = await faucet.claim(address, "1.2.3.4");
    assert.equal(result.status, "sent");
    assert.deepEqual(result.amounts, { znn: (10n * COIN).toString(), qsr: (100n * COIN).toString() });
    assert.deepEqual(result.txHashes, { znn: "hash-1", qsr: "hash-2" });
    assert.deepEqual(
      gateway.sends.map((send) => send.token),
      [ZNN_ZTS, QSR_ZTS]
    );
    assert.equal(store.claims[0].status, "sent");
  });

  it("rejects an invalid address without recording anything", async () => {
    const { faucet, store } = setup();
    await rejectsWith(faucet.claim("z1notanaddress", "1.2.3.4"), "INVALID_ADDRESS", 400);
    assert.equal(store.claims.length, 0);
  });

  it("holds an address on cooldown, including its upper-case spelling", async () => {
    const { faucet, clock } = setup({ cooldownHours: 24 });
    const address = newAddress();
    await faucet.claim(address, "1.1.1.1");
    clock.now += HOUR_MS;
    const error = await rejectsWith(faucet.claim(address.toUpperCase(), "2.2.2.2"), "ADDRESS_ON_COOLDOWN", 429);
    assert.equal(error.retryAfterSeconds, 23 * 3600);
    assert.match(error.message, /Try again in 23h 0m/);
    clock.now += 23 * HOUR_MS;
    assert.equal((await faucet.claim(address, "2.2.2.2")).status, "sent");
  });

  it("limits claims per IP and reports when the oldest one leaves the window", async () => {
    const { faucet, clock } = setup({ ipLimit: 2, ipWindowHours: 10 });
    await faucet.claim(newAddress(), "::ffff:9.9.9.9");
    clock.now += HOUR_MS;
    await faucet.claim(newAddress(), "9.9.9.9");
    const error = await rejectsWith(faucet.claim(newAddress(), "9.9.9.9"), "IP_RATE_LIMITED", 429);
    assert.equal(error.retryAfterSeconds, 9 * 3600);
    assert.equal((await faucet.claim(newAddress(), "8.8.8.8")).status, "sent");
  });

  it("counts one IPv6 network as one claimant", async () => {
    const { faucet } = setup({ ipLimit: 1 });
    await faucet.claim(newAddress(), "2001:db8:1:2::1");
    await rejectsWith(faucet.claim(newAddress(), "2001:db8:1:2:ffff::9"), "IP_RATE_LIMITED", 429);
    assert.equal((await faucet.claim(newAddress(), "2001:db8:1:3::1")).status, "sent");
  });

  it("sends only the asset it can afford and reports a partial claim", async () => {
    const { faucet, gateway } = setup();
    gateway.balances = { znn: 1_000n * COIN, qsr: 1_050n * COIN };
    const result = await faucet.claim(newAddress(), "1.2.3.4");
    assert.equal(result.status, "partial");
    assert.deepEqual(result.amounts, { znn: (10n * COIN).toString(), qsr: "0" });
    assert.deepEqual(result.txHashes, { znn: "hash-1", qsr: undefined });
  });

  it("leaves out an asset whose drip is 0 and still calls the claim sent", async () => {
    const { faucet, gateway } = setup({ dripQsr: 0n });
    const result = await faucet.claim(newAddress(), "1.2.3.4");
    assert.equal(result.status, "sent");
    assert.deepEqual(gateway.sends.map((send) => send.token), [ZNN_ZTS]);

    gateway.balances = { znn: 0n, qsr: 10_000n * COIN };
    await rejectsWith(faucet.claim(newAddress(), "1.2.3.4"), "FAUCET_LOW_BALANCE", 503);
  });

  it("keeps the address on cooldown when a transfer may have gone out", async () => {
    const { faucet, gateway, store } = setup();
    const address = newAddress();
    gateway.unconfirmedTokens = new Set([ZNN_ZTS]);
    const result = await faucet.claim(address, "1.2.3.4");
    assert.equal(result.status, "unconfirmed");
    assert.deepEqual(result.amounts, { znn: "0", qsr: "0" });
    assert.deepEqual(result.txHashes, { znn: "hash-1", qsr: undefined });
    assert.equal(gateway.sends.length, 1, "does not go on to QSR while the node is not answering");
    assert.equal(store.claims[0].status, "unconfirmed");

    gateway.unconfirmedTokens.clear();
    await rejectsWith(faucet.claim(address, "1.2.3.4"), "ADDRESS_ON_COOLDOWN", 429);
  });

  it("reports the asset that did go through when the other is unconfirmed", async () => {
    const { faucet, gateway } = setup();
    gateway.unconfirmedTokens = new Set([QSR_ZTS]);
    const result = await faucet.claim(newAddress(), "1.2.3.4");
    assert.equal(result.status, "unconfirmed");
    assert.deepEqual(result.amounts, { znn: (10n * COIN).toString(), qsr: "0" });
    assert.deepEqual(result.txHashes, { znn: "hash-1", qsr: "hash-2" });
  });

  it("starts over when the testnet is relaunched", async () => {
    const { faucet, gateway, clock } = setup({ ipLimit: 1 });
    const address = newAddress();
    await faucet.claim(address, "1.2.3.4");
    gateway.genesisHash = "genesis-2";
    clock.now += 61_000;
    assert.equal((await faucet.claim(address, "1.2.3.4")).status, "sent");
    await rejectsWith(faucet.claim(address, "1.2.3.4"), "ADDRESS_ON_COOLDOWN", 429);
  });

  it("asks for the chain again after a failed lookup", async () => {
    const { faucet, gateway, store } = setup();
    gateway.genesisError = new Error("connection refused");
    await rejectsWith(faucet.claim(newAddress(), "1.2.3.4"), "NODE_UNAVAILABLE", 503);
    assert.equal(store.claims.length, 0);
    gateway.genesisError = undefined;
    assert.equal((await faucet.claim(newAddress(), "1.2.3.4")).status, "sent");
  });

  it("does not hold the address when nothing was sent", async () => {
    const { faucet, gateway, store } = setup();
    const address = newAddress();

    gateway.balances = { znn: 0n, qsr: 0n };
    await rejectsWith(faucet.claim(address, "1.2.3.4"), "FAUCET_LOW_BALANCE", 503);

    gateway.balances = { znn: 1_000n * COIN, qsr: 10_000n * COIN };
    gateway.balanceError = new Error("connection refused");
    await rejectsWith(faucet.claim(address, "1.2.3.4"), "NODE_UNAVAILABLE", 503);

    gateway.balanceError = undefined;
    gateway.failTokens = new Set([ZNN_ZTS, QSR_ZTS]);
    await rejectsWith(faucet.claim(address, "1.2.3.4"), "SEND_FAILED", 502);

    assert.equal(store.claims.length, 0);
    gateway.failTokens.clear();
    assert.equal((await faucet.claim(address, "1.2.3.4")).status, "sent");
  });

  it("lets only one of two concurrent claims for an address through", async () => {
    const { faucet } = setup();
    const address = newAddress();
    const results = await Promise.allSettled([faucet.claim(address, "1.1.1.1"), faucet.claim(address, "2.2.2.2")]);
    assert.deepEqual(
      results.map((result) => result.status),
      ["fulfilled", "rejected"]
    );
    assert.equal((results[1] as PromiseRejectedResult).reason.code, "CLAIM_IN_PROGRESS");
  });

  it("refuses new claims while too many are waiting", async () => {
    const { faucet, gateway } = setup({ ipLimit: 20 });
    const waiting = Array.from({ length: 10 }, () => faucet.claim(newAddress(), "1.2.3.4"));
    const error = await rejectsWith(faucet.claim(newAddress(), "1.2.3.4"), "FAUCET_BUSY", 503);
    assert.equal(error.retryAfterSeconds, 60);
    await Promise.all(waiting);
    assert.equal(gateway.sends.length, 20);
    assert.equal((await faucet.claim(newAddress(), "1.2.3.4")).status, "sent");
  });

  it("refuses a claim whose turn does not come in time, and never pays it later", async () => {
    const { faucet, gateway, store } = setup({}, { maxQueueWaitMs: 40 });
    gateway.publishMs = 60;
    const slow = faucet.claim(newAddress(), "1.2.3.4");
    const late = newAddress();
    await rejectsWith(faucet.claim(late, "1.2.3.4"), "FAUCET_BUSY", 503);
    assert.equal((await slow).status, "sent", "a claim that has started always finishes");
    assert.equal(store.claims.length, 1);

    gateway.publishMs = 5;
    assert.equal((await faucet.claim(late, "1.2.3.4")).status, "sent");
    assert.deepEqual(gateway.sends.filter((send) => send.to === late).length, 2);
  });

  it("never overlaps sends from the faucet account", async () => {
    const { faucet, gateway } = setup({ ipLimit: 10 });
    await Promise.all(Array.from({ length: 4 }, () => faucet.claim(newAddress(), "1.2.3.4")));
    assert.equal(gateway.sends.length, 8);
    assert.equal(gateway.maxInFlight, 1);
  });

  it("forgets claims once they leave both windows", async () => {
    const { faucet, store, clock } = setup({ cooldownHours: 2, ipWindowHours: 3 });
    await faucet.claim(newAddress(), "1.2.3.4");
    clock.now += 3 * HOUR_MS + 1;
    await faucet.claim(newAddress(), "1.2.3.4");
    assert.equal(store.claims.length, 1);
  });
});

describe("FaucetService.receiveIncoming", () => {
  const transfer = (hash: string, tokenStandard: string, coins: bigint): IncomingTransfer => ({
    hash,
    tokenStandard,
    amount: coins * COIN
  });

  it("receives the largest ZNN and QSR transfers and leaves dust and other tokens", async () => {
    const { faucet, gateway } = setup();
    gateway.incoming = [
      transfer("small", ZNN_ZTS, 1n),
      { ...transfer("dust", ZNN_ZTS, 0n), amount: COIN - 1n },
      transfer("other", "zts1hz3ys62vnc8tdajnwrz6pp", 1_000n),
      transfer("big", QSR_ZTS, 500n),
      ...["a", "b", "c", "d"].map((hash) => transfer(hash, ZNN_ZTS, 10n))
    ];
    await faucet.receiveIncoming();
    assert.deepEqual(gateway.received, ["big", "a", "b", "c", "d"]);
  });

  it("never overlaps a claim, and gives way to waiting claims", async () => {
    const { faucet, gateway } = setup();
    gateway.incoming = ["a", "b", "c"].map((hash) => transfer(hash, ZNN_ZTS, 10n));
    const sweep = faucet.receiveIncoming();
    await new Promise((resolve) => setTimeout(resolve, 1));
    await Promise.all([sweep, faucet.claim(newAddress(), "1.2.3.4")]);
    assert.deepEqual(gateway.received, ["a"]);
    assert.equal(gateway.sends.length, 2);
    assert.equal(gateway.maxInFlight, 1);
  });
});

describe("FaucetService.status", () => {
  it("reports balances, drip amounts, and whether a claim can be paid", async () => {
    const { faucet, gateway, clock } = setup();
    const status = await faucet.status();
    assert.ok(status.enabled);
    assert.equal(status.address, KeyStore.fromMnemonic(MNEMONIC).getKeyPair(0).getAddress().toString());
    assert.equal(status.online, true);
    assert.equal(status.available, true);
    assert.deepEqual(status.drip, { znn: (10n * COIN).toString(), qsr: (100n * COIN).toString() });

    gateway.balanceError = new Error("down");
    const cached = await faucet.status();
    assert.ok(cached.enabled);
    assert.equal(cached.online, true, "served from cache");
    clock.now += 16_000;
    const offline = await faucet.status();
    assert.ok(offline.enabled);
    assert.equal(offline.online, false);
    assert.equal(offline.available, false);
  });
});
