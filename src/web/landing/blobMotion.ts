/*
  How the hero blob moves. Lengths are in units of the monolith's 465.4 x 437.1 view box and times in
  seconds. Nothing here touches the DOM, so the motion can be stepped and tested on its own.
*/

interface Ledge {
  x: number;
  y: number;
  /** Ledges one hop away. */
  near: number[];
}

/** Places to stand on top of the mark, chosen where its faces run dark enough for a green blob to read. */
export const LEDGES: Ledge[] = [
  { x: 52, y: 157, near: [1] },
  { x: 148, y: 116, near: [0, 2, 3] },
  { x: 216, y: 230, near: [1, 3] },
  { x: 308, y: 164, near: [1, 2, 4] },
  { x: 408, y: 110, near: [3, 5] },
  { x: 336, y: 58, near: [4] }
];

export interface Point {
  x: number;
  y: number;
}

export interface BlobPose {
  /** Closed SVG path of the outline. */
  path: string;
  /** The point on the mark right below the blob. */
  ground: Point;
  /** Height above that point. */
  lift: number;
}

interface Move {
  time: number;
  enter?: () => void;
  /** Called with the progress through the move, from 0 to 1. */
  during?: (progress: number) => void;
}

interface Spring {
  value: number;
  velocity: number;
  goal: number;
}

const RADIUS = 36;
const GRAVITY = 1700;
const STEP = 1 / 120;
const OUTLINE_POINTS = 12;
/** The blob follows a pointer fully within the first distance and not at all beyond the second. */
const NOTICE_NEAR = 140;
const NOTICE_FAR = 360;
/** With a pointer this close it stays on its ledge, so that it can be poked. */
const REACH = 110;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

function advance(spring: Spring, stiffness: number, damping: number, dt: number) {
  spring.velocity += (stiffness * (spring.goal - spring.value) - damping * spring.velocity) * dt;
  spring.value += spring.velocity * dt;
}

/** A smooth closed curve through the points (Catmull-Rom, written as cubic Beziers). */
function closedCurve(points: Point[]): string {
  const at = (index: number) => points[(index + points.length) % points.length];
  const write = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  const curves = points.map((point, index) => {
    const before = at(index - 1);
    const next = at(index + 1);
    const after = at(index + 2);
    return `C${write(point.x + (next.x - before.x) / 6, point.y + (next.y - before.y) / 6)} ${write(
      next.x - (after.x - point.x) / 6,
      next.y - (after.y - point.y) / 6
    )} ${write(next.x, next.y)}`;
  });
  return `M${write(points[0].x, points[0].y)}${curves.join("")}Z`;
}

