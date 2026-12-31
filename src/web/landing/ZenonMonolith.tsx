interface Face {
  points: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  shade?: number;
}

/*
  The Zenon mark in isometric projection, extruded 165 units downward. Generated from the
  208.14 x 320 brand path: each face carries its own gradient, running from the lit edge to nothing.
  Walls are listed back to front, so later ones paint over earlier ones.
*/
const WALLS: Face[] = [
  { points: "246.3,24.1 364.4,92.3 364.4,257.3 246.3,189.1", x1: 246.3, y1: 24.1, x2: 174.9, y2: 147.9, shade: 0.72 },
  { points: "240,104.4 426.6,128.2 426.6,293.2 240,269.4", x1: 240, y1: 104.4, x2: 219.3, y2: 266.8, shade: 0.72 },
  { points: "426.6,128.2 461.4,108.1 461.4,273.1 426.6,293.2", x1: 426.6, y1: 128.2, x2: 498, y2: 251.9, shade: 1 },
  { points: "177.2,108.3 284.2,170.1 284.2,335.1 177.2,273.3", x1: 177.2, y1: 108.3, x2: 105.7, y2: 232.1, shade: 0.72 },
  { points: "38.8,184.1 129.4,131.8 129.4,296.8 38.8,349.1", x1: 38.8, y1: 184.1, x2: 110.3, y2: 307.9, shade: 1 },
  { points: "4,164 38.8,184.1 38.8,349.1 4,329", x1: 4, y1: 164, x2: -67.4, y2: 287.8, shade: 0.72 },
  { points: "129.4,131.8 149.4,248 149.4,413 129.4,296.8", x1: 129.4, y1: 131.8, x2: 101.9, y2: 136.5, shade: 0.72 },
  { points: "184.3,268.1 353.9,170.1 353.9,335.1 184.3,433.1", x1: 184.3, y1: 268.1, x2: 255.7, y2: 391.8, shade: 1 },
  { points: "149.4,248 184.3,268.1 184.3,433.1 149.4,413", x1: 149.4, y1: 248, x2: 78, y2: 371.7, shade: 0.72 }
];

const TOP: Face[] = [
  { points: "281.1,4 461.4,108.1 426.6,128.2 246.3,24.1", x1: 263.8, y1: 14, x2: 443.9, y2: 118 },
  { points: "364.4,92.3 426.6,128.2 240,104.4 177.2,108.3 133.6,89.2 173.5,66.1", x1: 168.5, y1: 79, x2: 395.4, y2: 110 },
  { points: "240,104.4 353.9,170.1 319,190.3 177.2,108.3", x1: 173.7, y1: 86, x2: 336.6, y2: 180 },
  { points: "133.6,89.2 177.2,108.3 193.1,222.7 184.3,268.1 149.4,248 129.4,131.8", x1: 184.1, y1: 248, x2: 133.9, y2: 109 },
  { points: "284.2,170.1 319,190.3 184.3,268.1 193.1,222.7", x1: 301.9, y1: 180, x2: 166.8, y2: 258 },
  { points: "133.6,89.2 129.4,131.8 38.8,184.1 4,164", x1: 133.9, y1: 109, x2: 21.3, y2: 174 }
];

function Gradient({ id, face, from, to }: { id: string; face: Face; from: string; to: string }) {
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={face.x1} y1={face.y1} x2={face.x2} y2={face.y2}>
      <stop offset="0" stopColor={from} />
      <stop offset="1" stopColor={to} />
    </linearGradient>
  );
}

/** Decorative hero art after the logo on zenon.community, with one of its plasma blobs. */
export function ZenonMonolith() {
  return (
    <div className="monolith" aria-hidden="true">
      <svg className="monolithBlob" viewBox="0 0 64 64">
        <path d="M33 6c12 0 20 8 24 19 5 15-5 32-24 32S4 45 7 30C10 15 21 6 33 6Z" />
      </svg>
      <svg className="monolithMark" viewBox="0 0 465.4 437.1">
        <defs>
          {WALLS.map((face, index) => (
            <Gradient key={index} id={`monolithWall${index}`} face={face} from="var(--monolith-lit)" to="var(--monolith-dark)" />
          ))}
          {TOP.map((face, index) => (
            <Gradient key={index} id={`monolithTop${index}`} face={face} from="var(--monolith-top)" to="var(--monolith-dark)" />
          ))}
        </defs>
        {WALLS.map((face, index) => (
          <g key={index}>
            <polygon points={face.points} className="monolithBase" />
            <polygon points={face.points} fill={`url(#monolithWall${index})`} opacity={face.shade} />
          </g>
        ))}
        {TOP.map((face, index) => (
          <g key={index}>
            <polygon points={face.points} className="monolithBase" />
            <polygon points={face.points} fill={`url(#monolithTop${index})`} />
          </g>
        ))}
      </svg>
    </div>
  );
}
