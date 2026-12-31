import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import type { FaucetClaimRecord } from "./faucet.js";

// storage.ts reads DATA_DIR when it is first imported.
const dataDir = await mkdtemp(path.join(tmpdir(), "faucet-store-"));
process.env.DATA_DIR = dataDir;
const { FaucetClaimStore } = await import("./faucet.js");
const file = path.join(dataDir, "faucet-claims.json");

const record = (id: string, status: FaucetClaimRecord["status"] = "sent"): FaucetClaimRecord => ({
  id,
  address: "z1qq9n7fpaqd8lpcljandzmx4xtku9w4ftwyg0mq",
  ip: "203.0.113.7",
  chain: "genesis-1",
  status,
  createdAt: 1_000,
  znnAmount: "1000000000",
  qsrAmount: "0",
  znnTxHash: "hash-1"
});

const backups = async () => (await readdir(dataDir)).filter((name) => name.includes(".corrupt-"));

describe("FaucetClaimStore", () => {
  after(() => rm(dataDir, { recursive: true, force: true }));
  beforeEach(async () => {
    for (const name of await readdir(dataDir)) await rm(path.join(dataDir, name));
  });

  it("starts empty without a file and reads back what it saved", async () => {
    const store = await FaucetClaimStore.load(file);
    assert.equal(store.claims.length, 0);
    store.claims.push(record("kept"), { ...record("expired"), createdAt: 10 });
    await store.save(500);
    assert.deepEqual((await FaucetClaimStore.load(file)).claims, [record("kept")]);
    assert.deepEqual(await backups(), []);
  });

  it("still counts a claim that was being paid when the server stopped", async () => {
    await writeFile(file, JSON.stringify([record("a", "pending")]));
    assert.equal((await FaucetClaimStore.load(file)).claims[0].status, "unconfirmed");
  });

  it("starts with an empty history when the file cannot be read, and keeps the original", async () => {
    for (const content of ['[{"id":"a","addr', "", "null", '{"claims":[]}']) {
      await writeFile(file, content);
      assert.deepEqual((await FaucetClaimStore.load(file)).claims, []);
      const [backup] = await backups();
      assert.equal(await readFile(path.join(dataDir, backup), "utf8"), content);
      await rm(path.join(dataDir, backup));
    }
  });

  it("keeps the readable claims of a partly damaged file", async () => {
    await writeFile(file, JSON.stringify([record("good"), { id: "bad" }, 7]));
    assert.deepEqual((await FaucetClaimStore.load(file)).claims, [record("good")]);
    assert.equal((await backups()).length, 1);
  });
});
