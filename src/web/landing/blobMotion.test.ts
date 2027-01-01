import assert from "node:assert/strict";
import test from "node:test";
import { createBlob, LEDGES } from "./blobMotion";

/** A repeatable stand-in for Math.random. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

const isOnLedge = ({ x, y }: { x: number; y: number }) => LEDGES.some((ledge) => ledge.x === x && ledge.y === y);

/** Steps at 60 frames a second and returns the pose of every frame. */
function run(blob: ReturnType<typeof createBlob>, seconds: number) {
  return Array.from({ length: Math.round(seconds * 60) }, () => {
    blob.step(1 / 60);
    return blob.pose();
  });
}

const jumps = (poses: { lift: number }[]) =>
  poses.filter((pose, index) => pose.lift > 0 && (index === 0 || poses[index - 1].lift === 0)).length;

/** The sideways middle of an outline, relative to where the blob stands. */
function tilt(pose: { path: string; ground: { x: number } }) {
  const numbers = pose.path.match(/-?[\d.]+/g)!.map(Number);
  const xs = numbers.filter((_, index) => index % 2 === 0);
  return (Math.min(...xs) + Math.max(...xs)) / 2 - pose.ground.x;
}

test("every ledge can be left and reached", () => {
  LEDGES.forEach((ledge, index) => {
    assert.ok(ledge.near.length > 0);
    for (const next of ledge.near) assert.ok(LEDGES[next].near.includes(index));
  });
});

test("an idle blob wanders between ledges and only leaves them in the air", () => {
  const poses = run(createBlob(seeded(7)), 120);
  const visited = new Set<string>();
  for (const pose of poses) {
    assert.doesNotMatch(pose.path, /NaN|Infinity/);
    if (pose.lift > 0) continue;
    assert.ok(isOnLedge(pose.ground));
    visited.add(`${pose.ground.x}`);
  }
  assert.ok(visited.size >= 4, `visited ${visited.size} ledges`);
});

test("a poke makes it jump on the spot", () => {
  const blob = createBlob(seeded(7));
  blob.poke();
  const poses = run(blob, 1);
  assert.ok(Math.max(...poses.map((pose) => pose.lift)) > 80);
  assert.ok(poses.every((pose) => pose.ground.x === LEDGES[0].x));
});

test("constant poking neither breaks nor launches it", () => {
  const blob = createBlob(seeded(7));
  for (let count = 0; count < 200; count += 1) {
    blob.poke();
    for (const pose of run(blob, 0.1)) {
      assert.doesNotMatch(pose.path, /NaN|Infinity/);
      assert.ok(pose.lift <= 96);
    }
  }
});

test("each cheer is three hops, and waits for a jump in progress", () => {
  const blob = createBlob(seeded(7));
  blob.cheer();
  assert.equal(jumps(run(blob, 2)), 3);

  const busy = createBlob(seeded(7));
  busy.poke();
  run(busy, 0.3);
  busy.cheer();
  assert.ok(jumps(run(busy, 3)) >= 4);
});

test("it leans towards a nearby pointer and ignores a distant one", () => {
  const lean = (x: number) => {
    const blob = createBlob(seeded(7));
    blob.notice({ x, y: LEDGES[0].y - 30 });
    run(blob, 0.9);
    return tilt(blob.pose());
  };
  const away = lean(5000);
  assert.ok(lean(LEDGES[0].x + 120) > away + 5);
  assert.ok(lean(LEDGES[0].x - 120) < away - 5);
});

test("it stays on its ledge while a pointer is within reach", () => {
  const blob = createBlob(seeded(7));
  blob.notice({ x: LEDGES[0].x + 20, y: LEDGES[0].y - 30 });
  assert.ok(run(blob, 60).every((pose) => pose.ground.x === LEDGES[0].x));
});

test("settling in mid-air puts it back on a ledge, at rest", () => {
  const blob = createBlob(seeded(7));
  blob.cheer();
  run(blob, 0.35);
  assert.ok(blob.pose().lift > 0);
  blob.settle();
  assert.equal(blob.pose().lift, 0);
  assert.ok(isOnLedge(blob.pose().ground));
  assert.equal(jumps(run(blob, 0.5)), 0);
});
