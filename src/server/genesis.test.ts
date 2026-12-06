import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildGenesis, buildNodeConfig, finalizeBlockers } from "./genesis.js";
import { defaultGenesisTimestampSec, normalizeState } from "./storage.js";
import {
  matchPlasmaPreset,
  PLASMA_MAX_MAX_BASE,
  PLASMA_MIN_MAX_BASE,
  PLASMA_PRESETS,
  PLASMA_PRESETS_BY_ID,
  plasmaVariablesForTargetTps
} from "../shared/plasma.js";
import type { AppState, ChainPlasmaVariables, NetworkSettings, PillarRecord } from "../shared/types.js";

const NOW = 1_000_000;

const settings: NetworkSettings = {
  chainIdentifier: 1,
  extraData: "x",
  expectedPillars: 3,
  minPillars: 2,
  genesisTimestampSec: NOW + 3600,
  goZenonRepo: "https://github.com/zenon-network/go-zenon.git",
  goZenonRef: "master",
  deploymentRepo: "https://github.com/hypercore-one/deployment.git",
  deploymentRef: "main",
  wipeDataOnPublish: false,
  sporkAddress: "z1spork",
  seeders: [],
  bootstrapPeers: [],
  sporks: [],
  genesisFunds: [],
  sporkWallet: { address: "z1spork", keyFile: {}, passwordCipher: "c" }
};

function pillar(id: string): PillarRecord {
  const wallet = (address: string) => ({ address, keyFile: {}, passwordCipher: "c" });
  return {
    id,
    userId: "u",
    pillarName: id,
    pillarWallet: wallet(`${id}a`),
    rewardWallet: wallet(`${id}b`),
    producerWallet: wallet(`${id}c`),
    producerIndex: 0,
    createdAt: "2026-01-01T00:00:00.000Z"
  };
}

