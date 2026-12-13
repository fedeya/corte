import { Filters, Easing, Animation, Moment, Scene, Space, Video } from "corte-video"
import { Schema } from "effect"
import { clamp01, cycle, Film, frames, full, lerp, type Part, saidIn, Stamp, Vignette } from "./look.ts"
import { Valley } from "./media.ts"
import { Snow, models, type StageThing } from "./sources.ts"
import { height, width } from "./timeline.ts"
import { Deco, Michroma } from "./fonts.ts"

// Pictures learn to talk, dream in color, and come home: the microphone of 1927, the color of
// 1939, and the Moon on the television of 1969.

const gold = "#E6C36A"

// 1927 ------------------------------------------------------------------------------------------

/** One side of the stage's curtain: velvet folds, gathered toward the wings. */
const Curtain = (h: Video.H, side: 1 | -1) => {
  const folds = Array.from({ length: 8 }, (_, index) => {
    const x = index * 58
    return h.rect.geometry({ at: { x: x, y: 0 }, width: 62, height: "fill" }).style({
      fill: Scene.Paint.Linear({
        from: { x: 0, y: 0 },
        to: { x: 62, y: 0 },
        stops: [
          { offset: 0, color: "#1A1A1A" },
          { offset: 0.45, color: "#7A7A7A" },
          { offset: 1, color: "#202020" },
        ],
      }),
    })
  })
  const edge = "M 0 0 L 470 0 Q 380 520 300 1080 L 0 1080 Z"
  return h.group
    .geometry({ align: { x: side === 1 ? "start" : "end" }, width: 470, height: "fill" })
    .style({ transform: { scaleX: side } })
    .children(
      h.group
        .geometry(full)
        .style({ clip: { d: edge } })
        .children(...folds),
      h.path.source("M 470 0 Q 380 520 300 1080").style({ stroke: { paint: "#0C0C0C", width: 10 } }),
    )
}

/** The valance across the top: scallops with a fringe. */
const Valance = (h: Video.H) => {
  const scallops = Array.from({ length: 12 }, (_, index) => `Q ${index * 160 + 80} 210 ${(index + 1) * 160} 130`).join(
    " ",
  )
  return h.group(
    h.path.source(`M 0 0 L 1920 0 L 1920 130 L 0 130 Z M 0 130 ${scallops}`).style({
      fill: Scene.Paint.Linear({
        from: { x: 0, y: 0 },
        to: { x: 0, y: 200 },
        stops: [
          { offset: 0, color: "#3C3C3C" },
          { offset: 1, color: "#6E6E6E" },
        ],
      }),
    }),
    h.path.source(`M 0 130 ${scallops}`).style({ stroke: { paint: "#C9C9C9", width: 6, dash: [3, 6] } }),
  )
}

/** Light from the projector's era: rays from behind the stage, turning slowly. */
const Sunburst = (h: Video.H, now: Video.Now) =>
  h.group
    .geometry({ at: { x: "50%", y: 760 } })
    .style({ opacity: 0.5, transform: { origin: { x: 0, y: 0 }, rotation: now.age * 3.6 } })
    .children(
      ...Array.from({ length: 24 }, (_, index) => {
        const a = (index * Math.PI) / 12
        const b = a + Math.PI / 24
        return h.path
          .source(`M 0 0 L ${1600 * Math.cos(a)} ${1600 * Math.sin(a)} L ${1600 * Math.cos(b)} ${1600 * Math.sin(b)} Z`)
          .style({ fill: "#5C5C5C" })
      }),
    )

/**
 * The sound on the film itself: a strip down the edge of the frame whose clear track is as wide
 * as the sound is loud, scrolling past as it plays: what's heard now is at its foot, and the
 * second to come above it. Loud while anyone in the scene speaks, which `speaking` says of the
 * moment so many seconds ahead.
 */
