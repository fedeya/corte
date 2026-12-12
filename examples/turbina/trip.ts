import { Filters, Easing, Animation, Cut, Moment, Scene, type Space, Video } from "corte-video"
import { Option, Schema } from "effect"
import { landscape, mill, missing, spinAt } from "./act1.ts"
import {
  type Beat,
  beatAt,
  beatNow,
  cream,
  filmTime,
  full,
  ink,
  magenta,
  mix,
  PampaView,
  pulse,
  TripView,
  Vignette,
} from "./look.ts"
import { Skin } from "./skin.ts"
import { air, cow, type Entry, groundAt, heading, type Mesh, morning, type Sky, type Vec3, windmill } from "./world.ts"
import { Mono, Shrikhand } from "./fonts.ts"

// Act two: the trip, on the beat. Each shot reads the moment it's drawn at and the cut, so the peak
// can draw any of them again, at any moment of its own.

const perspective = (fov: number) => ({ kind: "perspective", fov }) as const
const clamp01 = (value: number) => Math.max(0, Math.min(1, value))

/** The pampa's sky, gone wrong by `level`, from 0 to 1. */
export const acidSky = (level: number): Sky => ({
  zenith: mix(morning.zenith, "#3A0CA3", level),
  horizon: mix(morning.horizon, "#FF3CAC", level),
  ground: mix(morning.ground, "#4A1060", level),
  sun: morning.sun,
  sunColor: mix(morning.sunColor, "#FFF2A8", level),
  fog: mix(morning.fog, "#FF9BE0", level),
  glow: 0.5 + level,
})

/** A camera at `distance` from `target`, `angle` degrees round it, `height` up, rolled `roll` degrees. */
export const orbit = (
  target: Vec3,
  distance: number,
  angle: number,
  height: number,
  fov: number,
  roll = 0,
): Space.Camera => {
  const a = (angle * Math.PI) / 180
  const r = (roll * Math.PI) / 180
  return {
    position: [target[0] + Math.sin(a) * distance, target[1] + height, target[2] + Math.cos(a) * distance],
    target,
    up: [Math.sin(r) * Math.cos(a), Math.cos(r), -Math.sin(r) * Math.sin(a)],
    projection: perspective(fov),
  }
}

// ---------------------------------------------------------------------------------------------
// The texture takes effect.

/** How a cube comes in: a third past its size, and back, ringing. */
const pop = Easing.spring({ overshoot: 0.32 })

/**
 * Cubes like the one she ate, one more on every beat since it came in, round her in the grass,
 * `seconds` into the shot. Each pops in over the 2.2 beats from its own, and they rise at the end.
 */
const cubes = (seconds: number, beat: Option.Option<Beat>, kick: number): Array<Entry> => {
  if (Option.isNone(beat)) return []
  const { index: beats, phase } = beat.value
  return Array.from({ length: Math.min(28, beats + 1) }, (_, index) => {
    const angle = index * 2.399
    const distance = 1.6 + 0.35 * index
    const size = Animation.progress(beats - index + phase, { from: 0, to: 2.2 }, { easing: pop })
    const rise = Math.max(0, seconds - 11) * 0.6 * (1 + index * 0.1)
    return {
      // A plain object, typed by a Schema: the rule takes it for a class instance.
      // oxlint-disable-next-line typescript/no-misused-spread
      ...missing(seconds + index * 0.55, [Math.cos(angle) * distance, 0.2 + rise, Math.sin(angle) * distance]),
      scale: Math.max(0.001, size * (1 + 0.6 * kick)),
    }
  })
}

