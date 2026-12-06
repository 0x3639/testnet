import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatAge, isCommitHash, isOnline, nodeBuildTitle, nodeCommit, nodeHealth, nodeMatchesCommit, nodeVersionLabel, telemetryNodes, type TelemetryNode } from "./telemetry";

const NOW = Date.parse("2026-09-13T12:00:00Z");
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

function node(latest: Partial<NonNullable<TelemetryNode["nodeStatus"]>["latest"]> | undefined, name = "n"): TelemetryNode {
  return {
    id: name,
    name,
    nodeType: "pillar",
    nodeStatus: latest ? { latest: { receivedAt: ago(10), ...latest }, historyCount: 1 } : undefined
  };
}

describe("nodeHealth", () => {
  it("is Online for a fresh, synced, error-free report", () => {
    const n = node({ sync: { state: 2, currentHeight: 100, targetHeight: 100 }, node: { serviceActive: true } });
    assert.deepEqual(nodeHealth(n, NOW), { label: "Online", tone: "ok" });
    assert.equal(isOnline(n, NOW), true);
  });

  it("reports No report, Stale, Install failed, Service down, Errors, Syncing, Lagging", () => {
    assert.equal(nodeHealth(node(undefined), NOW).label, "No report");
    assert.equal(nodeHealth(node({ receivedAt: ago(6 * 60) }), NOW).label, "Stale");
    assert.equal(nodeHealth(node({ node: { lastError: "boom" } }), NOW).label, "Install failed");
    assert.equal(nodeHealth(node({ node: { serviceActive: false } }), NOW).label, "Service down");
    assert.equal(nodeHealth(node({ logs: { errorCountLastMinute: 2 } }), NOW).label, "Errors");
    assert.equal(nodeHealth(node({ sync: { state: 1 } }), NOW).label, "Syncing");
    assert.equal(nodeHealth(node({ sync: { state: 2, currentHeight: 10, targetHeight: 100 } }), NOW).label, "Lagging");
  });

  it("reports Clock skew as warn at 2 minutes off and bad at 6 minutes off", () => {
    const warn = node({ receivedAt: ago(10), reportedAt: ago(10 + 2 * 60) });
    assert.deepEqual(nodeHealth(warn, NOW), { label: "Clock skew", tone: "warn" });
    const bad = node({ receivedAt: ago(10), reportedAt: ago(10 + 6 * 60) });
    assert.deepEqual(nodeHealth(bad, NOW), { label: "Clock skew", tone: "bad" });
  });

  it("reports Waiting when the node is waiting for a published release", () => {
    const n = node({ node: { waitingForRelease: true } });
    assert.deepEqual(nodeHealth(n, NOW), { label: "Waiting", tone: "warn" });
  });

  it("uses the supplied clock", () => {
    const n = node({ receivedAt: ago(10), sync: { state: 2 }, node: { serviceActive: true } });
    assert.equal(nodeHealth(n, NOW).label, "Online");
    assert.equal(nodeHealth(n, NOW + 10 * 60 * 1000).label, "Stale");
  });

  it("is Unknown for a report with only receivedAt", () => {
    const n: TelemetryNode = { id: "n", name: "n", nodeType: "pillar", nodeStatus: { latest: { receivedAt: ago(10) }, historyCount: 1 } };
    assert.deepEqual(nodeHealth(n, NOW), { label: "Unknown", tone: "muted" });
  });

  it("is Unknown for an unparseable receivedAt", () => {
    const n: TelemetryNode = { id: "n", name: "n", nodeType: "pillar", nodeStatus: { latest: { receivedAt: "not-a-date" }, historyCount: 1 } };
    assert.deepEqual(nodeHealth(n, NOW), { label: "Unknown", tone: "muted" });
  });
});

describe("formatAge and telemetryNodes", () => {
  it("formats ages relative to the supplied clock", () => {
    assert.equal(formatAge(undefined, NOW), "No report");
    assert.equal(formatAge(ago(12), NOW), "12s ago");
    assert.equal(formatAge(ago(18 * 60), NOW), "18m ago");
    assert.equal(formatAge(ago(3 * 3600), NOW), "3h ago");
  });

  it("flattens pillars and seed nodes in order", () => {
    const nodes = telemetryNodes({
      pillars: [{ id: "p1", pillarName: "alpha", pillarAddress: "", rewardAddress: "", producerAddress: "", producerIndex: 0, createdAt: "" }],
      seedNodes: [{ id: "s1", userId: "u", nodeName: "seed-1", publicIp: "1.2.3.4", p2pPort: 1, publicKey: "", enode: "", multiaddr: "", createdAt: "" }]
    });
    assert.deepEqual(nodes.map((n) => [n.id, n.name, n.nodeType]), [["p1", "alpha", "pillar"], ["s1", "seed-1", "seed"]]);
  });
});

