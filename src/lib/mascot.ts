// The Glendy mascot as geometry, so code can draw it, pose it, and morph it.
// Traced from public/brand/glendy-1024.png into a 100×100 box with the same framing.
// `npm run brand:assets` checks the trace against that art and regenerates the icons from it.
// No imports: scripts run this file directly under Node.

export type Point = readonly [x: number, y: number]

type Face = {
  /** Extra offset of the eyes, for glances. */
  look: Point
  /** Eye openness. 1 is as drawn, 0 is shut. */
  open: number
  /** Mouth bend. 1 is the drawn smile, 0 is flat, negative frowns. */
  smile: number
  /** Eyebrows. 0 is none, as in the brand art, 1 is drawn. */
  brows: number
  /** 1 is one brow down and one up, puzzled. 0 is both up, pleased. */
  furrow: number
}

/** Everything that can change about the mascot in one frame. */
export type Pose = Face & {
  /** Closed Catmull-Rom anchors of the outline, one per ray. Every pose has the same count, so any two poses morph. */
  body: readonly Point[]
  /** Offset of the whole face, so it rides along when the body squashes. */
  face: Point
}

export const MOODS = ['idle', 'thinking', 'curious', 'convinced', 'happy', 'error'] as const
export type Mood = (typeof MOODS)[number]

const BODY: readonly Point[] = [
  [67.7, 18.3], [56.2, 25.8], [43.2, 29.8], [31.6, 43.9], [17.1, 58.2], [17.8, 74.4],
  [33.0, 83.7], [55.5, 82.6], [71.8, 75.2], [81.4, 62.5], [84.5, 43.8], [79.3, 25.1],
]
export const EYES: readonly Point[] = [[52.93, 41.47], [68.17, 37.91]]
export const EYE = { rx: 1.56, ry: 2.15 }
export const MOUTH = { from: [60.85, 47.57] as Point, to: [67.02, 44.55] as Point, bend: 1.04, width: 1.53 }
/** Each eyebrow furrowed, and how it moves about its middle when `furrow` is 0. */
export const BROWS = [
  { d: 'M47.6 36Q52 34.8 56.8 37.8', middle: [52.2, 36.6] as Point, up: 4, turn: -24 },
  { d: 'M63 32Q66.6 26.8 72.2 29.4', middle: [67.6, 30.4] as Point, up: 1, turn: 14 },
] as const
export const BROW_WIDTH = 2.2

// Squash and lean pivot on the bottom middle, so the bean stays planted.
const GROUND: Point = [50, 84.3]
const HEIGHT = 66
const FACE: Point = [61, 42]

// Every shape is a distance from CENTER along the same RAYS, so morphing only moves points in and out and nothing twists.
// 30 rays, starting straight up, put a five-point star's tips and valleys exactly on rays.
const CENTER: Point = [50, 52]
const RAYS = Array.from({ length: 30 }, (_, i) => -Math.PI / 2 - (i * 2 * Math.PI) / 30)

/** A point on the closed Catmull-Rom spline through `points`, `t` of the way along segment `i`. */
function splineAt(points: readonly Point[], i: number, t: number): Point {
  const at = (k: number) => points[(k + points.length) % points.length]
  const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
  const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
  const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
  const u = 1 - t
  const b = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  return [b[0] * p1[0] + b[1] * c1[0] + b[2] * c2[0] + b[3] * p2[0], b[0] * p1[1] + b[1] * c1[1] + b[2] * c2[1] + b[3] * p2[1]]
}

const angleGap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
const traced = BODY.flatMap((_, i) => Array.from({ length: 40 }, (_, k) => splineAt(BODY, i, k / 40)))
const polar = ([x, y]: Point) => ({ a: Math.atan2(y - CENTER[1], x - CENTER[0]), r: Math.hypot(x - CENTER[0], y - CENTER[1]) })

/** Distance from CENTER to the edge along each ray, per shape. The bean is the traced art. */
const SHAPES = {
  bean: RAYS.map((ray) => traced.map(polar).reduce((best, p) => (angleGap(p.a, ray) < angleGap(best.a, ray) ? p : best)).r),
  circle: RAYS.map(() => 31),
  star: RAYS.map((ray) => {
    const [tip, valley, spread] = [42, 26, Math.PI / 5]
    const off = (((ray + Math.PI / 2) % (2 * spread)) + 2 * spread) % (2 * spread)
    const f = Math.min(off, 2 * spread - off)
    return (tip * valley * Math.sin(spread)) / (tip * Math.sin(f) + valley * Math.sin(spread - f))
  }),
  rect: RAYS.map((ray) => (Math.abs(Math.cos(ray) / 36) ** 5 + Math.abs(Math.sin(ray) / 28) ** 5) ** (-1 / 5)),
}

