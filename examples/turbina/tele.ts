import { Animation } from "corte"
import type { Space, Video } from "corte"
import { landscape } from "./act1.ts"
import { frameBox, ink, PampaView, TripView, Vignette } from "./look.ts"
import { beatAt, pulse, shots } from "./score.ts"
import { Skin } from "./skin.ts"
import { acidSky } from "./trip.ts"
import { air, cow, heading } from "./world.ts"
import type { Entry, Vec3 } from "./world.ts"

// Spot finds herself on television, watching herself on television. The camera dollies into the
// screen until the screen is the frame, and the frame is where it started: a loop with no seam.
// The camera looks straight at the screen, so the screen is a rectangle in the frame, and what it
// shows is laid over it in 2D, exactly: the world from where the dolly starts.

const screen = { center: [0, 0.74, 0.376] as Vec3, width: 0.8, height: 0.45 }
const fov = 40
/** How much smaller the screen is than the frame, seen from where the dolly starts. */
const ratio = 7
const near = screen.height / 2 / Math.tan((fov / 2) * (Math.PI / 180))
const far = near * ratio
/** A dolly into the screen takes two bars at 150. */
const cycle = 96

const cameraAt = (distance: number): Space.Camera => ({
  position: [screen.center[0], screen.center[1], screen.center[2] + distance],
  target: screen.center,
  projection: { kind: "perspective", fov },
})

type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

const inner = (box: Box, share: number): Box => ({
  x: box.x + (box.width * (1 - share)) / 2,
  y: box.y + (box.height * (1 - share)) / 2,
  width: box.width * share,
  height: box.height * share,
})

/** The set: the television, Spot beside it, and the pampa gone strange. */
const set = (frame: number, global: number): Array<Entry> => {
  const beat = beatAt(global)
  const look =
    Math.floor(beat.index / 8) % 2 === 0
      ? heading([1.25, 0, 0.25], [0, 0.7, 5])
      : heading([1.25, 0, 0.25], [0, 0.7, 0.4])
  return landscape(
    frame + 2370,
    [
      { mesh: "television", position: [0, 0, 0], color: "#FFFFFF", material: { roughness: 0.6 } },
      {
        mesh: "card",
        position: [0, screen.center[1], screen.center[2] - 0.002],
        scale: [screen.width + 0.04, screen.height + 0.04, 1],
        color: "#0C0E12",
      },
      cow({ position: [1.25, 0.08 * (1 - beat.phase) ** 2, 0.25], heading: look, texture: "skin" }),
    ],
    { ground: "#E58AD6", spin: frame * 9 },
  )
}

/** The world seen from `distance`, drawn in `box`, with what its screen shows drawn over it, `depth` deep. Recursive, so its return type is written out. */
const TeleScreen = (
  h: Video.H,
  frame: number,
  global: number,
  distance: number,
  box: Box,
  depth: number,
): Video.Content => {
  const world = air(acidSky(0.85), cameraAt(distance), set(frame, global), {
    bloom: { strength: 0.6, threshold: 0.9, radius: 20 },
  })
  const share = near / distance
  const glass = inner(box, share)
  const level = Math.floor(global / 3) + depth
  return h.group(
    PampaView(
      h,
      world,
      [
        Skin(h, {
          frame,
          missing: 1,
          rainbow: 0.6,
          hue: global * 4 + depth * 90,
          eyes: depth % 2 === 0 ? "spiral" : "wide",
        }),
      ],
      box,
    ),
    depth <= 0 || glass.height < 2
      ? h.group()
      : h.group.clip({ ...glass, radius: glass.height * 0.04 }).children(
          TeleScreen(h, frame, global, far, glass, depth - 1),
          // Scanlines, fading out as the screen becomes the frame, so the loop closes on the same picture.
          h.group
            .opacity(0.22 * (1 - share ** 2) * (level % 2 === 0 ? 1 : 0.8))
            .children(
              ...Array.from({ length: Math.min(270, Math.ceil(glass.height / 4)) }, (_, line) =>
                h.rect
                  .geometry({
                    x: glass.x,
                    y: glass.y + line * (glass.height / Math.min(270, Math.ceil(glass.height / 4))),
                    width: glass.width,
                    height: Math.max(0.5, glass.height / 540),
                  })
                  .style({ fill: ink }),
              ),
            ),
        ),
  )
}

export const Tele = (h: Video.H, frame: number) => {
  const global = shots.tele.from + frame
  const kick = pulse(global, 5)
  // Half a dolly in when the shot starts, so each ends on a bar.
  const p = ((frame + cycle / 2) % cycle) / cycle
  const distance = far * (near / far) ** p
  const through = (frame + cycle / 2) % cycle
  const snow = through < 3 ? 1 - through / 3 : 0
  return h.group(
    TripView(
      h,
      {
        t: global / 30,
        swirl: 0.12 * Math.sin(global / 20),
        split: 0.003 + 0.007 * kick,
        acid: 0.15,
        bands: 1,
        hue: global / 50,
        zoom: 1 + 0.03 * kick,
      },
      [TeleScreen(h, frame, global, distance, frameBox, 3)],
    ),
    snow <= 0
      ? h.group()
      : h.layer
          .opacity(0.85 * snow)
          .filters({ kind: "grain", amount: 1, seed: global })
          .children(h.rect.geometry(frameBox).style({ fill: "#808080" })),
    Vignette(h, 0.45),
    h.rect.geometry(frameBox).style({ fill: "#FFFFFF", opacity: 0.12 * kick * Animation.progress(frame, 0, 10) }),
  )
}
