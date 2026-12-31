import { AlertTriangle, Plus, Save, Search, X } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import {
  clonePlasmaPresetVariables,
  DYNAMIC_PLASMA_SPORK_ID,
  formatPlasmaTps,
  matchPlasmaPreset,
  PLASMA_BASE_PER_TPS,
  PLASMA_MAX_MAX_BASE,
  PLASMA_MAX_PRICE_CHANGE_DENOMINATOR,
  PLASMA_MAX_PRICE_CHANGE_PERCENT,
  PLASMA_MAX_TPS,
  PLASMA_MIN_MAX_BASE,
  PLASMA_MIN_PRICE_CHANGE_DENOMINATOR,
  PLASMA_MIN_PRICE_CHANGE_PERCENT,
  PLASMA_MIN_TPS,
  PLASMA_PRESETS,
  plasmaVariablesErrors,
  plasmaVariablesForTargetTps,
  type PlasmaPresetId
} from "../../shared/plasma";
import type {
  ChainPlasmaVariables,
  GenesisFundRecord,
  PublicNetworkSettings,
  RepoPolicyInfo,
  SeedNodeProbeResult,
  SporkRecord
} from "../../shared/types";
import {
  copy,
  fromUtcDateTimeInput,
  repoPolicyHint,
  toUtcDateTimeInput,
  utcSecondsFromNow
} from "../shared/format";
import { Button } from "../shared/ui";
import { SectionHeader } from "./SectionHeader";
import { TipField, Tooltip } from "./Tooltip";
import { TIPS } from "./tooltips";

export interface ProbeSeedInput {
  ip: string;
  rpcPort: number;
  p2pPort: number;
}

