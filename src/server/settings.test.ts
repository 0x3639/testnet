import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyAdminSettings,
  createSettingsSchema,
  genesisSettingsKey,
  publishInputsKey,
  publishSnapshotKey,
  settingsSnapshot
} from "./settings.js";
import { loadRepoPolicy } from "./repo-policy.js";
import { PLASMA_MAX_MAX_BASE, PLASMA_MIN_MAX_BASE, PLASMA_PRESETS, PLASMA_PRESETS_BY_ID } from "../shared/plasma.js";
import type { AppState, ChainPlasmaVariables, NetworkSettings, PillarRecord } from "../shared/types.js";

const base: NetworkSettings = {
  chainIdentifier: 1,
  extraData: "x",
  expectedPillars: 4,
  minPillars: 3,
  genesisTimestampSec: 100,
  goZenonRepo: "https://github.com/zenon-network/go-zenon.git",
  goZenonRef: "master",
  deploymentRepo: "https://github.com/hypercore-one/deployment.git",
  deploymentRef: "main",
  wipeDataOnPublish: false,
  sporkAddress: "z1",
  seeders: [],
  bootstrapPeers: [],
  sporks: [],
  genesisFunds: [],
  sporkWallet: { address: "z1", keyFile: {}, passwordCipher: "c" }
};

describe("publish snapshot", () => {
  it("excludes the spork wallet", () => {
    assert.equal("sporkWallet" in settingsSnapshot(base), false);
    assert.equal(publishSnapshotKey(base), publishSnapshotKey({ ...base, sporkWallet: { address: "z2", keyFile: {}, passwordCipher: "d" } }));
  });

  it("changes when any published field changes", () => {
    const key = publishSnapshotKey(base);
    for (const change of [
      { wipeDataOnPublish: true },
      { releaseApplyAtSec: 5 },
      { genesisTimestampSec: 101 },
      { seeders: ["enode://x"] },
      { goZenonCommit: "a".repeat(40) },
      { sporks: [{ id: "0".repeat(64), name: "n", description: "", activated: true, enforcementHeight: 0 }] },
      { plasmaVariables: PLASMA_PRESETS_BY_ID["100tps-flat"].variables }
    ] as Partial<NetworkSettings>[]) {
      assert.notEqual(publishSnapshotKey({ ...base, ...change }), key, JSON.stringify(change));
    }
  });
});

describe("genesis settings key", () => {
  it("changes for every input baked into genesis.json", () => {
    const key = genesisSettingsKey(base);
    for (const change of [
      { chainIdentifier: 2 },
      { extraData: "y" },
      { sporkAddress: "z2" },
      { genesisTimestampSec: 101 },
      { sporks: [{ id: "0".repeat(64), name: "n", description: "", activated: true, enforcementHeight: 0 }] },
      { genesisFunds: [{ address: "z3", znn: 1, qsr: 0, fusedQsr: 0 }] },
      { plasmaVariables: PLASMA_PRESETS_BY_ID["100tps-flat"].variables }
    ] as Partial<NetworkSettings>[]) {
      assert.notEqual(genesisSettingsKey({ ...base, ...change }), key, JSON.stringify(change));
    }
  });

  it("distinguishes different plasmaVariables presets and reverts cleanly to default", () => {
    const defaultKey = genesisSettingsKey(base);
    const flatKey = genesisSettingsKey({ ...base, plasmaVariables: PLASMA_PRESETS_BY_ID["100tps-flat"].variables });
    const stressKey = genesisSettingsKey({ ...base, plasmaVariables: PLASMA_PRESETS_BY_ID["100tps-stress"].variables });
    const tps200Key = genesisSettingsKey({ ...base, plasmaVariables: PLASMA_PRESETS_BY_ID["200tps"].variables });
    assert.notEqual(flatKey, defaultKey);
    assert.notEqual(flatKey, stressKey);
    assert.notEqual(flatKey, tps200Key);
    assert.equal(genesisSettingsKey({ ...base, plasmaVariables: undefined }), defaultKey);
  });

  it("ignores settings that only reach config.json or the readiness checks", () => {
    const key = genesisSettingsKey(base);
    for (const change of [
      { seeders: ["enode://x"] },
      { bootstrapPeers: ["/ip4/1.2.3.4/tcp/1"] },
      { minPillars: 1 },
      { expectedPillars: 9 },
      { goZenonRef: "v1" },
      { wipeDataOnPublish: true }
    ] as Partial<NetworkSettings>[]) {
      assert.equal(genesisSettingsKey({ ...base, ...change }), key, JSON.stringify(change));
    }
  });
});

