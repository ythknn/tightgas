/** Seven-segment LCD digits drawn in SVG, like a fuel pump display. Unlit segments stay faintly visible. */
const ON: Record<string, string> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abdeg",
  "3": "abcdg",
  "4": "bcfg",
  "5": "acdfg",
  "6": "acdefg",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
  "-": "g",
  " ": "",
};

const W = 44;
const H = 76;
const GAP = 10;

const h = (x1: number, x2: number, y: number) =>
  `${x1},${y} ${x1 + 4},${y - 4} ${x2 - 4},${y - 4} ${x2},${y} ${x2 - 4},${y + 4} ${x1 + 4},${y + 4}`;
const v = (x: number, y1: number, y2: number) =>
  `${x},${y1} ${x + 4},${y1 + 4} ${x + 4},${y2 - 4} ${x},${y2} ${x - 4},${y2 - 4} ${x - 4},${y1 + 4}`;

const SEGMENTS: [string, string][] = [
  ["a", h(7, 37, 5)],
  ["b", v(39, 7, 37)],
  ["c", v(39, 39, 69)],
  ["d", h(7, 37, 71)],
  ["e", v(5, 39, 69)],
  ["f", v(5, 7, 37)],
  ["g", h(7, 37, 38)],
];

type Cell = { ch: string; dot: boolean };

function cells(text: string, width: number): Cell[] {
  const out: Cell[] = [];
  for (const ch of text) {
    if (ch === "." && out.length) out[out.length - 1].dot = true;
    else out.push({ ch, dot: false });
  }
  while (out.length < width) out.unshift({ ch: " ", dot: false });
  return out.slice(-width);
}

export function SevenSeg({ value, digits, label }: { value: string; digits: number; label: string }) {
  const list = cells(value, digits);
  const total = digits * W + (digits - 1) * GAP + 8;
  return (
    <svg className="seg" viewBox={`-6 0 ${total + 6} ${H}`} role="img" aria-label={`${label}: ${value}`}>
      <g transform="skewX(-6)">
        {list.map((cell, i) => (
          <g key={i} transform={`translate(${i * (W + GAP) + 8} 0)`}>
            {SEGMENTS.map(([name, points]) => (
              <polygon key={name} points={points} className={ON[cell.ch]?.includes(name) ? "on" : "off"} />
            ))}
            <rect x={W - 1} y={H - 9} width={7} height={7} className={cell.dot ? "on" : "off"} />
          </g>
        ))}
      </g>
    </svg>
  );
}
