import { Cut, Moment, Scene, type Space, Video } from "corte"
import { Duration, Option } from "effect"
import { type Mesh, Pampa } from "./world.ts"
import { Viaje, type Trip } from "./shaders.ts"
import { height, width } from "./timeline.ts"
import { Bungee, Inter } from "./fonts.ts"

// What every shot shares: how it reads the time and the beat, colors, the frame's box, the pampa
// drawn with its painted textures, and the trip laid over anything.

/** The film's time now, in seconds: what goes on through every cut, as a hue turning or the trip's waves. */
export const filmTime = (now: Video.Now): number => Moment.toSeconds(now.at)

/** The moment `seconds` into a shot of the cut, to draw it there with `Video.at`. */
export const into = (shot: Cut.Placement, fps: Moment.FrameRate, seconds: number): Video.Now =>
  Video.makeNow({
    frame: seconds * fps,
    durationInFrames: Moment.toFrame(shot.end, fps) - Moment.toFrame(shot.start, fps),
    fps,
    at: Moment.add(shot.start, Duration.seconds(seconds)),
  })

/** Where the music is on its beat: beats since its tempo last changed, how far into this one, and how many frames one lasts. */
export interface Beat {
  readonly index: number
  readonly phase: number
  readonly frames: number
}

/**
 * The beat now, counted from where the tempo last changed: each stretch of the trip counts its own,
 * as its patterns do.
 */
export const beatAt = (cut: Cut.Shape, now: Video.Now): Option.Option<Beat> => {
  const change = [...cut.tempo]
    .filter(({ at }) => Moment.isLessThanOrEqualTo(at, now.at))
    .sort((a, b) => Moment.Order(a.at, b.at))
    .at(-1)
  if (change === undefined) return Option.none()
  const from = Option.match(Cut.beat(cut, change.at), { onNone: () => 0, onSome: ({ index }) => index })
  return Option.map(Cut.beat(cut, now.at), ({ index, phase, bpm }) => ({
    index: index - from,
    phase,
    frames: (60 * now.fps) / bpm,
  }))
}

/** Where nothing keeps a beat: the first, standing still. */
export const noBeat: Beat = { index: 0, phase: 0, frames: 1 }

/** The beat now, or `noBeat` in a film without a tempo. */
export const beatNow = (cut: Cut.Shape, now: Video.Now): Beat => Option.getOrElse(beatAt(cut, now), () => noBeat)

/** A flash that peaks on every beat and dies out over `frames`: a light, a scale, a shake. */
export const pulse = (cut: Cut.Shape, now: Video.Now, frames = 6): number =>
  Option.match(beatAt(cut, now), {
    onNone: () => 0,
    onSome: ({ phase, frames: length }) => Math.max(0, 1 - (phase * length) / frames),
  })

export const frameBox = { x: 0, y: 0, width, height }
/** The frame's size, as a node's geometry: what fills the frame from its top-left corner. */
export const frameSize = { width, height }

const hex = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0")

/** Between two `#rrggbb` colors, `t` of the way. */
export const mix = (a: string, b: string, t: number): string => {
  const channel = (color: string, index: number) => Number.parseInt(color.slice(1 + index * 2, 3 + index * 2), 16)
  const s = Math.max(0, Math.min(1, t))
  return `#${[0, 1, 2].map((index) => hex(channel(a, index) * (1 - s) + channel(b, index) * s)).join("")}`
}

export const ink = "#0B0A10"
export const cream = "#FFF4E8"
export const magenta = "#FF00DC"

/** The vane on the windmill's tail, painted with the maker's name. */
export const Vane = (h: Video.H, name = "vane") =>
  h.texture
    .name(name)
    .geometry({ width: 512, height: 256 })
    .children(
      h.rect.geometry({ at: { x: 0, y: 0 }, width: 512, height: 256 }).style({ fill: "#C8C0AE" }),
      h.rect
        .geometry({ at: { x: 10, y: 10 }, width: 492, height: 236 })
        .style({ fill: "#C8C0AE", stroke: { color: "#8E2A1F", width: 6 } }),
      h.label
        .geometry({ at: { x: 256, y: 160 }, anchor: { x: "center", y: "baseline" } })
        .style({ fontSize: 88, fill: "#9B2B20", font: Bungee, textAlign: "center" })
        .children("TURBINA"),
      h.label
        .geometry({ at: { x: 256, y: 214 }, anchor: { x: "center", y: "baseline" } })
        .style({ fontSize: 24, fill: "#5C4A3A", font: Inter, letterSpacing: 6, textAlign: "center" })
        .children("AYACUCHO · 1931"),
    )

/** A world of the pampa in `box`, with the textures its frame paints: Spot's skin, the vane, and any screens. */
export const PampaView = (
  h: Video.H,
  world: Space.World<Mesh> | Space.Exposures<Mesh>,
  textures: ReadonlyArray<Video.Content>,
  box = frameBox,
) =>
  h.pixels
    .source(Pampa.with(world))
    .geometry({ at: { x: box.x, y: box.y }, width: box.width, height: box.height })
    .children(Vane(h), ...textures)

/** `content` seen through the trip: drawn first to a texture, then bent by `Viaje`. */
export const TripView = (h: Video.H, params: Trip, content: ReadonlyArray<Video.Content>, resolution = 1) =>
  h.pixels
    .source(Viaje.with(params))
    .geometry(frameSize)
    .style({ resolution })
    .children(
      h.texture
        .name("in")
        .geometry({ width: Math.round(width * resolution), height: Math.round(height * resolution) })
        .children(
          resolution === 1
            ? h.group(...content)
            : h.group.style({ transform: { origin: { x: 0, y: 0 }, scale: resolution } }).children(...content),
        ),
    )

/** A soft dark edge round the frame. */
export const Vignette = (h: Video.H, strength = 0.45) =>
  h.rect.geometry({ at: { x: 0, y: 0 }, width, height }).style({
    fill: Scene.Gradient.Radial({
      center: { x: width / 2, y: height / 2 },
      radius: width * 0.62,
      radiusY: height * 0.75,
      stops: [
        { offset: 0.55, color: ink, opacity: 0 },
        { offset: 1, color: ink, opacity: strength },
      ],
    }),
  })
