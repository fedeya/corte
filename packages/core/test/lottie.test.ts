import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Schema } from "effect"
import { zipSync } from "fflate"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Footage, Movie, Video } from "corte-video"
import { services, skiaOver, solidPng } from "../../../tests/support.ts"

// A Lottie is a video drawn as vectors: placed by `Footage.play`, drawn by `h.video.clip`, read by
// velato, and refused, with what it uses, where velato would leave something out.

const video = { width: 60, height: 40, fps: 30 }

const still = (value: number | ReadonlyArray<number>) => ({ a: 0, k: value })

/** A layer's transform, standing at `position`, or moving through its keyframes. */
const transform = (position: unknown) => ({
  o: still(100),
  r: still(0),
  p: position,
  a: still([0, 0]),
  s: still([100, 100]),
})

/**
 * A second of a 60 × 40 Lottie at 30 frames a second: a red square, 10 wide, whose middle goes from
 * x 10 on its first frame to x 50 on its last, over a blue solid, `Sky`.
 */
const lottie = (layers: ReadonlyArray<unknown> = [], assets: ReadonlyArray<unknown> = []) => ({
  v: "5.7.4",
  fr: 30,
  ip: 0,
  op: 30,
  w: 60,
  h: 40,
  assets,
  layers: [
    ...layers,
    {
      ty: 4,
      nm: "Square",
      ind: 1,
      ip: 0,
      op: 30,
      st: 0,
      ks: transform({
        a: 1,
        k: [
          { t: 0, s: [10, 20], i: { x: [1], y: [1] }, o: { x: [0], y: [0] } },
          { t: 29, s: [50, 20] },
        ],
      }),
      shapes: [
        { ty: "rc", p: still([0, 0]), s: still([10, 10]), r: still(0) },
        { ty: "fl", c: still([1, 0, 0, 1]), o: still(100), r: 1 },
      ],
    },
    { ty: 1, nm: "Sky", ind: 2, ip: 0, op: 30, st: 0, ks: transform(still([0, 0])), sc: "#0000ff", sw: 60, sh: 40 },
  ],
})

const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => h.video.clip(h.props.clip, h.reads.time).geometry({ width: 60, height: 40 }),
})

const filmOf = (file: Assets.VideoFile, options: Footage.PlayOptions = {}) =>
  Film.prepare(
    Film.make({
      video,
      defaultFont,
      timeline: () =>
        Film.shot(
          Screen,
          Effect.gen(function* () {
            const clip = yield* Footage.play(file, options)
            yield* Film.until(clip.end)
            return { clip }
          }),
        ),
    }),
    undefined,
  )

const written = Effect.fnUntraced(function* (name: string, contents: string | Uint8Array) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* fs.makeTempDirectoryScoped()
  const file = path.join(directory, name)
  yield* typeof contents === "string" ? fs.writeFileString(file, contents) : fs.writeFile(file, contents)
  return file
})

/** Where the square is on each frame asked for: its red columns' first and last. */
const squareOn = Effect.fnUntraced(function* (prepared: Film.Prepared<unknown>, frames: ReadonlyArray<number>) {
  const { look } = yield* skiaOver(prepared.assets)
  return yield* Effect.forEach(frames, (frame) =>
    Effect.gen(function* () {
      const { at } = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(frame)))
      const red = Array.from({ length: 60 }, (_, x) => x).filter((x) => {
        const [r = 0, , b = 0] = at(x, 20)
        return r > 200 && b < 50
      })
      return [red[0], red.at(-1)]
    }),
  )
})

const refusal = (file: Assets.VideoFile, options?: Footage.PlayOptions) =>
  Effect.flip(filmOf(file, options)).pipe(Effect.map((error) => error.message))