const Soundtrack = (h: Video.H, now: Video.Now, speaking: (ahead: number) => boolean) => {
  const rows = Array.from({ length: 91 }, (_, index) => {
    const y = index * 12
    const ahead = (height - y) / 1200
    const at = (now.age + ahead) * 270
    const loud = speaking(ahead)
      ? 0.35 + 0.65 * Math.abs(Animation.noise(at, 17))
      : 0.06 * Math.abs(Animation.noise(at, 18))
    return { y, half: 6 + 46 * loud }
  })
  const right = rows.map(({ y, half }) => `${118 + half} ${y}`).join(" L ")
  const left = [...rows]
    .reverse()
    .map(({ y, half }) => `${118 - half} ${y}`)
    .join(" L ")
  const holes = Array.from({ length: 19 }, (_, index) =>
    h.rect
      .geometry({
        at: { x: 14, y: ((((index * 60 - now.age * 120) % 1140) + 1140) % 1140) - 60 },
        width: 26,
        height: 36,
      })
      .style({ fill: "#D8D8D8", radius: 5 }),
  )
  return h.group
    .geometry({ width: 186, height: "fill" })
    .children(
      h.rect.geometry(full).style({ fill: "#050505", opacity: 0.92 }),
      ...holes,
      h.path.source(`M ${right} L ${left} Z`).style({ fill: "#F2F2F2" }),
    )
}

/** The lines of the talkie: the narrator's, and the film's own, which the horn speaks. */
export const TalkieMarks = Schema.Struct({ talk: Moment.Range, film: Moment.Range })

