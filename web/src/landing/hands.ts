/**
 * Hand art for the landing story, ported from design-reference/the-swear.html.
 * Everything about the hands' geometry lives here; Landing.tsx only animates it.
 *
 * Conventions (both hands drawn as the LEFT hand; the robot is mirrored at render):
 * - Local coords: the pinky's root is (0,0) and it points +x. Each hand is a thumbs-up
 *   fist, so the pinky is the lowest finger and its lower edge continues the hand's outer edge.
 * - Static parts are raw SVG markup, layered: back → pinky ink → body → det → pinky fill → marks → front.
 * - The pinky is one tube with two real joints (a 3-segment chain), drawn as a thick ink
 *   stroke (.po) under a thinner background stroke (.pi), so it bends smoothly.
 */

export type Point = readonly [number, number]

export type HandArt = {
  /** CSS classes: "h hu" (human, pale pink) or "h ro" (robot, hot pink). */
  cls: string
  back: string
  body: string
  det: string
  front: string
}

export const HUMAN: HandArt = {
  cls: 'h hu',
  back: '',
  body:
    '<path d="M-440 -92 C-360 -96 -270 -104 -205 -112 C-175 -138 -140 -160 -100 -166 C-70 -170 -36 -168 -18 -156 ' +
    'C-4 -146 -8 -128 -24 -127 C-8 -130 10 -122 12 -108 C13 -96 6 -89 -2 -88 C10 -84 15 -72 14 -64 ' +
    'C13 -55 7 -51 0 -50 C8 -46 12 -36 11 -28 C10 -18 5 -13 0 -10 L0 10 C-40 16 -90 22 -130 22 ' +
    'C-165 22 -190 18 -205 16 C-270 20 -360 26 -440 30 Z"/>',
  det:
    '<g class="fine">' +
    '<path d="M-24 -127 C-60 -124 -100 -124 -140 -118"/>' + // underside of the thumb
    '<path d="M-46 -163 C-32 -167 -19 -161 -15 -150 C-24 -152 -36 -156 -46 -163 Z"/>' + // thumbnail
    '<path d="M-2 -88 C-14 -90 -26 -92 -36 -95"/><path d="M0 -50 C-12 -52 -22 -54 -32 -57"/>' +
    '<path d="M0 -12 C-10 -14 -18 -17 -26 -21"/>' + // finger separations
    '</g>',
  front:
    '<path d="M-470 -124 C-420 -128 -370 -126 -328 -120 C-316 -74 -314 -20 -326 48 C-370 54 -420 56 -470 54 Z"/>' +
    '<g class="fine"><path d="M-372 -120 C-362 -80 -364 -40 -374 -6"/><path d="M-350 14 C-344 30 -345 42 -352 52"/></g>',
}

export const ROBOT: HandArt = {
  cls: 'h ro',
  back:
    '<rect x="-470" y="-128" width="250" height="124" rx="10"/>' +
    [-440, -404, -368, -332, -296, -260].map((x) => `<path d="M${x} -128 v124"/>`).join('') +
    '<path d="M-660 -96 C-560 -96 -540 -50 -470 -50" fill="none"/><path d="M-660 -36 C-560 -36 -540 -80 -470 -80" fill="none"/>',
  body:
    '<rect x="-232" y="-150" width="176" height="164" rx="20"/>' +
    [-126, -88, -50]
      .map((y) => `<rect x="-66" y="${y}" width="74" height="36" rx="9"/><path d="M-30 ${y + 6} v24"/>`)
      .join('') +
    '<rect x="-192" y="-170" width="150" height="34" rx="12"/><path d="M-100 -166 v26"/>',
  det: '<circle cx="-210" cy="-128" r="5"/><circle cx="-210" cy="-8" r="5"/><circle class="led" cx="-150" cy="-40" r="6"/>',
  front: '',
}

/**
 * Where things sit in the 1200×700 scene. Human enters from the left, the robot (mirrored)
 * from the right; each slides `approach` toward the middle, then backs off `release`.
 * Thread anchors are in each hand's local coords (the robot's is mirrored at render).
 */
export const LAYOUT = {
  human: { x: 300, y: 362, threadAnchor: [-150, 22] as Point },
  robot: { x: 900, y: 398, threadAnchor: [-150, 14] as Point },
  approach: 234,
  release: 150,
}

