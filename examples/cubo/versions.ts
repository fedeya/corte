import { Animation, Space, Video } from "corte"
import { clamp01, ease, easeIn, lerp, pop, Portal, Sky, spring, Tag, WorldView } from "./look.ts"
import type { Part } from "./look.ts"
import { cream, cubo, daylight, lime, night } from "./model.ts"
import { blink, Terminal, typedBy, typing, Wireframe } from "./terminal.ts"
import { height, lengthOf, parts, width } from "./timeline.ts"

// The prompt, and Cubo making itself better one version at a time: each version is drawn by
// what corte has for it, and opens a bubble onto the next.

const prompt = "make it better"
const promptAt = 30
const enterAt = 82

export const PromptPart: Part = (h, { frame }) => {
  const entered = frame >= enterAt
  const zoom = ease((frame - 132) / 48)
  const screen = Terminal(h, {
    frame,
    icon: (h, box) => Wireframe(h, box, frame, { color: lime, stroke: 3, size: 0.9 }),
    lines: entered
      ? [
          { kind: "typed", text: prompt },
          { kind: "status", text: "Rendering…", running: true },
        ]
      : [],
    input: entered ? "" : typing(prompt, frame, promptAt, 0.55),
    cursor: blink(frame, typedBy(prompt, promptAt, 0.55)),
  })
  // Into the icon: the terminal grows around it until its cube fills the frame, and fades.
  return h.group
    .opacity(1 - clamp01((frame - 160) / 20))
    .children(h.group.transform({ scale: lerp(1, 9, zoom ** 2), origin: { x: 270, y: 220 } }).children(screen))
}

/** The part after `name`, which a version's bubble opens onto. */
const nextOf = (name: Parameters<typeof lengthOf>[0]) => {
  const after = parts[parts.findIndex((part) => part.name === name) + 1]
  if (after === undefined) throw new Error(`Nothing comes after ${name}`)
  return after.name
}

/** A version: its picture, its tag, and the bubble onto the next one, which opens at `opens`. */
const version =
  (options: {
    readonly name: Parameters<typeof lengthOf>[0]
    readonly label: string
    readonly code: string
    readonly picture: Part
    readonly next?: Part
    /**
     * Where the bubble opens, its radius, and the frame it starts opening on, and where the next
     * version's Cubo is in its own picture: the bubble shows it in the middle, and lets it slide
     * back to its place as the bubble fills the frame.
     */
    readonly bubble?: {
      readonly at: readonly [number, number]
      readonly radius: number
      readonly opens: number
      readonly subject: readonly [number, number]
    }
  }): Part =>
  (h, now, ctx) => {
    const { frame } = now
    const length = lengthOf(options.name)
    const { next, bubble } = options
    const progress = bubble === undefined ? 0 : clamp01((frame - bubble.opens) / (length - bubble.opens))
    if (next === undefined || bubble === undefined || progress <= 0) {
      return h.group.children(options.picture(h, now, ctx), Tag(h, options.label, options.code, frame))
    }
    const settle = 1 - ease((progress - 0.6) / 0.4)
    const offset = { x: (bubble.at[0] - bubble.subject[0]) * settle, y: (bubble.at[1] - bubble.subject[1]) * settle }
    return h.group.children(
      options.picture(h, now, ctx),
      Tag(h, options.label, options.code, frame),
      // The next version, at its own moment: it starts where this one ends.
      Portal(
        h,
        bubble.at,
        bubble.radius,
        progress,
        frame,
        h.group
          .translateBy(offset)
          .children(
            Video.at(h, { key: "next", from: length, durationInFrames: lengthOf(nextOf(options.name)) }, (later) =>
              next(h, later, ctx),
            ),
          ),
      ),
    )
  }

// v1: twelve edges on a dark stage, as the icon was.

const Stage = (h: Video.H, frame: number) =>
  h.group.children(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: night }),
    h.rect.geometry({ x: 0, y: 846, width, height: 3 }).style({ fill: "#3A3448" }),
    h.path
      .geometry({ d: `M 0 848 L ${width} 848` })
      .style({ stroke: { color: "#6E6585", width: 3, dash: [18, 16], dashOffset: -frame * 2 } }),
    ...["{", "}", "=>", "0", "const", "()", "[]", "1"].map((glyph, index) => {
      const x = 220 + ((index * 233 + frame * (0.6 + index * 0.1)) % 1480)
      const y = 470 + Animation.noise(frame / 60, index) * 210
      return h.label
        .geometry({ x, y })
        .style({ fontSize: 30, family: "Mono", fill: "#4B4460", opacity: 0.6 })
        .children(glyph)
    }),
  )

