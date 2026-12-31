import { Activity, AlertTriangle, ExternalLink, Flame, Layers, ShieldCheck, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChainActivitySnapshot, ChainHealthStatus, ChainMomentumPoint, ChainPillarHealth } from "../../shared/types";
import { api, type RefreshState } from "../shared/api";
import { copy, shortAddress } from "../shared/format";
import { RefreshButton } from "../shared/ui";
import {
  buildActivityBars,
  buildCadenceBars,
  buildPlasmaChartGeometry,
  formatCompactNumber,
  formatDurationSeconds,
  formatMultiplier,
  formatTokenAmount,
  formatTps,
  formatUtcTimeShort,
  knownAddressLabel,
  pillarColor
} from "./chainCharts";

const POLL_INTERVAL_MS = 10_000;
export const EXPLORER_URL = "https://explorer.testnet.zenon.info";

function healthTone(status: ChainHealthStatus): "ok" | "warn" | "bad" | "muted" {
  if (status === "healthy") return "ok";
  if (status === "degraded") return "warn";
  if (status === "stalled" || status === "offline") return "bad";
  return "muted";
}

function pillarStatusLabel(pillar: ChainPillarHealth): { label: string; tone: "ok" | "warn" | "bad" } {
  if (pillar.status === "producing") return { label: "Producing", tone: "ok" };
  if (pillar.status === "degraded") return { label: "Degraded", tone: "warn" };
  return { label: "Offline", tone: "bad" };
}

function efficiencyBarTone(pct: number | null): "ok" | "warn" | "bad" {
  if (pct === null) return "warn";
  if (pct >= 95) return "ok";
  if (pct >= 80) return "warn";
  return "bad";
}

function cadenceTone(avgSec: number | null): "ok" | "warn" | "bad" | "muted" {
  if (avgSec === null) return "muted";
  if (avgSec <= 11.2) return "ok";
  if (avgSec <= 14) return "warn";
  return "bad";
}

function priceTone(multiplier: number): "ok" | "warn" | "bad" {
  if (multiplier <= 1.15) return "ok";
  if (multiplier <= 1.75) return "warn";
  return "bad";
}

function AddressChip({ address }: { address: string }) {
  const known = knownAddressLabel(address);
  if (known) {
    return (
      <span className="contractChip mono" title={address}>
        {known}
      </span>
    );
  }
  if (!address) return <span className="mutedText">—</span>;
  return (
    <button
      type="button"
      className="inlineAddress mono"
      onClick={() => copy(address)}
      title={`Copy ${address}`}
    >
      {shortAddress(address)}
    </button>
  );
}