describe("finalizeBlockers", () => {
  it("allows finalizing with enough pillars, a future genesis and a spork address", () => {
    assert.deepEqual(finalizeBlockers({ settings, pillars: [pillar("p1"), pillar("p2")] }, NOW), []);
  });

  it("refuses fewer pillars than the minimum", () => {
    const blockers = finalizeBlockers({ settings, pillars: [pillar("p1")] }, NOW);
    assert.equal(blockers.length, 1);
    assert.match(blockers[0], /at least 2 pillars .*\(1 registered\)/);
  });

  it("refuses a genesis time that has passed", () => {
    const blockers = finalizeBlockers({ settings: { ...settings, genesisTimestampSec: NOW }, pillars: [pillar("p1"), pillar("p2")] }, NOW);
    assert.equal(blockers.length, 1);
    assert.match(blockers[0], /in the past/);
  });

  it("refuses duplicate spork IDs", () => {
    const spork = { id: "ab".repeat(32), name: "a", description: "", activated: true, enforcementHeight: 0 };
    const sporks = [spork, { ...spork, name: "b", id: spork.id.toUpperCase() }];
    const blockers = finalizeBlockers({ settings: { ...settings, sporks }, pillars: [pillar("p1"), pillar("p2")] }, NOW);
    assert.equal(blockers.length, 1);
    assert.match(blockers[0], /duplicate spork ID/);
  });

  it("refuses a missing spork address", () => {
    const blockers = finalizeBlockers({ settings: { ...settings, sporkAddress: "" }, pillars: [pillar("p1"), pillar("p2")] }, NOW);
    assert.deepEqual(blockers, ["the spork address is missing"]);
  });

  it("lists every blocker at once", () => {
    const blockers = finalizeBlockers({ settings: { ...settings, sporkAddress: "", genesisTimestampSec: NOW - 1 }, pillars: [] }, NOW);
    assert.equal(blockers.length, 3);
  });

  it("allows every named Dynamic Plasma preset and valid boundary values", () => {
    const pillars = [pillar("p1"), pillar("p2")];
    for (const preset of PLASMA_PRESETS) {
      assert.deepEqual(
        finalizeBlockers({ settings: { ...settings, plasmaVariables: preset.variables }, pillars }, NOW),
        [],
        `preset ${preset.id}`
      );
    }
    const minValid: ChainPlasmaVariables = {
      maxBasePlasmaInMomentum: PLASMA_MIN_MAX_BASE,
      fusedPlasmaTarget: PLASMA_MIN_MAX_BASE - 1,
      powPlasmaTarget: 1,
      maxPriceChangePercent: 1,
      priceChangeDenominator: 1
    };
    const maxValid: ChainPlasmaVariables = {
      maxBasePlasmaInMomentum: PLASMA_MAX_MAX_BASE,
      fusedPlasmaTarget: PLASMA_MAX_MAX_BASE - 1,
      powPlasmaTarget: 1,
      maxPriceChangePercent: 100,
      priceChangeDenominator: 100
    };
    assert.deepEqual(finalizeBlockers({ settings: { ...settings, plasmaVariables: minValid }, pillars }, NOW), []);
    assert.deepEqual(finalizeBlockers({ settings: { ...settings, plasmaVariables: maxValid }, pillars }, NOW), []);
  });

  it("rejects out-of-bounds and invalid plasmaVariables", () => {
    const pillars = [pillar("p1"), pillar("p2")];
    const valid = PLASMA_PRESETS_BY_ID["100tps-flat"].variables!;
    const invalidCases: Array<{ label: string; value: ChainPlasmaVariables; pattern: RegExp }> = [
      { label: "maxBase < 210_000", value: { ...valid, maxBasePlasmaInMomentum: 209_999 }, pattern: /maxBasePlasmaInMomentum/ },
      { label: "maxBase > 2_100_000_000", value: { ...valid, maxBasePlasmaInMomentum: 2_100_000_001 }, pattern: /maxBasePlasmaInMomentum/ },
      { label: "non-integer maxBase", value: { ...valid, maxBasePlasmaInMomentum: 25_200_000.5 }, pattern: /maxBasePlasmaInMomentum/ },
      { label: "fused < 1", value: { ...valid, fusedPlasmaTarget: 0 }, pattern: /fusedPlasmaTarget/ },
      { label: "fused > maxBase", value: { ...valid, fusedPlasmaTarget: valid.maxBasePlasmaInMomentum + 1 }, pattern: /fusedPlasmaTarget/ },
      { label: "pow < 1", value: { ...valid, powPlasmaTarget: 0 }, pattern: /powPlasmaTarget/ },
      {
        label: "fused + pow > maxBase",
        value: { ...valid, fusedPlasmaTarget: valid.maxBasePlasmaInMomentum, powPlasmaTarget: 1 },
        pattern: /fusedPlasmaTarget \+ powPlasmaTarget/
      },
      { label: "maxPriceChangePercent < 1", value: { ...valid, maxPriceChangePercent: 0 }, pattern: /maxPriceChangePercent/ },
      { label: "maxPriceChangePercent > 100", value: { ...valid, maxPriceChangePercent: 101 }, pattern: /maxPriceChangePercent/ },
      { label: "priceChangeDenominator < 1", value: { ...valid, priceChangeDenominator: 0 }, pattern: /priceChangeDenominator/ },
      { label: "priceChangeDenominator > 100", value: { ...valid, priceChangeDenominator: 101 }, pattern: /priceChangeDenominator/ }
    ];

    for (const testCase of invalidCases) {
      const blockers = finalizeBlockers({ settings: { ...settings, plasmaVariables: testCase.value }, pillars }, NOW);
      assert.ok(blockers.length >= 1, `expected blocker for ${testCase.label}`);
      assert.ok(
        blockers.some((blocker) => testCase.pattern.test(blocker)),
        `expected blocker matching ${testCase.pattern} for ${testCase.label}, got: ${blockers.join("; ")}`
      );
    }
  });
});

describe("buildGenesis PlasmaConfig.Variables", () => {
  it("omits PlasmaConfig.Variables when plasmaVariables is undefined", () => {
    const genesis = buildGenesis(settings, [pillar("p1"), pillar("p2")]);
    assert.equal("Variables" in genesis.PlasmaConfig, false);
    assert.deepEqual(Object.keys(genesis.PlasmaConfig), ["Fusions"]);
    const roundTripped = JSON.parse(JSON.stringify(genesis)) as { PlasmaConfig: Record<string, unknown> };
    assert.equal("Variables" in roundTripped.PlasmaConfig, false);
  });

  it("emits exact PascalCase PlasmaConfig.Variables when configured", () => {
    const flat = buildGenesis(
      { ...settings, plasmaVariables: PLASMA_PRESETS_BY_ID["100tps-flat"].variables },
      [pillar("p1"), pillar("p2")]
    );
    assert.deepEqual(flat.PlasmaConfig.Variables, {
      MaxBasePlasmaInMomentum: 25_200_000,
      FusedPlasmaTarget: 21_000_000,
      PowPlasmaTarget: 1_050_000,
      MaxPriceChangePercent: 10,
      PriceChangeDenominator: 20
    });

    const tps200 = buildGenesis(
      { ...settings, plasmaVariables: PLASMA_PRESETS_BY_ID["200tps"].variables },
      [pillar("p1"), pillar("p2")]
    );
    assert.deepEqual(tps200.PlasmaConfig.Variables, {
      MaxBasePlasmaInMomentum: 42_000_000,
      FusedPlasmaTarget: 33_600_000,
      PowPlasmaTarget: 1_050_000,
      MaxPriceChangePercent: 10,
      PriceChangeDenominator: 20
    });
  });
});