export function NetworkSection({
  draft,
  setDraft,
  settingsDirty,
  repoPolicy,
  onSave,
  onProbeSeed
}: {
  draft: PublicNetworkSettings;
  setDraft: React.Dispatch<React.SetStateAction<PublicNetworkSettings>>;
  settingsDirty: boolean;
  repoPolicy: RepoPolicyInfo;
  onSave: (settings: PublicNetworkSettings) => Promise<void>;
  onProbeSeed: (seed: ProbeSeedInput) => Promise<{ seed: SeedNodeProbeResult; settings: PublicNetworkSettings }>;
}) {
  const [seedIp, setSeedIp] = useState("");
  const [seedRpcPort, setSeedRpcPort] = useState(35997);
  const [seedP2pPort, setSeedP2pPort] = useState(35995);
  const [seedResult, setSeedResult] = useState<SeedNodeProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [error, setError] = useState("");

  const guardedSave = async (settings: PublicNetworkSettings) => {
    setSavePending(true);
    try {
      await onSave(settings);
    } finally {
      setSavePending(false);
    }
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await guardedSave({
        ...draft,
        seeders: draft.seeders.filter(Boolean),
        bootstrapPeers: draft.bootstrapPeers.filter(Boolean),
        sporks: draft.sporks
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function probeSeed() {
    setProbing(true);
    setError("");
    setSeedResult(null);
    try {
      const result = await onProbeSeed({
        ip: seedIp,
        rpcPort: seedRpcPort,
        p2pPort: seedP2pPort
      });
      setDraft((current) => ({
        ...current,
        seeders: [...new Set([...current.seeders.filter(Boolean), result.seed.enode])],
        bootstrapPeers: [...new Set([...current.bootstrapPeers.filter(Boolean), result.seed.multiaddr])]
      }));
      setSeedResult(result.seed);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProbing(false);
    }
  }

  return (
    <>
      <SectionHeader
        title="Network"
        description="Draft settings. Nothing reaches nodes until you Save here, then Finalize and Publish on the Release page."
        aside={settingsDirty ? <span className="statusPill warn">Unsaved changes</span> : <span className="mono mutedText">Saved</span>}
      />
      <div className="networkPage">
        <form id="networkSettingsForm" className="networkForm" onSubmit={submit}>
          <section className="panel stack">
            <div className="panelHeader">
              <div>
                <span className="ledger">Genesis</span>
                <h2>Genesis basics<Tooltip text={TIPS["network.genesis"]} /></h2>
              </div>
            </div>
            <div className="formGrid">
              <label>
                <span>Chain Identifier</span>
                <input
                  className="mono"
                  type="number"
                  value={draft.chainIdentifier}
                  onChange={(event) => setDraft({ ...draft, chainIdentifier: Number(event.target.value) })}
                />
              </label>
              <div className="field">
                <TipField label="Genesis Start (UTC)" tip={TIPS["network.genesisTime"]}>
                  {(field) => (
                    <input
                      {...field}
                      className="mono"
                      type="datetime-local"
                      value={toUtcDateTimeInput(draft.genesisTimestampSec)}
                      onChange={(event) => {
                        const value = fromUtcDateTimeInput(event.target.value);
                        if (value) setDraft({ ...draft, genesisTimestampSec: value });
                      }}
                    />
                  )}
                </TipField>
                <div className="toolbar compactToolbar">
                  <Button variant="secondary" onClick={() => setDraft({ ...draft, genesisTimestampSec: utcSecondsFromNow(0) })}>
                    Now
                  </Button>
                  <Button variant="secondary" onClick={() => setDraft({ ...draft, genesisTimestampSec: utcSecondsFromNow(10) })}>
                    +10
                  </Button>
                  <Button variant="secondary" onClick={() => setDraft({ ...draft, genesisTimestampSec: utcSecondsFromNow(30) })}>
                    +30
                  </Button>
                  <Button variant="secondary" onClick={() => setDraft({ ...draft, genesisTimestampSec: utcSecondsFromNow(60) })}>
                    +60
                  </Button>
                </div>
              </div>
              <TipField label="Minimum Pillars" tip={TIPS["network.minPillars"]}>
                {(field) => (
                  <input
                    {...field}
                    className="mono"
                    type="number"
                    value={draft.minPillars}
                    onChange={(event) => setDraft({ ...draft, minPillars: Number(event.target.value) })}
                  />
                )}
              </TipField>
              <label>
                <span>Expected Pillars</span>
                <input
                  className="mono"
                  type="number"
                  value={draft.expectedPillars}
                  onChange={(event) => setDraft({ ...draft, expectedPillars: Number(event.target.value) })}
                />
              </label>
            </div>
            <label>
              <span>Extra Data</span>
              <input value={draft.extraData} onChange={(event) => setDraft({ ...draft, extraData: event.target.value })} />
            </label>
          </section>

          <DynamicPlasmaSection draft={draft} setDraft={setDraft} />

          <section className="panel stack">
            <div className="panelHeader">
              <div>
                <span className="ledger">Release</span>
                <h2>Release target<Tooltip text={TIPS["network.release"]} /></h2>
              </div>
            </div>
            <div className="formGrid">
              <label>
                <span>go-zenon Repo</span>
                <input
                  className="mono"
                  value={draft.goZenonRepo}
                  onChange={(event) => setDraft({ ...draft, goZenonRepo: event.target.value })}
                />
                <small>{repoPolicyHint(repoPolicy)}</small>
              </label>
              <label>
                <span>go-zenon Branch / Tag</span>
                <input
                  className="mono"
                  value={draft.goZenonRef}
                  onChange={(event) => setDraft({ ...draft, goZenonRef: event.target.value })}
                />
              </label>
              <TipField
                label="go-zenon Commit Pin"
                tip={TIPS["network.commitPin"]}
                hint="Full 40-character hash, or leave empty to pin the ref's current commit when you publish. Nodes refuse to start a binary whose embedded revision differs."
              >
                {(field) => (
                  <input
                    {...field}
                    className="mono"
                    value={draft.goZenonCommit ?? ""}
                    onChange={(event) => setDraft({ ...draft, goZenonCommit: event.target.value })}
                    placeholder="resolved at publish"
                  />
                )}
              </TipField>
              <TipField
                label="Deployment Commit Pin"
                tip={TIPS["network.commitPin"]}
                hint="Full 40-character hash, or leave empty to pin the ref's current commit when you publish. Nodes check out exactly this commit."
              >
                {(field) => (
                  <input
                    {...field}
                    className="mono"
                    value={draft.deploymentCommit ?? ""}
                    onChange={(event) => setDraft({ ...draft, deploymentCommit: event.target.value })}
                    placeholder="resolved at publish"
                  />
                )}
              </TipField>
              <label>
                <span>Deployment Branch / Tag</span>
                <input
                  className="mono"
                  value={draft.deploymentRef}
                  onChange={(event) => setDraft({ ...draft, deploymentRef: event.target.value })}
                />
              </label>
            </div>
            <label>
              <span>Deployment Script Repo</span>
              <input
                className="mono"
                value={draft.deploymentRepo}
                onChange={(event) => setDraft({ ...draft, deploymentRepo: event.target.value })}
              />
              <small>{repoPolicyHint(repoPolicy)}</small>
            </label>
            <TipField label="Apply Release At (UTC)" tip={TIPS["network.applyAt"]}>
              {(field) => (
                <input
                  {...field}
                  className="mono"
                  type="datetime-local"
                  value={toUtcDateTimeInput(draft.releaseApplyAtSec)}
                  onChange={(event) => setDraft({ ...draft, releaseApplyAtSec: fromUtcDateTimeInput(event.target.value) })}
                />
              )}
            </TipField>
            <div className="toolbar compactToolbar">
              <Button variant="secondary" onClick={() => setDraft({ ...draft, releaseApplyAtSec: utcSecondsFromNow(0) })}>
                Now
              </Button>
              <Button variant="secondary" onClick={() => setDraft({ ...draft, releaseApplyAtSec: utcSecondsFromNow(10) })}>
                +10
              </Button>
              <Button variant="secondary" onClick={() => setDraft({ ...draft, releaseApplyAtSec: utcSecondsFromNow(30) })}>
                +30
              </Button>
              <Button variant="secondary" onClick={() => setDraft({ ...draft, releaseApplyAtSec: utcSecondsFromNow(60) })}>
                +60
              </Button>
              <Button variant="ghost" onClick={() => setDraft({ ...draft, releaseApplyAtSec: undefined })}>
                Clear
              </Button>
            </div>
            <label className="checkboxRow warnRow">
              <input
                type="checkbox"
                checked={draft.wipeDataOnPublish}
                onChange={(event) => setDraft({ ...draft, wipeDataOnPublish: event.target.checked })}
              />
              <span>Wipe node data on next Publish Release</span>
            </label>
          </section>

          <section className="panel stack">
            <div className="panelHeader">
              <div>
                <span className="ledger">Peers</span>
                <h2>Seeders &amp; bootstrap peers<Tooltip text={TIPS["network.seeders"]} /></h2>
              </div>
            </div>
            <div className="formGrid">
              <label>
                <span>Seeders (one per line)</span>
                <textarea
                  value={draft.seeders.join("\n")}
                  onChange={(event) => setDraft({ ...draft, seeders: event.target.value.split("\n").map((line) => line.trim()) })}
                  rows={4}
                />
              </label>
              <label>
                <span>Bootstrap Peers (one per line)</span>
                <textarea
                  value={draft.bootstrapPeers.join("\n")}
                  onChange={(event) =>
                    setDraft({ ...draft, bootstrapPeers: event.target.value.split("\n").map((line) => line.trim()) })
                  }
                  rows={4}
                />
              </label>
            </div>
            <div className="seedProbe">
              <div className="panelHeader">
                <div>
                  <span className="ledger">External seeder</span>
                  <h2>RPC Probe</h2>
                </div>
              </div>
              <div className="seedProbeGrid">
                <label>
                  <span>Seeder IP</span>
                  <input className="mono" value={seedIp} onChange={(event) => setSeedIp(event.target.value)} placeholder="203.0.113.10" />
                </label>
                <label>
                  <span>RPC Port</span>
                  <input
                    className="mono"
                    type="number"
                    min={1}
                    max={65535}
                    value={seedRpcPort}
                    onChange={(event) => setSeedRpcPort(Number(event.target.value))}
                  />
                </label>
                <label>
                  <span>P2P Port</span>
                  <input
                    className="mono"
                    type="number"
                    min={1}
                    max={65535}
                    value={seedP2pPort}
                    onChange={(event) => setSeedP2pPort(Number(event.target.value))}
                  />
                </label>
              </div>
              <div className="toolbar">
                <Button variant="secondary" icon={<Search size={18} />} onClick={probeSeed} disabled={probing}>
                  {probing ? "Probing" : "Probe External Seed"}
                </Button>
              </div>
              {seedResult ? (
                <div className="resultStack">
                  <button className="seedResult mono" type="button" onClick={() => copy(seedResult.enode)} title="Copy enode">
                    {seedResult.enode}
                  </button>
                  <button className="seedResult mono" type="button" onClick={() => copy(seedResult.multiaddr)} title="Copy libp2p multiaddr">
                    {seedResult.multiaddr}
                  </button>
                </div>
              ) : null}
            </div>
          </section>

          {error ? <div className="alert">{error}</div> : null}
        </form>

        <div className="networkEditors">
          <GenesisSporkEditor draft={draft} setDraft={setDraft} onSave={guardedSave} saving={savePending} />
          <GenesisFundingEditor draft={draft} setDraft={setDraft} onSave={guardedSave} saving={savePending} />
        </div>

        {settingsDirty ? (
          <div className="stickySaveBar">
            <span>Unsaved draft — Finalize and Publish are locked until you save.</span>
            <button type="submit" form="networkSettingsForm" className="btn primary" disabled={saving || savePending}>
              <Save size={18} />
              <span>{saving ? "Saving" : "Save Settings"}</span>
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}

function DynamicPlasmaSection({
  draft,
  setDraft
}: {
  draft: PublicNetworkSettings;
  setDraft: React.Dispatch<React.SetStateAction<PublicNetworkSettings>>;
}) {
  const plasmaVariables = draft.plasmaVariables;
  const activePreset = matchPlasmaPreset(plasmaVariables);
  const validationErrors = plasmaVariablesErrors(plasmaVariables);
  const dynamicPlasmaSpork = draft.sporks.find((spork) => spork.id.toLowerCase() === DYNAMIC_PLASMA_SPORK_ID);
  const dynamicPlasmaActive = Boolean(dynamicPlasmaSpork?.activated);

  const [targetTpsInput, setTargetTpsInput] = useState<string>(() =>
    plasmaVariables ? formatPlasmaTps(plasmaVariables.maxBasePlasmaInMomentum) : ""
  );
  const lastAppliedMaxBaseRef = useRef<number | undefined>(plasmaVariables?.maxBasePlasmaInMomentum);

  useEffect(() => {
    const currentMaxBase = plasmaVariables?.maxBasePlasmaInMomentum;
    if (currentMaxBase !== lastAppliedMaxBaseRef.current) {
      lastAppliedMaxBaseRef.current = currentMaxBase;
      setTargetTpsInput(currentMaxBase !== undefined ? formatPlasmaTps(currentMaxBase) : "");
    }
  }, [plasmaVariables?.maxBasePlasmaInMomentum]);

  function applyPreset(presetId: PlasmaPresetId) {
    const next = clonePlasmaPresetVariables(presetId);
    lastAppliedMaxBaseRef.current = next?.maxBasePlasmaInMomentum;
    setTargetTpsInput(next ? formatPlasmaTps(next.maxBasePlasmaInMomentum) : "");
    setDraft((current) => ({
      ...current,
      plasmaVariables: next
    }));
  }

  function handleTargetTpsChange(rawValue: string) {
    setTargetTpsInput(rawValue);
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const next = plasmaVariablesForTargetTps(parsed, plasmaVariables);
    lastAppliedMaxBaseRef.current = next.maxBasePlasmaInMomentum;
    setDraft((current) => ({
      ...current,
      plasmaVariables: plasmaVariablesForTargetTps(parsed, current.plasmaVariables)
    }));
  }

  function handleTargetTpsBlur() {
    if (plasmaVariables) {
      setTargetTpsInput(formatPlasmaTps(plasmaVariables.maxBasePlasmaInMomentum));
    } else {
      setTargetTpsInput("");
    }
  }

  function updateVariable<K extends keyof ChainPlasmaVariables>(field: K, value: number) {
    if (field === "maxBasePlasmaInMomentum") {
      lastAppliedMaxBaseRef.current = value;
      setTargetTpsInput(Number.isFinite(value) && value > 0 ? formatPlasmaTps(value) : "");
    }
    setDraft((current) => {
      if (!current.plasmaVariables) return current;
      return {
        ...current,
        plasmaVariables: {
          ...current.plasmaVariables,
          [field]: value
        }
      };
    });
  }

  const headroom = plasmaVariables ? plasmaVariables.maxBasePlasmaInMomentum - plasmaVariables.fusedPlasmaTarget : 0;

  return (
    <section className="panel stack">
      <div className="panelHeader">
        <div>
          <span className="ledger">Genesis</span>
          <h2>
            Dynamic Plasma Throughput
            <Tooltip text={TIPS["network.plasma"]} />
          </h2>
        </div>
        {plasmaVariables ? (
          <span className={`statusPill ${validationErrors.length ? "bad" : "ok"}`}>
            {activePreset === "custom" ? "Custom" : PLASMA_PRESETS.find((preset) => preset.id === activePreset)?.label} ·{" "}
            {formatPlasmaTps(plasmaVariables.maxBasePlasmaInMomentum)} TPS cap
          </span>
        ) : (
          <span className="statusPill muted">Default · 20 TPS cap</span>
        )}
      </div>

      <div className="plasmaPresets" role="group" aria-label="Dynamic Plasma throughput presets">
        {PLASMA_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            variant={activePreset === preset.id ? "primary" : "secondary"}
            aria-pressed={activePreset === preset.id}
            onClick={() => applyPreset(preset.id)}
          >
            {preset.label}
          </Button>
        ))}
      </div>

      <div className="plasmaTargetRow">
        <label>
          <span className="plasmaLabelRow">
            <span>Target TPS cap</span>
            <span className="mono mutedText">1 TPS = {PLASMA_BASE_PER_TPS.toLocaleString("en-US")} base plasma / momentum</span>
          </span>
          <input
            className="mono"
            type="number"
            min={PLASMA_MIN_TPS}
            max={PLASMA_MAX_TPS}
            step="any"
            value={targetTpsInput}
            placeholder="20 (protocol default) — e.g. type 200"
            onChange={(event) => handleTargetTpsChange(event.target.value)}
            onBlur={handleTargetTpsBlur}
          />
          <small>
            Typing a target TPS cap sets MaxBasePlasmaInMomentum = TPS × 210,000 and FusedPlasmaTarget = round(TPS × 0.8) × 210,000, clamped to
            valid protocol bounds ({PLASMA_MIN_TPS}–{PLASMA_MAX_TPS.toLocaleString("en-US")} TPS).
          </small>
        </label>
      </div>

      {plasmaVariables ? (
        <div className="formGrid">
          <label>
            <span className="plasmaLabelRow">
              <span>MaxBasePlasmaInMomentum</span>
              <span className="mono plasmaDerivedTps">{formatPlasmaTps(plasmaVariables.maxBasePlasmaInMomentum)} TPS</span>
            </span>
            <input
              className="mono"
              type="number"
              min={PLASMA_MIN_MAX_BASE}
              max={PLASMA_MAX_MAX_BASE}
              step={1}
              value={plasmaVariables.maxBasePlasmaInMomentum}
              onChange={(event) => updateVariable("maxBasePlasmaInMomentum", Number(event.target.value))}
            />
            <small>
              Integer in [{PLASMA_MIN_MAX_BASE.toLocaleString("en-US")}, {PLASMA_MAX_MAX_BASE.toLocaleString("en-US")}] (1–10,000 TPS).
            </small>
          </label>
          <label>
            <span className="plasmaLabelRow">
              <span>FusedPlasmaTarget</span>
              <span className="mono plasmaDerivedTps">{formatPlasmaTps(plasmaVariables.fusedPlasmaTarget)} TPS</span>
            </span>
            <input
              className="mono"
              type="number"
              min={1}
              max={Math.max(1, plasmaVariables.maxBasePlasmaInMomentum)}
              step={1}
              value={plasmaVariables.fusedPlasmaTarget}
              onChange={(event) => updateVariable("fusedPlasmaTarget", Number(event.target.value))}
            />
            <small>Integer &ge; 1 and &le; MaxBasePlasmaInMomentum.</small>
          </label>
          <label>
            <span className="plasmaLabelRow">
              <span>PowPlasmaTarget</span>
              <span className="mono plasmaDerivedTps">{formatPlasmaTps(plasmaVariables.powPlasmaTarget)} TPS</span>
            </span>
            <input
              className="mono"
              type="number"
              min={1}
              max={Math.max(1, headroom)}
              step={1}
              value={plasmaVariables.powPlasmaTarget}
              onChange={(event) => updateVariable("powPlasmaTarget", Number(event.target.value))}
            />
            <small>
              Integer &ge; 1 and &le; MaxBase − Fused (remaining headroom: {Math.max(0, headroom).toLocaleString("en-US")}).
            </small>
          </label>
          <label>
            <span>MaxPriceChangePercent</span>
            <input
              className="mono"
              type="number"
              min={PLASMA_MIN_PRICE_CHANGE_PERCENT}
              max={PLASMA_MAX_PRICE_CHANGE_PERCENT}
              step={1}
              value={plasmaVariables.maxPriceChangePercent}
              onChange={(event) => updateVariable("maxPriceChangePercent", Number(event.target.value))}
            />
            <small>Integer in [1, 100] (protocol default: 10).</small>
          </label>
          <label>
            <span>PriceChangeDenominator</span>
            <input
              className="mono"
              type="number"
              min={PLASMA_MIN_PRICE_CHANGE_DENOMINATOR}
              max={PLASMA_MAX_PRICE_CHANGE_DENOMINATOR}
              step={1}
              value={plasmaVariables.priceChangeDenominator}
              onChange={(event) => updateVariable("priceChangeDenominator", Number(event.target.value))}
            />
            <small>Integer in [1, 100] (protocol default: 20).</small>
          </label>
        </div>
      ) : (
        <div className="plasmaNote">
          Using protocol defaults (20 TPS cap / 5 TPS fused target / 5 TPS PoW target). <code className="mono">PlasmaConfig.Variables</code>{" "}
          will be omitted from <code className="mono">genesis.json</code> so existing genesis hashes and legacy <code className="mono">go-zenon</code>{" "}
          compatibility remain untouched.
        </div>
      )}

      {plasmaVariables && !dynamicPlasmaActive ? (
        <div className="chainNotice" role="alert">
          <AlertTriangle size={18} />
          <span>
            Custom Dynamic Plasma variables are configured, but the <code className="mono">dynamic-plasma</code> spork (
            <code className="mono">0000...0002</code>) is not activated in Sporks below. Activate it so these limits take effect on-chain.
          </span>
        </div>
      ) : null}

      {validationErrors.length ? <div className="alert">{validationErrors.join("; ")}</div> : null}

      <p className="plasmaCompatNote mutedText">
        Custom <code className="mono">PlasmaConfig.Variables</code> in <code className="mono">genesis.json</code> requires{" "}
        <code className="mono">go-zenon-v1</code> (PR #149+). Nodes write these values to <code className="mono">PlasmaContract[0x03]</code> at
        height 1 and enforce them once <code className="mono">DynamicPlasmaSpork</code> activates.
      </p>
    </section>
  );
}

function GenesisSporkEditor({
  draft,
  setDraft,
  onSave,
  saving
}: {
  draft: PublicNetworkSettings;
  setDraft: React.Dispatch<React.SetStateAction<PublicNetworkSettings>>;
  onSave: (settings: PublicNetworkSettings) => Promise<void>;
  saving: boolean;
}) {
  const [localSaving, setLocalSaving] = useState(false);
  const [error, setError] = useState("");

  function updateSpork(index: number, updates: Partial<SporkRecord>) {
    setDraft((current) => ({
      ...current,
      sporks: current.sporks.map((spork, candidateIndex) => (candidateIndex === index ? { ...spork, ...updates } : spork))
    }));
  }

  function addSpork() {
    setDraft((current) => ({
      ...current,
      sporks: [
        ...current.sporks,
        {
          id: "",
          name: "",
          description: "",
          activated: true,
          enforcementHeight: 0
        }
      ]
    }));
  }

  function removeSpork(index: number) {
    setDraft((current) => ({
      ...current,
      sporks: current.sporks.filter((_spork, candidateIndex) => candidateIndex !== index)
    }));
  }

  async function saveSporks(event: FormEvent) {
    event.preventDefault();
    setLocalSaving(true);
    setError("");
    try {
      await onSave({
        ...draft,
        seeders: draft.seeders.filter(Boolean),
        bootstrapPeers: draft.bootstrapPeers.filter(Boolean)
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLocalSaving(false);
    }
  }

  return (
    <form className="genesisSporkPanel" onSubmit={saveSporks}>
      <div className="panelHeader">
        <div>
          <span className="ledger">Genesis</span>
          <h2>Sporks<Tooltip text={TIPS["network.sporks"]} /></h2>
        </div>
        <div className="toolbar compactToolbar">
          <Button variant="secondary" icon={<Plus size={18} />} onClick={addSpork}>
            Add
          </Button>
          <Button type="submit" icon={<Save size={18} />} disabled={saving || localSaving}>
            {localSaving ? "Saving" : "Save Sporks"}
          </Button>
        </div>
      </div>
      <div className="sporkRows">
        <div className="sporkHeader" aria-hidden="true">
          <span>Name</span>
          <span>ID</span>
          <span>Activation height</span>
          <span>Active</span>
          <span />
        </div>
        {draft.sporks.map((spork, index) => (
          <div className="sporkRow" key={`${spork.id || "new"}-${index}`}>
            <label className="rowField">
              <span>Name</span>
              <input
                aria-label="Spork name"
                value={spork.name}
                required
                onChange={(event) => updateSpork(index, { name: event.target.value })}
              />
            </label>
            <label className="rowField">
              <span>ID</span>
              <input
                aria-label="Spork ID"
                className="mono"
                value={spork.id}
                required
                pattern="[0-9a-fA-F]{64}"
                onChange={(event) => updateSpork(index, { id: event.target.value.trim() })}
              />
            </label>
            <label className="rowField">
              <span>Activation height</span>
              <input
                aria-label="Spork activation height"
                className="mono"
                type="number"
                min={0}
                value={spork.enforcementHeight}
                onChange={(event) => updateSpork(index, { enforcementHeight: Number(event.target.value) })}
              />
            </label>
            <label className="rowField sporkActiveRow">
              <span>Active</span>
              <input
                aria-label="Spork active"
                type="checkbox"
                checked={spork.activated}
                onChange={(event) => updateSpork(index, { activated: event.target.checked })}
              />
            </label>
            <button className="sporkDeleteButton" type="button" onClick={() => removeSpork(index)} aria-label={`Delete ${spork.name || "spork"}`}>
              <X size={22} />
            </button>
          </div>
        ))}
        {draft.sporks.length === 0 ? <div className="emptyState">No sporks configured</div> : null}
      </div>
      {error ? <div className="alert">{error}</div> : null}
    </form>
  );
}

function GenesisFundingEditor({
  draft,
  setDraft,
  onSave,
  saving
}: {
  draft: PublicNetworkSettings;
  setDraft: React.Dispatch<React.SetStateAction<PublicNetworkSettings>>;
  onSave: (settings: PublicNetworkSettings) => Promise<void>;
  saving: boolean;
}) {
  const [localSaving, setLocalSaving] = useState(false);
  const [error, setError] = useState("");

  function updateFund(index: number, updates: Partial<GenesisFundRecord>) {
    setDraft((current) => ({
      ...current,
      genesisFunds: current.genesisFunds.map((fund, candidateIndex) => (candidateIndex === index ? { ...fund, ...updates } : fund))
    }));
  }

  function addFund() {
    setDraft((current) => ({
      ...current,
      genesisFunds: [
        ...current.genesisFunds,
        {
          address: "",
          znn: 0,
          qsr: 0,
          fusedQsr: 0
        }
      ]
    }));
  }

  function removeFund(index: number) {
    setDraft((current) => ({
      ...current,
      genesisFunds: current.genesisFunds.filter((_fund, candidateIndex) => candidateIndex !== index)
    }));
  }

  async function saveFunds(event: FormEvent) {
    event.preventDefault();
    setLocalSaving(true);
    setError("");
    try {
      await onSave({
        ...draft,
        seeders: draft.seeders.filter(Boolean),
        bootstrapPeers: draft.bootstrapPeers.filter(Boolean)
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLocalSaving(false);
    }
  }

  return (
    <form className="genesisSporkPanel" onSubmit={saveFunds}>
      <div className="panelHeader">
        <div>
          <span className="ledger">Genesis</span>
          <h2>Funded addresses<Tooltip text={TIPS["network.funds"]} /></h2>
        </div>
        <div className="toolbar compactToolbar">
          <Button variant="secondary" icon={<Plus size={18} />} onClick={addFund}>
            Add
          </Button>
          <Button type="submit" icon={<Save size={18} />} disabled={saving || localSaving}>
            {localSaving ? "Saving" : "Save Funding"}
          </Button>
        </div>
      </div>
      <div className="sporkRows">
        <div className="fundHeader" aria-hidden="true">
          <span>Address</span>
          <span>ZNN</span>
          <span>QSR</span>
          <span>Fused QSR</span>
          <span />
        </div>
        {draft.genesisFunds.map((fund, index) => (
          <div className="fundRow" key={index}>
            <label className="rowField">
              <span>Address</span>
              <input
                aria-label="Funded address"
                className="mono"
                value={fund.address}
                required
                pattern="z1[0-9a-z]{38}"
                placeholder="z1..."
                onChange={(event) => updateFund(index, { address: event.target.value.trim() })}
              />
            </label>
            <label className="rowField">
              <span>ZNN</span>
              <input
                aria-label="ZNN amount"
                className="mono"
                type="number"
                min={0}
                value={fund.znn}
                onChange={(event) => updateFund(index, { znn: Number(event.target.value) })}
              />
            </label>
            <label className="rowField">
              <span>QSR</span>
              <input
                aria-label="QSR amount"
                className="mono"
                type="number"
                min={0}
                value={fund.qsr}
                onChange={(event) => updateFund(index, { qsr: Number(event.target.value) })}
              />
            </label>
            <label className="rowField">
              <span>Fused QSR</span>
              <input
                aria-label="Fused QSR amount"
                className="mono"
                type="number"
                min={0}
                value={fund.fusedQsr}
                onChange={(event) => updateFund(index, { fusedQsr: Number(event.target.value) })}
              />
            </label>
            <button className="sporkDeleteButton" type="button" onClick={() => removeFund(index)} aria-label={`Delete ${fund.address || "funded address"}`}>
              <X size={22} />
            </button>
          </div>
        ))}
        {draft.genesisFunds.length === 0 ? <div className="emptyState">No funded addresses configured</div> : null}
      </div>
      {error ? <div className="alert">{error}</div> : null}
    </form>
  );
}