const hopAt = (frame: number, every: number, height: number) => {
  const phase = (((frame % every) + every) % every) / every
  return Math.sin(phase * Math.PI) ** 1.4 * height
}

const V1Picture: Part = (h, { frame }) => {
  const hop = frame > 20 && frame < 110 ? hopAt(frame - 20, 30, 70) : 0
  return h.group.children(
    Stage(h, frame),
    h.ellipse.geometry({ cx: 760, cy: 850, rx: 150 - hop * 0.6, ry: 14 }).style({ fill: "#000000", opacity: 0.5 }),
    Wireframe(h, { x: 460, y: 280 - hop, width: 600, height: 600 }, frame + 40, {
      color: cream,
      stroke: 4,
      glow: true,
      size: 0.8,
    }),
  )
}

// v2: the default cube, gray, as every 3D program opens with it, on a gray grid.

const GridLines = (h: Video.H, camera: Space.Camera) => {
  const box = { x: 0, y: 0, width, height }
  const line = (
    from: readonly [number, number, number],
    to: readonly [number, number, number],
    color: string,
    strokeWidth: number,
  ) => {
    const [a, b] = [Space.project(camera, box, from), Space.project(camera, box, to)]
    return a === undefined || b === undefined
      ? []
      : [h.path.geometry({ d: `M ${a.x} ${a.y} L ${b.x} ${b.y}` }).style({ stroke: { color, width: strokeWidth } })]
  }
  return Array.from({ length: 21 }, (_, index) => index - 10).flatMap((at) => [
    ...line([at, 0, -10], [at, 0, 10], at === 0 ? "#7FA34A" : "#4A4A4A", at === 0 ? 3 : 1.5),
    ...line([-10, 0, at], [10, 0, at], at === 0 ? "#C24A4A" : "#4A4A4A", at === 0 ? 3 : 1.5),
  ])
}

const studio: Space.Camera = {
  position: [0.4, 2.3, 7.6],
  target: [0.3, 0.75, 0],
  projection: { kind: "perspective", fov: 30 },
}

const V2Picture: Part = (h, { frame }) => {
  const camera: Space.Camera = {
    position: [6.2, 4.4, 6.6],
    target: [0.9, 0.3, 0],
    projection: { kind: "perspective", fov: 34 },
  }
  return h.group.children(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#3B3B3B" }),
    ...GridLines(h, camera),
    WorldView(h, {
      camera,
      samples: 2,
      light: { direction: [-0.4, 1, 0.7], ambient: 0.3 },
      things: [{ mesh: "cube", position: [0, 0.5, 0], rotation: [0, frame * 0.9, 0], color: "#A8A8A8" }],
    }),
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      fill: {
        kind: "radial",
        center: { x: width / 2, y: height / 2 },
        radius: width * 0.7,
        stops: [
          { offset: 0.6, color: "#000000", opacity: 0 },
          { offset: 1, color: "#000000", opacity: 0.45 },
        ],
      },
    }),
  )
}

// v3: color, and light from the sky and the ground.

/** The studio: a sweep from the floor up into the wall behind, off-white. */
const floor: Space.Thing = { mesh: "cove", color: "#FFFFFF", shadow: false }
const DaySky = (h: Video.H) => Sky(h, "#C9D6FF", "#FBEFE0")

const V3Picture: Part = (h, { frame }) => {
  const turn = ease((frame - 12) / 30) * 90
  const squash = 1 - Math.sin(clamp01((frame - 42) / 14) * Math.PI) * 0.12
  return h.group.children(
    DaySky(h),
    WorldView(h, {
      camera: studio,
      samples: 2,
      light: {
        direction: daylight.direction,
        ambient: daylight.ambient ?? 0.5,
        color: "#FFF6E8",
        sky: "#EEF0FF",
        ground: "#FFEBD2",
      },
      things: [
        floor,
        cubo({
          position: [-0.9, 0, 0],
          heading: turn,
          body: "cube",
          eyes: "none",
          grown: { legs: 0, arms: 0 },
          squash,
        }),
      ],
    }),
  )
}

// v4: shadows.

