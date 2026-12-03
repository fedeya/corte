import { Animation, Space, Video } from "corte"
import { fromFrameUnsafe } from "corte/Moment"
import { Fractal, March } from "../cubo/crowd.ts"
import { Aerial, End as cuboEnd, Party } from "../cubo/finale.ts"
import type { Ctx, Part as CuboPart } from "../cubo/look.ts"
import {
  fps as cuboFps,
  lengthOf as cuboLengthOf,
  partAt as cuboPartAt,
  type PartName as CuboPartName,
} from "../cubo/timeline.ts"
import { v10, v11, v7, v8, v9 } from "../cubo/versions.ts"
import {
  bulbCount,
  clamp01,
  drivein,
  ease,
  full,
  lerp,
  type Moment,
  neon,
  seated,
  seats,
  tints,
  WorldView,
} from "./look.ts"
import { coral, cream, fox, lime, screen, type Vec3 } from "./model.ts"
import { reelAt } from "./program.ts"
import { height, startOf, width } from "./timeline.ts"

// The film, shot by shot: dusk at the drive-in, the audience arriving, night and its lights, the
// projector, Cubo on the screen, a dive into the screen and out, fireworks, and the end.

export type Part = (h: Video.H, now: Video.Now, ctx: Ctx) => Video.Content

const seconds = (frame: number) => frame / 30

// The film on the screen: Cubo, as the program says, at two thirds of its size.

const filmParts: Partial<Record<CuboPartName, CuboPart>> = {
  v7,
  v8,
  v9,
  v10,
  v11,
  fractal: Fractal,
  march: March,
  party: Party,
  aerial: Aerial,
  end: cuboEnd,
}

const Film = (h: Video.H, at: number, ctx: Ctx) => {
  const reel = reelAt(at)
  const { part, local } = cuboPartAt(reel)
  const draw = filmParts[part]
  // Cubo's film keeps its own time, whatever moment the drive-in is at: the part at its frame of it.
  const now = Video.makeNow({
    frame: local,
    durationInFrames: cuboLengthOf(part),
    fps: cuboFps,
    at: fromFrameUnsafe(reel, cuboFps),
  })
  return h.group
    .transform({ scale: 2 / 3 })
    .children(
      draw === undefined
        ? h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#000000" })
        : Video.at(h, { key: "reel", now }, (then) => draw(h, then, ctx)),
    )
}

/** The drive-in, with the film on its screen when the moment says; `at` is the frame of Pase. */
const Shown = (h: Video.H, shot: Space.World | Space.Exposures, moment: Moment, at: number, ctx: Ctx) =>
  moment.film
    ? WorldView(h, shot).children(
        h.texture
          .name("film")
          .geometry({ width: 1280, height: 720 })
          .children(Film(h, at, ctx)),
      )
    : WorldView(h, shot)

const camera = (position: Vec3, target: Vec3, fov = 38, focus?: Space.Camera["focus"]): Space.Camera => ({
  position,
  target,
  projection: { kind: "perspective", fov },
  ...(focus === undefined ? {} : { focus }),
})

const mix3 = (from: Vec3, to: Vec3, share: number): Vec3 => [
  lerp(from[0], to[0], share),
  lerp(from[1], to[1], share),
  lerp(from[2], to[2], share),
]

// Dusk: the sun sets behind the screen, and the first fox walks in.

const hero = (frame: number): Space.Thing => {
  const t = ease(frame / 230)
  const at = mix3([-14, 0, 14], [-3.6, 0, 7.4], t)
  return fox(at, 115, "Walk", seconds(frame) * 1.15, "#FFFFFF", 1.15)
}

export const Dusk: Part = (h, { frame }) => {
  const t = ease(frame / 240)
  const moment: Moment = {
    time: seconds(frame),
    night: t * 0.15,
    marquee: neon(frame, 150),
    bulbs: 0,
    searchlights: 0,
    beam: 0,
    film: false,
    audience: [hero(frame)],
  }
  // Low behind the fox as it walks, the screen and the sunset ahead of it.
  const [fx, , fz] = hero(frame).position ?? [0, 0, 0]
  return WorldView(h, drivein(camera([fx - 2.6, 1.3, fz + 5.2 - t], [fx + 3, 3.2, fz - 14], 42), moment))
}

// The audience arrives: foxes run in from both sides and sit, facing the screen.