export const Talkie: Part<typeof TalkieMarks.Type> = (h, now, ctx, marks) => {
  const speaking = (ahead: number) => saidIn(now, marks.talk, ahead) || saidIn(now, marks.film, ahead)
  // The microphone is lit while the film speaks, and a fifth of a second more.
  const talking = Video.within(now, { start: marks.film.start, end: Moment.add(marks.film.end, "0.2 seconds") })
  const box = { x: 460, y: 60, width: 1000, height: 1000 }
  const camera: Space.Camera = {
    position: [0, 3.6, 9.5],
    target: [0, 2.5, 0],
    projection: { kind: "perspective", fov: 30 },
  }
  const spin = 28 * Math.sin(now.age * 0.75)
  const capsuleTop = Space.project(camera, box, [0, 3.7, 0])
  const rings =
    talking && capsuleTop !== undefined
      ? // Four rings, a fifth of a second apart, each growing for 0.8 seconds and then starting again.
        Array.from({ length: 4 }, (_, index) => {
          const age = cycle(Video.since(now, marks.film.start) + index * 0.2, 0.8)
          return h.ellipse
            .geometry({
              at: { x: capsuleTop.x, y: capsuleTop.y },
              anchor: "center",
              width: 2 * (120 + 360 * age),
              height: 2 * (90 + 270 * age),
            })
            .style({ stroke: { paint: "#FFFFFF", width: 6, opacity: 1 - age } })
        })
      : []
  return h.group.geometry(full).children(
    Film(
      h,
      now,
      { sepia: 0.12, grain: 0.14, flicker: 0.6, seed: 23 },
      h.rect.style({ fill: "#0B0B0B" }).geometry(full),
      Sunburst(h, now),
      h.rect
        .style({
          fill: Scene.Paint.Radial({
            center: { x: "50%", y: 700 },
            radius: 900,
            stops: [
              { offset: 0.3, color: "#0B0B0B", opacity: 0 },
              { offset: 1, color: "#0B0B0B" },
            ],
          }),
        })
        .geometry(full),
      // The stage floor and the spotlight's pool on it.
      h.path.source("M 0 1080 L 300 860 L 1620 860 L 1920 1080 Z").style({
        fill: Scene.Paint.Linear({
          from: { x: 0, y: 860 },
          to: { x: 0, y: 1080 },
          stops: [
            { offset: 0, color: "#2E2E2E" },
            { offset: 1, color: "#121212" },
          ],
        }),
      }),
      ...Array.from({ length: 13 }, (_, index) =>
        h.path
          .source(`M ${300 + index * 110} 860 L ${index * 160} 1080`)
          .style({ stroke: { paint: "#0E0E0E", width: 3 } }),
      ),
      h.ellipse.geometry({ at: { x: 960, y: 930 }, anchor: "center", width: 840, height: 140 }).style({
        fill: Scene.Paint.Radial({
          center: { x: 420, y: 70 },
          radius: 420,
          radiusY: 70,
          stops: [
            { offset: 0, color: "#FFFFFF", opacity: 0.5 },
            { offset: 1, color: "#FFFFFF", opacity: 0 },
          ],
        }),
      }),
      ...(talking
        ? [
            h.ellipse.geometry({ at: { x: 960, y: 470 }, anchor: "center", width: 600, height: 600 }).style({
              fill: Scene.Paint.Radial({
                center: { x: 300, y: 300 },
                radius: 300,
                stops: [
                  { offset: 0, color: "#FFFFFF", opacity: 0.45 },
                  { offset: 1, color: "#FFFFFF", opacity: 0 },
                ],
              }),
            }),
          ]
        : []),
      h
        .space(
          Space.tags.world
            .camera(camera)
            .environment({ light: { direction: [-0.8, 1.2, 1], ambient: 0.05 } })
            .children(
              Space.tags.mesh(models.stand).position([0, 0, 0]).material({ color: "#6E6E6E" }),
              Space.tags
                .mesh(models.capsule)
                .position([0, 3.05, 0])
                .rotation([0, spin, 0])
                .scale([1, 1, 0.78])
                .material({ color: "#D9D9D9" }),
              Space.tags
                .mesh(models.can)
                .position([0, 3.65, 0])
                .rotation([0, spin, 0])
                .scale([0.9, 0.08, 0.72])
                .material({ color: "#4A4A4A" }),
              Space.tags
                .mesh(models.box)
                .position([0, 3.0, 0])
                .rotation([0, spin, 0])
                .scale([1.08, 0.08, 0.12])
                .material({ color: "#8C8C8C" }),
            ),
        )
        .geometry({ at: { x: box.x, y: box.y }, width: box.width, height: box.height }),
      ...rings,
      // The spotlight, from the gallery down onto the microphone.
      h.group.style({ blend: "screen", opacity: 0.55 + 0.08 * Animation.noise(now.age * 10, 29) }).children(
        h.path.source("M 880 -40 L 1040 -40 L 1400 940 L 520 940 Z").style({
          fill: Scene.Paint.Linear({
            from: { x: 0, y: 0 },
            to: { x: 0, y: 940 },
            stops: [
              { offset: 0, color: "#FFFFFF", opacity: 0.55 },
              { offset: 1, color: "#FFFFFF", opacity: 0.05 },
            ],
          }),
        }),
      ),
      Curtain(h, 1),
      Curtain(h, -1),
      Valance(h),
      Soundtrack(h, now, speaking),
    ),
    Stamp(h, now, ctx, { text: "1927", font: Deco, fill: gold, letterSpacing: 16 }),
  )
}

// 1939 ------------------------------------------------------------------------------------------

const city = { x: 1300, y: 300 }

/** A four-pointed glint. */
const Glint = (h: Video.H, x: number, y: number, size: number, opacity: number) =>
  h.path
    .source(
      `M ${x} ${y - size} Q ${x} ${y} ${x + size} ${y} Q ${x} ${y} ${x} ${y + size} Q ${x} ${y} ${x - size} ${y} Q ${x} ${y} ${x} ${y - size} Z`,
    )
    .style({ fill: "#FFFFFF", opacity })

/** The moment the color blooms, on its chord. */
export const ColorMarks = Schema.Struct({ bloom: Moment.Moment })

