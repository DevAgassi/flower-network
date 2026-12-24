import type { ReactNode } from 'react';

// The five drawings of the section "Bouquet at home", from the storefront
// design (112 × 126). Decorative: the step next to a drawing says it in words.

const STEM = '#4f7a5f';
const LEAF = '#7ba488';
const LEAF_LIGHT = '#a9c6b2';
const LEAF_GREY = '#8fab98';
const LEAF_DRY = '#93a27c';
const WATER = '#8fbce3';
const INK = '#1a1a19';

function Drawing({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 112 126"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="block h-auto w-24 xl:w-28"
    >
      {children}
    </svg>
  );
}

const place = (x: number, y: number, angle: number, scale = 1) =>
  `translate(${x} ${y}) rotate(${angle}) scale(${scale})`;

function Shadow() {
  return <ellipse cx="56" cy="118" rx="34" ry="3.4" fill={INK} opacity=".1" />;
}

/** The vase; `water` is the outline of the water in it. */
function Vase({ water, children }: { water: string; children: ReactNode }) {
  return (
    <>
      <Shadow />
      <path
        d="M41 73H71L75 112C75 116 72 118 69 118H43C40 118 37 116 37 112Z"
        fill="#fff"
        opacity=".55"
      />
      {children}
      <path d={water} fill={WATER} opacity=".6" />
      <path d="M39 73H73" stroke="#fff" strokeWidth="3" />
      <path d="M45 80L42 108" stroke="#fff" strokeWidth="2.4" opacity=".9" />
    </>
  );
}

function Leaf({ at, fill = LEAF }: { at: string; fill?: string }) {
  return (
    <g transform={at}>
      <path d="M0 0C-7 -5 -7 -14 0 -20C7 -14 7 -5 0 0Z" fill={fill} />
      <path d="M0 -2V-15" stroke={STEM} opacity=".5" />
    </g>
  );
}

/** Round leaves of eucalyptus: x, y, angle, colour. */
function RoundLeaves({
  leaves,
}: {
  leaves: readonly (readonly [number, number, number, string])[];
}) {
  return leaves.map(([x, y, angle, fill]) => (
    <ellipse
      key={`${x} ${y}`}
      rx="6"
      ry="4.6"
      fill={fill}
      transform={place(x, y, angle)}
    />
  ));
}

const BUD = { petal: '#d4565f', shade: '#a93a46', light: '#ec8d90' };
const BUD_DRY = { petal: '#b8616a', shade: '#7f3f49', light: '#c98186' };

function Bud({ at, colours = BUD }: { at: string; colours?: typeof BUD }) {
  return (
    <g transform={at}>
      <path d="M-7 3C-10 10 -4 13 0 13C4 13 10 10 7 3Z" fill={STEM} />
      <path
        d="M-9 0C-11 -12 -5 -19 0 -20C5 -19 11 -12 9 0C8 8 -8 8 -9 0Z"
        fill={colours.petal}
      />
      <path
        d="M0 -20C7 -15 8 -4 1 7C7 7 9 4 9 0C11 -12 5 -19 0 -20Z"
        fill={colours.shade}
      />
      <path
        d="M-4 -14C-7 -9 -7 -4 -6 0"
        stroke={colours.light}
        strokeWidth="2"
      />
      <path
        d="M-7 3C-7 7 -4 9 -1 10M7 3C7 7 4 9 1 10"
        stroke={LEAF}
        strokeWidth="2"
      />
    </g>
  );
}

const OUTER_PETALS = [0, 60, 120, 180, 240, 300];
const INNER_PETALS = [20, 92, 164, 236, 308];

function OpenRose({ at }: { at: string }) {
  return (
    <g transform={at}>
      {OUTER_PETALS.map((angle, i) => (
        <ellipse
          key={angle}
          cy="-11"
          rx="10.5"
          ry="10"
          fill={i % 2 ? BUD.petal : BUD.light}
          transform={`rotate(${angle})`}
        />
      ))}
      {INNER_PETALS.map((angle, i) => (
        <ellipse
          key={angle}
          cy="-6"
          rx="7.5"
          ry="7"
          fill={i % 2 ? BUD.light : BUD.petal}
          transform={`rotate(${angle})`}
        />
      ))}
      <circle r="7" fill={BUD.shade} />
      <g stroke="#f7b9b7" strokeWidth="1.8">
        <path d="M-4 1C-4 -4 4 -5 4 0C4 4 -1 4 -1 1" />
        <path
          d="M-16 -8C-14 -14 -9 -18 -3 -18M17 5C15 11 11 15 6 16"
          opacity=".8"
        />
      </g>
    </g>
  );
}

function Fresh() {
  return (
    <Drawing>
      <Vase water="M39.5 88H72.5L74 111C74 114 72 116 69 116H43C40 116 38 114 38 111Z">
        <path
          d="M56 112C56 90 56 60 56 40M50 112C52 92 46 70 36 50M62 112C60 92 66 70 77 52"
          stroke={STEM}
          strokeWidth="2.4"
        />
      </Vase>
      <Leaf at={place(54, 66, -42)} />
      <Leaf at={place(58, 62, 46)} />
      <Leaf at={place(43, 64, -60, 0.8)} fill={LEAF_LIGHT} />
      <Leaf at={place(69, 66, 60, 0.8)} fill={LEAF_LIGHT} />
      <Bud at={place(35, 46, -14, 1.05)} />
      <Bud at={place(78, 48, 14, 1.05)} />
      <Bud at={place(56, 34, 0, 1.3)} />
    </Drawing>
  );
}

const DROP =
  'M0 -9C5 -2 7 1 7 4.5C7 8.5 4 11 0 11C-4 11 -7 8.5 -7 4.5C-7 1 -5 -2 0 -9Z';

