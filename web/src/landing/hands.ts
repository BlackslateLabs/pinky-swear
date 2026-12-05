/**
 * Hand art for the landing story. Everything about the hands' geometry lives here,
 * so new art can be dropped in without touching the animation code.
 *
 * Conventions (both hands drawn as the LEFT hand; the robot is mirrored at render):
 * - Local coords: pinky base at (0,0), pinky pointing +x.
 * - Each part is raw SVG markup (paths, rects, circles), drawn in this order:
 *     back → prox (pinky, proximal) → dist (pinky tip, rotates about `tipPivot`) → fist.
 * - Closed shapes are filled with the background so they occlude what's behind.
 *   Mark open strokes with fill="none".
 * - `curlDeg` is the tip rotation at full hook (sign sets the curl direction).
 * - `threadAnchor` is where the money thread attaches, in local coords.
 *
 * Current art: v0 from design-reference/the-swear.html (being redrawn).
 */

export type Point = { x: number; y: number }

export type HandArt = {
  /** CSS class: "hu" (human, pale pink) or "ro" (robot, hot pink). */
  cls: 'hu' | 'ro'
  back: string
  fist: string
  prox: string
  dist: string
  tipPivot: Point
  curlDeg: number
  threadAnchor: Point
}

export const HUMAN: HandArt = {
  cls: 'hu',
  // forearm tapering into a soft sleeve with folds
  back:
    '<path d="M-660 -120 C-470 -118 -330 -140 -196 -150 L-214 34 C-340 46 -480 58 -660 66 Z"/>' +
    '<path d="M-700 -150 C-640 -160 -600 -150 -560 -140 C-548 -60 -546 20 -560 96 C-600 108 -650 112 -700 104 Z"/>' +
    '<path d="M-610 -138 C-596 -90 -598 -40 -612 0" fill="none"/><path d="M-588 30 C-580 54 -582 78 -592 98" fill="none"/>',
  // fist: back of hand, knuckle ridge, three curled fingers stacked above the pinky, palm underneath
  fist:
    '<path d="M-214 34 C-250 -40 -236 -130 -176 -162 C-140 -184 -78 -186 -40 -166 ' +
    'C-4 -160 8 -128 -10 -110 C14 -100 16 -66 -6 -56 C16 -46 14 -16 -6 -10 ' +
    'C-2 14 -14 30 -40 36 C-90 50 -170 52 -214 34 Z"/>' +
    '<path d="M-10 -110 C-30 -112 -46 -108 -58 -100" fill="none"/>' +
    '<path d="M-6 -56 C-28 -58 -44 -54 -56 -48" fill="none"/>' +
    '<path d="M-6 -10 C-24 -12 -38 -10 -50 -4" fill="none"/>' +
    // thumb resting across the curled index finger
    '<path d="M-176 -126 C-130 -148 -70 -146 -34 -134 C-18 -128 -18 -112 -34 -108 C-80 -104 -130 -100 -170 -98 Z"/>' +
    '<path d="M-52 -132 C-40 -130 -34 -124 -36 -116 C-46 -114 -54 -118 -56 -126 Z"/>' +
    '<path d="M-190 -20 C-160 -30 -120 -30 -96 -22" fill="none"/>',
  prox:
    '<path d="M-16 -15 Q30 -18 70 -14 Q82 0 70 14 Q30 18 -16 15 Z"/>' +
    '<path d="M56 -10 Q60 0 56 10" fill="none"/><path d="M62 -9 Q66 0 62 9" fill="none"/>',
  dist:
    '<path d="M-6 -14 Q25 -15 46 -11 Q62 0 46 11 Q25 15 -6 14 Z"/>' +
    '<path d="M28 -10 Q48 -9 51 0 Q48 9 28 10 Q33 0 28 -10 Z"/>',
  tipPivot: { x: 70, y: 0 },
  curlDeg: 80,
  threadAnchor: { x: -120, y: 44 },
}

export const ROBOT: HandArt = {
  cls: 'ro',
  back:
    '<rect x="-470" y="-150" width="236" height="136" rx="8"/>' +
    [-440, -405, -370, -335, -300, -265].map((x) => `<path d="M${x} -150 v136" fill="none"/>`).join('') +
    '<path d="M-660 -104 C-560 -104 -540 -54 -470 -54" fill="none"/><path d="M-660 -44 C-560 -44 -540 -84 -470 -84" fill="none"/>',
  fist:
    '<rect x="-250" y="-172" width="250" height="198" rx="18"/><path d="M-250 -10 h176" fill="none"/>' +
    [-150, -106, -62].map((y) => `<rect x="-70" y="${y}" width="82" height="38" rx="6"/>`).join('') +
    '<rect x="-200" y="-186" width="150" height="34" rx="8"/>' +
    '<circle cx="-226" cy="6" r="5"/><circle cx="-100" cy="6" r="5"/><circle class="led" cx="-210" cy="-130" r="6"/>',
  prox: '<rect x="-12" y="-16" width="84" height="32" rx="6"/><circle cx="70" cy="0" r="8"/>',
  dist: '<path d="M-4 -15 h48 l12 9 v12 l-12 9 h-48 z"/><path d="M14 -15 v30" fill="none"/>',
  tipPivot: { x: 70, y: 0 },
  curlDeg: -80,
  threadAnchor: { x: -120, y: 44 },
}

/**
 * Where the hands sit in the 1200×700 scene. Human enters from the left, the robot
 * (mirrored) from the right; each slides `approach` toward the middle to hook,
 * then backs off `release` when the pinkies let go.
 */
export const LAYOUT = {
  human: { x: 300, y: 372 },
  robot: { x: 900, y: 409 },
  approach: 225,
  release: 80,
}

/**
 * The robot's pinky tip is drawn a second time on top of everything, so the hooked
 * pinkies interlock (robot tip over the human pinky) instead of simply overlapping.
 */
export const TOP_TIP: HandArt = ROBOT