const arriving = (frame: number): ReadonlyArray<Space.Thing> =>
  seats.map((seat, index) => {
    const start = 8 + index * 6
    const travel = 50
    const t = clamp01((frame - start) / travel)
    const side = index % 2 === 0 ? -1 : 1
    const from: Vec3 = [side * 22, 0, seat[2] + (Animation.random(61, index) - 0.5) * 6]
    const at = mix3(from, seat, ease(t))
    const color = tints[index % tints.length] ?? "#FFFFFF"
    if (t >= 1) return fox(seat, 180, "Survey", seconds(frame) * 0.8 + index, color, 0.95)
    const heading = (Math.atan2(seat[0] - from[0], seat[2] - from[2]) * 180) / Math.PI
    return fox(at, heading, "Run", seconds(frame) * 1.4 + index * 0.3, color, 0.95)
  })

export const Arrive: Part = (h, { frame }) => {
  const t = ease(frame / 180)
  const moment: Moment = {
    time: seconds(240 + frame),
    night: lerp(0.15, 0.55, t),
    marquee: 1,
    bulbs: 0,
    searchlights: 0,
    beam: 0,
    film: false,
    audience: arriving(frame),
  }
  return WorldView(h, drivein(camera(mix3([7, 1.7, 13], [5, 2, 11.5], t), [-2, 1.4, 0], 50), moment))
}

// Night: the string lights come on one by one, and the searchlights sweep the sky.

export const Nightfall: Part = (h, { frame }) => {
  const t = ease(frame / 120)
  const moment: Moment = {
    time: seconds(420 + frame),
    night: lerp(0.55, 1, t),
    marquee: 1,
    bulbs: Math.floor(clamp01(frame / 80) * bulbCount),
    searchlights: ease((frame - 70) / 25),
    beam: 0,
    film: false,
    audience: seated(seconds(frame)),
  }
  return WorldView(h, drivein(camera(mix3([-12, 9, 26], [-6, 11, 24], t), [0, 6, -10], 48), moment))
}

// The projector starts: chrome and spinning reels up close, then its beam reaches the screen.

export const Projector: Part = (h, { frame }, ctx) => {
  const close = frame < 60
  const beam = ease((frame - 24) / 40)
  const moment: Moment = {
    time: seconds(540 + frame) * (frame > 18 ? 1 : 0),
    night: 1,
    marquee: 1,
    bulbs: bulbCount,
    searchlights: 1,
    beam,
    film: frame >= 60,
    audience: seated(seconds(frame)),
    // The booth's own lamps: warm on one side of the chrome, cool on the other.
    lamps: [
      { kind: "point", position: [2.4, 5.2, 17.2], color: "#FFC98A", intensity: 3.4, range: 8 },
      { kind: "point", position: [-2.6, 4.2, 13.4], color: "#7FA8FF", intensity: 2.4, range: 7 },
    ],
  }
  const shot = close
    ? camera([3.8 - frame * 0.012, 4.5, 18.8], [0, 3.4, 14.5], 30)
    : camera(mix3([4, 6.5, 24], [2, 7.5, 21], ease((frame - 60) / 60)), [0, 4.5, -10], 44)
  return Shown(h, drivein(shot, moment), moment, startOf("projector") + frame, ctx)
}

// The show: Cubo on the screen, from behind the audience, at their faces, over a shoulder.

export const Show: Part = (h, { frame }, ctx) => {
  const moment: Moment = {
    time: seconds(660 + frame),
    night: 1,
    marquee: 1,
    bulbs: bulbCount,
    searchlights: 1,
    beam: 1,
    film: true,
    audience: seated(seconds(frame)),
  }
  const [sx, sy, sz] = screen.center
  const shot =
    frame < 90
      ? camera(mix3([3.2, 5.4, 22], [2.6, 5.6, 19], frame / 90), [sx, sy - 1, sz], 42)
      : frame < 150
        ? camera(mix3([-5, 1.6, -6.5], [-4, 1.7, -6], (frame - 90) / 60), [-1, 0.9, 3], 40, { blur: 0.012 })
        : frame < 240
          ? camera(mix3([-0.6, 1.25, 8.4], [-0.9, 1.35, 8], (frame - 150) / 90), [-2.2, 3.2, sz], 40, {
              distance: 30,
              blur: 0.02,
            })
          : frame < 300
            ? camera(mix3([-7, 5.5, -9], [-5, 6, -11], (frame - 240) / 60), [sx, sy, sz], 46)
            : camera(mix3([10, 5, 26], [6, 6, 24], (frame - 300) / 60), [0, 6, -10], 46)
  return Shown(h, drivein(shot, moment), moment, startOf("show") + frame, ctx)
}

// Inside: the camera goes into the screen, and the film is a cartoon of the drive-in's own.