const V4Picture: Part = (h, { frame }) => {
  const hop = frame > 8 && frame < 98 ? hopAt(frame - 8, 30, 0.9) : 0
  const landing = (((frame - 8) % 30) + 30) % 30
  const squash =
    frame > 8 && frame < 100
      ? 1 - Math.max(0, 0.16 * (1 - landing / 6)) * (landing < 6 ? 1 : 0) + (hop > 0.3 ? 0.08 : 0)
      : 1
  return h.group.children(
    DaySky(h),
    WorldView(h, {
      camera: studio,
      samples: 2,
      light: { ...daylight, direction: [-0.9, 1, 0.8] },
      things: [
        floor,
        cubo({
          position: [-0.9, 0, 0],
          heading: 90,
          hop,
          body: "cube",
          eyes: "none",
          grown: { legs: 0, arms: 0 },
          squash,
        }),
      ],
    }),
  )
}

// v5: round edges, darker corners, and eyes.

const V5Picture: Part = (h, { frame }) => {
  const body = frame < 18 ? "cube" : frame < 34 ? "bodySoft" : "body"
  const bounce = (at: number) => (frame >= at ? Math.exp(-(frame - at) / 5) * Math.sin((frame - at) * 0.9) * 0.12 : 0)
  const squash = 1 - bounce(18) - bounce(34) - bounce(56)
  const eyes = pop((frame - 56) / 12)
  const blinking = frame > 92 && frame < 97
  return h.group.children(
    DaySky(h),
    WorldView(h, {
      camera: studio,
      samples: 2,
      light: daylight,
      occlusion: { radius: 0.35, strength: 0.8 },
      things: [
        floor,
        cubo({
          position: [-0.9, 0, 0],
          heading: 90 - ease((frame - 50) / 16) * 90,
          body,
          eyes: blinking ? "closed" : "dots",
          grown: { eyes, legs: 0, arms: 0 },
          squash,
        }),
      ],
    }),
  )
}

// v6: legs and arms, as groups that swing.

const V6Picture: Part = (h, { frame }) => {
  const legs = pop((frame - 6) / 12)
  const arms = pop((frame - 20) / 12)
  const walking = clamp01((frame - 38) / 6) * (1 - clamp01((frame - 80) / 6))
  const x = -0.9 + Math.max(0, Math.min(frame, 84) - 38) * 0.03
  const heading =
    frame < 38 ? 0 : frame < 82 ? lerp(0, 90, clamp01((frame - 38) / 6)) : lerp(90, 0, clamp01((frame - 82) / 8))
  return h.group.children(
    DaySky(h),
    WorldView(h, {
      camera: { ...studio, position: [x * 0.5 + 0.4, 2.3, 7.6], target: [x * 0.5 + 0.3, 0.75, 0] },
      samples: 2,
      light: daylight,
      occlusion: { radius: 0.35, strength: 0.8 },
      things: [
        floor,
        cubo({
          position: [x, 0, 0],
          heading,
          grown: { legs, arms },
          stride: walking > 0 ? (frame - 38) / 16 : 0,
          hop: walking * Math.abs(Math.sin(((frame - 38) / 16) * Math.PI * 2)) * 0.05,
          wave: ease((frame - 92) / 8),
          wavePhase: frame / 12,
        }),
      ],
    }),
  )
}

// v7: textures: tiles underfoot, and a photo of how it used to look.

const roomCamera: Space.Camera = {
  position: [1.6, 2.1, 6.4],
  target: [0.2, 1.1, 0],
  projection: { kind: "perspective", fov: 34 },
}

const V7Picture: Part = (h, { frame }) => {
  const looking = clamp01((frame - 30) / 10) * (1 - clamp01((frame - 78) / 10))
  return h.group.children(
    Sky(h, "#E9E1FA", "#F7F0FF"),
    WorldView(h, {
      camera: roomCamera,
      samples: 2,
      light: { ...daylight, direction: [-0.4, 1.1, 1] },
      occlusion: { radius: 0.4, strength: 0.8 },
      things: [
        { mesh: "floor", rotation: [-90, 0, 0], color: "#FFFFFF", texture: "tiles", shadow: false },
        { mesh: "wall", position: [0, 3, -1.6], color: "#EDE4FF", shadow: false },
        { mesh: "card", position: [-0.9, 1.9, -1.55], scale: 1.3, color: "#FFFFFF", texture: "portrait" },
        cubo({
          position: [0.5, 0, 0],
          heading: lerp(0, -40, looking),
          gaze: [-looking, looking * 0.6],
          eyes: frame > 96 && frame < 101 ? "closed" : "dots",
        }),
      ],
    }),
  )
}

// v8: fog, and the world goes on.

