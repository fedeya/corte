import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { assets } from "../examples/hello-video/settings.ts"
import { stereoPcm16 } from "../examples/launch/wav.ts"
import { Captions, Scene, Sequence } from "corte"
import { resvg } from "./support.ts"
import { FrameIndex, prepare } from "corte/Composition"

const format = { width: 40, height: 20, fps: 10 }
const flac = new URL("../examples/launch/assets/final-final/brief.flac", import.meta.url)
const halfSecond = stereoPcm16(48_000, 24_000).bytes

it.effect("reads how long WAV and FLAC audio lasts from its header", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    expect(Captions.audioSeconds(halfSecond)).toBeCloseTo(0.5)
    expect(Captions.audioSeconds(yield* fs.readFile(yield* path.fromFileUrl(flac)))).toBeCloseTo(1.728, 3)
    expect(Captions.audioSeconds(new Uint8Array(64))).toBeUndefined()

    // A header cut off inside its fmt chunk says nothing about the length: a typed error, not a crash.
    const truncated = new Uint8Array(28)
    truncated.set(
      [..."RIFF"].map((c) => c.charCodeAt(0)),
      0,
    )
    truncated.set(
      [..."WAVEfmt "].map((c) => c.charCodeAt(0)),
      8,
    )
    expect(Captions.audioSeconds(truncated)).toBeUndefined()
    const error = yield* Effect.flip(
      Captions.cues({
        fps: 30,
        totalFrames: 30,
        clips: [{ source: { kind: "wav", bytes: truncated }, caption: "cut" }],
      }),
    )
    expect(error._tag).toBe("CaptionError")
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("times cues from their audio, lingers, and never overlaps the next one", () =>
  Effect.gen(function* () {
    const cues = yield* Captions.cues({
      fps: 10,
      totalFrames: 100,
      lingerFrames: 3,
      clips: [
        { source: { kind: "file", path: flac }, startFrame: FrameIndex.make(20), caption: "Second" },
        { source: { kind: "wav", bytes: halfSecond }, startFrame: FrameIndex.make(0), caption: "First" },
        { source: { kind: "wav", bytes: halfSecond }, startFrame: FrameIndex.make(6), caption: "Cut short" },
        { source: { kind: "wav", bytes: halfSecond }, startFrame: FrameIndex.make(50) },
      ],
    })
    expect(cues).toEqual([
      { text: "First", startFrame: 0, endFrame: 6 },
      { text: "Cut short", startFrame: 6, endFrame: 14 },
      { text: "Second", startFrame: 20, endFrame: 41 },
    ])
    expect(Captions.at(cues, 8)).toEqual({ text: "Cut short", age: 2, remaining: 6 })
    expect(Captions.at(cues, 15)).toBeUndefined()
    expect(Captions.toSrt(cues.slice(0, 1), 10)).toBe("1\n00:00:00,000 --> 00:00:00,600\nFirst\n")
    expect(Captions.toVtt(cues.slice(2), 10)).toBe("WEBVTT\n\n00:00:02.000 --> 00:00:04.100\nSecond\n")

    const unknown = yield* Effect.flip(
      Captions.cues({
        fps: 10,
        totalFrames: 10,
        clips: [{ source: { kind: "wav", bytes: new Uint8Array(64) }, caption: "?" }],
      }),
    )
    expect(unknown._tag).toBe("CaptionError")
  }).pipe(Effect.provide(BunServices.layer)),
)

const solid = (
  name: string,
  durationInFrames: number,
  fill: string,
  options: Partial<{
    readonly transition: typeof Sequence.Transition.Encoded
    readonly clips: ReadonlyArray<typeof import("corte/Audio").Clip.Encoded>
  }> = {},
) => ({
  name,
  durationInFrames,
  ...(options.transition === undefined ? {} : { transition: options.transition }),
  ...(options.clips === undefined ? {} : { clips: options.clips }),
  render: () =>
    Effect.succeed(Scene.frame(format, Scene.group([Scene.rect({ x: 0, y: 0, width: 40, height: 20, fill })]))),
})

it.effect("burns captions in once over the sequence, transitions included, and exports the same cues", () =>
  Effect.gen(function* () {
    const drawn: Array<readonly [number, Captions.Active]> = []
    const composition = Sequence.make({
      format,
      assets,
      captions: {
        lingerFrames: 0,
        draw: (caption, at) =>
          Effect.sync(() => {
            drawn.push([at.frame, caption])
            return Scene.frame(
              at.video,
              Scene.group([Scene.rect({ x: 0, y: 15, width: 40, height: 5, fill: "#FFFFFF" })]),
            )
          }),
      },
      scenes: [
        solid("a", 4, "#000000"),
        solid("b", 10, "#000000", {
          transition: { kind: "fade", durationInFrames: 2 },
          clips: [{ source: { kind: "wav", bytes: halfSecond }, startFrame: FrameIndex.make(0), caption: "Hi" }],
        }),
      ],
    })
    const prepared = yield* prepare(composition, undefined)
    // "b" starts at frame 2, inside the fade: the caption is drawn once over both shots.
    const fading = yield* prepared.sceneAt(FrameIndex.make(3))
    expect(fading.root.children).toHaveLength(2)
    expect(drawn).toEqual([[3, { text: "Hi", age: 1, remaining: 4 }]])
    yield* prepared.sceneAt(FrameIndex.make(8))
    expect(drawn).toHaveLength(1)
    expect(yield* prepared.captions).toEqual([{ text: "Hi", startFrame: 2, endFrame: 7 }])

    const { look } = yield* resvg(assets)
    expect((yield* look(fading)).at(20, 17)).toEqual([255, 255, 255])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("overlaps shots with fade, wipe and slide transitions", () =>
  Effect.gen(function* () {
    const make = (kind: "fade" | "wipe" | "slide") =>
      Sequence.make({
        format,
        assets,
        scenes: [
          solid("red", 10, "#FF0000"),
          solid("blue", 10, "#0000FF", { transition: { kind, durationInFrames: 4 } }),
        ],
      })
    const fade = yield* prepare(make("fade"), undefined)
    expect(fade.video.durationInFrames).toBe(16)
    expect(fade.scenes[1]).toMatchObject({ startFrame: 6, transition: { kind: "fade", durationInFrames: 4 } })
    const { look } = yield* resvg(assets)
    const pixel = Effect.fnUntraced(function* (prepared: typeof fade, frame: number, x: number) {
      return (yield* look(yield* prepared.sceneAt(FrameIndex.make(frame)))).at(x, 10)
    })
    expect(yield* pixel(fade, 5, 20)).toEqual([255, 0, 0])
    const [red = 0, , blue = 0] = yield* pixel(fade, 8, 20)
    expect(red).toBeGreaterThan(60)
    expect(blue).toBeGreaterThan(60)
    expect(yield* pixel(fade, 10, 20)).toEqual([0, 0, 255])

    const wipe = yield* prepare(make("wipe"), undefined)
    expect(yield* pixel(wipe, 8, 2)).toEqual([0, 0, 255])
    expect(yield* pixel(wipe, 8, 37)).toEqual([255, 0, 0])
    const slide = yield* prepare(make("slide"), undefined)
    expect(yield* pixel(slide, 8, 2)).toEqual([255, 0, 0])
    expect(yield* pixel(slide, 8, 37)).toEqual([0, 0, 255])

    const first = yield* Effect.flip(
      prepare(
        Sequence.make({
          format,
          assets,
          scenes: [solid("a", 4, "#000000", { transition: { kind: "fade", durationInFrames: 2 } })],
        }),
        undefined,
      ),
    )
    expect(first.message).toContain("nothing to transition from")
    expect(first).toMatchObject({ _tag: "SequenceError", reason: { _tag: "NothingToTransitionFrom", scene: "a" } })
    const long = yield* Effect.flip(
      prepare(
        Sequence.make({
          format,
          assets,
          scenes: [
            solid("a", 4, "#000000"),
            solid("b", 9, "#000000", { transition: { kind: "wipe", durationInFrames: 5 } }),
          ],
        }),
        undefined,
      ),
    )
    expect(long).toMatchObject({
      _tag: "SequenceError",
      reason: { _tag: "TransitionTooLong", scene: "b", durationInFrames: 5 },
    })
  }).pipe(Effect.provide(BunServices.layer)),
)

it("names the speaker in WebVTT voice tags and before SubRip lines", () => {
  const list = [
    { text: "Cut! <now> & again", startFrame: 0, endFrame: 30, speaker: "DIRECTOR" },
    { text: "Fine.", startFrame: 30, endFrame: 45 },
  ]
  expect(Captions.toVtt(list, 30)).toBe(
    "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n<v DIRECTOR>Cut! &lt;now&gt; &amp; again\n\n00:00:01.000 --> 00:00:01.500\nFine.\n",
  )
  expect(Captions.toSrt(list, 30)).toBe(
    "1\n00:00:00,000 --> 00:00:01,000\nDIRECTOR: Cut! <now> & again\n\n2\n00:00:01,000 --> 00:00:01,500\nFine.\n",
  )
})

it.effect("opens an iris, slices the last shot in two, and zooms in", () =>
  Effect.gen(function* () {
    const make = (kind: "iris" | "slice" | "zoom") =>
      Sequence.make({
        format,
        assets,
        scenes: [
          solid("red", 10, "#FF0000"),
          solid("blue", 10, "#0000FF", { transition: { kind, durationInFrames: 4 } }),
        ],
      })
    const { look } = yield* resvg(assets)
    const middle = Effect.fnUntraced(function* (kind: "iris" | "slice" | "zoom") {
      return yield* look(yield* (yield* prepare(make(kind), undefined)).sceneAt(FrameIndex.make(8)))
    })
    // Halfway, the iris shows the blue shot in the middle and the red one in the corners.
    const iris = yield* middle("iris")
    expect(iris.at(20, 10)).toEqual([0, 0, 255])
    expect(iris.at(1, 1)).toEqual([255, 0, 0])
    // The slice has parted along the diagonal: blue on the cut, red still in the far corners.
    const slice = yield* middle("slice")
    expect(slice.at(20, 10)).toEqual([0, 0, 255])
    expect(slice.at(1, 1)).toEqual([255, 0, 0])
    expect(slice.at(38, 18)).toEqual([255, 0, 0])
    // The zoom is half faded in everywhere.
    const [red = 0, , blue = 0] = (yield* middle("zoom")).at(20, 10)
    expect(red).toBeGreaterThan(60)
    expect(blue).toBeGreaterThan(60)
  }).pipe(Effect.provide(BunServices.layer)),
)