export const Color: Part<typeof ColorMarks.Type> = (h, now, ctx, marks) => {
  // The color spreads out from the city for a second and a half. Halfway, it has reached the year
  // in its corner, which turns to gold.
  const bloomed = Video.within(now, { start: marks.bloom })
  const bloom = Animation.progress(now, { start: marks.bloom, length: "1.5 seconds" }, { easing: Easing.easeInOut })
  const gilded = Video.within(now, { start: Moment.add(marks.bloom, "0.75 seconds") })
  // A push in on the city, all through the era.
  const push = { scale: 1 + 0.14 * Animation.progress(now, {}, { easing: Easing.easeInOut }), origin: city }
  const valley = h.image.source(Valley).geometry(full).style({ fit: "cover" })
  const radius = 2600 * bloom
  const sparkles = !bloomed
    ? []
    : Array.from({ length: 36 }, (_, index) => {
        const x = Animation.random(31, index, 0) * width
        const y = Animation.random(31, index, 1) * height * 0.7
        const twinkle =
          Math.max(0, Animation.noise(Video.since(now, marks.bloom) * 6, index)) *
          clamp01(Math.hypot(x - city.x, y - city.y) < radius ? 1 : 0)
        return Glint(h, x, y, 10 + 26 * Animation.random(31, index, 2), twinkle)
      })
  return h.group.geometry(full).children(
    h.group
      .geometry(full)
      .style({ transform: push })
      .children(
        Film(h, now, { sepia: 0.55, grain: 0.16, flicker: 0.5, seed: 37 }, valley),
        h.group.geometry(full).children(
          h.mask(
            h.ellipse
              .geometry({
                at: { x: city.x, y: city.y },
                anchor: "center",
                width: 2 * Math.max(1, radius),
                height: 2 * Math.max(1, radius),
              })
              .style({
                fill: Scene.Paint.Radial({
                  center: { x: "50%", y: "50%" },
                  radius: Math.max(1, radius),
                  stops: [
                    { offset: 0.72, color: "#FFFFFF" },
                    { offset: 1, color: "#FFFFFF", opacity: 0 },
                  ],
                }),
              }),
          ),
          h.layer
            .geometry(full)
            .style({
              filters: [Filters.Grain.with({ amount: 0.05, seed: Video.frame(now) })],
              color: { saturate: 1.35, contrast: 1.06 },
            })
            .children(valley),
        ),
        ...(!bloomed
          ? []
          : [
              h.group
                .style({ blend: "screen", opacity: 0.55 * (1 - bloom * 0.6), blur: 30 })
                .children(
                  h.ellipse
                    .geometry({
                      at: { x: city.x, y: city.y },
                      anchor: "center",
                      width: 2 * Math.max(1, radius * 0.8),
                      height: 2 * Math.max(1, radius * 0.8),
                    })
                    .style({ stroke: { paint: "#FFF3C4", width: 90 } }),
                ),
            ]),
        h.group.style({ blend: "screen" }).children(...sparkles),
      ),
    Vignette(h, 0.35),
    Stamp(h, now, ctx, { text: "1939", font: Deco, fill: gilded ? gold : "#D6D6D6", letterSpacing: 16 }),
  )
}

// 1969 ------------------------------------------------------------------------------------------

const screen = { x: 624, y: 292, width: 512, height: 384 }
const tvCenter = { x: screen.x + screen.width / 2, y: screen.y + screen.height / 2 }

/** The test card between programs: color bars, as the networks sent them with a steady tone. */
const Bars = (h: Video.H) => {
  const top = ["#C0C0C0", "#C0C000", "#00C0C0", "#00C000", "#C000C0", "#C00000", "#0000C0"]
  const middle = ["#0000C0", "#131313", "#C000C0", "#131313", "#00C0C0", "#131313", "#C0C0C0"]
  const bottom: ReadonlyArray<readonly [string, number]> = [
    ["#00214C", 1.25],
    ["#FFFFFF", 1.25],
    ["#32006A", 1.25],
    ["#131313", 1.5],
    ["#090909", 0.33],
    ["#131313", 0.33],
    ["#1D1D1D", 0.34],
    ["#131313", 0.75],
  ]
  /** A band of bars `height` tall, each as wide as its share of a seventh. */
  const band = (height: `${number}%`, bars: ReadonlyArray<readonly [string, number]>) =>
    h.group
      .geometry({ width: "fill", height })
      .row()
      .children(
        ...bars.map(([fill, share]) =>
          h.rect.geometry({ width: `${(share / 7) * 100}%`, height: "fill" }).style({ fill }),
        ),
      )
  return h.group
    .geometry(full)
    .column()
    .children(
      band(
        "67%",
        top.map((fill) => [fill, 1] as const),
      ),
      band(
        "8%",
        middle.map((fill) => [fill, 1] as const),
      ),
      band("25%", bottom),
    )
}

