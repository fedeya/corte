import { expect, it } from "@effect/vitest"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Effect, Option, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Assets, Composition } from "corte-video"
import * as Layout from "../packages/core/src/render/layout.ts"
import * as Svg from "../packages/core/src/render/svg.ts"
import { assets, type Name, scenes } from "./offscreen.ts"
import { services } from "./support.ts"

// resvg panics, and takes the whole process down, on a group it draws on pixels of its own whose
// box lands wholly outside a region twice the frame's size around the pixels it joins. These frames
// did; each is drawn in a process of its own, where an abort can't stop the tests.

const script = fileURLToPath(new URL("./offscreen.ts", import.meta.url))

const Outcome = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ drawn: Schema.Uint8ArrayFromBase64 }),
    Schema.Struct({ failed: Schema.String, message: Schema.String }),
  ]),
)
const decodeOutcome = Schema.decodeUnknownOption(Outcome)

/** A scene drawn in a process of its own: its pixels, the error it failed with, or nothing if the process died. */
const drawApart = Effect.fnUntraced(function* (name: Name, backend: "resvg" | "skia-cpu" = "resvg") {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const output = yield* spawner.string(ChildProcess.make(process.execPath, [script, name, backend]))
  return decodeOutcome(output.trim().split("\n").at(-1) ?? "")
})

const pixelsOf = (outcome: Option.Option<typeof Outcome.Type>) =>
  Option.isSome(outcome) && "drawn" in outcome.value ? outcome.value.drawn : undefined

/** The SVG resvg gets for a scene, layers drawn as plain groups. */
const svgOf = Effect.fnUntraced(function* (name: Name) {
  const loaded = yield* Assets.load(assets, { fps: 30, width: 120 })
  const hrefs = { image: () => "data:image/png;base64,", video: () => undefined }
  const scene = yield* Layout.laidOut(scenes[name], loaded.fonts, Layout.sizesOf(loaded))
  return yield* Svg.render({ scene, fonts: loaded.fonts, hrefs, backend: "resvg" })
})

it.effect("leaves out what can't show: a label beside the frame, a splash faded out, a piece clipped far away", () =>
  Effect.gen(function* () {
    // Of three labels, two lie more than twice the frame's width away; only the one in view is written.
    expect((yield* svgOf("label")).match(/<text/g)).toHaveLength(1)
    // The splash at opacity 0 is gone; the disc beside it stays.
    expect((yield* svgOf("splash")).match(/<ellipse/g)).toHaveLength(1)
    // Of four quarters of the picture, only the one in view is written, with its clip.
    const pieces = yield* svgOf("pieces")
    expect(pieces.match(/<image/g)).toHaveLength(1)
    expect(pieces.match(/<clipPath/g)).toHaveLength(1)
  }).pipe(Effect.provide(services)),
)

it.effect("bounds a group reaching far before the frame, so the fading groups inside it stay in resvg's reach", () =>
  Effect.gen(function* () {
    // The backdrop starts three frames before this one; its title, inside it, is drawn on pixels
    // that start at the frame, through a filter that does nothing.
    expect(yield* svgOf("pan")).toContain(
      'filterUnits="userSpaceOnUse" x="0" y="0" width="120" height="80" color-interpolation-filters="sRGB"><feOffset/>',
    )
    // Cut where it leaves the frame, the backdrop needs no bound.
    expect(yield* svgOf("panCut")).not.toContain("<feOffset/>")
    // A blur's region is the frame and what it spreads into the frame from beside it.
    expect(yield* svgOf("blurred")).toContain(
      '<filter id="f0" filterUnits="userSpaceOnUse" x="-6" y="-6" width="132" height="92"',
    )
  }).pipe(Effect.provide(services)),
)

it.effect("refuses, as a typed error naming the node, a frame resvg can't reach", () =>
  Effect.gen(function* () {
    // The shadow brings in a disc from more than twice the frame's width away, too far for resvg's pixels.
    // A disc with neither a fill nor a stroke paints nothing, and casts nothing to reach for.
    expect(yield* svgOf("castUnpainted")).not.toContain("<ellipse")
    const error = yield* Effect.flip(svgOf("cast"))
    expect(error).toBeInstanceOf(Svg.OutOfReachError)
    expect(error._tag === "OutOfReachError" ? error.inFrame(Composition.FrameIndex.make(12)).message : "").toContain(
      "Frame 12 can't be drawn with resvg: the Ellipse at r.1.1 (corte inspect --json prints the frame's tree) is drawn on pixels from",
    )
  }).pipe(Effect.provide(services)),
)

it.effect(
  "draws every frame that used to abort resvg, in a process that lives to tell",
  () =>
    Effect.gen(function* () {
      for (const name of ["label", "splash", "pieces", "pan", "blurred"] as const) {
        const outcome = yield* drawApart(name)
        expect({ name, drawn: pixelsOf(outcome)?.length }).toEqual({ name, drawn: 120 * 80 * 4 })
      }
      // The bound changes nothing the frame shows: the pan draws as it does with its backdrop cut.
      const [pan, cut] = [pixelsOf(yield* drawApart("pan")), pixelsOf(yield* drawApart("panCut"))]
      expect(pan).toBeDefined()
      expect(pan).toEqual(cut)
      // The one it can't reach fails as an error, and the process ends on its own.
      const cast = yield* drawApart("cast")
      expect(Option.isSome(cast) && "failed" in cast.value ? cast.value.failed : undefined).toBe("OutOfReachError")
      // In a layer, it's named where it is in the frame, not in the layer's own.
      const layered = yield* drawApart("castInLayer")
      expect(Option.isSome(layered) && "failed" in layered.value ? layered.value.message : "").toContain(
        "the Ellipse at r.1.0.1 (corte inspect",
      )
    }).pipe(Effect.provide(services)),
  60_000,
)

it.effect(
  "draws an SVG image's own groups within resvg's reach, or names the image",
  () =>
    Effect.gen(function* () {
      // Its fading disc lies far from the corner of the group it's in: an error, not an abort.
      const far = yield* drawApart("far")
      expect(Option.isSome(far) && "failed" in far.value ? far.value.message : "").toContain(
        "the Image at r.1, or a group in the SVG it draws,",
      )
      // A backdrop reaching before the picture is drawn whole where it shows, not cut short.
      const wide = pixelsOf(yield* drawApart("wide"))
      expect(wide).toBeDefined()
      const at = (x: number) =>
        wide === undefined ? [] : [...wide.subarray((40 * 120 + x) * 4, (40 * 120 + x) * 4 + 3)]
      expect([at(5), at(60), at(115)]).toEqual([
        [0x22, 0x44, 0x66],
        [0x22, 0x44, 0x66],
        [0x22, 0x44, 0x66],
      ])
    }).pipe(Effect.provide(services)),
  60_000,
)

// The addon is built only on macOS ARM64 (bun run build:skia); elsewhere this check is skipped.
const skiaBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

it.effect.skipIf(!skiaBuild)(
  "draws the same frames on Skia, which has no such limit",
  () =>
    Effect.gen(function* () {
      for (const name of ["label", "splash", "pieces", "pan", "blurred", "cast"] as const) {
        const outcome = yield* drawApart(name, "skia-cpu")
        expect({ name, drawn: pixelsOf(outcome)?.length }).toEqual({ name, drawn: 120 * 80 * 4 })
      }
    }).pipe(Effect.provide(services)),
  60_000,
)