/** The texture takes effect: everything goes wrong by degrees, and from `beat` on, on the beat. */
export const Efecto = Video.view({
  name: "Efecto",
  props: Schema.Struct({ beat: Moment.Moment }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const props = h.props
    const now = h.reads.time
    const { cut } = h.reads
    const time = filmTime(now)
    const on = Video.within(now, { start: props.beat })
    const beat = on ? beatAt(cut, now) : Option.none()
    // Out of black, and from there it all goes wrong, by thirteen seconds in as wrong as it gets.
    const open = Animation.progress(now, { length: "0.85 seconds" }, { easing: Easing.easeOut })
    const level = Animation.progress(now, { start: "0.85 seconds", end: "13 seconds" }, { easing: Easing.easeIn })
    const kick = on ? pulse(cut, now) : 0
    // From eleven seconds in, everything spins away.
    const spin = now.age > 11 ? ((now.age - 11) / 3) ** 2 : 0
    const angle =
      8 +
      200 * Animation.progress(now, { start: "2 seconds", end: "13 seconds" }, { easing: Easing.easeInOut }) +
      400 * spin
    const away = Animation.progress(now, { start: "1.7 seconds", end: "10 seconds" }, { easing: Easing.easeInOut })
    const distance = 1.5 + 3.4 * away - 1.2 * spin
    const target: Vec3 = [0, 1.12 - 0.3 * away, 0.45 * (1 - away)]
    const camera = orbit(
      target,
      distance,
      angle,
      0.05 + 1.2 * level,
      34 - 6 * kick,
      18 * Math.sin(now.age * 0.75) * level,
    )
    const ground = mix("#FFFFFF", "#FF7AE6", level * 0.85)
    const things = landscape(
      [
        cow({
          position: [0, 0, 0],
          heading: heading([0, 0, 0], [0, 0, 3]),
          graze: 0,
          scale: 1 + 0.05 * kick,
          texture: "skin",
        }),
        ...cubes(now.age, beat, pulse(cut, now, 0.15)),
      ],
      // The windmill goes faster as everything does: up to sixty degrees a second more.
      { ground, spin: spinAt(time) + 60 * level * level * now.age },
    )
    const world = air(acidSky(level), camera, things, { bloom: { strength: 0.4 + level, threshold: 0.79, radius: 30 } })
    const eyes =
      now.age < 1.3
        ? "pinned"
        : now.age < 4
          ? "wide"
          : Option.exists(beat, ({ index }) => index % 4 === 3)
            ? "spiral"
            : "wide"
    return h.group(
      h.group
        .geometry(full)
        .style({ color: { saturate: 1 + 0.8 * level, contrast: 1 + 0.35 * level } })
        .children(
          TripView(
            h,
            {
              t: time,
              warp: 0.012 * level + 0.008 * kick,
              waves: 2.4,
              split: 0.004 * level + 0.01 * kick,
              acid: 0.45 * level * level,
              bands: 1.4 + 2 * spin,
              invert: now.age > 12 && Option.exists(beat, ({ index }) => index % 2 === 1) ? 0.85 * kick : 0,
              hue: time / 1.5,
              swirl: 0.25 * level * Math.sin(now.age * 1.4) + 1.4 * spin,
              zoom: 1 + 0.06 * kick + 0.6 * spin,
            },
            [
              PampaView(h, world, {
                skin: Skin(h, {
                  seconds: now.age,
                  missing: clamp01(level * 1.8),
                  // Her hide takes five seconds to turn, from the first beat.
                  rainbow: 0.8 * Animation.progress(now, { start: props.beat, length: "5 seconds" }),
                  hue: time * 90,
                  crawl: level,
                  eyes,
                }),
              }),
            ],
          ),
        ),
      Vignette(h, 0.5),
      h.rect.geometry(full).style({ fill: "#000000", opacity: 1 - open }),
      h.rect
        .geometry(full)
        .style({
          fill: "#FFFFFF",
          opacity: 0.25 * kick + Animation.progress(now, { last: "0.7 seconds" }, { easing: Easing.easeIn }),
        }),
    )
  },
})

// ---------------------------------------------------------------------------------------------
// One bit.

