import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { KeyStore, type KeyPair } from "znn-typescript-sdk";
import { QSR_ZTS, ZNN_ZTS } from "./constants.js";
import {
  FaucetClaimStore,
  FaucetError,
  FaucetService,
  formatWait,
  loadFaucetConfig,
  parseCoinAmount,
  type FaucetBalances,
  type FaucetConfig,
  type FaucetGateway
} from "./faucet.js";

const HOUR_MS = 3_600_000;
const COIN = 100_000_000n;
const MNEMONIC = KeyStore.newRandom().mnemonic as string;

function newAddress(): string {
  return KeyStore.newRandom().getBaseAddress().toString();
}

class FakeGateway implements FaucetGateway {
  balances: FaucetBalances = { znn: 1_000n * COIN, qsr: 10_000n * COIN };
  balanceError?: Error;
  failTokens = new Set<string>();
  sends: Array<{ to: string; token: string; amount: bigint }> = [];
  inFlight = 0;
  maxInFlight = 0;

  async getBalances(): Promise<FaucetBalances> {
    if (this.balanceError) throw this.balanceError;
    return this.balances;
  }

  async send(_keyPair: KeyPair, to: string, token: string, amount: bigint): Promise<string> {
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    this.inFlight -= 1;
    if (this.failTokens.has(token)) throw new Error("rejected by node");
    this.sends.push({ to, token, amount });
    return `hash-${this.sends.length}`;
  }
}

function setup(overrides: Partial<FaucetConfig> = {}) {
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
  const faucet = new FaucetService({ config, gateway, store, now: () => clock.now });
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

  it("sends only the asset it can afford and reports a partial claim", async () => {
    const { faucet, gateway } = setup();
    gateway.balances = { znn: 1_000n * COIN, qsr: 1_050n * COIN };
    const result = await faucet.claim(newAddress(), "1.2.3.4");
    assert.equal(result.status, "partial");
    assert.deepEqual(result.amounts, { znn: (10n * COIN).toString(), qsr: "0" });
    assert.deepEqual(result.txHashes, { znn: "hash-1", qsr: undefined });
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

    assert.deepEqual(
      store.claims.map((claim) => claim.status),
      ["failed", "failed", "failed"]
    );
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
    assert.equal((results[1] as PromiseRejectedResult).reason.code, "ADDRESS_ON_COOLDOWN");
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
