import { Filters, Easing, Animation, Cut, Moment, Space, Video } from "corte-video"
import { landscape } from "./act1.ts"
import { type Beat, beatNow, filmTime, frameBox, full, ink, PampaView, pulse, TripView, Vignette } from "./look.ts"
import { Skin } from "./skin.ts"
import { acidSky } from "./trip.ts"
import { air, cow, models, type Entry, heading, type Vec3 } from "./world.ts"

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
/** A dolly into the screen takes two bars. */
const cycle = 8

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
const set = (seconds: number, beat: Beat): Array<Entry> => {
  const look =
    Math.floor(beat.index / 8) % 2 === 0
      ? heading([1.25, 0, 0.25], [0, 0.7, 5])
      : heading([1.25, 0, 0.25], [0, 0.7, 0.4])
  return landscape(
    [
      Space.tags.mesh(models.television).position([0, 0, 0]).material({ roughness: 0.6 }),
      Space.tags
        .mesh(models.card)
        .position([0, screen.center[1], screen.center[2] - 0.002])
        .scale([screen.width + 0.04, screen.height + 0.04, 1])
        .material({ color: "#0C0E12" }),
      cow({ position: [1.25, 0.08 * (1 - beat.phase) ** 2, 0.25], heading: look, texture: "skin" }),
    ],
    { ground: "#E58AD6", spin: seconds * 270 },
  )
}

/** The world `seconds` into the shot, seen from `distance`, drawn in `box`, with what its screen shows drawn over it, `depth` deep. Recursive, so its return type is written out. */
const TeleScreen = (
  h: Video.H,
  seconds: number,
  time: number,
  beat: Beat,
  distance: number,
  box: Box,
  depth: number,
): Video.Content => {
  const world = air(acidSky(0.85), cameraAt(distance), set(seconds, beat), {
    bloom: { strength: 0.6, threshold: 0.79, radius: 20 },
  })
  const share = near / distance
  const glass = inner(box, share)
  const level = Math.floor(time * 10) + depth
  return h.group(
    PampaView(
      h,
      world,
      {
        skin: Skin(h, {
          seconds,
          missing: 1,
          rainbow: 0.6,
          hue: time * 120 + depth * 90,
          eyes: depth % 2 === 0 ? "spiral" : "wide",
        }),
      },
      box,
    ).key(`screen-${depth}`),
    depth <= 0 || glass.height < 2
      ? h.group()
      : h.group.style({ clip: { ...glass, radius: glass.height * 0.04 } }).children(
          TeleScreen(h, seconds, time, beat, far, glass, depth - 1),
          // Scanlines, fading out as the screen becomes the frame, so the loop closes on the same picture.
          h.group
            .style({ opacity: 0.22 * (1 - share ** 2) * (level % 2 === 0 ? 1 : 0.8) })
            .children(
              ...Array.from({ length: Math.min(270, Math.ceil(glass.height / 4)) }, (_, line) =>
                h.rect
                  .geometry({
                    at: { x: glass.x, y: glass.y + line * (glass.height / Math.min(270, Math.ceil(glass.height / 4))) },
                    width: glass.width,
                    height: Math.max(0.5, glass.height / 540),
                  })
                  .style({ fill: ink }),
              ),
            ),
        ),
  )
}

/** Spot on television, the camera going through a screen every other bar, as the static is heard. */
export const Tele = Video.view({
  name: "Tele",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const now = h.reads.time
    const time = filmTime(now)
    const beat = beatNow(h.reads.cut, now)
    const kick = pulse(h.reads.cut, now, 0.15)
    // Half a dolly in when the shot starts, so each ends on a bar.
    const through = (beat.index + beat.phase + cycle / 2) % cycle
    const distance = far * (near / far) ** (through / cycle)
    // Snow for the first tenth of a second through the screen.
    const snow = Math.max(0, 1 - (through * beat.seconds) / 0.1)
    return h.group(
      TripView(
        h,
        {
          t: time,
          swirl: 0.12 * Math.sin(time * 1.5),
          split: 0.003 + 0.007 * kick,
          acid: 0.15,
          bands: 1,
          hue: time * 0.6,
          zoom: 1 + 0.03 * kick,
        },
        [TeleScreen(h, now.age, time, beat, distance, frameBox, 3)],
      ),
      snow <= 0
        ? h.group()
        : h.layer
            .geometry(full)
            .style({
              opacity: 0.85 * snow,
              filters: [Filters.Grain.with({ amount: 1, seed: Moment.toFrame(now.at, now.fps) })],
            })
            .children(h.rect.style({ fill: "#808080" }).geometry(full)),
      Vignette(h, 0.45),
      h.rect
        .style({
          fill: "#FFFFFF",
          opacity: 0.12 * kick * Animation.progress(now, { length: "0.3 seconds" }, { easing: Easing.easeOut }),
        })
        .geometry(full),
    )
  },
})
