import { BunRuntime, BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { Console, Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import { Film, Movie, Sound, Video } from "corte-video"
import { defaultFont } from "../../examples/hello-video/settings.ts"

const Black = Video.view({ name: "Black", view: (h) => h.group.style({ fill: "#000000" }) })
const left = Float32Array.from({ length: 48_000 }, (_, i) => 0.1 * Math.sin((i * Math.PI) / 24))

// Inspect what reaches the transcriber without asking a model to guess words from a tone.
const probe = Effect.gen(function* () {
  for (const polarity of [1, -1]) {
    const tone = Sound.fromSamples("tone", {
      sampleRate: 48_000,
      role: "dialogue",
      channels: [left, left.map((sample) => polarity * sample)],
    })
    const film = Film.make({
      video: { width: 160, height: 90, fps: 10 },
      defaultFont,
      timeline: () => Film.shot(Black, Sound.play(tone), { length: "1 second" }),
    })
    const prepared = yield* Film.prepare(film, undefined)
    const requests: Array<{ length: number; peak: number }> = []
    const report = yield* Movie.listen(prepared, {
      transcribe: (batch) =>
        Effect.sync(() =>
          batch.map(({ samples }) => {
            requests.push({
              length: samples.length,
              peak: samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0),
            })
            return ""
          }),
        ),
    })
    yield* Console.log(
      JSON.stringify({ polarity, loudness: report.loudness, recognition: report.lines[0]?.recognition, requests }),
    )
  }
}).pipe(Effect.scoped, Effect.provide([BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer]))

BunRuntime.runMain(probe)