function PlasmaChartCard({ snapshot }: { snapshot: ChainActivitySnapshot }) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const series = snapshot.series;
  const plasma = snapshot.plasma;
  const chain = snapshot.chain;

  const width = 520;
  const height = 160;
  const geometry = useMemo(() => buildPlasmaChartGeometry(series, width, height), [series]);

  if (!plasma) return null;

  const hovered = hoverIndex !== null ? geometry.points[hoverIndex] : undefined;
  const variables = plasma.variables;
  const maxCap = variables?.maxBasePlasmaInMomentum ?? 4_200_000;
  const fusedTargetPct = variables ? Math.min(100, (variables.fusedPlasmaTarget / maxCap) * 100) : 25;
  const combinedTargetPct = variables
    ? Math.min(100, ((variables.fusedPlasmaTarget + variables.powPlasmaTarget) / maxCap) * 100)
    : 50;
  const lastFusedPct = Math.min(100, (plasma.lastMomentumFusedBasePlasma / maxCap) * 100);
  const lastPowPct = Math.min(100 - lastFusedPct, (plasma.lastMomentumPowBasePlasma / maxCap) * 100);
  const peakPct = plasma.peakBasePlasmaUtilizationPct ?? 0;

  return (
    <article className="panel chainCard">
      <div className="chainCardHead">
        <div>
          <span className="ledger">Dynamic Plasma {chain?.dynamicPlasmaActive ? "· v2 active" : "· v1 static"}</span>
          <h2>Plasma cost &amp; capacity</h2>
        </div>
        <div className="chartReadout mono">
          {hovered ? (
            <>
              <span>#{hovered.point.height.toLocaleString("en-US")}</span>
              <span className="mutedText">{formatUtcTimeShort(hovered.point.timestamp)}</span>
              <span className="toneOk">F {formatMultiplier(hovered.point.nextFusionPrice)}</span>
              <span className="tonePink">W {formatMultiplier(hovered.point.nextWorkPrice)}</span>
            </>
          ) : (
            <>
              <span className="toneOk">Fusion {formatMultiplier(plasma.nextFusionPrice)}</span>
              <span className="tonePink">PoW {formatMultiplier(plasma.nextWorkPrice)}</span>
            </>
          )}
        </div>
      </div>

      <div className="chartLegend mono">
        <span>
          <i className="legendSwatch green" /> Fusion multiplier ({plasma.nextFusionPrice})
        </span>
        <span>
          <i className="legendSwatch pink dashed" /> PoW multiplier ({plasma.nextWorkPrice})
        </span>
        <span>
          <i className="legendSwatch muted dashed" /> 1.00× floor
        </span>
      </div>

      <div className="svgChartWrap" onMouseLeave={() => setHoverIndex(null)}>
        <svg viewBox={`0 0 ${width} ${height}`} className="chainSvg" role="img" aria-label="Dynamic plasma fusion and PoW price multiplier over recent momentums">
          <defs>
            <linearGradient id="znnFusionFill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--fp-accent-brand)" stopOpacity="0.24" />
              <stop offset="100%" stopColor="var(--fp-accent-brand)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {geometry.ticks.map((tick) => (
            <g key={tick.value}>
              <line
                x1={46}
                x2={width - 12}
                y1={tick.y}
                y2={tick.y}
                stroke={tick.value === 1 ? "var(--fp-border-strong)" : "var(--fp-ink-line)"}
                strokeDasharray={tick.value === 1 ? "4 4" : undefined}
                strokeWidth={1}
              />
              <text x={40} y={tick.y + 3.5} textAnchor="end" className="svgAxisLabel">
                {tick.label}
              </text>
            </g>
          ))}

          {geometry.fusionArea ? <path d={geometry.fusionArea} fill="url(#znnFusionFill)" /> : null}
          {geometry.fusionPath ? (
            <path d={geometry.fusionPath} fill="none" stroke="var(--fp-accent-brand)" strokeWidth={2} strokeLinejoin="round" />
          ) : null}
          {geometry.workPath ? (
            <path
              d={geometry.workPath}
              fill="none"
              stroke="var(--fp-accent-tertiary-brand)"
              strokeWidth={1.8}
              strokeDasharray="6 4"
              strokeLinejoin="round"
            />
          ) : null}

          {hovered ? (
            <g>
              <line x1={hovered.x} x2={hovered.x} y1={10} y2={height - 20} stroke="var(--fp-text-muted)" strokeWidth={1} />
              <circle cx={hovered.x} cy={hovered.fusionY} r={3.8} fill="var(--fp-accent-brand)" stroke="var(--fp-ink)" strokeWidth={1.5} />
              <circle cx={hovered.x} cy={hovered.workY} r={3.5} fill="var(--fp-accent-tertiary-brand)" stroke="var(--fp-ink)" strokeWidth={1.5} />
            </g>
          ) : null}

          {geometry.points.map((pt, idx) => {
            const step = geometry.points.length > 1 ? (width - 58) / (geometry.points.length - 1) : width - 58;
            return (
              <rect
                key={pt.point.height}
                x={Math.max(46, pt.x - step / 2)}
                y={8}
                width={Math.max(3, step)}
                height={height - 26}
                fill="transparent"
                onMouseEnter={() => setHoverIndex(idx)}
              />
            );
          })}

          {series.length > 0 ? (
            <>
              <text x={46} y={height - 4} textAnchor="start" className="svgAxisLabel">
                #{series[0].height.toLocaleString("en-US")}
              </text>
              <text x={width - 12} y={height - 4} textAnchor="end" className="svgAxisLabel">
                #{series[series.length - 1].height.toLocaleString("en-US")}
              </text>
            </>
          ) : null}
        </svg>
      </div>

      <div className="capacityBox">
        <div className="capacityHeader">
          <span className="ledger">Momentum base plasma load</span>
          <span className="mono mutedText">
            Latest {formatCompactNumber(plasma.lastMomentumBasePlasma)} · Peak {peakPct.toFixed(1)}% of {formatCompactNumber(maxCap)}
          </span>
        </div>
        <div className="capacityMeter" aria-label={`Momentum plasma utilization peak ${peakPct.toFixed(1)} percent`}>
          <div className="capacityFill fused" style={{ width: `${lastFusedPct}%` }} />
          <div className="capacityFill pow" style={{ width: `${lastPowPct}%` }} />
          {peakPct > 0 ? <span className="capacityPeakPin" style={{ left: `${Math.min(99, peakPct)}%` }} title={`Window peak ${peakPct.toFixed(1)}%`} /> : null}
          <span className="capacityMarker" style={{ left: `${fusedTargetPct}%` }} title={`Fused target ${formatCompactNumber(variables?.fusedPlasmaTarget ?? 1_050_000)}`} />
          <span className="capacityMarker" style={{ left: `${combinedTargetPct}%` }} title={`Combined target ${formatCompactNumber((variables?.fusedPlasmaTarget ?? 1_050_000) + (variables?.powPlasmaTarget ?? 1_050_000))}`} />
        </div>
        <div className="microGrid">
          <div className="microStat">
            <span className="ledger">Network fused</span>
            <strong className="mono">
              {chain?.totalFusedQsr !== undefined ? `${formatCompactNumber(chain.totalFusedQsr)} QSR` : "—"}
            </strong>
          </div>
          <div className="microStat">
            <span className="ledger">Std tx cost</span>
            <strong className="mono">{plasma.standardTxFusedQsr.toFixed(1)} QSR / {formatCompactNumber(plasma.standardTxPowDifficulty)}</strong>
          </div>
          <div className="microStat">
            <span className="ledger">Target (F / W)</span>
            <strong className="mono">
              {variables
                ? `${formatCompactNumber(variables.fusedPlasmaTarget)} / ${formatCompactNumber(variables.powPlasmaTarget)}`
                : "—"}
            </strong>
          </div>
          <div className="microStat">
            <span className="ledger">Max step</span>
            <strong className="mono">{variables ? `±${variables.maxPriceChangePercent}% / m` : "—"}</strong>
          </div>
        </div>
      </div>
    </article>
  );
}

