import { createHash } from "node:crypto"
import { Effect, FileSystem, Option, Path } from "effect"
import type * as Audio from "../audio.ts"
import * as Cache from "./cache.ts"
import * as Supertonic from "./supertonic.ts"
import { type Line, SpeechError, Synthesizer } from "./synthesizer.ts"

export { Line, SpeechError, Synthesizer } from "./synthesizer.ts"
export { Language, Voice } from "./supertonic.ts"
export type { Options } from "./supertonic.ts"

/**
 * Supertonic 3, running on this machine, as the `Synthesizer`: 31 languages, ten voices, several
 * times faster than real time on a CPU. Needs `onnxruntime-node` installed; the model downloads
 * once, the first time a line is said. Its license asks you to say the voice is machine-generated.
 */
export const layer = Supertonic.layer

type Clip = typeof Audio.Clip.Encoded

/**
 * A voice clip of a line said by the synthesizer, placed like any other clip. Its caption is the
 * line itself unless `caption` gives another, such as a translation, or `false` for none.
 *
 * ```ts
 * clips: [Speech.say("¡Corten!", { startFrame: 150, language: "es", voice: "F2", caption: "Cut!" })]
 * ```
 */
export const say = (text: string, options: {
  readonly startFrame?: number
  /** A voice of the synthesizer: Supertonic's are `F1`–`F5` and `M1`–`M5`. */
  readonly voice?: Supertonic.Voice | (string & {})
  /** An ISO 639-1 code, such as `en` or `es`. */
  readonly language?: Supertonic.Language | (string & {})
  /** 1.05 by default; above is faster. */
  readonly speed?: number
  readonly gain?: number
  readonly caption?: string | false
} = {}): Clip => ({
  source: {
    kind: "speech",
    text,
    ...(options.voice === undefined ? {} : { voice: options.voice }),
    ...(options.language === undefined ? {} : { language: options.language }),
    ...(options.speed === undefined ? {} : { speed: options.speed }),
  },
  role: "voice",
  ...(options.startFrame === undefined ? {} : { startFrame: options.startFrame }),
  ...(options.gain === undefined ? {} : { gain: options.gain }),
  ...(options.caption === false ? {} : { caption: options.caption ?? text }),
})

type SpeechSource = Extract<Clip["source"], { readonly kind: "speech" }>

const lineOf = (source: SpeechSource): Line => ({
  text: source.text,
  ...(source.voice === undefined ? {} : { voice: source.voice }),
  ...(source.language === undefined ? {} : { language: source.language }),
  ...(source.speed === undefined ? {} : { speed: source.speed }),
})

/**
 * A take without the silence around the voice, so a line starts on its `startFrame` and its
 * caption lasts as long as it is heard. Keeps 30 ms before the first sound and 150 ms after the last.
 * Anything but 16-bit PCM WAV is left as it is.
 */