// ---------------------------------------------------------------- pinky chain

/** Segment lengths root → tip, and the bend of each joint at full curl. */
export const SEG = [72, 48, 36] as const
export const JOINT_DEG = 60
const KNUCKLE_ROUND = 15

const f1 = (n: number) => n.toFixed(1)
const add = (a: Point, b: Point, k = 1): Point => [a[0] + b[0] * k, a[1] + b[1] * k]
const unit = (a: Point, b: Point): Point => {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const m = Math.hypot(dx, dy) || 1
  return [dx / m, dy / m]
}
const pt = (p: Point) => f1(p[0]) + ' ' + f1(p[1])

/** A finger: straight runs with rounded knuckles (each joint softened with a quadratic curve). */
function poly(P: Point[]): string {
  let d = 'M' + pt(P[0])
  for (let i = 1; i < P.length - 1; i++) {
    const a = add(P[i], unit(P[i], P[i - 1]), KNUCKLE_ROUND)
    const b = add(P[i], unit(P[i], P[i + 1]), KNUCKLE_ROUND)
    d += ' L' + pt(a) + ' Q' + pt(P[i]) + ' ' + pt(b)
  }
  return d + ' L' + pt(P[P.length - 1])
}

const circ = (p: Point, r: number) =>
  `M${f1(p[0] - r)} ${f1(p[1])}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`

/** Joint positions for curl `cu` (0..1). Both knuckles bend together; `s` picks the hook direction. */
function chain(cu: number, s: 1 | -1): Point[] {
  const a = (s * JOINT_DEG * cu * Math.PI) / 180
  const P1: Point = [SEG[0], 0]
  const P2 = add(P1, [Math.cos(a), Math.sin(a)], SEG[1])
  const P3 = add(P2, [Math.cos(2 * a), Math.sin(2 * a)], SEG[2])
  return [[0, 0], P1, P2, P3]
}

/** Knuckle wrinkles on the back of the finger and a nail near the tip. `back` = which side is the back. */
function humanMarks(P: Point[], back: 1 | -1): string {
  const nrm = (d: Point): Point => [d[1] * back, -d[0] * back]
  let s = ''
  for (const [A, J, B] of [
    [P[0], P[1], P[2]],
    [P[1], P[2], P[3]],
  ]) {
    const d = unit(A, B)
    const n = nrm(d)
    for (const o of [-3, 3]) {
      const c = add(J, d, o)
      const p = add(c, n, 9)
      const q = add(c, n, 4)
      s += `M${f1(p[0])} ${f1(p[1])}L${f1(q[0])} ${f1(q[1])}`
    }
  }
  const d3 = unit(P[2], P[3])
  const n3 = nrm(d3)
  const a = add(add(P[2], d3, 16), n3, 6)
  const b = add(add(P[3], d3, 6), n3, 6)
  return s + `M${f1(a[0])} ${f1(a[1])}L${f1(b[0])} ${f1(b[1])}`
}

const robotMarks = (P: Point[]) => circ(P[1], 5) + circ(P[2], 5)

export type PinkyPaths = {
  human: { finger: string; marks: string }
  robot: { finger: string; marks: string }
  /** The robot's rising half, redrawn on top of the human pinky so the two interlock. */
  top: { tip: string; finger: string; marks: string }
}

/**
 * Pinky path data at curl `cu`. The human hooks down, the robot hooks up; each finger passes
 * through the other's crook: the human's is on top where it crosses the robot's, the robot's
 * on top where it crosses back.
 */
export function pinkies(cu: number): PinkyPaths {
  const cl = chain(cu, 1)
  const cr = chain(cu, -1)
  // Top copy starts 16px past the first knuckle with a butt cap (no seam), plus a separate round tip.
  const cut = add(cr[1], unit(cr[1], cr[2]), 16)
  return {
    human: { finger: poly(cl), marks: humanMarks(cl, 1) },
    robot: { finger: poly(cr), marks: robotMarks(cr) },
    top: {
      tip: 'M' + pt(add(cr[3], unit(cr[3], cr[2]), 1)) + ' L' + pt(cr[3]),
      finger: poly([cut, cr[2], cr[3]]),
      marks: circ(cr[2], 5),
    },
  }
}
