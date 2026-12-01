import type { Space, Video } from "corte"
import { Pampa } from "./world.ts"
import { Viaje } from "./shaders.ts"
import type { Trip } from "./shaders.ts"
import { height, width } from "./score.ts"

// What every shot shares: colors, the frame's box, the pampa drawn with its painted textures,
// and the trip laid over anything.

export const frameBox = { x: 0, y: 0, width, height }

const hex = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0")

const channel = (color: string, index: number) => Number.parseInt(color.slice(1 + index * 2, 3 + index * 2), 16)

/** Between two `#rrggbb` colors, `t` of the way. */
export const mix = (a: string, b: string, t: number): string => {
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
      h.rect.geometry({ x: 0, y: 0, width: 512, height: 256 }).style({ fill: "#C8C0AE" }),
      h.rect
        .geometry({ x: 10, y: 10, width: 492, height: 236 })
        .style({ fill: "#C8C0AE", stroke: { color: "#8E2A1F", width: 6 } }),
      h.label
        .geometry({ x: 256, y: 160 })
        .style({ fontSize: 88, fill: "#9B2B20", anchor: "middle", family: "Bungee" })
        .children("TURBINA"),
      h.label
        .geometry({ x: 256, y: 214 })
        .style({ fontSize: 24, fill: "#5C4A3A", anchor: "middle", family: "Inter", letterSpacing: 6 })
        .children("AYACUCHO · 1931"),
    )

/** A world of the pampa in `box`, with the textures its frame paints: Spot's skin, the vane, and any screens. */
export const PampaView = (
  h: Video.H,
  world: Space.World | Space.Exposures,
  textures: ReadonlyArray<Video.Content>,
  box = frameBox,
) =>
  h.pixels
    .source(Pampa.with(world))
    .geometry(box)
    .children(Vane(h), ...textures)

/** `content` seen through the trip: drawn first to a texture, then bent by `Viaje`. */
export const TripView = (h: Video.H, params: Trip, content: ReadonlyArray<Video.Content>, resolution = 1) =>
  h.pixels
    .source(Viaje.with(params))
    .geometry(frameBox)
    .style({ resolution })
    .children(
      h.texture
        .name("in")
        .geometry({ width: Math.round(width * resolution), height: Math.round(height * resolution) })
        .children(
          resolution === 1 ? h.group(...content) : h.group.transform({ scale: resolution }).children(...content),
        ),
    )

/** A soft dark edge round the frame. */
export const Vignette = (h: Video.H, strength = 0.45) =>
  h.rect.geometry({ x: 0, y: 0, width, height }).style({
    fill: {
      kind: "radial",
      center: { x: width / 2, y: height / 2 },
      radius: width * 0.62,
      radiusY: height * 0.75,
      stops: [
        { offset: 0.55, color: ink, opacity: 0 },
        { offset: 1, color: ink, opacity: strength },
      ],
    },
  })