type Palette = { readonly name: string; readonly colors: readonly [string, string, ...Array<string>] }
const palettes: readonly [Palette, ...Array<Palette>] = [
  { name: "GAME BOY", colors: ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"] },
  { name: "CGA", colors: ["#000000", "#55FFFF", "#FF55FF", "#FFFFFF"] },
  { name: "SPOT", colors: ["#1B0B2E", "#FFEEE6"] },
  { name: "MISSING", colors: ["#000000", "#FF00DC"] },
]
const steps = [1 / 4, 1 / 6, 1 / 9, 1 / 5] as const

/** One bit: a palette a bar, and Spot snapping round on the beat. */
export const Bit = Video.view({
  name: "Bit",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const now = h.reads.time
    const beat = beatNow(h.reads.cut, now)
    const bar = Math.floor(beat.index / 4) % palettes.length
    const palette = palettes[bar] ?? palettes[0]
    const kick = pulse(h.reads.cut, now, 0.25)
    // Over its last two seconds the picture breaks down to almost nothing.
    const last = Animation.progress(now, { last: "2 seconds" }, { easing: Easing.easeIn })
    const resolution = Math.max(1 / 60, (steps[beat.index % steps.length] ?? 1 / 8) * (1 - 0.9 * last))
    const snap = (beat.index + Easing.evaluate(Easing.backOut, Math.min(1, beat.phase * 2.5))) * 90
    const camera = orbit([0, 0.8, 0], 2.7, now.age * 66, 0.5, 40)
    const world = air(
      { ...acidSky(1), zenith: "#3B1A78", horizon: "#B8429A", ground: "#120818", fog: "#4A1C5A", glow: 0.2 },
      camera,
      [
        groundAt("#3A3050"),
        windmill({ ...mill, spin: now.age * 900 }),
        cow({
          position: [0, 0.25 * (1 - beat.phase) ** 2, 0],
          heading: snap,
          scale: [1 + 0.12 * kick, 1 - 0.14 * kick, 1 + 0.12 * kick],
          texture: "skin",
        }),
      ],
      {
        rays: { strength: 0 },
        lights: [
          {
            kind: "spot",
            position: [1.5, 4, 2.5],
            target: [0, 0.6, 0],
            color: "#FFFFFF",
            intensity: 3,
            range: 12,
            angle: 45,
            shadow: true,
          },
          {
            kind: "point",
            position: [camera.position[0] * 0.8, 1.6, camera.position[2] * 0.8],
            color: "#FFFFFF",
            intensity: 1.5,
            range: 8,
          },
        ],
      },
    )
    return h.group(
      h.layer
        .geometry(full)
        .style({
          resolution: resolution,
          sampling: "pixelated",
          filters: [Filters.Dither.with({ palette: palette.colors, pattern: "bayer4" })],
        })
        .children(
          h.group
            .geometry(full)
            .style({ color: { contrast: 1.35, brightness: 1.1 } })
            .children(PampaView(h, world, { skin: Skin(h, { seconds: now.age, missing: 1, eyes: "wide" }) })),
        ),
      h.group.overlap({ padding: { left: 82, top: 50 } }).children(
        h.group
          .overlap({ padding: { x: 14, y: 8 } })
          .style({ fill: palette.colors[0] })
          .children(
            h.label
              .style({ fontSize: 34, fill: palette.colors.at(-1) ?? cream, font: Mono, letterSpacing: 6 })
              .children(
                `PALETTE: ${palette.name} · ${palette.colors.length} COLORS · ${Math.round(1920 * resolution)}×${Math.round(1080 * resolution)}`,
              ),
          ),
      ),
    )
  },
})

// ---------------------------------------------------------------------------------------------
// The herd notices.

interface Ring {
  readonly radius: number
  readonly count: number
  readonly direction: 1 | -1
}
const rings: ReadonlyArray<Ring> = Array.from({ length: 11 }, (_, index) => {
  const radius = 2.7 * (index + 1)
  return { radius, count: Math.round((Math.PI * 2 * radius) / 2.35), direction: index % 2 === 0 ? 1 : -1 }
})

/** The herd in rings round her, turning a step on each beat, at `time` of the film, in seconds. */
const mandala = (beat: Beat, time: number, chrome = 1): Array<Entry> => {
  const step = beat.index + Easing.evaluate(Easing.easeInOut, Math.min(1, beat.phase * 1.6))
  // A ring lights up on each beat, from the middle out.
  const litRing = beat.index % rings.length
  const out: Array<Entry> = []
  rings.forEach(({ radius, count, direction }, ring) => {
    const turn = (direction * step * Math.PI * 2) / count
    const hop = (ring + beat.index) % 2 === 0 ? 0.35 * (1 - beat.phase) ** 2 : 0
    const color = `hsl(${ring * 33 + time * 75} 85% 62%)`
    for (let index = 0; index < count; index++) {
      const angle = (index / count) * Math.PI * 2 + turn
      const tangent =
        direction === 1 ? Math.atan2(Math.sin(angle), -Math.cos(angle)) : Math.atan2(-Math.sin(angle), Math.cos(angle))
      out.push(
        cow({
          position: [Math.cos(angle) * radius, hop, Math.sin(angle) * radius],
          heading: (tangent * 180) / Math.PI,
          color,
          material: {
            roughness: 0.2 + 0.3 * (1 - chrome),
            metalness: chrome * 0.6,
            emission: 0.55 + (ring === litRing ? 0.9 : 0),
          },
        }),
      )
    }
  })
  return out
}