function Water() {
  return (
    <Drawing>
      <Shadow />
      <path
        d="M34 50H78L84 109C84 114 81 118 76 118H36C31 118 28 114 28 109Z"
        fill="#fff"
        opacity=".55"
      />
      <path
        d="M31 78C40 73 48 83 57 78C66 73 73 82 81 78L84 109C84 113 81 116 76 116H36C31 116 28 113 28 109Z"
        fill="#6fa8d8"
        opacity=".75"
      />
      <path d="M32 50H80" stroke="#fff" strokeWidth="3.4" />
      <path d="M39 60L35 104" stroke="#fff" strokeWidth="2.6" opacity=".9" />
      <g transform={place(56, 30, 0, 1.55)}>
        <path d={DROP} fill="#5a98cf" />
        <path
          d="M-3.4 4.5C-3.2 6.6 -2 7.6 -.4 7.8"
          stroke="#fff"
          strokeWidth="1.6"
        />
      </g>
      <path d={DROP} fill={WATER} transform={place(35, 24, 0, 0.8)} />
      <path d={DROP} fill={WATER} transform={place(78, 20, 0, 0.7)} />
      <path
        d="M48 94H64M54 102H70"
        stroke="#fff"
        strokeWidth="2"
        opacity=".7"
      />
    </Drawing>
  );
}

function Bloom() {
  return (
    <Drawing>
      <Vase water="M39.3 90H72.7L74 111C74 114 72 116 69 116H43C40 116 38 114 38 111Z">
        <path
          d="M56 112V60M50 112C52 92 46 76 34 58M62 112C60 92 66 76 78 58"
          stroke={STEM}
          strokeWidth="2.4"
        />
      </Vase>
      <RoundLeaves
        leaves={[
          [20, 30, 30, LEAF],
          [15, 40, -10, LEAF_LIGHT],
          [20, 50, 20, LEAF],
          [92, 30, -30, LEAF_LIGHT],
          [97, 40, 10, LEAF],
          [92, 50, -20, LEAF_LIGHT],
        ]}
      />
      <Leaf at={place(28, 66, -110, 1.05)} />
      <Leaf at={place(84, 66, 110, 1.05)} />
      <Leaf at={place(40, 22, -20, 0.9)} />
      <Leaf at={place(72, 22, 20, 0.9)} />
      <OpenRose at={place(34, 48, 10, 0.98)} />
      <OpenRose at={place(79, 48, -12, 0.98)} />
      <OpenRose at={place(56, 33, 0, 1.18)} />
      <OpenRose at={place(57, 62, 30, 0.8)} />
    </Drawing>
  );
}

function Trim() {
  return (
    <Drawing>
      <path
        d="M68 28C62 40 60 50 57 62L56 67"
        stroke={STEM}
        strokeWidth="2.4"
      />
      <Leaf at={place(62, 44, 64, 0.95)} />
      <Leaf at={place(60, 50, -56)} fill={LEAF_LIGHT} />
      <Bud at={place(70, 30, 16, 1.1)} />
      <path d="M53 88L49 110" stroke={STEM} strokeWidth="2.4" />
      <path d="M46 111L53 108" stroke={LEAF} strokeWidth="2" />
      <path d="M20 66L80 82" stroke="#fff" strokeWidth="6" />
      <path d="M26 90L82 64" stroke="#e9eef2" strokeWidth="6" />
      <circle cx="54" cy="76.5" r="2.6" fill={INK} />
      <g stroke={INK} strokeWidth="4.5">
        <circle cx="90" cy="87" r="9" />
        <circle cx="92" cy="59" r="9" />
      </g>
    </Drawing>
  );
}

const PETAL = 'M-7 0C-6 -6 5 -6 7 0C4 4 -4 4 -7 0Z';

function Dry() {
  return (
    <Drawing>
      <Vase water="M37.9 104H74.1L74 111C74 114 72 116 69 116H43C40 116 38 114 38 111Z">
        <path
          d="M56 112C55 86 52 58 40 40C34 32 26 34 24 44M62 112C60 90 66 66 80 52C87 47 92 52 92 60"
          stroke={STEM}
          strokeWidth="2.4"
        />
        <path d="M56 112C58 84 60 50 58 14" stroke={LEAF} strokeWidth="2.2" />
      </Vase>
      <RoundLeaves
        leaves={[
          [52, 16, -30, LEAF],
          [64, 20, 30, LEAF_GREY],
          [51, 28, -20, LEAF],
          [66, 32, 25, LEAF_GREY],
          [52, 41, -25, LEAF],
          [66, 46, 20, LEAF_GREY],
          [54, 54, -15, LEAF],
        ]}
      />
      <Leaf at={place(47, 62, -70, 0.8)} fill={LEAF_DRY} />
      <Leaf at={place(70, 66, 75, 0.8)} fill={LEAF_DRY} />
      <Bud at={place(24, 52, 172, 1.15)} colours={BUD_DRY} />
      <Bud at={place(92, 68, 186, 1.05)} colours={BUD_DRY} />
      <path d={PETAL} fill={BUD_DRY.petal} transform={place(20, 114, -8)} />
      <path
        d={PETAL}
        fill={BUD_DRY.light}
        transform={place(30, 118, 14, 0.8)}
      />
      <path d={PETAL} fill={BUD_DRY.petal} transform={place(90, 115, 10)} />
      <path d={PETAL} fill={BUD_DRY.light} transform={place(22, 88, 40, 0.8)} />
    </Drawing>
  );
}

export const lifeDrawings = {
  fresh: Fresh,
  water: Water,
  bloom: Bloom,
  trim: Trim,
  dry: Dry,
};
export type LifeDrawing = keyof typeof lifeDrawings;