/** Pines scattered round a clearing, the same every frame. */
export const forest = Array.from({ length: 220 }, (_, index): Space.Thing => {
  const angle = Animation.random(11, index) * Math.PI * 2
  const distance = 4 + Animation.random(12, index) ** 0.7 * 34
  return {
    mesh: "pine",
    position: [Math.cos(angle) * distance, 0, Math.sin(angle) * distance - 4],
    rotation: [0, Animation.random(13, index) * 360, 0],
    scale: 0.9 + Animation.random(14, index) * 1.4,
    color: "#FFFFFF",
  }
  // A clearing in front, for the cameras: nothing between them and Cubo.
}).filter(({ position = [0, 0, 0] }) => !(position[2] > -3.5 && Math.abs(position[0]) < position[2] * 0.9 + 4.5))
export const hills = Array.from({ length: 9 }, (_, index): Space.Thing => ({
  mesh: "ball",
  position: [(index - 4) * 11 + Animation.random(15, index) * 4, -2, -30 - Animation.random(16, index) * 12],
  scale: [16 + Animation.random(17, index) * 8, 8 + Animation.random(18, index) * 5, 12],
  color: "#9ED38A",
  shadow: false,
}))
const haze = "#E8E4FB"
export const meadow: Space.Thing = {
  mesh: "floor",
  rotation: [-90, 0, 0],
  color: "#FFFFFF",
  texture: "grass",
  shadow: false,
}

const V8Picture: Part = (h, { frame }) => {
  const rise = ease(frame / 60)
  const camera: Space.Camera = {
    position: [lerp(1.2, 3, rise), lerp(1.6, 7, rise), lerp(5.5, 16, rise)],
    target: [0, lerp(0.8, 0.5, rise), lerp(0, -4, rise)],
    projection: { kind: "perspective", fov: 38 },
  }
  return h.group.children(
    Sky(h, "#B9C8FF", haze),
    WorldView(h, {
      camera,
      samples: 2,
      light: { ...daylight, ground: "#CFE8B0" },
      fog: { color: haze, near: 8, far: 46 },
      occlusion: { radius: 0.4, strength: 0.6 },
      things: [meadow, ...hills, ...forest, cubo({ heading: 15, wave: 1, wavePhase: frame / 10 })],
    }),
  )
}

// v9: focus: a portrait, the forest gone soft behind.

const V9Picture: Part = (h, { frame }) => {
  const camera: Space.Camera = {
    position: [0.5 + frame * 0.004, 1.15, 2.6],
    target: [0, 0.9, 0],
    projection: { kind: "perspective", fov: 30 },
    focus: { blur: 0.022 },
  }
  const wink = frame > 22 && frame < 40
  const sparkle = clamp01((frame - 26) / 6) * (1 - clamp01((frame - 44) / 8))
  return h.group.children(
    Sky(h, "#B9C8FF", haze),
    WorldView(h, {
      camera,
      samples: 2,
      light: { ...daylight, ground: "#CFE8B0" },
      fog: { color: haze, near: 8, far: 46 },
      occlusion: { radius: 0.35, strength: 0.7 },
      things: [
        meadow,
        ...hills,
        ...forest,
        cubo({ heading: 12, eyes: wink ? "happy" : "dots", squash: 1 + Math.sin(frame / 8) * 0.015 }),
      ],
    }),
    ...(sparkle > 0 ? [Star(h, 1240, 360, 70 * pop(sparkle), lime)] : []),
  )
}

/** A four-pointed sparkle. */
export const Star = (h: Video.H, x: number, y: number, size: number, color: string) =>
  h.path
    .geometry({
      d: `M ${x} ${y - size} Q ${x} ${y} ${x + size} ${y} Q ${x} ${y} ${x} ${y + size} Q ${x} ${y} ${x - size} ${y} Q ${x} ${y} ${x} ${y - size} Z`,
    })
    .style({ fill: color })

// v10: motion blur: it runs past, faster than the shutter.

const V10Picture: Part = (h, { frame }) => {
  const camera: Space.Camera = {
    position: [0, 1.2, 6],
    target: [0, 0.9, 0],
    projection: { kind: "perspective", fov: 36 },
  }
  const at = (time: number): Space.World => {
    const x = lerp(-2.2, 9, easeIn((time - 10) / 22))
    return {
      camera,
      samples: 1,
      light: { ...daylight, ground: "#CFE8B0" },
      fog: { color: haze, near: 8, far: 46 },
      things: [
        meadow,
        ...hills,
        ...forest,
        cubo({
          position: [x, 0, 0],
          heading: lerp(20, 90, clamp01((time - 4) / 6)),
          lean: 18 * clamp01((time - 8) / 4),
          stride: time > 8 ? time / 4 : 0,
          hop: time > 8 ? Math.abs(Math.sin((time / 4) * Math.PI * 2)) * 0.15 : 0,
        }),
      ],
    }
  }
  return h.group.children(
    Sky(h, "#B9C8FF", haze),
    WorldView(
      h,
      Space.shutter({ samples: 8, open: 0.9 }, (offset) => at(frame + offset)),
    ),
  )
}