/** The moments of the broadcast: snow, the bars, the Moon, live, and the radio letting go. */
export const TvMarks = Schema.Struct({
  snow: Moment.Moment,
  bars: Moment.Moment,
  live: Moment.Moment,
  release: Moment.Moment,
})

/** What the network sends: snow, the bars, then the Moon, live. In the screen's own coordinates. */
const Broadcast = (h: Video.H, now: Video.Now, marks: typeof TvMarks.Type) => {
  const { width: w, height: hh } = screen
  // The tube warms up: a line shoots across the middle in two frames, and from the second opens to
  // the whole screen by the time the snow comes.
  if (!Video.within(now, { start: marks.snow })) {
    const across = Animation.progress(now, { length: frames(now, 2) })
    const open = Animation.progress(now, { start: frames(now, 1), end: marks.snow }, { easing: Easing.easeOut })
    return h.group
      .geometry(full)
      .style({ fill: "#000000" })
      .children(
        h.rect.geometry({ align: "center", width: w * across, height: lerp(1, hh, open) }).style({ fill: "#F4F8FF" }),
      )
  }
  // Snow, new on every frame.
  if (!Video.within(now, { start: marks.bars })) {
    return h.pixels
      .source(Snow.with({ seed: Video.frame(now), roll: now.age * 2.5 }))
      .geometry(full)
      .style({ resolution: 0.35 })
  }
  if (!Video.within(now, { start: marks.live })) return Bars(h)
  // The camera tracks to the right for as long as it's live.
  const live = Video.since(now, marks.live)
  const camera: Space.Camera = {
    position: [-3.4 + 0.87 * live, 1.5, 9.5],
    target: [0, 1.2, 0],
    projection: { kind: "perspective", fov: 40 },
  }
  const craters: ReadonlyArray<StageThing> = Array.from({ length: 14 }, (_, index) =>
    Space.tags
      .mesh(models.ball)
      .position([(Animation.random(43, index, 0) - 0.5) * 24, -0.06, -Animation.random(43, index, 1) * 18 + 3])
      .scale([1 + Animation.random(43, index, 2) * 3, 0.22, 1 + Animation.random(43, index, 2) * 3])
      .material({ color: index % 2 === 0 ? "#9A9A9A" : "#6C6C6C" }),
  )
  const legs: ReadonlyArray<StageThing> = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ].flatMap(([x = 0, z = 0]): ReadonlyArray<StageThing> => [
    Space.tags
      .mesh(models.can)
      .position([x * 1.05, 0.6, z * 1.05])
      .rotation([z * 18, 0, -x * 18])
      .scale([0.08, 1.3, 0.08])
      .material({ color: "#CFCFCF" }),
    Space.tags
      .mesh(models.can)
      .position([x * 1.32, 0.03, z * 1.32])
      .scale([0.42, 0.06, 0.42])
      .material({ color: "#CFCFCF" }),
  ])
  const world = Space.tags.world
    .camera(camera)
    .environment({ light: { direction: [-1, 0.55, 0.5], ambient: 0.013 }, background: "#000000" })
    .children(
      Space.tags.mesh(models.box).position([0, -0.05, -6]).scale([80, 0.1, 60]).material({ color: "#8E8E8E" }),
      ...craters,
      Space.tags
        .mesh(models.octagon)
        .position([0, 1.15, 0])
        .rotation([0, 24, 0])
        .scale([2.2, 0.95, 2.2])
        .material({ color: "#C9C9C9" }),
      Space.tags
        .mesh(models.box)
        .position([0, 1.95, 0])
        .rotation([0, 24, 0])
        .scale([1.15, 0.75, 1.05])
        .material({ color: "#E2E2E2" }),
      Space.tags
        .mesh(models.ball)
        .position([0.55, 2.55, 0.15])
        .scale([0.55, 0.14, 0.55])
        .material({ color: "#F0F0F0" }),
      ...legs,
      Space.tags.mesh(models.can).position([-2.4, 1.0, 1.0]).scale([0.04, 2.0, 0.04]).material({ color: "#DADADA" }),
      Space.tags.mesh(models.box).position([-1.95, 1.72, 1.0]).scale([0.9, 0.55, 0.03]).material({ color: "#F4F4F4" }),
      Space.tags.mesh(models.ball).position([-1.3, 1.5, 1.7]).scale(0.42).material({ color: "#F6F6F6" }),
      Space.tags
        .mesh(models.capsule)
        .position([-1.3, 0.25, 1.7])
        .scale([0.6, 0.95, 0.5])
        .material({ color: "#EDEDED" }),
      Space.tags.mesh(models.ball).position([7, 6.5, -22]).scale(4).material({ color: "#E0E0E0" }),
    )
  const scanlines = Array.from({ length: 96 }, (_, index) =>
    h.rect
      .geometry({ at: { x: 0, y: index * 4 }, width: "fill", height: 1.6 })
      .style({ fill: "#000000", opacity: 0.35 }),
  )
  const hum = ((live * 90) % (hh + 120)) - 60
  return h.group.geometry(full).children(
    h.layer
      .geometry(full)
      .style({
        resolution: 0.5,
        filters: [Filters.Grain.with({ amount: 0.22, seed: Video.frame(now) })],
        blur: 0.8,
        color: { saturate: 0, contrast: 1.25, brightness: 1.1 },
      })
      .children(
        h.space(world).geometry(full),
        // A ghost of the picture, a little to the right, as a weak signal shows.
        h.group
          .geometry(full)
          .style({ opacity: 0.22, blend: "screen", translate: { x: 7, y: 0 } })
          .children(h.space(world).geometry(full)),
      ),
    h.rect.geometry({ at: { x: 0, y: hum }, width: "fill", height: 60 }).style({
      fill: Scene.Paint.Linear({
        from: { x: 0, y: 0 },
        to: { x: 0, y: 60 },
        stops: [
          { offset: 0, color: "#FFFFFF", opacity: 0 },
          { offset: 0.5, color: "#FFFFFF", opacity: 0.08 },
          { offset: 1, color: "#FFFFFF", opacity: 0 },
        ],
      }),
    }),
    ...scanlines,
    h.group
      .geometry(full)
      .overlap({ padding: { left: 12, bottom: 14 }, align: { x: "start", y: "end" } })
      .children(
        h.group
          .overlap({ padding: { x: 10, y: 6 } })
          .style({ fill: "#000000", fillOpacity: 0.6 })
          .children(
            h.label
              .style({ fontSize: 15, fill: "#FFFFFF", font: Michroma, letterSpacing: 2 })
              .children(
                h.span.style({ fill: "#000000", box: { fill: "#FFFFFF", padding: { x: 6, y: 2 } } }).children("LIVE"),
                "  FROM THE MOON",
              ),
          ),
      ),
  )
}