export function createBlob(random: () => number = Math.random) {
  const between = (low: number, high: number) => mix(low, high, random());

  const squash: Spring = { value: 0, velocity: 0, goal: 0 };
  const lean: Spring = { value: 0, velocity: 0, goal: 0 };
  let ledge = 0;
  let ground: Point = { x: LEDGES[0].x, y: LEDGES[0].y };
  let lift = 0;
  let clock = 0;
  let pointer: Point | null = null;
  let moves: Move[] = [];
  let elapsed = 0;
  let entered = false;
  let rest = 1.2;
  let cheersDue = 0;

  const centre = (): Point => ({ x: ground.x, y: ground.y - lift - RADIUS * 0.8 });
  const pointerDistance = () => (pointer ? Math.hypot(pointer.x - centre().x, pointer.y - centre().y) : Infinity);

  function play(next: Move[]) {
    moves = next;
    elapsed = 0;
    entered = false;
  }

  function hop(to: number, height: number, crouch = 0.17): Move[] {
    let from = ground;
    return [
      { time: crouch, enter: () => (squash.goal = 0.3) },
      {
        time: Math.sqrt((8 * height) / GRAVITY),
        enter: () => {
          from = ground;
          ledge = to;
          squash.goal = -0.16;
          squash.velocity -= 4;
        },
        during: (progress) => {
          ground = { x: mix(from.x, LEDGES[to].x, progress), y: mix(from.y, LEDGES[to].y, progress) };
          lift = 4 * height * progress * (1 - progress);
        }
      },
      {
        time: 0.12,
        enter: () => {
          squash.goal = 0;
          squash.velocity += 3 + height / 16;
        }
      }
    ];
  }

  function idle(): Move[] {
    const roll = random();
    if (roll < 0.6 && pointerDistance() > REACH) {
      const { near } = LEDGES[ledge];
      const to = near[Math.min(near.length - 1, Math.floor(random() * near.length))];
      const across = Math.hypot(LEDGES[to].x - ground.x, LEDGES[to].y - ground.y);
      return hop(to, 34 + across * 0.3);
    }
    if (roll < 0.8) return [...hop(ledge, 12, 0.12), ...hop(ledge, 22, 0.1)];
    return [
      { time: 0.5, enter: () => (squash.goal = 0.24) },
      { time: 0.4, enter: () => (squash.goal = -0.2) },
      { time: 0.1, enter: () => (squash.goal = 0) }
    ];
  }

  function choose() {
    if (cheersDue > 0) {
      cheersDue -= 1;
      play([...hop(ledge, 30), ...hop(ledge, 54, 0.1), ...hop(ledge, 88, 0.12)]);
    } else if (rest <= 0) {
      play(idle());
      rest = between(2.2, 5);
    }
  }

  function follow() {
    const sway = Math.sin(clock * 0.8) * 0.05;
    if (!pointer) {
      lean.goal = sway;
      return;
    }
    const attention = 1 - clamp((pointerDistance() - NOTICE_NEAR) / (NOTICE_FAR - NOTICE_NEAR), 0, 1);
    lean.goal = mix(sway, clamp((pointer.x - centre().x) / 110, -1, 1) * 0.5, attention);
  }

  function tick(dt: number) {
    clock += dt;
    if (!moves.length) {
      rest -= dt;
      choose();
    }
    const move = moves[0];
    if (move) {
      if (!entered) {
        entered = true;
        move.enter?.();
      }
      elapsed += dt;
      move.during?.(Math.min(elapsed / move.time, 1));
      if (elapsed >= move.time) play(moves.slice(1));
    }
    follow();
    advance(squash, 420, 17, dt);
    advance(lean, 90, 11, dt);
    squash.value = clamp(squash.value, -0.45, 0.55);
  }

  return {
    step(seconds: number) {
      for (let left = seconds; left > 1e-6; left -= STEP) tick(Math.min(left, STEP));
    },

    /** Where the pointer is, or null once it has left. */
    notice(at: Point | null) {
      pointer = at;
    },

    /** Squashes and jumps on the spot; in the air it only jiggles. */
    poke() {
      if (lift > 0) {
        squash.velocity += 6;
        return;
      }
      squash.velocity += 5;
      play([...hop(ledge, 96, 0.13), ...hop(ledge, 20, 0.05)]);
    },

    /** Three rising hops, as soon as the current move ends. */
    cheer() {
      cheersDue += 1;
    },

    /** Drops everything and sits still. */
    settle() {
      play([]);
      cheersDue = 0;
      pointer = null;
      ground = { x: LEDGES[ledge].x, y: LEDGES[ledge].y };
      lift = 0;
      for (const spring of [squash, lean]) spring.value = spring.velocity = spring.goal = 0;
    },

    pose(): BlobPose {
      const airborne = clamp(lift / 24, 0, 1);
      const outline = Array.from({ length: OUTLINE_POINTS }, (_, index) => {
        const angle = (index / OUTLINE_POINTS) * 2 * Math.PI;
        const radius =
          RADIUS * (1 + 0.055 * Math.sin(clock * 1.3 + 2 * angle) + 0.035 * Math.sin(clock * 1.9 - 3 * angle + 1));
        const y = radius * Math.sin(angle);
        return {
          x: radius * Math.cos(angle) * (1 + (0.1 * y) / RADIUS),
          // On the ground its weight flattens the underside.
          y: y > 0 ? y * mix(0.74, 1, airborne) : y
        };
      });
      const sole = Math.max(...outline.map((point) => point.y));
      const tall = 1 - squash.value;
      const wide = 1 / Math.sqrt(tall);
      const points = outline.map((point) => {
        const up = (sole - point.y) * tall;
        return { x: ground.x + point.x * wide + lean.value * up, y: ground.y + RADIUS * 0.2 - lift - up };
      });
      return { path: closedCurve(points), ground, lift };
    }
  };
}