function ActivityCadenceCard({ snapshot }: { snapshot: ChainActivitySnapshot }) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const series = snapshot.series;
  const activity = snapshot.activity;
  const cadence = snapshot.cadence;

  const width = 520;
  const txHeight = 104;
  const cadenceHeight = 82;

  const txGeometry = useMemo(() => buildActivityBars(series, width, txHeight), [series]);
  const cadenceGeometry = useMemo(
    () => buildCadenceBars(series, width, cadenceHeight, cadence?.targetIntervalSec ?? 10),
    [series, cadence?.targetIntervalSec]
  );

  if (!activity || !cadence) return null;

  const hoveredPoint = hoverIndex !== null ? series[hoverIndex] : undefined;
  const windowMinutes = Math.max(1, Math.round(cadence.windowDurationSec / 60));
  const targetIntervalSec = cadence.targetIntervalSec || 10;
  const peakTps = activity.peakTxPerSecond ?? txGeometry.maxTx / targetIntervalSec;

  return (
    <article className="panel chainCard">
      <div className="chainCardHead">
        <div>
          <span className="ledger">Last {cadence.windowMomentums} momentums (~{windowMinutes}m)</span>
          <h2>Transactions &amp; cadence</h2>
        </div>
        <div className="chartReadout mono">
          {hoveredPoint ? (
            <>
              <span>#{hoveredPoint.height.toLocaleString("en-US")}</span>
              <span className="toneOk">
                {hoveredPoint.txCount.toLocaleString("en-US")} tx ({formatTps(hoveredPoint.txCount / targetIntervalSec)} TPS)
              </span>
              <span className={hoveredPoint.intervalSec !== null && hoveredPoint.intervalSec > 12 ? "toneWarn" : "mutedText"}>
                {hoveredPoint.intervalSec !== null ? `${hoveredPoint.intervalSec}s` : "—"}
              </span>
              <span className="mutedText">{hoveredPoint.producerName ?? shortAddress(hoveredPoint.producer)}</span>
            </>
          ) : (
            <>
              <span>{activity.txCountWindow.toLocaleString("en-US")} tx</span>
              <span className="mutedText">{activity.txPerMinute.toFixed(1)}/min</span>
            </>
          )}
        </div>
      </div>

      <div className="chartLegend mono">
        <span>
          <i className="legendSwatch green" /> On-time (≤12s) / Fused tx
        </span>
        <span>
          <i className="legendSwatch warn" /> 1 missed slot (~20s)
        </span>
        <span>
          <i className="legendSwatch bad" /> 2+ missed (≥25s)
        </span>
      </div>

      <div className="dualChartWrap" onMouseLeave={() => setHoverIndex(null)}>
        <div className="subChartLabel">
          <span className="ledger">Account blocks / momentum</span>
          <span className="mono mutedText">
            peak {txGeometry.maxTx.toLocaleString("en-US")} ({formatTps(peakTps)} TPS)
          </span>
        </div>
        <svg viewBox={`0 0 ${width} ${txHeight}`} className="chainSvg" role="img" aria-label="Transactions per momentum over recent window">
          <line x1={40} x2={width - 12} y1={txGeometry.baselineY} y2={txGeometry.baselineY} stroke="var(--fp-ink-raised)" strokeWidth={1} />
          <line x1={40} x2={width - 12} y1={12} y2={12} stroke="var(--fp-ink-line)" strokeDasharray="3 4" strokeWidth={1} />
          <text x={34} y={16} textAnchor="end" className="svgAxisLabel">
            {txGeometry.maxTx >= 10_000 ? formatCompactNumber(txGeometry.maxTx) : txGeometry.maxTx > 0 ? txGeometry.maxTx : 1}
          </text>
          <text x={34} y={txGeometry.baselineY + 3} textAnchor="end" className="svgAxisLabel">
            0
          </text>

          {txGeometry.bars.map((bar, idx) => {
            const isHovered = hoverIndex === idx;
            const fill =
              bar.tone === "fused"
                ? "var(--fp-accent-brand)"
                : bar.tone === "pow"
                  ? "var(--fp-accent-tertiary-brand)"
                  : bar.tone === "mixed"
                    ? "var(--fp-accent-secondary-brand)"
                    : "var(--fp-ink-line)";
            return (
              <g key={bar.point.height}>
                {isHovered ? (
                  <rect
                    x={bar.x - 1}
                    y={8}
                    width={bar.width + 2}
                    height={txGeometry.baselineY - 8}
                    fill="var(--fp-ink-line)"
                  />
                ) : null}
                <rect
                  x={bar.x}
                  y={bar.y}
                  width={bar.width}
                  height={bar.height}
                  rx={1}
                  fill={fill}
                  opacity={hoverIndex === null || isHovered ? 1 : 0.65}
                />
                <rect
                  x={bar.x - 0.5}
                  y={0}
                  width={bar.width + 1}
                  height={txHeight}
                  fill="transparent"
                  onMouseEnter={() => setHoverIndex(idx)}
                />
              </g>
            );
          })}

          {txGeometry.maxTx === 0 ? (
            <text x={40 + (width - 52) / 2} y={txHeight / 2} textAnchor="middle" className="svgEmptyHint">
              Quiet window · 0 account blocks in last {cadence.windowMomentums} momentums
            </text>
          ) : null}
        </svg>

        <div className="subChartLabel">
          <span className="ledger">Momentum interval (target {cadence.targetIntervalSec}s)</span>
          <span className="mono mutedText">avg {cadence.avgIntervalSec !== null ? `${cadence.avgIntervalSec.toFixed(1)}s` : "—"}</span>
        </div>
        <svg viewBox={`0 0 ${width} ${cadenceHeight}`} className="chainSvg" role="img" aria-label="Seconds between consecutive momentums">
          <line x1={40} x2={width - 12} y1={cadenceGeometry.baselineY} y2={cadenceGeometry.baselineY} stroke="var(--fp-ink-raised)" strokeWidth={1} />
          <line
            x1={40}
            x2={width - 12}
            y1={cadenceGeometry.targetY}
            y2={cadenceGeometry.targetY}
            stroke="var(--fp-accent-brand)"
            strokeOpacity={0.5}
            strokeDasharray="4 4"
            strokeWidth={1}
          />
          <text x={34} y={14} textAnchor="end" className="svgAxisLabel">
            {cadenceGeometry.maxSec}s
          </text>
          <text x={34} y={cadenceGeometry.targetY + 3} textAnchor="end" className="svgAxisLabel accent">
            {cadence.targetIntervalSec}s
          </text>

          {cadenceGeometry.bars.map((bar, idx) => {
            const isHovered = hoverIndex === idx;
            const fill =
              bar.tone === "ontime"
                ? "var(--fp-zen-8)"
                : bar.tone === "slip"
                  ? "var(--fp-status-warning)"
                  : bar.tone === "stall"
                    ? "var(--fp-status-error)"
                    : "var(--fp-ink-raised)";
            return (
              <g key={bar.point.height}>
                {isHovered ? (
                  <rect
                    x={bar.x - 1}
                    y={6}
                    width={bar.width + 2}
                    height={cadenceGeometry.baselineY - 6}
                    fill="var(--fp-ink-line)"
                  />
                ) : null}
                <rect
                  x={bar.x}
                  y={bar.y}
                  width={bar.width}
                  height={bar.height}
                  rx={1}
                  fill={fill}
                  opacity={hoverIndex === null || isHovered ? 1 : 0.65}
                />
                <rect
                  x={bar.x - 0.5}
                  y={0}
                  width={bar.width + 1}
                  height={cadenceHeight}
                  fill="transparent"
                  onMouseEnter={() => setHoverIndex(idx)}
                />
              </g>
            );
          })}
        </svg>
      </div>

      <div className="microGrid">
        <div className="microStat">
          <span className="ledger">On-time rate</span>
          <strong className="mono">{cadence.onTimeRatePct !== null ? `${cadence.onTimeRatePct.toFixed(1)}%` : "—"}</strong>
        </div>
        <div className="microStat">
          <span className="ledger">Missed slots</span>
          <strong className={`mono ${cadence.missedSlots > 0 ? "toneWarn" : "toneOk"}`}>{cadence.missedSlots}</strong>
        </div>
        <div className="microStat">
          <span className="ledger">Max gap</span>
          <strong className="mono">{cadence.maxIntervalSec !== null ? `${cadence.maxIntervalSec}s` : "—"}</strong>
        </div>
        <div className="microStat">
          <span className="ledger">Active momentums</span>
          <strong className="mono">
            {activity.nonEmptyMomentums}/{cadence.windowMomentums}
          </strong>
        </div>
      </div>
    </article>
  );
}