/** The living room, the television, and three people watching it: in the room's own coordinates. */
const Room = (h: Video.H, now: Video.Now, glow: number) => {
  const stripes = Array.from({ length: 24 }, (_, index) =>
    h.rect
      .geometry({ at: { x: index * 90 - 100, y: -200 }, width: 44, height: 1240 })
      .style({ fill: "#1E3A3A", opacity: 0.5 }),
  )
  const grain = Array.from({ length: 14 }, (_, index) =>
    h.path
      .source(`M 580 ${260 + index * 42} q 200 ${8 * Math.sin(index)} 400 0 t 360 0`)
      .style({ stroke: { paint: "#2E1A0C", width: 2, opacity: 0.35 } }),
  )
  const knob = (cy: number, turn: number) =>
    h.group
      .geometry({ at: { x: 1255, y: cy } })
      .style({ transform: { origin: { x: 0, y: 0 }, rotation: turn } })
      .children(
        h.ellipse.geometry({ at: { x: 0, y: 0 }, anchor: "center", width: 80, height: 80 }).style({
          fill: Scene.Paint.Radial({
            center: { x: 30, y: 28 },
            radius: 52,
            stops: [
              { offset: 0, color: "#F2F2F2" },
              { offset: 1, color: "#6B6B6B" },
            ],
          }),
          stroke: { paint: "#222222", width: 3 },
        }),
        h.rect.geometry({ at: { x: -3, y: -36 }, width: 6, height: 22 }).style({ fill: "#222222" }),
      )
  const person = (x: number, scale: number) =>
    h.group
      .geometry({ at: { x, y: 1110 } })
      .style({ transform: { origin: { x: 0, y: 0 }, scale } })
      .children(
        h.rect.geometry({ at: { x: -150, y: -170 }, width: 300, height: 260 }).style({ fill: "#07090B", radius: 120 }),
        h.ellipse
          .geometry({ at: { x: 0, y: -250 }, anchor: "center", width: 164, height: 192 })
          .style({ fill: "#07090B", stroke: { paint: "#6F8FB0", width: 4, opacity: 0.35 * glow } }),
      )
  return h.group(
    h.rect.geometry({ at: { x: -200, y: -200 }, width: 2320, height: 1480 }).style({ fill: "#122626" }),
    ...stripes,
    h.rect.geometry({ at: { x: -200, y: 900 }, width: 2320, height: 400 }).style({ fill: "#1B120C" }),
    h.ellipse.geometry({ at: { x: 960, y: 520 }, anchor: "center", width: 1800, height: 1300 }).style({
      fill: Scene.Paint.Radial({
        center: { x: 900, y: 650 },
        radius: 900,
        radiusY: 650,
        stops: [
          { offset: 0, color: "#9DB8E0", opacity: 0.38 * glow },
          { offset: 1, color: "#9DB8E0", opacity: 0 },
        ],
      }),
    }),
    h.ellipse.geometry({ at: { x: 1720, y: 470 }, anchor: "center", width: 840, height: 840 }).style({
      fill: Scene.Paint.Radial({
        center: { x: 420, y: 420 },
        radius: 420,
        stops: [
          { offset: 0, color: "#FFC27A", opacity: 0.35 },
          { offset: 1, color: "#FFC27A", opacity: 0 },
        ],
      }),
    }),
    h.path.source("M 1640 380 L 1800 380 L 1840 520 L 1600 520 Z").style({ fill: "#D9A55E" }),
    h.rect.geometry({ at: { x: 1712, y: 520 }, width: 16, height: 380 }).style({ fill: "#3A2A1A" }),
    // The antenna, the cabinet, the screen and the knobs.
    h.path
      .source("M 960 232 L 770 40 M 960 232 L 1170 30")
      .style({ stroke: { paint: "#B8B8B8", width: 5, cap: "round" } }),
    h.ellipse.geometry({ at: { x: 770, y: 40 }, anchor: "center", width: 18, height: 18 }).style({ fill: "#D8D8D8" }),
    h.ellipse.geometry({ at: { x: 1170, y: 30 }, anchor: "center", width: 18, height: 18 }).style({ fill: "#D8D8D8" }),
    h.path
      .source("M 640 870 L 600 1000 L 630 1000 L 690 870 Z M 1280 870 L 1320 1000 L 1290 1000 L 1230 870 Z")
      .style({ fill: "#2A1A0E" }),
    h.group.style({ shadow: { x: 0, y: 30, blur: 40, color: "#000000", opacity: 0.6 } }).children(
      h.rect.geometry({ at: { x: 560, y: 230 }, width: 800, height: 640 }).style({
        fill: Scene.Paint.Linear({
          from: { x: -560, y: 0 },
          to: { x: -560, y: 640 },
          stops: [
            { offset: 0, color: "#7A4C2C" },
            { offset: 1, color: "#46291A" },
          ],
        }),
        stroke: { paint: "#9A6A44", width: 3 },
        radius: 34,
      }),
    ),
    ...grain,
    h.rect
      .geometry({ at: { x: 600, y: 270 }, width: 560, height: 450 })
      .style({ fill: "#151515", stroke: { paint: "#000000", width: 4 }, radius: 46 }),
    knob(360, now.age * 9 + 30),
    knob(470, -40),
    ...Array.from({ length: 9 }, (_, index) =>
      h.rect
        .geometry({ at: { x: 1196, y: 560 + index * 15 }, width: 118, height: 6 })
        .style({ fill: "#2B1A0E", radius: 3 }),
    ),
    h.label
      .geometry({ at: { x: 880, y: 790 }, anchor: { x: "center", y: "baseline" } })
      .style({ fontSize: 22, fill: "#E8D9B5", font: Michroma, letterSpacing: 6, textAlign: "center" })
      .children("CUADRO"),
    // The family on the sofa, in front of it all.
    person(470, 1.05),
    person(800, 0.92),
    person(1490, 1.1),
  )
}

