import type { Space } from "corte"
import { Animation } from "corte"
import type { Video } from "corte"
import { clamp01, Counter, ease, lerp, Sky, WorldView } from "./look.ts"
import type { Part } from "./look.ts"
import { daylight } from "./model.ts"
import { Terminal, typedBy, typing } from "./terminal.ts"
import { forest, hills, meadow } from "./versions.ts"

// Cubo doesn't stop: a Cubo made of Cubos made of Cubos, a meadow of them marching, and a
// terminal that can't stop them.

/** Cubo's front as pixels: its body, two eyes left out, two legs. */
const glyph = [
  "########",
  "########",
  "##.##.##",
  "##.##.##",
  "########",
  "########",
  "########",
  ".##..##.",
  ".##..##.",
]
const cells = glyph.flatMap((row, y) =>
  Array.from(row).flatMap((cell, x) => (cell === "#" ? [[x - 3.5, y - 4] as const] : [])),
)
const spacing = 1.15
const blockSize = 9 * spacing + 1.4

/** Every Cubo of the second level of the pattern: a Cubo of Cubos for each pixel of one. */
const fractalCubos = cells.flatMap(([bx, by]) =>
  cells.map(([x, y]) => [bx * blockSize + x * spacing, by * blockSize + y * spacing] as const),
)
const count = fractalCubos.length

export const Fractal: Part = (h, { frame }) => {
  // Out from one Cubo to all of them, at an even pace of doubling.
  const zoom = Math.exp(lerp(Math.log(0.95), Math.log(blockSize * 10.5), ease((frame - 10) / 160)))
  // About as many as the picture holds: the pattern fills two thirds of what it covers.
  const shown = Math.min(count, Math.max(1, Math.round(((zoom * zoom * 16) / 9 / (spacing * spacing)) * 0.62 - 0.5)))
  // The camera starts on one Cubo, and is drawn to the middle of the whole as it pulls back.
  const back = ease(((Math.log(zoom) - Math.log(0.95)) / (Math.log(blockSize * 10.5) - Math.log(0.95))) * 1.4)
  const [cx, cz] = [(0.5 * blockSize + 0.5 * spacing) * (1 - back), 0]
  const camera: Space.Camera = {
    position: [cx, 60, cz + 0.001],
    target: [cx, 0, cz],
    up: [0, 0, -1],
    projection: { kind: "orthographic", height: zoom },
  }
  return h.group.children(
    h.rect.geometry({ x: 0, y: 0, width: 1920, height: 1080 }).style({ fill: "#F6E7C8" }),
    WorldView(h, {
      camera,
      samples: zoom > 40 ? 1 : 2,
      light: { ...daylight, direction: [-0.6, 1.3, -0.5], shadow: { softness: 0.04 } },
      things: [
        { mesh: "floor", rotation: [-90, 0, 0], scale: 4, color: "#F6E7C8", shadow: false },
        ...fractalCubos.map(([x, z], index): Space.Thing => ({
          // Lying on their backs, faces up, so the camera above sees them.
          mesh: zoom < 30 ? "standing" : "tiny",
          position: [x, 0.42, z],
          rotation: [-90, 0, (Animation.random(41, index) - 0.5) * 16],
          color: "#FFFFFF",
        })),
      ],
    }),
    Counter(h, shown),
  )
}

export const March: Part = (h, { frame }) => {
  const rise = ease(frame / 120)
  const camera: Space.Camera = {
    position: [lerp(-2, 2, rise), lerp(2.2, 9, rise), lerp(9, 14, rise)],
    target: [0, 0.5, lerp(0, -10, rise)],
    projection: { kind: "perspective", fov: 40 },
  }
  const ranks = Array.from({ length: 1800 }, (_, index): Space.Thing => {
    const [column, row] = [index % 60, Math.floor(index / 60)]
    const x = (column - 29.5) * 1.6 + (Animation.random(51, index) - 0.5) * 0.6
    const z = 4 - row * 1.8 + frame * 0.045 + (Animation.random(52, index) - 0.5) * 0.6
    const step = frame / 7 + Animation.random(53, index) * 3
    return {
      mesh: "tiny",
      position: [x, Math.abs(Math.sin(step * Math.PI)) * 0.12, z],
      rotation: [0, (Animation.random(54, index) - 0.5) * 20, 0],
      color: "#FFFFFF",
    }
  })
  const total = Math.exp(lerp(Math.log(count), Math.log(262_144), frame / 120))
  return h.group.children(
    Sky(h, "#B9C8FF", "#E8E4FB"),
    WorldView(h, {
      camera,
      samples: 2,
      light: { ...daylight, ground: "#CFE8B0" },
      fog: { color: "#E8E4FB", near: 10, far: 70 },
      things: [meadow, ...hills, ...forest.filter((tree) => Math.abs(tree.position?.[0] ?? 0) > 22), ...ranks],
    }),
    Counter(h, total),
  )
}

// The terminal again: it's still rendering, and "stop" doesn't stop it.

/** A small world in the terminal's icon: a heap of Cubos that grows. */
export const Heap = (
  h: Video.H,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  many: number,
) => {
  const things = Array.from({ length: Math.min(many, 120) }, (_, index): Space.Thing => {
    const layer = Math.floor(index / 25)
    const [x, z] = [(index % 5) - 2, Math.floor((index % 25) / 5) - 2]
    return {
      mesh: "tiny",
      position: [x * 1.05 + layer * 0.3, layer * 1.02, z * 1.05 + layer * 0.3],
      rotation: [0, Animation.random(61, index) * 30 - 15, 0],
      color: "#FFFFFF",
    }
  })
  return WorldView(
    h,
    {
      camera: {
        position: [9, 8, 9],
        target: [0, 1.2, 0],
        projection: { kind: "orthographic", height: 5 + Math.min(many, 120) / 18 },
      },
      samples: 2,
      light: { direction: daylight.direction, ambient: 0.55, sky: "#EEF0FF", ground: "#FFEBD2" },
      things,
    },
    box,
  )
}

const stopLines = [
  { text: "stop", at: 18 },
  { text: "stop!!", at: 70 },
  { text: "please", at: 124 },
] as const
const rate = 0.45

export const copiesAt = (frame: number) =>
  Math.exp(lerp(Math.log(262_144), Math.log(2_147_483_648), clamp01(frame / 180)))

export const Stop: Part = (h, { frame }) => {
  const entered = stopLines.filter(({ text, at }) => frame >= typedBy(text, at, rate) + 8)
  const typingNow = stopLines.find(({ text, at }) => frame >= at && frame < typedBy(text, at, rate) + 8)
  return Terminal(h, {
    frame,
    icon: (h, box) => Heap(h, box, 8 + Math.floor(frame / 1.6)),
    lines: [
      { kind: "typed", text: "make it better" },
      { kind: "status", text: `Rendering… × ${Math.round(copiesAt(frame)).toLocaleString("en-US")}`, running: true },
      ...entered.map(({ text }) => ({ kind: "typed" as const, text })),
    ],
    input: typingNow === undefined ? "" : typing(typingNow.text, frame, typingNow.at, rate),
    cursor: true,
  })
}