/** The knobs a pose is built from. Keyframes set some of them and inherit the rest from REST. */
type Knobs = Face & {
  /** Squash and stretch, about the ground. */
  sx: number
  sy: number
  /** How far the top tips sideways while the bottom stays planted. */
  lean: number
  /** Hop height. */
  lift: number
  /** How far the outline has turned into each shape, 0..1. Whatever is left over is the bean. */
  circle: number
  star: number
  rect: number
}
type KnobSpec = Partial<Knobs>
const REST: Knobs = { sx: 1, sy: 1, lean: 0, lift: 0, circle: 0, star: 0, rect: 0, look: [0, 0], open: 1, smile: 1, brows: 0, furrow: 1 }

function pose(spec: KnobSpec = {}): Pose {
  const { sx, sy, lean, lift, circle, star, rect, ...face } = { ...REST, ...spec }
  const move = ([x, y]: Point): Point => [
    GROUND[0] + (x - GROUND[0]) * sx + (lean * (GROUND[1] - y)) / HEIGHT,
    GROUND[1] + (y - GROUND[1]) * sy - lift,
  ]
  const bean = 1 - circle - star - rect
  const body = RAYS.map((ray, i): Point => {
    const r = bean * SHAPES.bean[i] + circle * SHAPES.circle[i] + star * SHAPES.star[i] + rect * SHAPES.rect[i]
    return move([CENTER[0] + r * Math.cos(ray), CENTER[1] + r * Math.sin(ray)])
  })
  const at = move(FACE)
  return { body, face: [at[0] - FACE[0], at[1] - FACE[1]], ...face }
}

type Animation = { still: Pose; ms: number; loop: boolean; frames: ReadonlyArray<readonly [at: number, spec: KnobSpec]> }

const breath = { sx: 0.99, sy: 1.025 }
const happy = { smile: 1.9 }
const hmm = { smile: 0.4 }
const puzzled = { lean: -5, smile: -0.5, brows: 1 }
const tipped = { ...puzzled, lean: 4, look: [0.6, -0.4] as Point }
const convinced = { lean: 3, smile: 1.9, brows: 1, furrow: 0 }
const sad = { smile: -0.9, open: 0.85, look: [0, 0.5] as Point, sy: 0.97 }

/** How each mood holds still (`still`) and moves: keyframes at 0..1 of `ms`, looping or played once. */
export const ANIMATIONS: Record<Mood, Animation> = {
  idle: {
    still: pose(),
    ms: 3600,
    loop: true,
    frames: [[0, {}], [0.5, breath], [1, {}]],
  },
  // Turning an idea over: the bean shapeshifts into a circle, a star, and a rounded rectangle while its eyes look around.
  thinking: {
    still: pose({ ...hmm, look: [0.9, -1.1] }),
    ms: 5200,
    loop: true,
    frames: [
      [0, {}],
      [0.1, { ...hmm, circle: 1, look: [-1.4, -0.6] }],
      [0.24, { ...hmm, circle: 1, look: [1.4, -0.9] }],
      [0.34, { ...hmm, star: 1, look: [1.2, 0.8] }],
      [0.48, { ...hmm, star: 1, look: [-1.4, 0.5] }],
      [0.58, { ...hmm, rect: 1, look: [-0.5, -1.4] }],
      [0.72, { ...hmm, rect: 1, look: [1.4, 0] }],
      [0.84, { look: [0.3, -0.4] }],
      [1, {}],
    ],
  },
  // Not sure why it's being asked: one brow down, one up, and now and then the head tips the other way.
  curious: {
    still: pose(puzzled),
    ms: 5000,
    loop: true,
    frames: [
      [0, puzzled],
      [0.28, { ...puzzled, ...breath }],
      [0.55, puzzled],
      [0.65, tipped],
      [0.85, { ...tipped, ...breath }],
      [1, puzzled],
    ],
  },
  // The answer to curious: the brows lift and it smiles.
  convinced: {
    still: pose(convinced),
    ms: 3600,
    loop: true,
    frames: [[0, convinced], [0.5, { ...convinced, ...breath }], [1, convinced]],
  },
  happy: {
    still: pose(happy),
    ms: 1800,
    loop: true,
    frames: [
      [0, happy],
      [0.15, { ...happy, sx: 1.08, sy: 0.9 }],
      [0.35, { ...happy, sx: 0.95, sy: 1.07, lift: 4 }],
      [0.55, { ...happy, sx: 1.05, sy: 0.95 }],
      [0.7, happy],
      [1, happy],
    ],
  },
  error: {
    still: pose(sad),
    ms: 900,
    loop: false,
    frames: [
      [0, {}],
      [0.15, { ...sad, lean: 1.4 }],
      [0.3, { ...sad, lean: -1.2 }],
      [0.45, { ...sad, lean: 0.8 }],
      [0.6, { ...sad, lean: -0.4 }],
      [1, sad],
    ],
  },
}

