import { many, smoothStep } from "./art.ts"

// White-key offsets from middle C; half steps between them designate raised keys.
// Poses list the fingers from pinky to thumb, for either hand.
type Shape = readonly [number, number, number, number, number]
type Hit = readonly [attack: number, finger: 0 | 1 | 2 | 3 | 4, release: number]
type Phrase = {
  readonly shape: Shape
  readonly start: number
  readonly land: number
  readonly hits: ReadonlyArray<Hit>
}
const bass: Shape = [-11, -9, -7, -6, -4]
const middle: Shape = [-4, -2, -1, 0, 3]
const treble: Shape = [10, 8, 7, 6, 5]
const high: Shape = [13, 11, 10, 9, 8]

// Attacks measured on the soundtrack, in frames at 60 fps. The arrangement
// follows the prominent melody and bass, not every instrument in the mix.
const lessonLeft: Array<Phrase> = [
  {
    shape: bass,
    start: 1060,
    land: 1075,
    hits: [
      [1086, 2, 1106],
      [1115, 4, 1121],
      [1127, 0, 1141],
      [1127, 4, 1142],
    ],
  },
  {
    shape: [-4, -2.5, -1, 0, 3],
    start: 1146,
    land: 1185,
    hits: [
      [1191, 4, 1209],
      [1191, 3, 1207],
      [1214, 1, 1232],
      [1257, 0, 1274],
      [1281, 4, 1291],
      [1281, 3, 1293],
    ],
  },
  {
    shape: bass,
    start: 1297,
    land: 1312,
    hits: [
      [1317, 4, 1331],
      [1317, 0, 1331],
      [1339, 2, 1356],
    ],
  },
]
const lessonRight: Array<Phrase> = [
  {
    shape: treble,
    start: 1060,
    land: 1075,
    hits: [
      [1093, 2, 1107],
      [1127, 4, 1147],
      [1160, 2, 1171],
    ],
  },
  {
    shape: high,
    start: 1175,
    land: 1186,
    hits: [
      [1191, 4, 1206],
      [1214, 3, 1228],
      [1236, 2, 1249],
      [1257, 1, 1272],
      [1281, 0, 1292],
      [1298, 1, 1308],
      [1317, 1, 1327],
      [1339, 1, 1348],
      [1353, 2, 1363],
    ],
  },
]
const takeLeft: Array<Phrase> = [
  {
    shape: bass,
    start: 753,
    land: 771,
    hits: [
      [788, 0, 798],
      [809, 4, 817],
      [826, 2, 834],
      [843, 0, 850],
      [843, 4, 851],
    ],
  },
  {
    shape: middle,
    start: 855,
    land: 871,
    hits: [
      [876, 0, 889],
      [876, 3, 887],
      [899, 4, 920],
      [899, 3, 917],
      [932, 0, 951],
      [943, 2, 955],
    ],
  },
]
const takeRight: Array<Phrase> = [
  {
    shape: treble,
    start: 753,
    land: 771,
    hits: [
      [809, 1, 819],
      [826, 2, 834],
      [843, 4, 848],
      [854, 2, 865],
      [876, 4, 891],
      [899, 2, 918],
      [921, 4, 932],
      [943, 2, 957],
    ],
  },
]