const toonWorld = (frame: number): Space.World => {
  const time = seconds(frame)
  const orbit = time * 0.5
  const runners = Array.from({ length: 6 }, (_, index): Space.Thing => {
    const angle = time * 1.1 + (index * Math.PI) / 3
    return fox(
      [Math.cos(angle) * 4.5, 0, Math.sin(angle) * 4.5],
      (-angle * 180) / Math.PI,
      "Run",
      time * 1.5 + index * 0.2,
      tints[index] ?? "#FFFFFF",
      1,
    )
  })
  // Cubos hopping in the middle, turned to the camera as it goes round.
  const bouncers = Array.from({ length: 5 }, (_, index): Space.Thing => {
    const hop = Math.abs(Math.sin((time * 2.2 + index * 0.4) * Math.PI)) * 1.2
    return {
      mesh: "cubo",
      position: [(index - 2) * 1.5, hop, (index % 2) * 0.8],
      rotation: [0, (orbit * 180) / Math.PI + (index - 2) * 8, 0],
      scale: 1.2,
      color: "#FFFFFF",
      material: { toon: 3 },
    }
  })
  return {
    camera: camera([Math.sin(orbit) * 11, 4.5, Math.cos(orbit) * 11], [0, 1, 0], 40),
    samples: 2,
    light: { direction: [-0.5, 1, 0.7], ambient: 0.5, color: "#FFF6E0", shadow: { softness: 0 } },
    sky: { zenith: "#7FB6FF", horizon: "#FFF1C9", ground: "#BDE59A", sun: { size: 6, glow: 0.6 } },
    outline: { color: "#231B35", width: 2.5 },
    things: [
      { mesh: "meadow", rotation: [-90, 0, 0], color: "#9BE07A", shadow: false, material: { toon: 2 } },
      ...Array.from({ length: 24 }, (_, index): Space.Thing => {
        const angle = (index / 24) * Math.PI * 2
        const distance = 11 + Animation.random(71, index) * 6
        return {
          mesh: "pine",
          position: [Math.cos(angle) * distance, 0, Math.sin(angle) * distance],
          scale: 1.4 + Animation.random(72, index),
          color: "#FFFFFF",
          material: { toon: 3 },
        }
      }),
      ...runners.map((thing) => ({ ...thing, material: { toon: 3 } })),
      ...bouncers,
    ],
  }
}

export const Inside: Part = (h, { frame }, ctx) => {
  if (frame >= 60) return WorldView(h, toonWorld(frame - 60))
  const moment: Moment = {
    time: seconds(1020 + frame),
    night: 1,
    marquee: 1,
    bulbs: bulbCount,
    searchlights: 1,
    beam: 1,
    film: true,
    audience: seated(seconds(frame)),
  }
  const [sx, sy, sz] = screen.center
  // Into the screen: closer, until it's all there is.
  const t = ease(frame / 60) ** 2
  return Shown(
    h,
    drivein(camera(mix3([2.8, 5.4, 20], [sx, sy, sz + 7.6], t), [sx, sy, sz], lerp(42, 64, t)), moment),
    moment,
    startOf("inside") + frame,
    ctx,
  )
}

// Out: back out of the screen, and the audience is on its feet.

export const Out: Part = (h, { frame }, ctx) => {
  const cheer = ease((frame - 30) / 20)
  const moment: Moment = {
    time: seconds(1200 + frame),
    night: 1,
    marquee: 1,
    bulbs: bulbCount,
    searchlights: 1,
    beam: 1,
    film: true,
    audience: seated(seconds(frame), cheer),
  }
  const [sx, sy, sz] = screen.center
  const t = ease(frame / 60)
  const shot =
    frame < 60
      ? camera(mix3([sx, sy, sz + 7.6], [0, 3.4, 20], t), [sx, sy - 2 * t, sz], lerp(64, 44, t))
      : camera(mix3([0.5, 1.2, -4.2], [-0.5, 1.5, -5], (frame - 60) / 60), [0, 1.2, 4], 54)
  return Shown(h, drivein(shot, moment), moment, startOf("out") + frame, ctx)
}

// The finale: fireworks over the screen, streaking as they fall.

export const bursts: ReadonlyArray<{ readonly at: number; readonly position: Vec3; readonly color: string }> = [
  { at: 0.2, position: [-6, 18, -26], color: lime },
  { at: 0.9, position: [7, 21, -28], color: coral },
  { at: 1.6, position: [0, 24, -30], color: "#7FD8FF" },
  { at: 2.4, position: [-9, 20, -24], color: "#FFD25A" },
  { at: 3.0, position: [9, 17, -24], color: "#FF8AD8" },
  { at: 3.6, position: [-2, 22, -26], color: lime },
  { at: 4.3, position: [5, 25, -30], color: cream },
  { at: 5.0, position: [-6, 23, -28], color: coral },
  { at: 5.6, position: [3, 19, -25], color: "#7FD8FF" },
  { at: 6.2, position: [0, 26, -30], color: "#FFD25A" },
]