export const trimSilence = (wav: Uint8Array): Uint8Array => {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const ascii = (at: number) => String.fromCharCode(wav[at] ?? 0, wav[at + 1] ?? 0, wav[at + 2] ?? 0, wav[at + 3] ?? 0)
  if (wav.length < 44 || ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return wav
  let channels = 0
  let sampleRate = 0
  let bits = 0
  for (let at = 12; at + 8 <= wav.length;) {
    const id = ascii(at)
    const size = view.getUint32(at + 4, true)
    if (id === "fmt " && at + 24 <= wav.length) {
      channels = view.getUint16(at + 10, true)
      sampleRate = view.getUint32(at + 12, true)
      bits = view.getUint16(at + 22, true)
    }
    if (id === "data") {
      if (bits !== 16 || channels === 0 || sampleRate === 0) return wav
      const frameBytes = channels * 2
      const frames = Math.floor(Math.min(size, wav.length - at - 8) / frameBytes)
      const loud = (frame: number) => {
        for (let channel = 0; channel < channels; channel++) {
          if (Math.abs(view.getInt16(at + 8 + frame * frameBytes + channel * 2, true)) > 330) return true
        }
        return false
      }
      let first = 0
      while (first < frames && !loud(first)) first++
      if (first === frames) return wav
      let last = frames - 1
      while (last > first && !loud(last)) last--
      const from = Math.max(0, first - Math.round(0.03 * sampleRate))
      const to = Math.min(frames, last + 1 + Math.round(0.15 * sampleRate))
      const body = wav.subarray(at + 8 + from * frameBytes, at + 8 + to * frameBytes)
      const trimmed = new Uint8Array(44 + body.length)
      const out = new DataView(trimmed.buffer)
      trimmed.set(wav.subarray(0, 12), 0)
      trimmed.set([0x66, 0x6d, 0x74, 0x20], 12)
      out.setUint32(16, 16, true)
      out.setUint16(20, 1, true)
      out.setUint16(22, channels, true)
      out.setUint32(24, sampleRate, true)
      out.setUint32(28, sampleRate * frameBytes, true)
      out.setUint16(32, frameBytes, true)
      out.setUint16(34, 16, true)
      trimmed.set([0x64, 0x61, 0x74, 0x61], 36)
      out.setUint32(40, body.length, true)
      out.setUint32(4, trimmed.length - 8, true)
      trimmed.set(body, 44)
      return trimmed
    }
    at += 8 + size + (size % 2)
  }
  return wav
}

// A take is the line, its voice and settings, the engine that said it, and how corte trims it.
const takeKey = (engine: string, source: SpeechSource) => createHash("sha256")
  .update(JSON.stringify(["trimmed", engine, source.text, source.voice ?? null, source.language ?? null, source.speed ?? null]))
  .digest("hex")
  .slice(0, 32)

/**
 * Says every speech clip of a timeline and plays the WAVs instead. Takes are cached by line, so
 * a line is synthesized once, until its text, voice or settings change.
 */
export const resolve = Effect.fn("Speech.resolve")(function* (
  timeline: Audio.TimelineInput,
  synthesizer: Option.Option<Synthesizer["Service"]>,
) {
  const speech = timeline.clips.flatMap((clip, index) => clip.source.kind === "speech" ? [{ index, source: clip.source }] : [])
  if (speech.length === 0) return timeline
  if (Option.isNone(synthesizer)) {
    return yield* new SpeechError({ message: "This composition says lines with Speech.say: provide a Speech.Synthesizer, such as Speech.layer()" })
  }
  const engine = synthesizer.value
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })
  const directory = path.join(yield* Cache.directory, "speech")
  yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError(failed(`Cannot create ${directory}`)))
  const takes = speech.map(({ index, source }) => ({ index, source, file: path.join(directory, `${takeKey(engine.id, source)}.wav`) }))
  const missing = yield* Effect.filter(takes, ({ file }) => fs.exists(file).pipe(Effect.map((exists) => !exists), Effect.orElseSucceed(() => true)))
  if (missing.length > 0) {
    yield* Effect.logInfo(`Saying ${missing.length} ${missing.length === 1 ? "line" : "lines"} with ${engine.id}`)
    const said = yield* engine.speak(missing.map(({ source }) => lineOf(source)))
    yield* Effect.forEach(missing, Effect.fnUntraced(function* ({ file, source }, index) {
      const bytes = said[index]
      if (bytes === undefined) return yield* new SpeechError({ message: `The synthesizer said nothing for "${source.text}"` })
      // Written aside and moved into place, so a cut-short run never leaves half a take.
      yield* fs.writeFile(`${file}.partial`, trimSilence(bytes)).pipe(Effect.mapError(failed(`Cannot write ${file}`)))
      yield* fs.rename(`${file}.partial`, file).pipe(Effect.mapError(failed(`Cannot write ${file}`)))
    }), { discard: true })
  }
  const files = new Map(takes.map(({ index, file }) => [index, file]))
  return {
    ...timeline,
    clips: timeline.clips.map((clip, index) => {
      const file = files.get(index)
      return file === undefined ? clip : { ...clip, source: { kind: "file" as const, path: file } }
    }),
  }
})
