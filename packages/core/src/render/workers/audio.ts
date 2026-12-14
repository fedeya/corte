import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Heard from "../../audio/heard.ts"
import type * as Film from "../../film/value.ts"
import * as Wav from "@corte/runtime/Wav"
import { TakeError } from "../../speech/replay.ts"
import type { Take } from "../../film/timeline.ts"

const analysis = Schema.fromJsonString(Schema.toCodecJson(Heard.Readings))

export const share = Effect.fnUntraced(function* <E>(directory: string, prepared: Film.Prepared<E>) {
  const {
    layout,
    video: { fps },
  } = prepared
  const nests = Array.from(layout.nests).filter(([, { timing }]) => timing.listenings.length > 0)
  if (layout.timing.listenings.length === 0 && nests.length === 0) return false
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const readings = yield* Schema.encodeEffect(analysis)({
    root: Heard.heardOf(layout, fps),
    nests: nests.map(([name, { timing }]) => [name, Heard.heardOf({ ...layout, timing }, fps)] as const),
  })
  yield* fs.writeFileString(path.join(directory, "analysis.json"), readings)
  return true
})

export const readings = Effect.fnUntraced(function* (lane: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  return yield* Schema.decodeEffect(analysis)(yield* fs.readFileString(path.join(path.dirname(lane), "analysis.json")))
})

// One copy per render, shared by the workers. The scoped staging directory
// owns the WAVs. Neither the text of a line nor a voice key is a file name.
export const write = Effect.fnUntraced(function* (directory: string, takes: ReadonlyMap<string, Uint8Array>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const keys = []
  for (const [key, wav] of takes) {
    yield* fs.writeFile(path.join(directory, `take-${keys.length}.wav`), wav)
    keys.push(key)
  }
  return keys
})

export const read = Effect.fnUntraced(function* (lane: string, keys: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const takes = new Map<string, Take>()
  for (const [index, key] of keys.entries()) {
    const wav = yield* fs.readFile(path.join(path.dirname(lane), `take-${index}.wav`))
    const take = Wav.measure(wav)
    if (take === undefined || take.samples === 0) {
      return yield* new TakeError({ detail: `Invalid prepared take ${index}` })
    }
    takes.set(key, { wav, length: Duration.seconds(take.samples / take.sampleRate) })
  }
  return takes
})