describe("publish inputs key", () => {
  const wallet = (address: string) => ({ address, keyFile: {}, passwordCipher: "c" });
  const pillar: PillarRecord = {
    id: "p1",
    userId: "u1",
    pillarName: "one",
    pillarWallet: wallet("z1a"),
    rewardWallet: wallet("z1b"),
    producerWallet: wallet("z1c"),
    producerIndex: 0,
    createdAt: "2026-01-01T00:00:00.000Z"
  };
  const state = { settings: base, pillars: [pillar], finalizedGenesis: undefined };

  it("changes when a pillar is registered or the genesis is finalized", () => {
    const key = publishInputsKey(state);
    assert.notEqual(publishInputsKey({ ...state, pillars: [] }), key);
    assert.notEqual(publishInputsKey({ ...state, pillars: [pillar, { ...pillar, id: "p2", pillarName: "two" }] }), key);
    assert.notEqual(publishInputsKey({ ...state, finalizedGenesis: { finalizedAt: "t", genesis: { x: 1 } } }), key);
    assert.notEqual(publishInputsKey({ ...state, settings: { ...base, wipeDataOnPublish: true } }), key);
  });

  it("ignores node telemetry and download timestamps", () => {
    const key = publishInputsKey(state);
    const busy: PillarRecord = {
      ...pillar,
      packageDownloadedAt: "later",
      nodeStatus: { latest: { receivedAt: "now" }, history: [] }
    };
    assert.equal(publishInputsKey({ ...state, pillars: [busy] }), key);
  });
});