describe("Lottie", () => {
  it.effect("plays as a video, drawn at each frame's time, its solid layer and all", () =>
    Effect.gen(function* () {
      const Slide = Assets.video("Slide", yield* written("slide.json", JSON.stringify(lottie())))
      let info: Assets.VideoInfo | undefined
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              info = yield* Effect.orDie(Assets.info(Slide))
              yield* Film.shot(
                Screen,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(Slide)
                  yield* Film.until(clip.end)
                  return { clip }
                }),
              )
            }),
        }),
        undefined,
      )
      expect(info).toEqual({ width: 60, height: 40, length: Duration.seconds(1), sound: false })
      // Its middle at 10, then 40 / 29 on each of its frames; the last held.
      expect(yield* squareOn(prepared, [0, 29])).toEqual([
        [5, 14],
        [45, 54],
      ])
      const { look } = yield* skiaOver(prepared.assets)
      // The solid behind it, which velato alone would leave out.
      expect((yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(0)))).at(30, 5)).toEqual([0, 0, 255])
      const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(15))
      expect(layout.flatMap(({ picture }) => (picture?.layers === undefined ? [] : [picture]))).toMatchObject([
        { time: 0.5, layers: ["Square", "Sky"] },
      ])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("goes round with Footage.loop, from its in point to its out point, for as long as its shot", () =>
    Effect.gen(function* () {
      const Slide = Assets.video("Slide", yield* written("slide.json", JSON.stringify(lottie())))
      const looping = (options: Footage.LoopOptions) =>
        Film.prepare(
          Film.make({
            video,
            defaultFont,
            timeline: () =>
              Film.shot(
                Screen,
                Effect.gen(function* () {
                  const clip = yield* Footage.loop(Slide, options)
                  yield* Effect.sleep("2.5 seconds")
                  return { clip }
                }),
              ),
          }),
          undefined,
        )
      // The whole of it, round and round until the shot ends.
      expect(yield* squareOn(yield* looping({}), [0, 30, 60, 74])).toEqual([
        [5, 14],
        [5, 14],
        [5, 14],
        [25, 33],
      ])
      // From half a second in to its end: frame 15 of its own, then 22, then 15 again.
      expect(yield* squareOn(yield* looping({ from: "0.5 seconds", to: "1 second" }), [0, 7, 15, 30])).toEqual([
        [26, 34],
        [36, 44],
        [26, 34],
        [26, 34],
      ])
      // Twice as fast: round each quarter second, its half second of the Lottie.
      expect(yield* squareOn(yield* looping({ from: "0.5 seconds", rate: 2 }), [0, 7, 15])).toEqual([
        [26, 34],
        [45, 54],
        [26, 34],
      ])
      // @ts-expect-error a loop goes on until its shot ends, never for a length
      const long: Footage.LoopOptions = { length: "1 second" }
      expect(yield* Effect.flip(looping(long)).pipe(Effect.map((error) => error.message))).toContain(
        `"Slide" loops with a length: a loop goes on until its shot ends; give its part with from and to`,
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("reads a dotLottie archive's one animation, and refuses one that holds several", () =>
    Effect.gen(function* () {
      const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
      const archive = (ids: ReadonlyArray<string>) =>
        zipSync({
          "manifest.json": encode({ version: "2", animations: ids.map((id) => ({ id })) }),
          ...Object.fromEntries(ids.map((id) => [`a/${id}.json`, encode(lottie())])),
        })
      const Packed = Assets.video("Packed", yield* written("slide.lottie", archive(["slide"])))
      expect(yield* squareOn(yield* filmOf(Packed), [0])).toEqual([[5, 14]])
      const Several = Assets.video("Several", yield* written("two.lottie", archive(["one", "two"])))
      expect(yield* refusal(Several)).toContain(
        `holds 2 animations, "one", "two": export the one the film plays as its own file`,
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("draws a picture its JSON keeps beside it, and refuses one on the web", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const picture = { ty: 2, nm: "Patch", ind: 3, ip: 0, op: 30, st: 0, refId: "patch", ks: transform(still([0, 0])) }
      const file = yield* written(
        "patched.json",
        JSON.stringify(lottie([picture], [{ id: "patch", w: 30, h: 40, u: "images/", p: "patch.png" }])),
      )
      yield* fs.makeDirectory(path.join(path.dirname(file), "images"))
      yield* fs.writeFile(path.join(path.dirname(file), "images", "patch.png"), solidPng(3, 4, [0, 255, 0, 255]))
      const prepared = yield* filmOf(Assets.video("Patched", file))
      const { look } = yield* skiaOver(prepared.assets)
      const { at } = yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(0)))
      expect([at(20, 30), at(45, 30)]).toEqual([
        [0, 255, 0],
        [0, 0, 255],
      ])
      const Web = Assets.video(
        "Web",
        yield* written(
          "web.json",
          JSON.stringify(lottie([picture], [{ id: "patch", w: 30, h: 40, u: "https://example.com/", p: "patch.png" }])),
        ),
      )
      expect(yield* refusal(Web)).toContain(
        `its picture "patch" is at https://example.com/patch.png, which a film doesn't fetch`,
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("refuses what corte doesn't draw, naming each with the layers that use it", () =>
    Effect.gen(function* () {
      const text = { ty: 5, nm: "Title", ind: 4, ip: 0, op: 30, st: 0, ks: transform(still([0, 0])), t: {} }
      const scripted = {
        ty: 4,
        nm: "Spinner",
        ind: 5,
        ip: 0,
        op: 30,
        st: 0,
        ks: { ...transform(still([0, 0])), r: { a: 0, k: 0, x: "time * 360" } },
        shapes: [
          { ty: "mm", mm: 3 },
          { ty: "mm", mm: 1 },
        ],
      }
      const Busy = Assets.video("Busy", yield* written("busy.json", JSON.stringify(lottie([text, scripted]))))
      const error = yield* Effect.flip(filmOf(Busy))
      expect(error.message).toContain(
        `uses what corte doesn't draw yet, text layers (Title); expressions (Spinner); merge paths that add, subtract, intersect or exclude (Spinner)`,
      )
      const reason = error._tag === "AssetError" ? error.reason : undefined
      expect(reason?._tag === "UnsupportedLottieError" ? reason.features : undefined).toEqual([
        { feature: "text-layer", layers: ["Title"] },
        { feature: "expression", layers: ["Spinner"] },
        { feature: "merge-paths", layers: ["Spinner"] },
      ])
      const Broken = Assets.video("Broken", yield* written("broken.json", JSON.stringify({ hello: "world" })))
      expect(yield* refusal(Broken)).toContain("it isn't a Lottie")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