const night: Partial<Space.World<Mesh>> = {
  sky: { kind: "gradient", zenith: "#06020F", horizon: "#3A0B5A", ground: "#0A0410", sun: { size: 1.2, glow: 0.3 } },
  light: { direction: [0.3, 1, 0.4], color: "#F5E9FF", ambient: 0.1, shadow: { softness: 0.04 } },
  bloom: { strength: 1.1, threshold: 0.69, radius: 36 },
}

type Lamp = NonNullable<Space.World["lights"]>[number]

const lamps = (time: number): Array<Lamp> =>
  Array.from({ length: 6 }, (_, index) => {
    const angle = (index / 6) * Math.PI * 2 + time * 0.75
    return {
      kind: "point" as const,
      position: [Math.cos(angle) * 14, 4, Math.sin(angle) * 14] as Vec3,
      color: `hsl(${index * 60 + time * 90} 100% 60%)`,
      intensity: 3,
      range: 26,
    }
  })

/** The herd notices: seen from above, in rings that turn on the beat. */
export const Manada = Video.view({
  name: "Manada",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const now = h.reads.time
    const time = filmTime(now)
    const beat = beatNow(h.reads.cut, now)
    const kick = pulse(h.reads.cut, now)
    const rise = Animation.progress(now, { length: "8.5 seconds" }, { easing: Easing.easeInOut })
    const heightUp = 6 + 24 * rise ** 1.4
    const turn = (now.age * 21 + 90 * rise) * (Math.PI / 180)
    const camera: Space.Camera = {
      position: [0.001, heightUp, 0.001],
      target: [0, 0, 0],
      up: [Math.sin(turn), 0, Math.cos(turn)],
      projection: perspective(50 - 6 * kick),
    }
    const world: Space.World<Mesh> = {
      ...night,
      camera,
      lights: lamps(time),
      things: [
        {
          mesh: "checkerfloor",
          rotation: [-90, 0, 0],
          color: "#6A3A6A",
          texture: "checker",
          material: { roughness: 0.25, metalness: 0.3, emission: 0.04 + 0.12 * kick },
          shadow: false,
        },
        cow({
          position: [0, 0.3 * (1 - beat.phase) ** 2, 0],
          heading: time * 180,
          texture: "skin",
          scale: 1.3,
          material: { emission: 0.15 },
        }),
        ...mandala(beat, time),
      ],
    }
    const kaleido = now.age < 5.6 ? 0 : now.age < 8.8 ? 6 : 10
    return h.group(
      TripView(
        h,
        {
          t: time,
          kaleido,
          spin: time * 0.6,
          swirl: kaleido === 0 ? 0.1 * Math.sin(now.age * 2) : 0.3 * Math.sin(now.age * 1.2),
          split: 0.003 + 0.008 * kick,
          acid: now.age < 8.8 ? 0.15 : 0.45,
          bands: 2,
          hue: time,
          zoom: 1 + 0.08 * kick,
        },
        [
          PampaView(h, world, {
            skin: Skin(h, { seconds: now.age, missing: 1, rainbow: 0.7, hue: time * 120, eyes: "spiral" }),
          }),
        ],
      ),
      Vignette(h, 0.6),
    )
  },
})

// ---------------------------------------------------------------------------------------------
// MUUU.

const spiralPath = (turns: number, reach: number, arm: number) => {
  const points: Array<string> = []
  const steps = 160
  for (let step = 0; step <= steps; step++) {
    const share = step / steps
    const angle = share * turns * Math.PI * 2 + arm
    const r = 40 + share * reach
    points.push(`${step === 0 ? "M" : "L"} ${(Math.cos(angle) * r).toFixed(1)} ${(Math.sin(angle) * r).toFixed(1)}`)
  }
  return points.join(" ")
}

