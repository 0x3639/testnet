import type { AdminOverview, PublicNodeStatus } from "../../shared/types";
import { repoShortName } from "../shared/format";

const COMMIT_HASH_PATTERN = /^[0-9a-f]{7,40}$/i;

export type TelemetryNode = {
  id: string;
  name: string;
  nodeType: "pillar" | "seed";
  nodeStatus?: PublicNodeStatus;
};

export type HealthTone = "ok" | "warn" | "bad" | "muted";
export interface NodeHealth {
  label: string;
  tone: HealthTone;
}

/** A node that has not reported for this long is Stale. */
export const STALE_AFTER_MS = 5 * 60 * 1000;

export function telemetryNodes(overview: Pick<AdminOverview, "pillars" | "seedNodes">): TelemetryNode[] {
  return [
    ...overview.pillars.map((pillar) => ({ id: pillar.id, name: pillar.pillarName, nodeType: "pillar" as const, nodeStatus: pillar.nodeStatus })),
    ...overview.seedNodes.map((seedNode) => ({ id: seedNode.id, name: seedNode.nodeName, nodeType: "seed" as const, nodeStatus: seedNode.nodeStatus }))
  ];
}

export function formatAge(value?: string, now = Date.now()): string {
  if (!value) return "No report";
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return "Unknown";
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ago`;
}

export function syncStateLabel(value?: number): string {
  if (value === 1) return "Syncing";
  if (value === 2) return "Synced";
  if (value === 0) return "Unknown";
  return value === undefined ? "Unknown" : String(value);
}

export function heightLag(node: TelemetryNode): string {
  const sync = node.nodeStatus?.latest?.sync;
  if (sync?.currentHeight === undefined || sync.targetHeight === undefined) return "-";
  return String(Math.max(0, sync.targetHeight - sync.currentHeight));
}

export function clockSkewSeconds(node: TelemetryNode): number | undefined {
  const latest = node.nodeStatus?.latest;
  if (!latest?.reportedAt) return undefined;
  const reportedAt = Date.parse(latest.reportedAt);
  const receivedAt = Date.parse(latest.receivedAt);
  if (Number.isNaN(reportedAt) || Number.isNaN(receivedAt)) return undefined;
  return Math.round((reportedAt - receivedAt) / 1000);
}

export function formatClockSkew(node: TelemetryNode): string {
  const skew = clockSkewSeconds(node);
  if (skew === undefined) return "-";
  const abs = Math.abs(skew);
  const sign = skew > 0 ? "+" : skew < 0 ? "-" : "";
  if (abs < 60) return `${sign}${abs}s`;
  const minutes = Math.floor(abs / 60);
  const seconds = abs % 60;
  return seconds ? `${sign}${minutes}m ${seconds}s` : `${sign}${minutes}m`;
}

export function shortCommit(value?: string): string {
  if (!value) return "-";
  return value.length > 12 ? `${value.slice(0, 12)}...` : value;
}

export function isCommitHash(value?: string): value is string {
  return Boolean(value && COMMIT_HASH_PATTERN.test(value.trim()));
}

/**
 * The node's git commit for display. Prefers a real hex commit reported by the znnd process; when
 * the binary reports a placeholder (such as go-zenon-v1's "clean-room" without -ldflags), falls
 * back to the bootstrap agent's verified commit when not waiting or errored.
 */
export function nodeCommit(node: TelemetryNode): string | undefined {
  const latest = node.nodeStatus?.latest;
  if (!latest) return undefined;
  const processCommit = latest.process?.commit?.trim();
  if (isCommitHash(processCommit)) return processCommit;
  const installedCommit = latest.node?.installedCommit?.trim();
  if (!latest.node?.waitingForRelease && !latest.node?.lastError && isCommitHash(installedCommit)) {
    return installedCommit;
  }
  return processCommit || undefined;
}

/**
 * True when the node is running the expected commit. Prefers a real hex commit from stats.processInfo
 * and falls back to the agent's verified installedCommit only when the service is active and neither
 * waiting nor errored (so older agents that echo the manifest never falsely mark an upgrade done).
 */
export function nodeMatchesCommit(node: TelemetryNode, expectedCommit?: string): boolean {
  const expected = expectedCommit?.trim().toLowerCase();
  if (!expected) return false;
  const latest = node.nodeStatus?.latest;
  if (!latest) return false;
  const processCommit = latest.process?.commit?.trim().toLowerCase();
  if (isCommitHash(processCommit)) {
    return processCommit.startsWith(expected) || expected.startsWith(processCommit);
  }
  const installedCommit = latest.node?.installedCommit?.trim().toLowerCase();
  if (
    latest.node?.serviceActive === true &&
    !latest.node?.waitingForRelease &&
    !latest.node?.lastError &&
    isCommitHash(installedCommit)
  ) {
    return installedCommit.startsWith(expected) || expected.startsWith(installedCommit);
  }
  return false;
}

/** Concise version + branch/tag label for the Node Status table. */
export function nodeVersionLabel(node: TelemetryNode): string {
  const latest = node.nodeStatus?.latest;
  if (!latest) return "-";
  if (latest.node?.waitingForRelease) return "waiting";
  const version = latest.process?.version?.trim() || "";
  const ref = (!latest.node?.lastError ? latest.node?.installedRef?.trim() : "") || "";
  if (version && ref && version.toLowerCase() !== ref.toLowerCase()) {
    return `${version} · ${ref}`;
  }
  return version || ref || "-";
}

/** Full build provenance tooltip for the Version cell. */
export function nodeBuildTitle(node: TelemetryNode): string | undefined {
  const latest = node.nodeStatus?.latest;
  if (!latest || latest.node?.waitingForRelease) return undefined;
  const parts: string[] = [];
  if (!latest.node?.lastError && latest.node?.installedRepo) {
    parts.push(repoShortName(latest.node.installedRepo));
  }
  const ref = !latest.node?.lastError ? latest.node?.installedRef?.trim() : undefined;
  const commit = nodeCommit(node);
  if (ref && commit) {
    parts.push(`${ref} @ ${commit}`);
  } else if (ref) {
    parts.push(ref);
  } else if (commit) {
    parts.push(commit);
  }
  const version = latest.process?.version?.trim();
  if (version) parts.push(`version ${version}`);
  return parts.length ? parts.join(" · ") : undefined;
}

export function nodeHealth(node: TelemetryNode, now = Date.now()): NodeHealth {
  const latest = node.nodeStatus?.latest;
  if (!latest) return { label: "No report", tone: "muted" };

  const receivedAt = Date.parse(latest.receivedAt);
  if (Number.isNaN(receivedAt)) return { label: "Unknown", tone: "muted" };

  const ageMs = now - receivedAt;
  if (!Number.isNaN(ageMs) && ageMs > STALE_AFTER_MS) return { label: "Stale", tone: "bad" };
  const skew = clockSkewSeconds(node);
  if (skew !== undefined && Math.abs(skew) > 5 * 60) return { label: "Clock skew", tone: "bad" };
  if (skew !== undefined && Math.abs(skew) > 60) return { label: "Clock skew", tone: "warn" };
  if (latest.node?.lastError) return { label: "Install failed", tone: "bad" };
  if (latest.node?.waitingForRelease) return { label: "Waiting", tone: "warn" };
  if (latest.node?.serviceActive === false) return { label: "Service down", tone: "bad" };
  if ((latest.logs?.errorCountLastMinute ?? 0) > 0) return { label: "Errors", tone: "bad" };
  if (latest.sync?.state !== undefined && latest.sync.state !== 2) return { label: syncStateLabel(latest.sync.state), tone: "warn" };
  if (latest.sync?.currentHeight !== undefined && latest.sync.targetHeight !== undefined && latest.sync.targetHeight - latest.sync.currentHeight > 5) {
    return { label: "Lagging", tone: "warn" };
  }
  if (latest.node?.serviceActive === true && latest.sync?.state === 2) return { label: "Online", tone: "ok" };
  return { label: "Unknown", tone: "muted" };
}

export function isOnline(node: TelemetryNode, now = Date.now()): boolean {
  return nodeHealth(node, now).label === "Online";
}