describe("build version and commit helpers", () => {
  const SHA = "06747f3a51351b8f2ce5d9df9b8f2dd3e3845744";
  const OTHER = "124b4ced598e39431c4238c963b331a33f3d1d06";

  it("distinguishes real git commit hashes from placeholder strings", () => {
    assert.equal(isCommitHash(SHA), true);
    assert.equal(isCommitHash("06747f3a"), true);
    assert.equal(isCommitHash("clean-room"), false);
    assert.equal(isCommitHash("abc"), false);
    assert.equal(isCommitHash(undefined), false);
  });

  it("shows both process version and installed branch/ref without duplicating identical values", () => {
    const devNode = node({
      node: { serviceActive: true, installedRepo: "https://github.com/0x3639/go-zenon-v1.git", installedRef: "dev", installedCommit: SHA },
      process: { version: "0.0.1-v1", commit: "clean-room" }
    });
    assert.equal(nodeVersionLabel(devNode), "0.0.1-v1 · dev");
    assert.equal(nodeBuildTitle(devNode), `0x3639/go-zenon-v1 · dev @ ${SHA} · version 0.0.1-v1`);

    const sameTag = node({
      node: { serviceActive: true, installedRef: "v0.1.0-rc1", installedCommit: SHA },
      process: { version: "v0.1.0-rc1", commit: "clean-room" }
    });
    assert.equal(nodeVersionLabel(sameTag), "v0.1.0-rc1");

    const legacy = node({ process: { version: "v0.0.8" } });
    assert.equal(nodeVersionLabel(legacy), "v0.0.8");

    const waiting = node({ node: { waitingForRelease: true, installedRef: "dev" }, process: { version: "0.0.1-v1" } });
    assert.equal(nodeVersionLabel(waiting), "waiting");
    assert.equal(nodeBuildTitle(waiting), undefined);

    const errored = node({ node: { lastError: "mismatch", installedRef: "dev", installedCommit: SHA }, process: { version: "0.0.1-v1", commit: "clean-room" } });
    assert.equal(nodeVersionLabel(errored), "0.0.1-v1");
  });

  it("prefers a real process commit over installedCommit and falls back when process commit is a placeholder", () => {
    const cleanRoom = node({
      node: { serviceActive: true, installedCommit: SHA },
      process: { version: "0.0.1-v1", commit: "clean-room" }
    });
    assert.equal(nodeCommit(cleanRoom), SHA);
    assert.equal(nodeMatchesCommit(cleanRoom, SHA), true);
    assert.equal(nodeMatchesCommit(cleanRoom, OTHER), false);

    const realProcess = node({
      node: { serviceActive: true, installedCommit: SHA },
      process: { version: "v0.0.10", commit: OTHER }
    });
    assert.equal(nodeCommit(realProcess), OTHER);
    assert.equal(nodeMatchesCommit(realProcess, SHA), false);
    assert.equal(nodeMatchesCommit(realProcess, OTHER), true);

    // Waiting, errored, or stopped nodes must not match via installedCommit fallback.
    const waiting = node({ node: { serviceActive: true, waitingForRelease: true, installedCommit: SHA }, process: { commit: "clean-room" } });
    const errored = node({ node: { serviceActive: true, lastError: "failed", installedCommit: SHA }, process: { commit: "clean-room" } });
    const stopped = node({ node: { serviceActive: false, installedCommit: SHA }, process: { commit: "clean-room" } });
    assert.equal(nodeCommit(waiting), "clean-room");
    assert.equal(nodeCommit(errored), "clean-room");
    assert.equal(nodeMatchesCommit(waiting, SHA), false);
    assert.equal(nodeMatchesCommit(errored, SHA), false);
    assert.equal(nodeMatchesCommit(stopped, SHA), false);
  });
});