// v11: combine: one becomes two, then four.

const V11Picture: Part = (h, { frame }) => {
  const split = spring(frame - 10, 0.35, 0.2)
  const again = spring(frame - 32, 0.35, 0.2)
  const placed: ReadonlyArray<readonly [number, number, number]> = [
    [-split * 0.8 - again * 0.6, 0, 0],
    [split * 0.8 - again * 0.6, 0, 0],
    [-split * 0.8 + again * 0.6, 0, -again * 1.2],
    [split * 0.8 + again * 0.6, 0, -again * 1.2],
  ]
  const shown = frame < 10 ? 1 : frame < 32 ? 2 : 4
  return h.group.children(
    DaySky(h),
    WorldView(h, {
      camera: { position: [0, 2.6, 8.5], target: [0, 0.7, -0.4], projection: { kind: "perspective", fov: 30 } },
      samples: 2,
      light: daylight,
      occlusion: { radius: 0.35, strength: 0.8 },
      things: [
        floor,
        ...placed
          .slice(0, shown)
          .map((position, index): Space.Thing => ({
            mesh: "standing",
            position,
            rotation: [0, (index % 2 === 0 ? 1 : -1) * 8, 0],
            scale: index < 2 || frame < 32 ? 1 : pop((frame - 32) / 10),
            color: "#FFFFFF",
          })),
      ],
    }),
  )
}

const right = (y = 520): readonly [number, number] => [1420, y]

export const v11 = version({ name: "v11", label: "v11", code: "Space.combine()", picture: V11Picture })
export const v10 = version({
  name: "v10",
  label: "v10",
  code: "Space.shutter()",
  picture: V10Picture,
  next: V11Picture,
  bubble: { at: right(560), radius: 150, opens: 34, subject: [960, 640] },
})
export const v9 = version({
  name: "v9",
  label: "v9",
  code: "focus: { blur }",
  picture: V9Picture,
  next: V10Picture,
  bubble: { at: right(), radius: 150, opens: 34, subject: [350, 620] },
})
export const v8 = version({
  name: "v8",
  label: "v8",
  code: "fog: { near, far }",
  picture: V8Picture,
  next: V9Picture,
  bubble: { at: [1500, 420], radius: 150, opens: 34, subject: [960, 560] },
})
export const v7 = version({
  name: "v7",
  label: "v7",
  code: 'texture: "tiles"',
  picture: V7Picture,
  next: V8Picture,
  bubble: { at: [1450, 520], radius: 170, opens: 82, subject: [960, 620] },
})
export const v6 = version({
  name: "v6",
  label: "v6",
  code: "{ things: [legs, arms] }",
  picture: V6Picture,
  next: V7Picture,
  bubble: { at: [1500, 440], radius: 170, opens: 84, subject: [1100, 620] },
})
export const v5 = version({
  name: "v5",
  label: "v5",
  code: "box({ radius }), occlusion",
  picture: V5Picture,
  next: V6Picture,
  bubble: { at: right(), radius: 170, opens: 80, subject: [690, 640] },
})
export const v4 = version({
  name: "v4",
  label: "v4",
  code: "shadow: { softness }",
  picture: V4Picture,
  next: V5Picture,
  bubble: { at: right(), radius: 170, opens: 80, subject: [690, 640] },
})
export const v3 = version({
  name: "v3",
  label: "v3",
  code: "light: { sky, ground }",
  picture: V3Picture,
  next: V4Picture,
  bubble: { at: right(), radius: 170, opens: 76, subject: [690, 640] },
})
export const v2 = version({
  name: "v2",
  label: "v2",
  code: "Space.box()",
  picture: V2Picture,
  next: V3Picture,
  bubble: { at: [1440, 470], radius: 170, opens: 70, subject: [690, 640] },
})
export const v1 = version({
  name: "v1",
  label: "v1",
  code: "Space.project()",
  picture: V1Picture,
  next: V2Picture,
  bubble: { at: [1340, 560], radius: 170, opens: 100, subject: [860, 500] },
})