export const Tv: Part<typeof TvMarks.Type> = (h, now, ctx, marks) => {
  // Out of the screen and back into the living room, over the three seconds before the radio lets go.
  const back = Animation.progress(now, { end: marks.release, length: "3 seconds" }, { easing: Easing.easeInOut })
  const zoomed = 1920 / (screen.width - 24)
  const scale = zoomed ** (1 - back)
  const focus = { x: lerp(tvCenter.x, 960, back), y: lerp(tvCenter.y, 540, back) }
  const matrix = [scale, 0, 0, scale, width / 2 - scale * focus.x, height / 2 - scale * focus.y] as const
  const glow = Video.within(now, { start: marks.snow }) ? 0.8 + 0.2 * Animation.noise(now.age * 15, 47) : 0
  return h.group.geometry(full).children(
    h.group.style({ transform: { matrix } }).children(
      Room(h, now, glow),
      h.group
        .geometry({ at: { x: screen.x, y: screen.y }, width: screen.width, height: screen.height })
        .style({ fill: "#000000", clip: { x: 0, y: 0, width: "100%", height: "100%", radius: 40 } })
        .children(
          Broadcast(h, now, marks),
          h.rect.geometry(full).style({
            fill: Scene.Paint.Radial({
              center: { x: "50%", y: "50%" },
              radius: screen.width * 0.62,
              radiusY: screen.height * 0.66,
              stops: [
                { offset: 0.6, color: "#000000", opacity: 0 },
                { offset: 1, color: "#000000", opacity: 0.65 },
              ],
            }),
          }),
          h.group.style({ blend: "screen" }).children(
            h.ellipse.geometry({ at: { x: 150, y: 90 }, anchor: "center", width: 440, height: 240 }).style({
              fill: Scene.Paint.Radial({
                center: { x: 220, y: 120 },
                radius: 220,
                radiusY: 120,
                stops: [
                  { offset: 0, color: "#FFFFFF", opacity: 0.16 },
                  { offset: 1, color: "#FFFFFF", opacity: 0 },
                ],
              }),
            }),
          ),
        ),
    ),
    Vignette(h, 0.5),
    // The year, once the Moon is on: it counts from there.
    Video.during(h, { key: "year", start: marks.live }, (live) =>
      Stamp(h, live, ctx, { text: "1969", font: Michroma, fill: "#FFFFFF", size: 190, small: 50, letterSpacing: 20 }),
    ),
  )
}
