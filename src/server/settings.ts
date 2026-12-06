import { z } from "zod";
import { checkCommit, checkGitRef, checkRepoUrl, type RepoPolicy } from "./repo-policy.js";
import {
  normalizePlasmaVariables,
  PLASMA_MAX_MAX_BASE,
  PLASMA_MAX_PRICE_CHANGE_DENOMINATOR,
  PLASMA_MAX_PRICE_CHANGE_PERCENT,
  PLASMA_MIN_MAX_BASE,
  PLASMA_MIN_PRICE_CHANGE_DENOMINATOR,
  PLASMA_MIN_PRICE_CHANGE_PERCENT
} from "../shared/plasma.js";
import type { AppState, NetworkSettings, NetworkSettingsSnapshot, PillarRecord, SporkRecord } from "../shared/types.js";

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The settings as published to nodes: everything except the spork wallet secret material. */
export function settingsSnapshot(settings: NetworkSettings): NetworkSettingsSnapshot {
  const { sporkWallet: _sporkWallet, ...snapshot } = settings;
  return cloneJson(snapshot);
}

/**
 * Identity of everything a publish would snapshot. Publishing compares the key computed when the
 * admin clicked publish with the key inside the serialized state update, so any concurrent edit to
 * any published field (not only the repository coordinates) aborts the publish with a conflict.
 */
export function publishSnapshotKey(settings: NetworkSettings): string {
  return JSON.stringify(settingsSnapshot(settings));
}

/**
 * Identity of the settings that are baked into genesis.json. A finalized genesis is discarded when
 * any of these change. Seeders, bootstrap peers and the pillar-count thresholds are deliberately
 * excluded: they only reach config.json and the readiness checks, and seeders are routinely added
 * after launch, when a re-finalize would be refused because the genesis time has passed.
 */
export function genesisSettingsKey(settings: NetworkSettings): string {
  return JSON.stringify({
    chainIdentifier: settings.chainIdentifier,
    extraData: settings.extraData,
    sporkAddress: settings.sporkAddress,
    genesisTimestampSec: settings.genesisTimestampSec,
    sporks: settings.sporks,
    genesisFunds: settings.genesisFunds,
    plasmaVariables: normalizePlasmaVariables(settings.plasmaVariables) ?? null
  });
}

/** The parts of a pillar record that feed genesis and node configs (telemetry excluded). */
function pillarGenesisInputs(pillar: PillarRecord) {
  return {
    id: pillar.id,
    pillarName: pillar.pillarName,
    createdAt: pillar.createdAt,
    producerIndex: pillar.producerIndex,
    pillarAddress: pillar.pillarWallet.address,
    rewardAddress: pillar.rewardWallet.address,
    producerAddress: pillar.producerWallet.address
  };
}

/**
 * Identity of every input a publish consumes: the settings snapshot, the pillar set that goes into
 * genesis, and the finalized genesis if any. Node telemetry and download timestamps are excluded
 * so status reports arriving during a publish do not cause spurious conflicts.
 */
export function publishInputsKey(state: Pick<AppState, "settings" | "pillars" | "finalizedGenesis">): string {
  return JSON.stringify({
    settings: settingsSnapshot(state.settings),
    pillars: state.pillars.map(pillarGenesisInputs),
    finalizedAt: state.finalizedGenesis?.finalizedAt ?? null,
    finalizedGenesis: state.finalizedGenesis?.genesis ?? null
  });
}

/** Spork IDs (lower-cased) that occur more than once. go-zenon stores sporks by ID, so a duplicate silently overwrites its twin. */
export function duplicateSporkIds(sporks: Pick<SporkRecord, "id">[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const spork of sporks) {
    const id = spork.id.toLowerCase();
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return Array.from(duplicates);
}

export const plasmaVariablesSchema = z
  .object({
    maxBasePlasmaInMomentum: z
      .number()
      .int("MaxBasePlasmaInMomentum must be an integer")
      .min(PLASMA_MIN_MAX_BASE, `MaxBasePlasmaInMomentum must be at least ${PLASMA_MIN_MAX_BASE} (1 TPS)`)
      .max(PLASMA_MAX_MAX_BASE, `MaxBasePlasmaInMomentum must be at most ${PLASMA_MAX_MAX_BASE} (10,000 TPS)`),
    fusedPlasmaTarget: z.number().int("FusedPlasmaTarget must be an integer").min(1, "FusedPlasmaTarget must be at least 1"),
    powPlasmaTarget: z.number().int("PowPlasmaTarget must be an integer").min(1, "PowPlasmaTarget must be at least 1"),
    maxPriceChangePercent: z
      .number()
      .int("MaxPriceChangePercent must be an integer")
      .min(PLASMA_MIN_PRICE_CHANGE_PERCENT, `MaxPriceChangePercent must be between ${PLASMA_MIN_PRICE_CHANGE_PERCENT} and ${PLASMA_MAX_PRICE_CHANGE_PERCENT}`)
      .max(PLASMA_MAX_PRICE_CHANGE_PERCENT, `MaxPriceChangePercent must be between ${PLASMA_MIN_PRICE_CHANGE_PERCENT} and ${PLASMA_MAX_PRICE_CHANGE_PERCENT}`),
    priceChangeDenominator: z
      .number()
      .int("PriceChangeDenominator must be an integer")
      .min(
        PLASMA_MIN_PRICE_CHANGE_DENOMINATOR,
        `PriceChangeDenominator must be between ${PLASMA_MIN_PRICE_CHANGE_DENOMINATOR} and ${PLASMA_MAX_PRICE_CHANGE_DENOMINATOR}`
      )
      .max(
        PLASMA_MAX_PRICE_CHANGE_DENOMINATOR,
        `PriceChangeDenominator must be between ${PLASMA_MIN_PRICE_CHANGE_DENOMINATOR} and ${PLASMA_MAX_PRICE_CHANGE_DENOMINATOR}`
      )
  })
  .superRefine((value, context) => {
    if (value.fusedPlasmaTarget > value.maxBasePlasmaInMomentum) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fusedPlasmaTarget"],
        message: "FusedPlasmaTarget must be less than or equal to MaxBasePlasmaInMomentum"
      });
    }
    if (value.fusedPlasmaTarget + value.powPlasmaTarget > value.maxBasePlasmaInMomentum) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["powPlasmaTarget"],
        message: "FusedPlasmaTarget + PowPlasmaTarget must be less than or equal to MaxBasePlasmaInMomentum"
      });
    }
  });

