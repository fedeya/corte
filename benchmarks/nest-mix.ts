import { BunRuntime } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { Console, Effect, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Composition, Film, Footage, Pixels, Sound, Speech, Video } from "corte-video"
import { soundtrack } from "../packages/core/src/internal/film-sound.ts"
import { sampleRate } from "../packages/core/src/render/soundtrack.ts"

// What a nest's sound costs a film, against the same sounds played in the film itself: the clips
// the mix is given, built for two long recordings, music and ambience. A nest is mixed only where
// its placements play it, so one played whole costs about what its sounds do in the film, and one
// played for half a second costs about half a second, however long it is.

const rounds = 3
const video = { width: 20, height: 20, fps: 30 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })
const Show = Video.view({
  name: "Show",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip } = h.props
    return h.video.clip(clip, h.reads.time).geometry({ width: 20, height: 20 })
  },
})

/** `seconds` of a sine at `frequency`, in `channels` channels, at the mix's rate. */
const tone = (frequency: number, seconds: number) =>
  Float32Array.from(
    { length: Math.round(seconds * sampleRate) },
    (_, index) => 0.1 * Math.sin((2 * Math.PI * frequency * index) / sampleRate),
  )

const recordings = (seconds: number) => ({
  music: Sound.fromSamples("music", { sampleRate, channels: [tone(220, seconds), tone(221, seconds)], role: "music" }),
  room: Sound.fromSamples("room", { sampleRate, channels: [tone(90, seconds)], role: "ambience" }),
})

const both = (seconds: number) => {
  const { music, room } = recordings(seconds)
  return Effect.andThen(Effect.all([Sound.play(music), Sound.play(room)]), Effect.sleep(`${seconds} seconds`))
}

/** A film of the recordings played in it, `seconds` long. */
const direct = (seconds: number) => Film.composition({ video, timeline: () => Film.shot(Black, both(seconds)) })

/** A film of the recordings, `seconds` long, nested, played from `from` for `length` seconds. */
const nested = (seconds: number, played?: { readonly from: number; readonly length: number }) =>
  Film.composition({
    video,
    timeline: () =>
      Effect.gen(function* () {
        const scene = yield* Film.nest("scene", Film.shot(Black, both(seconds)), { size: { width: 20, height: 20 } })
        yield* Film.shot(
          Show,
          Effect.gen(function* () {
            const clip = yield* Footage.play(
              scene,
              played === undefined
                ? {}
                : { from: `${played.from} seconds`, to: `${played.from + played.length} seconds` },
            )
            yield* Film.until(clip.end)
            return { clip }
          }),
        )
      }),
  })

/** The recordings played from `from` for `length` seconds in the film itself. */
const trimmed = (seconds: number, from: number, length: number) =>
  Film.composition({
    video,
    timeline: () =>
      Film.shot(
        Black,
        Effect.gen(function* () {
          const { music, room } = recordings(seconds)
          yield* Effect.all([
            Sound.play(music, { trimStart: `${from} seconds` }),
            Sound.play(room, { trimStart: `${from} seconds` }),
          ])
          yield* Effect.sleep(`${length} seconds`)
        }),
      ),
  })

// What the process holds, in megabytes: what building the clips grows it by is what they took at
// their most, what they keep and what they made on the way.
const megabytes = () => process.memoryUsage().rss / 2 ** 20

// The clips built for a film, each round from a film prepared afresh, so nothing is kept from the
// last: the median time, and the most the process grew by.
const measure = <E, R>(name: string, film: Composition.Composition<E, R>) =>
  Effect.gen(function* () {
    const runs: Array<{ readonly ms: number; readonly mb: number }> = []
    for (let round = 0; round < rounds; round++) {
      const prepared = yield* Composition.prepare(film, undefined)
      const layout = prepared.layout
      if (layout === undefined) return yield* Effect.die(`${name} has no layout`)
      const before = megabytes()
      const started = performance.now()
      const made = soundtrack(layout, prepared.video.fps)
      const ms = performance.now() - started
      const mb = megabytes() - before
      runs.push({ ms, mb })
      if (made.clips.length === 0) return yield* Effect.die(`${name} plays nothing`)
    }
    const ms = runs.map((run) => run.ms).sort((a, b) => a - b)[Math.floor(rounds / 2)] ?? 0
    const mb = Math.max(...runs.map((run) => run.mb))
    yield* Console.log(`  ${name}: ${ms.toFixed(0)} ms, +${mb.toFixed(0)} MB`)
    return { ms, mb }
  })

const main = Effect.gen(function* () {
  yield* Console.log("Clips for 600 s of two roles:")
  const inFilm = yield* measure("played in the film", direct(600))
  const whole = yield* measure("nested, played whole", nested(600))
  yield* Console.log("Half a second of 300 s of two roles:")
  const short = yield* measure("played in the film, from 150 s", trimmed(300, 150, 0.5))
  const brief = yield* measure("nested, played from 150 s", nested(300, { from: 150, length: 0.5 }))
  yield* Console.log(
    `A nest played whole costs ${(whole.ms / inFilm.ms).toFixed(1)}× the time of its sounds in the film;` +
      ` played for half a second, ${brief.ms.toFixed(0)} ms against ${short.ms.toFixed(0)} ms.`,
  )
}).pipe(
  Effect.scoped,
  Effect.provide([Speech.layer(), Pixels.Gpu.layer]),
  Effect.provide([BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer]),
)

BunRuntime.runMain(main)