describe("settingsSchema plasmaVariables validation", () => {
  const repoPolicy = loadRepoPolicy({}, [base.goZenonRepo, base.deploymentRepo]);
  const settingsSchema = createSettingsSchema(repoPolicy);

  const validPayload = {
    chainIdentifier: base.chainIdentifier,
    extraData: base.extraData,
    expectedPillars: base.expectedPillars,
    minPillars: base.minPillars,
    genesisTimestampSec: base.genesisTimestampSec,
    goZenonRepo: base.goZenonRepo,
    goZenonRef: base.goZenonRef,
    deploymentRepo: base.deploymentRepo,
    deploymentRef: base.deploymentRef,
    wipeDataOnPublish: false,
    seeders: [],
    bootstrapPeers: [],
    sporks: [],
    genesisFunds: []
  };

  it("accepts undefined, null, every preset, and exact protocol boundaries", () => {
    assert.equal(settingsSchema.safeParse(validPayload).success, true);
    assert.equal(settingsSchema.safeParse({ ...validPayload, plasmaVariables: null }).success, true);
    for (const preset of PLASMA_PRESETS) {
      assert.equal(
        settingsSchema.safeParse({ ...validPayload, plasmaVariables: preset.variables }).success,
        true,
        `preset ${preset.id}`
      );
    }
    assert.equal(
      settingsSchema.safeParse({
        ...validPayload,
        plasmaVariables: {
          maxBasePlasmaInMomentum: PLASMA_MIN_MAX_BASE,
          fusedPlasmaTarget: PLASMA_MIN_MAX_BASE - 1,
          powPlasmaTarget: 1,
          maxPriceChangePercent: 1,
          priceChangeDenominator: 1
        }
      }).success,
      true
    );
    assert.equal(
      settingsSchema.safeParse({
        ...validPayload,
        plasmaVariables: {
          maxBasePlasmaInMomentum: PLASMA_MAX_MAX_BASE,
          fusedPlasmaTarget: PLASMA_MAX_MAX_BASE - 1,
          powPlasmaTarget: 1,
          maxPriceChangePercent: 100,
          priceChangeDenominator: 100
        }
      }).success,
      true
    );
  });

  it("rejects out-of-bounds values and fused + pow > maxBase", () => {
    const valid = PLASMA_PRESETS_BY_ID["100tps-flat"].variables!;
    const invalidCases: Array<[string, ChainPlasmaVariables]> = [
      ["maxBase < 210_000", { ...valid, maxBasePlasmaInMomentum: 209_999 }],
      ["maxBase > 2_100_000_000", { ...valid, maxBasePlasmaInMomentum: 2_100_000_001 }],
      ["non-integer maxBase", { ...valid, maxBasePlasmaInMomentum: 25_200_000.25 }],
      ["fused < 1", { ...valid, fusedPlasmaTarget: 0 }],
      ["fused > maxBase", { ...valid, fusedPlasmaTarget: valid.maxBasePlasmaInMomentum + 1 }],
      ["pow < 1", { ...valid, powPlasmaTarget: 0 }],
      ["fused + pow > maxBase", { ...valid, fusedPlasmaTarget: 24_200_000, powPlasmaTarget: 1_000_001 }],
      ["fused == maxBase with pow == 1", { ...valid, fusedPlasmaTarget: valid.maxBasePlasmaInMomentum, powPlasmaTarget: 1 }],
      ["maxPriceChangePercent < 1", { ...valid, maxPriceChangePercent: 0 }],
      ["maxPriceChangePercent > 100", { ...valid, maxPriceChangePercent: 101 }],
      ["priceChangeDenominator < 1", { ...valid, priceChangeDenominator: 0 }],
      ["priceChangeDenominator > 100", { ...valid, priceChangeDenominator: 101 }]
    ];

    for (const [label, plasmaVariables] of invalidCases) {
      const parsed = settingsSchema.safeParse({ ...validPayload, plasmaVariables });
      assert.equal(parsed.success, false, `expected failure for ${label}`);
    }
  });

  it("normalizes null to undefined and invalidates finalizedGenesis when plasmaVariables changes", () => {
    const finalized = { finalizedAt: "2026-09-18T10:00:00.000Z", genesis: { ChainIdentifier: 1 } };
    const state: Pick<AppState, "settings" | "finalizedGenesis"> = {
      settings: { ...base },
      finalizedGenesis: finalized
    };

    // Setting a non-default preset invalidates finalizedGenesis.
    const to200 = settingsSchema.parse({ ...validPayload, plasmaVariables: PLASMA_PRESETS_BY_ID["200tps"].variables });
    applyAdminSettings(state, to200, []);
    assert.deepEqual(state.settings.plasmaVariables, PLASMA_PRESETS_BY_ID["200tps"].variables);
    assert.equal(state.finalizedGenesis, undefined);

    // Re-finalize, then change a non-genesis field while keeping plasmaVariables unchanged -> keeps finalizedGenesis.
    state.finalizedGenesis = finalized;
    const samePlasmaNewSeeder = settingsSchema.parse({
      ...validPayload,
      seeders: ["enode://abc@1.2.3.4:35995"],
      plasmaVariables: PLASMA_PRESETS_BY_ID["200tps"].variables
    });
    applyAdminSettings(state, samePlasmaNewSeeder, []);
    assert.deepEqual(state.finalizedGenesis, finalized);

    // Switching back to Default 20 TPS (null) clears plasmaVariables to undefined and invalidates finalizedGenesis.
    const backToDefault = settingsSchema.parse({ ...validPayload, plasmaVariables: null });
    applyAdminSettings(state, backToDefault, []);
    assert.equal(state.settings.plasmaVariables, undefined);
    assert.equal(state.finalizedGenesis, undefined);
  });
});