export function createSettingsSchema(repoPolicy: RepoPolicy) {
  // Values that end up as arguments to `git clone` and the deployment script on operator nodes.
  const repoUrlSchema = z
    .string()
    .trim()
    .min(1)
    .max(300)
    .superRefine((value, context) => {
      const check = checkRepoUrl(value, repoPolicy);
      if (!check.ok) context.addIssue({ code: z.ZodIssueCode.custom, message: check.reason });
    });
  const gitRefSchema = z
    .string()
    .trim()
    .min(1)
    .max(160)
    .superRefine((value, context) => {
      const check = checkGitRef(value);
      if (!check.ok) context.addIssue({ code: z.ZodIssueCode.custom, message: check.reason });
    });
  const gitCommitSchema = z
    .string()
    .trim()
    .transform((value) => value.toLowerCase())
    .superRefine((value, context) => {
      const check = checkCommit(value);
      if (!check.ok) context.addIssue({ code: z.ZodIssueCode.custom, message: check.reason });
    });
  const optionalCommitSchema = z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((value) => value || undefined)
    .pipe(gitCommitSchema.optional());

  return z.object({
    chainIdentifier: z.number().int().positive(),
    extraData: z.string().min(1).max(240),
    expectedPillars: z.number().int().min(1).max(100),
    minPillars: z.number().int().min(1).max(100),
    genesisTimestampSec: z.number().int().positive(),
    releaseApplyAtSec: z.number().int().positive().optional(),
    goZenonRepo: repoUrlSchema,
    goZenonRef: gitRefSchema,
    goZenonCommit: optionalCommitSchema,
    deploymentRepo: repoUrlSchema,
    deploymentRef: gitRefSchema,
    deploymentCommit: optionalCommitSchema,
    wipeDataOnPublish: z.boolean().default(false),
    seeders: z.array(z.string().trim().min(1)).max(100),
    bootstrapPeers: z.array(z.string().trim().min(1)).max(100).optional(),
    sporks: z
      .array(
        z.object({
          id: z.string().regex(/^[0-9a-fA-F]{64}$/),
          name: z.string().min(1).max(80),
          description: z.string().max(400),
          activated: z.boolean(),
          enforcementHeight: z.number().int().min(0)
        })
      )
      .refine((sporks) => duplicateSporkIds(sporks).length === 0, {
        message: "Spork IDs must be unique; go-zenon stores sporks by ID, so a duplicate would overwrite the other record"
      }),
    genesisFunds: z
      .array(
        z.object({
          address: z.string().trim().regex(/^z1[0-9a-z]{38}$/, "Address must be a z1... Zenon address"),
          znn: z.number().int().min(0),
          qsr: z.number().int().min(0),
          fusedQsr: z.number().int().min(0)
        })
      )
      .max(100)
      .optional(),
    plasmaVariables: plasmaVariablesSchema.nullish()
  });
}

export type ParsedAdminSettings = z.infer<ReturnType<typeof createSettingsSchema>>;

/**
 * Applies validated admin settings onto state, normalizing `plasmaVariables: null` to `undefined`
 * and invalidating `finalizedGenesis` whenever any genesis-baked setting changes.
 */
export function applyAdminSettings(
  state: Pick<AppState, "settings" | "finalizedGenesis">,
  parsed: ParsedAdminSettings,
  bootstrapPeers: string[]
): NetworkSettings {
  const beforeGenesisSettings = genesisSettingsKey(state.settings);
  state.settings = {
    ...state.settings,
    ...parsed,
    minPillars: Math.min(parsed.minPillars, parsed.expectedPillars),
    goZenonCommit: parsed.goZenonCommit || undefined,
    deploymentCommit: parsed.deploymentCommit || undefined,
    bootstrapPeers,
    genesisFunds: parsed.genesisFunds ?? state.settings.genesisFunds,
    plasmaVariables: normalizePlasmaVariables(parsed.plasmaVariables)
  };
  if (genesisSettingsKey(state.settings) !== beforeGenesisSettings) {
    state.finalizedGenesis = undefined;
  }
  return state.settings;
}
