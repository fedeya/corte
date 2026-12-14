import { expect, layer } from "@effect/vitest"
import { Effect, Layer, Stream } from "effect"
import { Digest } from "effect/crypto"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Animation, type Film, Film as Films, Movie, Physics, Skia, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const film = new URL("./fixtures/mechanism-film.ts", import.meta.url).pathname
const hasher = new URL("./fixtures/frame.ts", import.meta.url).pathname
const hash = (rgba: Uint8Array) => Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, rgba))

const drawn = <E>(prepared: Film.Prepared<E>, startFrame: number, durationInFrames: number, concurrency = 1) =>
  Movie.frames(prepared, { span: { startFrame, durationInFrames }, concurrency }).pipe(
    Stream.mapEffect(({ frame, rgba }) => Effect.map(hash(rgba), (digest) => ({ frame, digest }))),
    Stream.runCollect,
  )
const digestOf = (frames: ReadonlyArray<{ readonly frame: number; readonly digest: string }>, frame: number) =>
  frames.find((each) => each.frame === frame)?.digest

layer(Layer.mergeAll(Physics.layer, Skia.layer.pipe(Layer.provideMerge(services)), Digest.layerWebCrypto))(
  "Joints drawn",
  (it) => {
    it.effect.skipIf(!spaceReady)("draws a hinged plank where its stop holds it, in its parent's place", () =>
      Effect.gen(function* () {
        // A red plank hinged at its left end, in a group moved right, swung down onto its stop at -60°.
        const scene = h.group.position([0.5, 0, 0]).children(
          h.rigidBody
            .type("fixed")
            .name("post")
            .position([-0.1, 1, 0])
            .collider({ kind: "box", width: 0.05, height: 0.05, depth: 0.05 })
            .children(),
          h.rigidBody
            .name("plank")
            .position([0.6, 1, 0])
            .children(
              h.box.geometry({ width: 1.2, height: 0.1, depth: 0.3 }).material({ unlit: true, color: "red" }),
              h.joint.hinge({ to: "post", anchor: [-0.6, 0, 0], axis: [0, 0, 1], min: -60, max: 0 }),
            ),
        )
        const swing = yield* Physics.simulate({ scene, length: "2 seconds" })
        const shot = Video.view({
          name: "Watch",
          reads: { time: Video.Time },
          view: (v) =>
            v.space(
              h.world
                .camera({
                  position: [1.1, 0.8, 5],
                  target: [1.1, 0.8, 0],
                  projection: { kind: "orthographic", height: 2.4 },
                })
                .environment({ background: "black" })
                .children(Physics.at(swing, v.reads.time)),
            ),
        })
        const prepared = yield* Films.prepare(
          Films.make({
            video: { width: 96, height: 96, fps: 30 },
            defaultFont: Inter,
            timeline: () => Films.shot(shot, { length: "2 seconds" }),
          }),
        )
        const { look } = yield* skiaOver(prepared.assets)
        const draw = (frame: number) => prepared.sceneAt(Films.FrameIndex.make(frame)).pipe(Effect.flatMap(look))
        // 40 pixels a unit round (1.1, 0.8). Level at the start, its middle at (1.1, 1).
        const pixel = ([x, y]: readonly [number, number]) =>
          [Math.round(48 + (x - 1.1) * 40), Math.round(48 - (y - 0.8) * 40)] as const
        const start = yield* draw(0)
        expect(start.at(...pixel([1.1, 1]))).toEqual([255, 0, 0])
        expect(start.at(...pixel([0.8, 0.5]))).toEqual([0, 0, 0])
        // At rest on its stop, 60° down round the hinge at (0.5, 1): its middle is 0.6 along that.
        const rest = yield* draw(59)
        const turn = (-60 * Math.PI) / 180
        expect(rest.at(...pixel([0.5 + 0.6 * Math.cos(turn), 1 + 0.6 * Math.sin(turn)]))).toEqual([255, 0, 0])
        expect(rest.at(...pixel([0.5 + 0.9 * Math.cos(turn), 1 + 0.9 * Math.sin(turn)]))).toEqual([255, 0, 0])
        expect(rest.at(...pixel([1.1, 1]))).toEqual([0, 0, 0])
      }),
    )

    it.effect.skipIf(!spaceReady)(
      "draws a frame of a jointed mechanism the same alone, among others at once, shuffled and in another process",
      () =>
        Effect.gen(function* () {
          const alone = digestOf(yield* drawn(yield* Movie.open(film), 57, 1), 57)
          expect(alone).toMatch(/^[0-9a-f]{64}$/)
          // The frames round it, eight at a time.
          expect(digestOf(yield* drawn(yield* Movie.open(film), 40, 30, 8), 57)).toBe(alone)
          // One preparation, frames drawn in an order shuffled by a seed.
          const shuffled = yield* Movie.open(film)
          const order = [57, ...Array.from({ length: 12 }, (_, i) => i * 10)].sort(
            (a, b) => Animation.random(4, a) - Animation.random(4, b),
          )
          const seen = new Map<number, string | undefined>()
          for (const frame of order) seen.set(frame, digestOf(yield* drawn(shuffled, frame, 1), frame))
          expect(seen.get(57)).toBe(alone)
          // Differs from a frame where the crank stands elsewhere.
          expect(seen.get(10)).not.toBe(alone)
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
          const there = yield* spawner.string(ChildProcess.make("bun", [hasher, film, "57"]))
          expect(there.trim()).toBe(alone)
        }).pipe(Effect.scoped),
      180_000,
    )
  },
)