export const fireworks = (time: number): ReadonlyArray<Space.Thing> =>
  bursts.flatMap((burst, which) => {
    const t = time - burst.at
    if (t < -0.7 || t > 2.2) return []
    if (t < 0) {
      // Its rocket rising.
      const rise = 1 + t / 0.7
      return [
        {
          mesh: "spark",
          position: [burst.position[0], lerp(2, burst.position[1], rise), burst.position[2]],
          scale: 0.16,
          color: "#FFE9B8",
          shadow: false,
          material: { emission: 4 },
        },
      ]
    }
    return Array.from({ length: 90 }, (_, index): Space.Thing => {
      const k = (index + 0.5) / 90
      const up = 1 - 2 * k
      const around = index * 2.39996 + which
      const across = Math.sqrt(1 - up * up)
      const speed = 13 + Animation.random(81, which, index) * 3
      const travel = speed * t * (1 - 0.18 * t)
      return {
        mesh: "spark",
        position: [
          burst.position[0] + across * Math.cos(around) * travel,
          burst.position[1] + up * travel - 2.2 * t * t,
          burst.position[2] + across * Math.sin(around) * travel,
        ],
        scale: 0.45,
        color: burst.color,
        shadow: false,
        material: { emission: 7 * (1 - t / 2.2) ** 1.5 },
      }
    })
  })

export const Finale: Part = (h, { frame }, ctx) => {
  const at = (offset: number): Space.World => {
    const f = frame + offset
    const moment: Moment = {
      time: seconds(1320 + f),
      night: 1,
      marquee: 1,
      bulbs: bulbCount,
      searchlights: 1,
      beam: 1,
      film: true,
      audience: seated(seconds(f), 1),
      extra: fireworks(seconds(f)),
    }
    const t = ease(frame / 240)
    return drivein(camera(mix3([-3, 1.6, 12], [-1, 2.4, 9], t), mix3([0, 9, -14], [0, 15, -20], t), 58), moment, {
      bloom: { strength: 1.2, threshold: 0.9, radius: 40 },
    })
  }
  const moment: Moment = {
    time: 0,
    night: 1,
    marquee: 1,
    bulbs: bulbCount,
    searchlights: 1,
    beam: 1,
    film: true,
    audience: [],
  }
  return Shown(h, Space.shutter({ samples: 4, open: 0.6 }, at), moment, startOf("finale") + frame, ctx)
}

// The end: the name, in chrome, between two colored spots.

export const End: Part = (h, { frame }) => {
  const t = frame / 120
  const shine: Space.World = {
    camera: camera([Math.sin(t * 0.8) * 2.5, 1.2, 9], [0, 0.5, 0], 30),
    samples: 2,
    light: { direction: [-0.4, 0.8, 1], ambient: 0.35, color: "#FFFFFF" },
    sky: { zenith: "#2A1F5A", horizon: "#C9B8FF", ground: "#3A2E6B", sun: { size: 0.1, glow: 0 } },
    bloom: { strength: 0.7, threshold: 1, radius: 20 },
    lights: [
      {
        kind: "spot",
        position: [-5, 5, 4],
        target: [0, 0.4, 0],
        color: lime,
        intensity: 3,
        range: 20,
        angle: 40,
        softness: 0.4,
      },
      {
        kind: "spot",
        position: [5, 5, 4],
        target: [0, 0.4, 0],
        color: coral,
        intensity: 3,
        range: 20,
        angle: 40,
        softness: 0.4,
      },
    ],
    things: [
      {
        mesh: "corte",
        position: [0, 0, 0],
        rotation: [0, Math.sin(t * 1.2) * 14, 0],
        scale: 2.2,
        color: lime,
        material: { roughness: 0.18, metalness: 0.25 },
      },
      {
        mesh: "meadow",
        rotation: [-90, 0, 0],
        position: [0, -0.02, 0],
        color: "#16121F",
        shadow: false,
        material: { roughness: 0.25 },
      },
    ],
  }
  const fadeOut = clamp01((frame - 100) / 20)
  return h.group.children(
    WorldView(h, shine),
    h.group.opacity(clamp01((frame - 20) / 20) * (1 - fadeOut)).children(
      h.label
        .geometry({ x: width / 2, y: 900 })
        .style({ fontSize: 40, fill: "#B8B0CC", anchor: "middle" })
        .children(
          "materials, lamps, glass, toon, the sky, text, skeletons and screens. ",
          h.span.style({ fill: lime }).children("on the GPU."),
        ),
    ),
    h.rect.geometry(full).style({ fill: "#000000", opacity: fadeOut }),
  )
}