const Sunburst = (h: Video.H, time: number, colors: readonly [string, string]) => {
  const rays = 24
  const turn = time * 27
  return h.group
    .geometry(full)
    .style({ fill: colors[0], clip: "box" })
    .children(
      h.group
        .geometry({ at: { x: "50%", y: "50%" } })
        .style({ transform: { origin: { x: 0, y: 0 }, rotation: turn } })
        .children(
          ...Array.from({ length: rays / 2 }, (_, index) => {
            const a = (index * 2 * Math.PI * 2) / rays
            const b = a + (Math.PI * 2) / rays
            return h.path
              .source(
                `M 0 0 L ${Math.cos(a) * 1800} ${Math.sin(a) * 1800} L ${Math.cos(b) * 1800} ${Math.sin(b) * 1800} Z`,
              )
              .style({ fill: colors[1] })
          }),
        ),
      h.ellipse.geometry({ align: "center", width: 2600, height: 2600 }).style({
        fill: Scene.Gradient.Radial({
          center: { x: "50%", y: "50%" },
          radius: 1100,
          stops: [
            { offset: 0, color: ink, opacity: 0.6 },
            { offset: 0.35, color: ink, opacity: 0 },
            { offset: 1, color: ink, opacity: 0.5 },
          ],
        }),
      }),
    )
}

/** MUUU: the moo, on a sunburst that turns with the film. */
export const Muuu = Video.view({
  name: "Muuu",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const now = h.reads.time
    const time = filmTime(now)
    const beat = beatNow(h.reads.cut, now)
    const eighth = 1 - ((beat.phase * 2) % 1)
    const kick = pulse(h.reads.cut, now)
    const moo =
      Animation.progress(now, { length: "0.4 seconds" }, { easing: Easing.easeOut }) *
      (0.5 + 0.5 * Math.sin(now.age * 9.4))
    // The camera closes in through the whole shot.
    const camera = orbit(
      [0, 0.95, 0.3],
      3.6 - 0.5 * Animation.progress(now, {}, { easing: Easing.easeOut }),
      15 * Math.sin(now.age),
      0.1,
      34,
      10 * Math.sin(now.age * 1.75),
    )
    const world: Space.World<Mesh> = {
      camera,
      light: { direction: [-0.4, 0.8, 1], color: "#FFFFFF", ambient: 0.26 },
      outline: { color: "#140A1E", width: 3 },
      things: [
        cow({
          position: [0, 0, 0],
          heading: heading([0, 0, 0], [0, 0, 3]),
          scale: [1 - 0.06 * moo, 1 + 0.1 * moo + 0.04 * kick, 1],
          texture: "skin",
          material: { toon: 3 },
        }),
      ],
    }
    const colors: readonly [string, string] = beat.index % 8 < 4 ? [magenta, "#1A0024"] : ["#FFE14D", "#FF3C7E"]
    const word = "MUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUU"
    return h.group(
      TripView(
        h,
        { t: time, swirl: 0.5 * Math.sin(now.age / 0.6), warp: 0.006 + 0.01 * eighth, waves: 3, split: 0.006 * kick },
        [
          Sunburst(h, time, colors),
          h.group
            .geometry({ at: { x: "50%", y: "50%" } })
            .style({ transform: { origin: { x: 0, y: 0 }, rotation: -time * 66 } })
            .children(
              ...Array.from({ length: 4 }, (_, arm) =>
                h.label
                  .geometry({
                    at: { x: 0, y: 0 },
                    path: { d: spiralPath(1.5, 1250, (arm * Math.PI) / 2), offset: ((now.age * 0.09) % 0.2) - 0.1 },
                  })
                  .style({
                    fontSize: 104 + 16 * kick,
                    fill: arm % 2 === 0 ? cream : "#FFE14D",
                    font: Shrikhand,
                    stroke: { color: ink, width: 9, join: "round" },
                  })
                  .children(word),
              ),
            ),
          PampaView(h, world, {
            skin: Skin(h, { seconds: now.age, missing: 1, rainbow: 0.85, hue: time * 180, eyes: "spiral" }),
          }),
        ],
      ),
      Vignette(h, 0.5),
    )
  },
})