export const BLINK_EVERY = 4200
const BLINK_MS = 160
/** How long a mood change takes to blend into the new mood. */
export const BLEND_MS = 280

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const mixPoint = (a: Point, b: Point, t: number): Point => [mix(a[0], b[0], t), mix(a[1], b[1], t)]
/** Smoothstep, so motion eases in and out of every keyframe. */
export const ease = (t: number) => t * t * (3 - 2 * t)

const mixFace = (a: Face, b: Face, t: number): Face => ({
  look: mixPoint(a.look, b.look, t),
  open: mix(a.open, b.open, t),
  smile: mix(a.smile, b.smile, t),
  brows: mix(a.brows, b.brows, t),
  furrow: mix(a.furrow, b.furrow, t),
})

function mixKnobs(a: Knobs, b: Knobs, t: number): Knobs {
  return {
    sx: mix(a.sx, b.sx, t),
    sy: mix(a.sy, b.sy, t),
    lean: mix(a.lean, b.lean, t),
    lift: mix(a.lift, b.lift, t),
    circle: mix(a.circle, b.circle, t),
    star: mix(a.star, b.star, t),
    rect: mix(a.rect, b.rect, t),
    ...mixFace(a, b, t),
  }
}

export function mixPose(a: Pose, b: Pose, t: number): Pose {
  return {
    body: a.body.map((p, i) => mixPoint(p, b.body[i], t)),
    face: mixPoint(a.face, b.face, t),
    ...mixFace(a, b, t),
  }
}

/** The pose `ms` into a mood, with a blink every few seconds (offset by `blinkAt` so mascots don't blink in sync). */
export function poseAt(mood: Mood, ms: number, blinkAt = 0): Pose {
  const { ms: length, loop, frames: list } = ANIMATIONS[mood]
  const t = loop ? (ms % length) / length : Math.min(ms / length, 1)
  const next = Math.max(1, list.findIndex(([at]) => at >= t))
  const [aAt, a] = list[next - 1]
  const [bAt, b] = list[next]
  const frame = pose(mixKnobs({ ...REST, ...a }, { ...REST, ...b }, ease((t - aAt) / (bAt - aAt))))
  const blink = (ms + blinkAt) % BLINK_EVERY
  return blink < BLINK_MS ? { ...frame, open: frame.open * (1 - 0.92 * Math.sin((Math.PI * blink) / BLINK_MS)) } : frame
}

const n = (v: number) => +v.toFixed(2)

/** The outline as cubic Béziers through every anchor (closed uniform Catmull-Rom). */
function bodyPath(points: readonly Point[]) {
  const at = (i: number) => points[(i + points.length) % points.length]
  let d = `M${n(points[0][0])} ${n(points[0][1])}`
  for (let i = 0; i < points.length; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    d += `C${n(p1[0] + (p2[0] - p0[0]) / 6)} ${n(p1[1] + (p2[1] - p0[1]) / 6)} ${n(p2[0] - (p3[0] - p1[0]) / 6)} ${n(p2[1] - (p3[1] - p1[1]) / 6)} ${n(p2[0])} ${n(p2[1])}`
  }
  return `${d}Z`
}

/** The mouth as a quadratic curve that sags (smiles) by `smile` times the drawn bend. */
function mouthPath(smile: number) {
  const [[fx, fy], [tx, ty]] = [MOUTH.from, MOUTH.to]
  const len = Math.hypot(tx - fx, ty - fy)
  const sag = 2 * MOUTH.bend * smile
  const cx = (fx + tx) / 2 + ((ty - fy) / len) * -sag
  const cy = (fy + ty) / 2 + ((tx - fx) / len) * sag
  return `M${fx} ${fy}Q${n(cx)} ${n(cy)} ${tx} ${ty}`
}

/** The SVG attributes a pose sets. The component and the icon script both draw from this. */
export function poseAttrs(p: Pose) {
  return {
    body: bodyPath(p.body),
    face: `translate(${n(p.face[0])} ${n(p.face[1])})`,
    eyes: `translate(${n(p.look[0])} ${n(p.look[1])})`,
    ry: n(EYE.ry * Math.max(p.open, 0.06)),
    mouth: mouthPath(p.smile),
    brows: n(p.brows),
    brow: BROWS.map(({ middle: [x, y], up, turn }) => `translate(0 ${n(-up * (1 - p.furrow))}) rotate(${n(turn * (1 - p.furrow))} ${x} ${y})`),
  }
}

/** A standalone SVG of a pose, for the static icons. */
export function mascotSvg(p: Pose, colors: { body: string; ink: string }, viewBox = '0 0 100 100') {
  const a = poseAttrs(p)
  const eyes = EYES.map(([cx, cy]) => `<ellipse cx="${cx}" cy="${cy}" rx="${EYE.rx}" ry="${a.ry}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><path d="${a.body}" fill="${colors.body}"/><g transform="${a.face}"><g transform="${a.eyes}" fill="${colors.ink}">${eyes}</g><path d="${a.mouth}" fill="none" stroke="${colors.ink}" stroke-width="${MOUTH.width}" stroke-linecap="round"/></g></svg>`
}