describe("Dynamic Plasma presets and target TPS helper", () => {
  it("matches every preset and classifies custom values", () => {
    assert.equal(matchPlasmaPreset(undefined), "default");
    for (const preset of PLASMA_PRESETS) {
      assert.equal(matchPlasmaPreset(preset.variables), preset.id);
    }
    assert.equal(
      matchPlasmaPreset({
        maxBasePlasmaInMomentum: 10_500_000,
        fusedPlasmaTarget: 8_400_000,
        powPlasmaTarget: 1_050_000,
        maxPriceChangePercent: 10,
        priceChangeDenominator: 20
      }),
      "custom"
    );
  });

  it("derives valid clamped variables for any target TPS cap", () => {
    assert.deepEqual(plasmaVariablesForTargetTps(200), PLASMA_PRESETS_BY_ID["200tps"].variables);
    assert.deepEqual(plasmaVariablesForTargetTps(150), PLASMA_PRESETS_BY_ID["150tps"].variables);

    const pillars = [pillar("p1"), pillar("p2")];
    for (const tps of [-5, 0, 1, 2, 5, 20, 100, 10_000, 50_000]) {
      const derived = plasmaVariablesForTargetTps(tps);
      assert.deepEqual(
        finalizeBlockers({ settings: { ...settings, plasmaVariables: derived }, pillars }, NOW),
        [],
        `derived variables for ${tps} TPS should be valid`
      );
    }
  });
});

describe("normalizeState plasmaVariables compatibility", () => {
  it("keeps plasmaVariables undefined for legacy app-state.json without the field", () => {
    const legacy = normalizeState({ settings: { chainIdentifier: 1 } as AppState["settings"] });
    assert.equal(legacy.settings.plasmaVariables, undefined);
  });

  it("normalizes null plasmaVariables to undefined and preserves valid variables", () => {
    const withNull = normalizeState({
      settings: { plasmaVariables: null } as unknown as AppState["settings"]
    });
    assert.equal(withNull.settings.plasmaVariables, undefined);

    const preset = PLASMA_PRESETS_BY_ID["100tps-stress"].variables!;
    const withPreset = normalizeState({
      settings: { plasmaVariables: preset } as unknown as AppState["settings"]
    });
    assert.deepEqual(withPreset.settings.plasmaVariables, preset);
  });
});

describe("defaultGenesisTimestampSec", () => {
  it("is a full hour at least 24 hours ahead", () => {
    const now = Date.parse("2026-09-13T18:36:12Z");
    const value = defaultGenesisTimestampSec(now);
    assert.equal(value % 3600, 0);
    assert.ok(value - Math.floor(now / 1000) >= 24 * 3600);
    assert.equal(new Date(value * 1000).toISOString(), "2026-09-14T19:00:00.000Z");
  });

  it("never lands short of 24 hours because of sub-second time", () => {
    const now = Date.parse("2026-09-13T18:00:00.999Z");
    const value = defaultGenesisTimestampSec(now);
    assert.ok(value * 1000 - now >= 24 * 3600_000);
    assert.equal(new Date(value * 1000).toISOString(), "2026-09-14T19:00:00.000Z");
  });
});

describe("buildNodeConfig RPC endpoints", () => {
  // go-zenon registers an API only when RPC.Endpoints names its exact namespace, and the embedded
  // APIs are namespaced "embedded.pillar", "embedded.token", ... so a bare "embedded" entry exposes
  // nothing (issue #15). An empty list is go-zenon's documented "expose every public API" setting.
  it("leaves the endpoint whitelist empty so every public namespace is exposed", () => {
    assert.deepEqual(buildNodeConfig(settings).RPC.Endpoints, []);
    assert.deepEqual(buildNodeConfig(settings, pillar("p1"), "pw").RPC.Endpoints, []);
  });
});