export const pitch = 0.219
export function action(note: number, pressure: number) {
  const raised = !Number.isInteger(note)
  const pivot = raised ? -0.785 : -0.73
  const top = raised ? 0.268 : 0.111
  const angle = pressure * (raised ? 4.15 : 3.65)
  const radians = (angle * Math.PI) / 180
  return { pivot, top, angle, sin: Math.sin(radians), cos: Math.cos(radians) }
}
function pose(phrases: ReadonlyArray<Phrase>, f: number, side: -1 | 1) {
  const shift = (phrase: Phrase, early: number) =>
    phrase === phrases[0] ? 1 : smoothStep(f, phrase.start - early, phrase.land - early)
  const center = (early: number) => {
    let x = 0
    for (const phrase of phrases) {
      const mid = (phrase.shape[0] + phrase.shape[4]) / 2 + (side < 0 ? -0.24 : -0.31)
      x += (mid - x) * shift(phrase, early)
    }
    return x * pitch
  }
  const arc = (early: number) =>
    Math.max(
      0,
      ...phrases
        .slice(1)
        .map((phrase) => Math.sin(Math.PI * shift(phrase, early)) * (phrase.land - phrase.start > 20 ? 1 : 0.52)),
    )
  const lift = arc(0),
    wristLift = arc(3)
  const fingers = many(5, (i) => {
    let note = 0,
      pressure = 0,
      approach = 0,
      anticipate = 0,
      black = 0,
      travel = 0
    for (const phrase of phrases) {
      const k = phrase.shape[i] ?? 0
      const phase = shift(phrase, 0)
      note += (k - note) * phase
      black += ((Number.isInteger(k) ? 0 : 1) - black) * phase
      for (const [at, digit, end] of phrase.hits) {
        if (i !== digit) continue
        // Touch, key travel, return together, then detach. Never move sideways
        // while the fingertip is bearing weight.
        const touch = smoothStep(f, at - 6, at - 1) * (1 - smoothStep(f, end + 4, end + 10))
        const down = smoothStep(f, at - 1, at + 1) * (1 - smoothStep(f, end, end + 4))
        pressure = Math.max(pressure, down)
        approach = Math.max(approach, touch)
        anticipate = Math.max(anticipate, smoothStep(f, at - 12, at - 7) * (1 - smoothStep(f, at - 7, at - 2)))
        travel = Math.max(travel, smoothStep(f, at - 9, at - 3) * (1 - smoothStep(f, end + 4, end + 11)))
      }
    }
    const thumb = i === 4
    const radius = thumb ? 0.091 : i === 0 ? 0.068 : 0.077
    const z = ([0.342, 0.231, 0.173, 0.207, 0.468][i] ?? 0.4) - 0.28 * black * travel
    // Clamp the tip to the rotated plane, one pad radius along its normal.
    // During a jump note is fractional: interpolate resting heights instead.
    const k = action(note, pressure)
    const height = 0.111 + 0.157 * black * travel
    const clearance = (1 - approach) * (0.096 + 0.009 * Math.abs(i - 2) + 0.095 * anticipate) + 0.36 * lift
    const loose = 1 - travel
    const relaxed = center(0) + side * ([0.504, 0.243, -0.003, -0.242, -0.559][i] ?? 0)
    const room = side < 0 && (thumb || i === 0) ? 0.151 : i === 0 ? 0.092 : 0.034
    const x = note * pitch + Math.min(room, Math.max(-room, relaxed - note * pitch)) * loose
    return {
      note,
      pressure,
      approach,
      radius,
      x,
      y: height - (z - k.pivot) * k.sin + radius * k.cos + clearance,
      z: k.pivot + (z - k.pivot) * k.cos + radius * k.sin + 0.083 * loose - 0.106 * lift,
    }
  })
  const weight = Math.max(...fingers.map((d) => d.pressure))
  const roll = fingers.reduce((a, d, i) => a + (i - 2) * d.pressure, 0) * side
  const limit = (n: number) => Math.max(-0.119, Math.min(0.119, n))
  const palmX = center(0) + limit(center(1.55) - center(0))
  return {
    side,
    fingers,
    weight,
    roll,
    lift,
    wristLift,
    palmX,
    wristX: palmX + limit(center(3.6) - palmX) + side * 0.059,
    palmY: 0.488 + 0.388 * arc(1.55) - 0.061 * weight,
    palmZ: 0.969 - 0.095 * arc(1.55) - 0.084 * (fingers[1]?.approach ?? 0),
  }
}
export type Pose = ReturnType<typeof pose>
export function performance(f: number, lesson: boolean) {
  const left = pose(lesson ? lessonLeft : takeLeft, f, -1)
  const right = pose(lesson ? lessonRight : takeRight, f, 1)
  const pressed = new Map<number, { pressure: number; side: number }>()
  for (const hand of [left, right]) {
    for (const finger of hand.fingers) {
      if (finger.pressure > 0) pressed.set(finger.note, { pressure: finger.pressure, side: hand.side })
    }
  }
  return { left, right, pressed }
}
