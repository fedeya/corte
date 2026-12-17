import { Effect, Schema } from "effect"
import { Film, Footage, Mix, Sound, Video } from "corte-video"
import { defaultFont } from "../../examples/hello-video/settings.ts"

const size = { width: 160, height: 90 }
const Black = Video.view({ name: "Black", view: (h) => h.group.style({ fill: "#000000" }) })
const tone = (name: string, role: Mix.Role) =>
  Sound.fromSamples(name, {
    role,
    sampleRate: 48_000,
    channels: [Float32Array.from({ length: 7200 }, (_, i) => 0.1 * Math.sin((i * Math.PI) / 24))],
  })
const first = tone("first", "dialogue")
const next = tone("next", "dialogue")
const music = tone("bed", "music")
const booth = Mix.group("booth", { role: "dialogue" })
const Input = Schema.Struct({
  route: Schema.Literals(["direct", "group", "nest"]),
  process: Schema.Literals(["dry", "level", "together", "duck"]),
})

export const atRate = (fps: number) =>
  Film.entry(
    Film.make({
      defaultFont,
      video: { ...size, fps },
      props: Input,
      timeline: ({ route, process }) =>
        Effect.gen(function* () {
          const path = route === "group" ? { through: booth } : {}
          const voices = Effect.gen(function* () {
            yield* Sound.play(first, path)
            yield* Effect.sleep("150 millis")
            yield* Sound.play(next, path)
            yield* Effect.sleep("850 millis")
          })
          const nest = route === "nest" ? yield* Film.nest("pair", Film.shot(Black, voices), { size }) : undefined
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Sound.play(music)
              if (process === "duck") {
                yield* Mix.insertScoped("music", Mix.compress({ sidechain: "dialogue", threshold: -40, ratio: 5 }))
              }
              if (process === "level" || process === "together") {
                yield* Effect.forkScoped(
                  Effect.sleep(process === "level" ? "150 millis" : "300 millis").pipe(
                    Mix.insert("dialogue", Mix.loudness(-30)),
                  ),
                )
              }
              if (nest === undefined) {
                yield* voices
              } else {
                yield* Footage.play(nest)
                yield* Effect.sleep("1 second")
              }
            }),
          )
        }),
    }),
  )
export default atRate(10)