function PillarHealthPanel({ snapshot, fetchedAgeSec }: { snapshot: ChainActivitySnapshot; fetchedAgeSec: number }) {
  const [selectedTape, setSelectedTape] = useState<ChainMomentumPoint | null>(null);
  const pillars = snapshot.pillars;
  const tapeSeries = useMemo(() => snapshot.series.slice(-60), [snapshot.series]);

  const colorMap = useMemo(() => {
    const map = new Map<string, string>();
    (pillars?.list ?? []).forEach((pillar, idx) => {
      const color = pillarColor(pillar.name, idx);
      map.set(pillar.producerAddress, color);
      map.set(pillar.name, color);
    });
    return map;
  }, [pillars]);

  const activeInspect = selectedTape ?? tapeSeries.at(-1);
  const hasUpcomingTickSlots = Boolean(
    pillars && snapshot.chain && pillars.epochExpectedTotal > snapshot.chain.frontierHeight
  );

  return (
    <section className="panel chainCard">
      <div className="chainCardHead">
        <div>
          <span className="ledger">Consensus &amp; momentum producers</span>
          <h2>Pillar health</h2>
        </div>
        {pillars ? (
          <div className="chartReadout mono">
            <span className={pillars.activeInEpoch === pillars.total ? "toneOk" : "toneWarn"}>
              {pillars.activeInEpoch}/{pillars.total} producing
            </span>
            <span
              className="mutedText"
              title={
                hasUpcomingTickSlots
                  ? "Includes upcoming slots allocated for the current 5-minute election tick"
                  : undefined
              }
            >
              epoch {pillars.epochEfficiencyPct !== null ? `${pillars.epochEfficiencyPct.toFixed(1)}%` : "—"}
              {hasUpcomingTickSlots ? " (in-progress tick)" : ""}
            </span>
          </div>
        ) : null}
      </div>

      {tapeSeries.length > 0 ? (
        <div className="producerTapeBox">
          <div className="tapeHeader">
            <span className="ledger">Latest {tapeSeries.length} momentums (oldest → newest)</span>
            {activeInspect ? (
              <span className="mono tapeInspect">
                #{activeInspect.height.toLocaleString("en-US")} ·{" "}
                <strong>{activeInspect.producerName ?? shortAddress(activeInspect.producer)}</strong> ·{" "}
                {activeInspect.intervalSec !== null ? `${activeInspect.intervalSec}s` : "—"} · {activeInspect.txCount} tx ·{" "}
                {formatMultiplier(activeInspect.nextFusionPrice)}/{formatMultiplier(activeInspect.nextWorkPrice)}
              </span>
            ) : null}
          </div>
          <div
            className="producerTape"
            role="list"
            aria-label="Recent momentum producers"
            onMouseLeave={() => setSelectedTape(null)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setSelectedTape(null);
              }
            }}
          >
            {tapeSeries.map((pt) => {
              const color = colorMap.get(pt.producer) ?? pillarColor(pt.producer || String(pt.height));
              const hadGap = pt.intervalSec !== null && pt.intervalSec >= 18;
              const isSelected = activeInspect?.height === pt.height;
              return (
                <button
                  key={pt.height}
                  type="button"
                  role="listitem"
                  className={`tapeCell${hadGap ? " hasGap" : ""}${isSelected ? " active" : ""}`}
                  style={{ "--cell-color": color } as React.CSSProperties}
                  onMouseEnter={() => setSelectedTape(pt)}
                  onFocus={() => setSelectedTape(pt)}
                  title={`#${pt.height} · ${pt.producerName ?? pt.producer} · ${pt.intervalSec ?? "—"}s · ${pt.txCount} tx`}
                  aria-label={`Momentum ${pt.height} by ${pt.producerName ?? pt.producer}`}
                >
                  {pt.txCount > 0 ? <span className="tapeTxPip" /> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {pillars && pillars.list.length > 0 ? (
        <div className="tableWrap">
          <table className="pillarTable">
            <thead>
              <tr>
                <th>Pillar</th>
                <th>Status</th>
                <th>Epoch efficiency</th>
                <th>Last 120m</th>
                <th>Last seen</th>
                <th>Weight</th>
              </tr>
            </thead>
            <tbody>
              {pillars.list.map((pillar, idx) => {
                const status = pillarStatusLabel(pillar);
                const eff = pillar.efficiencyPct;
                const effTone = status.tone === "ok" ? "ok" : efficiencyBarTone(eff);
                const swatch = colorMap.get(pillar.producerAddress) ?? pillarColor(pillar.name, idx);
                const liveAgeSec =
                  pillar.lastProducedAgeSec !== undefined ? pillar.lastProducedAgeSec + fetchedAgeSec : undefined;
                return (
                  <tr key={pillar.producerAddress || pillar.name}>
                    <td>
                      <div className="pillarIdentity">
                        <span className="pillarSwatch" style={{ background: swatch }} aria-hidden="true" />
                        <div>
                          <strong>{pillar.name}</strong>
                          <div className="pillarSub mono">
                            <span>#{pillar.rank + 1}</span>
                            <AddressChip address={pillar.producerAddress} />
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`statusPill ${status.tone}`}>{status.label}</span>
                    </td>
                    <td>
                      <div className="effCell">
                        <div className="effTrack">
                          <div
                            className={`effFill ${effTone}`}
                            style={{ width: `${Math.max(0, Math.min(100, eff ?? 0))}%` }}
                          />
                        </div>
                        <span className="mono effText">
                          {pillar.producedMomentums}/{pillar.expectedMomentums}
                          {eff !== null ? ` (${eff.toFixed(1)}%)` : ""}
                        </span>
                      </div>
                    </td>
                    <td className="mono">{pillar.recentProduced}</td>
                    <td className="mono mutedText">
                      {liveAgeSec !== undefined ? `${formatDurationSeconds(liveAgeSec)} ago` : "None"}
                    </td>
                    <td className="mono">{formatCompactNumber(pillar.weightZnn)} ZNN</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="emptyState">On-chain pillar list unavailable from RPC.</div>
      )}
    </section>
  );
}

function SporksAndTransactionsRow({ snapshot }: { snapshot: ChainActivitySnapshot }) {
  const activity = snapshot.activity;
  const sporks = snapshot.sporks;
  const totalBase = activity?.totalBasePlasmaWindow ?? 0;
  const fusedShare = totalBase > 0 ? ((activity?.fusedBasePlasmaWindow ?? 0) / totalBase) * 100 : 0;
  const powShare = totalBase > 0 ? ((activity?.powBasePlasmaWindow ?? 0) / totalBase) * 100 : 0;

  return (
    <div className="chainSplitRow">
      <article className="panel chainCard">
        <div className="chainCardHead">
          <div>
            <span className="ledger">Protocol features</span>
            <h2>On-chain sporks</h2>
          </div>
          <span className="mono mutedText">
            {sporks.filter((s) => s.enforced).length}/{sporks.length} enforced
          </span>
        </div>

        {sporks.length > 0 ? (
          <div className="sporkStatusList">
            {sporks.map((spork) => {
              const pill = spork.enforced
                ? { label: "Enforced", tone: "ok" }
                : spork.activated
                  ? { label: "Scheduled", tone: "warn" }
                  : { label: "Inactive", tone: "muted" };
              return (
                <div key={spork.id} className="sporkStatusRow">
                  <div className="sporkStatusInfo">
                    <div className="sporkStatusTitle">
                      <strong>{spork.name}</strong>
                      <span className="mono mutedText">h ≥ {spork.enforcementHeight.toLocaleString("en-US")}</span>
                    </div>
                    {spork.description ? <small className="mutedText">{spork.description}</small> : null}
                  </div>
                  <span className={`statusPill ${pill.tone}`}>{pill.label}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="emptyState">Spork state unavailable from RPC.</div>
        )}
      </article>

      <article className="panel chainCard">
        <div className="chainCardHead">
          <div>
            <span className="ledger">Recent account blocks</span>
            <h2>Latest transactions</h2>
          </div>
          <a className="explorerInlineLink mono" href={EXPLORER_URL} target="_blank" rel="noreferrer">
            Explorer <ExternalLink size={14} />
          </a>
        </div>

        {totalBase > 0 ? (
          <div className="plasmaMixBox">
            <div className="capacityHeader">
              <span className="ledger">Plasma payment mix (detailed window)</span>
              <span className="mono mutedText">
                Fused {fusedShare.toFixed(0)}% · PoW {powShare.toFixed(0)}%
              </span>
            </div>
            <div className="capacityMeter">
              <div className="capacityFill fused" style={{ width: `${fusedShare}%` }} />
              <div className="capacityFill pow" style={{ width: `${powShare}%` }} />
            </div>
          </div>
        ) : null}

        {activity && activity.recentTransactions.length > 0 ? (
          <div className="tableWrap">
            <table className="txTable">
              <thead>
                <tr>
                  <th>Height</th>
                  <th>Type</th>
                  <th>From → To</th>
                  <th>Amount</th>
                  <th>Plasma</th>
                </tr>
              </thead>
              <tbody>
                {activity.recentTransactions.map((tx) => {
                  const modeTone =
                    tx.paymentMode === "fused"
                      ? "ok"
                      : tx.paymentMode === "pow"
                        ? "warn"
                        : tx.paymentMode === "hybrid"
                          ? "ok"
                          : "muted";
                  const modeLabel =
                    tx.paymentMode === "fused"
                      ? "Fused"
                      : tx.paymentMode === "pow"
                        ? "PoW"
                        : tx.paymentMode === "hybrid"
                          ? "Hybrid"
                          : "Contract";
                  return (
                    <tr key={`${tx.momentumHeight}-${tx.hash}`}>
                      <td className="mono">#{tx.momentumHeight.toLocaleString("en-US")}</td>
                      <td>
                        <span className="txTypeTag mono">{tx.blockTypeLabel}</span>
                      </td>
                      <td>
                        <div className="txFlow">
                          <AddressChip address={tx.address} />
                          <span className="mutedText">→</span>
                          <AddressChip address={tx.toAddress} />
                        </div>
                      </td>
                      <td className="mono">
                        {tx.amount !== "0"
                          ? `${formatTokenAmount(tx.amount, tx.tokenDecimals ?? 8)}${tx.tokenSymbol ? ` ${tx.tokenSymbol}` : ""}`
                          : "—"}
                      </td>
                      <td>
                        <div className="txPlasmaCell">
                          <span className="mono">{formatCompactNumber(tx.usedPlasma || tx.basePlasma)}</span>
                          <span className={`miniPill ${modeTone}`}>{modeLabel}</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="emptyState txEmpty">
            <p>No account blocks in the last {snapshot.cadence?.windowMomentums ?? 120} momentums.</p>
            <small>
              Send a transaction or run a go-zenon-v1 load test to inspect live account blocks, fused vs PoW split, and dynamic plasma cost shifts here.
            </small>
          </div>
        )}
      </article>
    </div>
  );
}

export function ChainActivityDashboard() {
  const [snapshot, setSnapshot] = useState<ChainActivitySnapshot | null>(null);
  const [refreshState, setRefreshState] = useState<RefreshState>("idle");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const requestSeq = useRef(0);

  const load = useCallback(async (manual = false) => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    if (manual) setRefreshState("refreshing");
    try {
      const next = await api<ChainActivitySnapshot>("/api/public/chain");
      if (requestSeq.current !== seq) return;
      setSnapshot(next);
      setNowMs(Date.now());
      if (manual) {
        setRefreshState("updated");
        window.setTimeout(() => {
          if (requestSeq.current === seq) setRefreshState("idle");
        }, 1200);
      }
    } catch {
      if (requestSeq.current !== seq) return;
      if (manual) {
        setRefreshState("error");
        window.setTimeout(() => {
          if (requestSeq.current === seq) setRefreshState("idle");
        }, 1600);
      }
    }
  }, []);

  useEffect(() => {
    void load(false);
    const poll = window.setInterval(() => void load(false), POLL_INTERVAL_MS);
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [load]);

  if (!snapshot) {
    return (
      <section className="chainSection" aria-label="Live chain telemetry">
        <div className="panel chainLoading">
          <Activity size={18} className="spinIcon" />
          <span className="mono mutedText">Connecting to testnet RPC telemetry…</span>
        </div>
      </section>
    );
  }

  const fetchedAgeSec = Math.max(0, Math.floor((nowMs - Date.parse(snapshot.fetchedAt)) / 1000));
  const tone = healthTone(snapshot.health.status);
  const chain = snapshot.chain;
  const cadence = snapshot.cadence;
  const activity = snapshot.activity;
  const plasma = snapshot.plasma;
  const pillars = snapshot.pillars;
  const liveFrontierAgeSec = chain ? Math.max(0, Math.floor(nowMs / 1000) - chain.frontierTimestamp) : undefined;

  return (
    <section className="chainSection" aria-label="Live on-chain activity and health">
      <div className="chainBanner panel">
        <div className="chainBannerMain">
          <div className="chainBannerStatus">
            <span className={`liveDot ${tone === "ok" ? "on" : tone}`} aria-hidden="true" />
            <span className={`statusPill ${tone}`}>{snapshot.health.status}</span>
            <strong className="chainHeadline">{snapshot.health.summary}</strong>
          </div>
          <div className="chainBannerAside">
            <span className="mono mutedText">
              Auto-refresh 10s · updated {Number.isFinite(fetchedAgeSec) ? `${fetchedAgeSec}s ago` : "just now"}
            </span>
            <RefreshButton refresh={() => load(true)} state={refreshState} />
          </div>
        </div>

        {snapshot.stale && snapshot.error ? (
          <div className="chainNotice warn">
            <AlertTriangle size={15} />
            <span>Showing cached chain telemetry — latest RPC poll failed ({snapshot.error}).</span>
          </div>
        ) : null}

        {snapshot.available && snapshot.health.reasons.length > 0 ? (
          <div className="healthReasons">
            {snapshot.health.reasons.map((reason) => (
              <span key={reason} className={`reasonChip ${tone}`}>
                <AlertTriangle size={13} />
                {reason}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {!snapshot.available || !chain ? (
        <div className="panel emptyState">
          <strong>Live chain RPC unreachable</strong>
          <p className="mutedText">{snapshot.error ?? "No response from testnet RPC."}</p>
        </div>
      ) : (
        <>
          <div className="chainKpiGrid">
            <div className="statTile kpiTile">
              <div className="kpiHead">
                <span className="ledger">Momentum height</span>
                <Layers size={15} className="mutedText" />
              </div>
              <strong className="mono">#{chain.frontierHeight.toLocaleString("en-US")}</strong>
              <small>
                {chain.dynamicPlasmaActive ? `v${chain.momentumVersion} Dynamic Plasma` : `v${chain.momentumVersion} Legacy`} ·{" "}
                {liveFrontierAgeSec !== undefined ? `${formatDurationSeconds(liveFrontierAgeSec)} ago` : "—"}
              </small>
            </div>

            <div className="statTile kpiTile">
              <div className="kpiHead">
                <span className="ledger">Momentum cadence</span>
                <Activity size={15} className="mutedText" />
              </div>
              <strong className={`mono tone-${cadenceTone(cadence?.avgIntervalSec ?? null)}`}>
                {cadence?.avgIntervalSec !== null && cadence?.avgIntervalSec !== undefined
                  ? `${cadence.avgIntervalSec.toFixed(1)}s`
                  : "—"}
              </strong>
              <small>
                target {cadence?.targetIntervalSec ?? 10}s · {cadence?.missedSlots ?? 0} missed slots
              </small>
            </div>

            <div className="statTile kpiTile">
              <div className="kpiHead">
                <span className="ledger">Transactions</span>
                <Zap size={15} className="mutedText" />
              </div>
              <strong className="mono">{(activity?.txCountWindow ?? 0).toLocaleString("en-US")}</strong>
              <small>
                {(activity?.txPerMinute ?? 0).toFixed(1)}/min · peak {(activity?.peakTxInMomentum ?? 0).toLocaleString("en-US")} (
                {formatTps(activity?.peakTxPerSecond ?? (activity?.peakTxInMomentum ?? 0) / (cadence?.targetIntervalSec || 10))} TPS)
              </small>
            </div>

            <div className="statTile kpiTile">
              <div className="kpiHead">
                <span className="ledger">Fusion plasma cost</span>
                <Flame size={15} className="mutedText" />
              </div>
              <strong className={`mono tone-${priceTone(plasma?.fusionMultiplier ?? 1)}`}>
                {plasma ? formatMultiplier(plasma.nextFusionPrice) : "—"}
              </strong>
              <small>
                {plasma
                  ? `${formatCompactNumber(plasma.standardTxFusedPlasma)} plasma (${plasma.standardTxFusedQsr.toFixed(1)} QSR) · high ${formatMultiplier(plasma.fusionPriceHigh)}`
                  : "—"}
              </small>
            </div>

            <div className="statTile kpiTile">
              <div className="kpiHead">
                <span className="ledger">PoW plasma cost</span>
                <Flame size={15} className="mutedText" />
              </div>
              <strong className={`mono tone-${priceTone(plasma?.workMultiplier ?? 1)}`}>
                {plasma ? formatMultiplier(plasma.nextWorkPrice) : "—"}
              </strong>
              <small>
                {plasma
                  ? `${formatCompactNumber(plasma.standardTxPowDifficulty)} diff / std tx · high ${formatMultiplier(plasma.workPriceHigh)}`
                  : "—"}
              </small>
            </div>

            <div className="statTile kpiTile">
              <div className="kpiHead">
                <span className="ledger">Pillars producing</span>
                <ShieldCheck size={15} className="mutedText" />
              </div>
              <strong className={`mono ${pillars && pillars.activeInEpoch < pillars.total ? "tone-warn" : "tone-ok"}`}>
                {pillars ? `${pillars.activeInEpoch}/${pillars.total}` : "—"}
              </strong>
              <small>
                {pillars?.epochEfficiencyPct !== null && pillars?.epochEfficiencyPct !== undefined
                  ? `${pillars.epochEfficiencyPct.toFixed(1)}% epoch`
                  : "epoch n/a"}
                {chain.peerCount !== undefined ? ` · ${chain.peerCount} peers` : ""}
              </small>
            </div>
          </div>

          <div className="chainChartsGrid">
            <PlasmaChartCard snapshot={snapshot} />
            <ActivityCadenceCard snapshot={snapshot} />
          </div>

          <PillarHealthPanel snapshot={snapshot} fetchedAgeSec={Number.isFinite(fetchedAgeSec) ? fetchedAgeSec : 0} />

          <SporksAndTransactionsRow snapshot={snapshot} />
        </>
      )}
    </section>
  );
}
