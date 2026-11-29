import { Effect, FileSystem, Layer, Path, Schema } from "effect"
import * as Cache from "./cache.ts"
import { type Line, SpeechError, Synthesizer } from "./synthesizer.ts"

// Supertonic 3 (Supertone Inc.): a 99M-parameter, 31-language speech model that runs on the CPU
// through ONNX Runtime, at several times real time. The inference follows Supertone's own Node.js
// example (MIT). The weights are under OpenRAIL-M, which asks you to disclose that the voice is
// machine-generated and not to impersonate anyone without consent.

const repository = "Supertone/supertonic-3"
const revision = "3cadd1ee6394adea1bd021217a0e650ede09a323"

const files = {
  durationPredictor: { path: "onnx/duration_predictor.onnx", size: 3_700_147, sha256: "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db" },
  textEncoder: { path: "onnx/text_encoder.onnx", size: 36_416_150, sha256: "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff" },
  vectorEstimator: { path: "onnx/vector_estimator.onnx", size: 256_534_781, sha256: "883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c" },
  vocoder: { path: "onnx/vocoder.onnx", size: 101_424_195, sha256: "085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba" },
  config: { path: "onnx/tts.json", size: 8_253, sha256: "42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09" },
  indexer: { path: "onnx/unicode_indexer.json", size: 277_676, sha256: "9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f" },
} as const

const voiceFiles = {
  F1: { size: 292_046, sha256: "bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2" },
  F2: { size: 292_423, sha256: "7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6" },
  F3: { size: 290_794, sha256: "12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab" },
  F4: { size: 291_808, sha256: "c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b" },
  F5: { size: 291_479, sha256: "45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d" },
  M1: { size: 291_748, sha256: "e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b" },
  M2: { size: 292_055, sha256: "b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50" },
  M3: { size: 290_198, sha256: "ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b" },
  M4: { size: 291_522, sha256: "ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303" },
  M5: { size: 291_469, sha256: "dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2" },
} as const

/** Supertonic's voices: five female, five male. */
export const Voice = Schema.Literals(["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"])
export type Voice = typeof Voice.Type

/** The languages Supertonic 3 speaks, by ISO 639-1 code. */
export const Language = Schema.Literals([
  "en", "ko", "ja", "ar", "bg", "cs", "da", "de", "el", "es", "et", "fi", "fr", "hi", "hr", "hu", "id", "it",
  "lt", "lv", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi",
])
export type Language = typeof Language.Type

const decodeVoice = Schema.decodeUnknownEffect(Voice)
const decodeLanguage = Schema.decodeUnknownEffect(Language)

const Tensor = Schema.Struct({ dims: Schema.Array(Schema.Int), data: Schema.Array(Schema.Unknown) })
const Style = Schema.fromJsonString(Schema.Struct({ style_ttl: Tensor, style_dp: Tensor }))
const Config = Schema.fromJsonString(Schema.Struct({
  ae: Schema.Struct({ sample_rate: Schema.Int, base_chunk_size: Schema.Int }),
  ttl: Schema.Struct({ latent_dim: Schema.Int, chunk_compress_factor: Schema.Int }),
}))
const Indexer = Schema.fromJsonString(Schema.Array(Schema.Int))

type Ort = typeof import("onnxruntime-node")

const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })

// The model loads its runtime only when it has something to say: a composition without speech
// never needs onnxruntime-node installed.
const runtime = Effect.tryPromise({
  try: (): Promise<Ort> => import("onnxruntime-node"),
  catch: failed("Synthesizing speech needs onnxruntime-node. Install it next to corte: bun add onnxruntime-node"),
})

// Supertone's normalizer: what the model was trained to read.
const replacements: ReadonlyArray<readonly [string, string]> = [
  ["–", "-"], ["‑", "-"], ["—", "-"], ["_", " "], ["“", "\""], ["”", "\""], ["‘", "'"], ["’", "'"],
  ["´", "'"], ["`", "'"], ["[", " "], ["]", " "], ["|", " "], ["/", " "], ["#", " "], ["→", " "], ["←", " "],
  ["@", " at "], ["e.g.,", "for example, "], ["i.e.,", "that is, "],
]

const normalize = (input: string, language: Language) => {
  let text = input.normalize("NFKD")
    .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, "")
  for (const [from, to] of replacements) text = text.replaceAll(from, to)
  text = text.replace(/[♥☆♡©\\]/g, "")
    .replace(/ ,/g, ",").replace(/ \./g, ".").replace(/ !/g, "!").replace(/ \?/g, "?")
    .replace(/ ;/g, ";").replace(/ :/g, ":").replace(/ '/g, "'")
    .replace(/"{2,}/g, "\"").replace(/'{2,}/g, "'")
    .replace(/\s+/g, " ").trim()
  if (!/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(text)) text += "."
  return `<${language}>${text}</${language}>`
}

// Long text is said a few sentences at a time, with a breath between.
const chunks = (text: string, limit: number): ReadonlyArray<string> => {
  const result: Array<string> = []
  for (const paragraph of text.trim().split(/\n\s*\n+/).map((part) => part.trim()).filter((part) => part !== "")) {
    let current = ""
    for (const sentence of paragraph.split(/(?<=[.!?])\s+/)) {
      if (current.length + sentence.length + 1 <= limit) current += (current === "" ? "" : " ") + sentence
      else {
        if (current !== "") result.push(current)
        current = sentence
      }
    }
    if (current !== "") result.push(current)
  }
  return result.length === 0 ? [text] : result
}

// Normal noise from a seed: the same line always starts from the same noise, so it always sounds the same.
const noise = (text: string) => {
  let state = 2166136261
  for (const character of text) state = Math.imul(state ^ character.charCodeAt(0), 16777619)
  state >>>= 0
  const uniform = () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    return (state + 0.5) / 4294967296
  }
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform())
}

/** Mono 16-bit PCM. */
const wav = (samples: Float32Array, sampleRate: number) => {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (at: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(at + index, text.charCodeAt(index))
  }
  ascii(0, "RIFF")
  view.setUint32(4, bytes.length - 8, true)
  ascii(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, "data")
  view.setUint32(40, samples.length * 2, true)
  for (let index = 0; index < samples.length; index++) {
    view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, samples[index] ?? 0)) * 32767), true)
  }
  return bytes
}

export interface Options {
  /** Denoising steps: more is cleaner and slower. 10 by default; Supertone's example uses 8. */
  readonly steps?: number
  /** Default voice, `F1` unless set. */
  readonly voice?: Voice
  /** Default language, `en` unless set. */
  readonly language?: Language
}

const speakAll = Effect.fnUntraced(function* (lines: ReadonlyArray<Line>, options: Required<Options>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.join(yield* Cache.directory, "models", `supertonic-3-${revision.slice(0, 7)}`)
  const local = (file: string) => path.join(root, file)
  const fetch = (file: { readonly path: string; readonly size: number; readonly sha256: string }) => Cache.download({
    url: `https://huggingface.co/${repository}/resolve/${revision}/${file.path}`, file: local(file.path), size: file.size, sha256: file.sha256,
  })
  // Only the voices these lines use are fetched.
  const voices = yield* Effect.forEach(lines, (line) => decodeVoice(line.voice ?? options.voice).pipe(
    Effect.mapError(failed(`Supertonic has no voice "${line.voice}": use ${Voice.literals.join(", ")}`)),
  ))
  const languages = yield* Effect.forEach(lines, (line) => decodeLanguage(line.language ?? options.language).pipe(
    Effect.mapError(failed(`Supertonic doesn't speak "${line.language}": use ${Language.literals.join(", ")}`)),
  ))
  yield* Effect.forEach(Object.values(files), fetch, { discard: true })
  yield* Effect.forEach(new Set(voices), (voice) => fetch({ path: `voice_styles/${voice}.json`, ...voiceFiles[voice] }), { discard: true })

  const read = (file: string) => fs.readFileString(local(file)).pipe(Effect.mapError(failed(`Cannot read ${file}`)))
  const config = yield* read(files.config.path).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Config)), Effect.mapError(failed("Supertonic's tts.json is not what corte expects")))
  const indexer = yield* read(files.indexer.path).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Indexer)), Effect.mapError(failed("Supertonic's unicode_indexer.json is not what corte expects")))
  const ort = yield* runtime
  const session = (file: string) => Effect.acquireRelease(
    Effect.tryPromise({ try: () => ort.InferenceSession.create(local(file)), catch: failed(`Cannot load ${file}`) }),
    (loaded) => Effect.promise(() => loaded.release()),
  )
  const [durationPredictor, textEncoder, vectorEstimator, vocoder] = yield* Effect.all([
    session(files.durationPredictor.path), session(files.textEncoder.path), session(files.vectorEstimator.path), session(files.vocoder.path),
  ])
  const styles = new Map<Voice, { readonly ttl: InstanceType<Ort["Tensor"]>; readonly dp: InstanceType<Ort["Tensor"]> }>()
  for (const voice of new Set(voices)) {
    const style = yield* read(`voice_styles/${voice}.json`).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Style)),
      Effect.mapError(failed(`Supertonic's voice ${voice} is not what corte expects`)),
    )
    const tensor = (part: typeof style.style_ttl) => {
      const data = part.data.flat(Number.POSITIVE_INFINITY)
      return new ort.Tensor("float32", Float32Array.from(data, Number), [...part.dims])
    }
    styles.set(voice, { ttl: tensor(style.style_ttl), dp: tensor(style.style_dp) })
  }

  const sampleRate = config.ae.sample_rate
  const chunkSize = config.ae.base_chunk_size * config.ttl.chunk_compress_factor
  const latentDim = config.ttl.latent_dim * config.ttl.chunk_compress_factor
  const run = (model: typeof vocoder, feeds: Record<string, InstanceType<Ort["Tensor"]>>) =>
    Effect.tryPromise({ try: () => model.run(feeds), catch: failed("Supertonic failed to synthesize a line") })
  const output = (result: Record<string, { readonly data: unknown }>, name: string) => {
    const data = result[name]?.data
    return data instanceof Float32Array ? Effect.succeed(data) : Effect.fail(new SpeechError({ message: `Supertonic returned no ${name}` }))
  }

  const say = Effect.fnUntraced(function* (text: string, language: Language, voice: Voice, speed: number) {
    const style = styles.get(voice)
    if (style === undefined) return yield* new SpeechError({ message: `Voice ${voice} did not load` })
    const tagged = normalize(text, language)
    const ids = Array.from(tagged, (character) => indexer[character.charCodeAt(0)] ?? 0)
    const textIds = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length])
    const textMask = new ort.Tensor("float32", new Float32Array(ids.length).fill(1), [1, 1, ids.length])
    const [duration] = yield* run(durationPredictor, { text_ids: textIds, style_dp: style.dp, text_mask: textMask })
      .pipe(Effect.flatMap((result) => output(result, "duration")))
    const seconds = (duration ?? 0) / speed
    const embedding = yield* run(textEncoder, { text_ids: textIds, style_ttl: style.ttl, text_mask: textMask })
    const textEmbedding = embedding["text_emb"]
    if (textEmbedding === undefined) return yield* new SpeechError({ message: "Supertonic returned no text embedding" })
    const length = Math.max(1, Math.ceil(Math.floor(seconds * sampleRate) / chunkSize))
    const sample = noise(tagged)
    let latent = Float32Array.from({ length: latentDim * length }, sample)
    const latentMask = new ort.Tensor("float32", new Float32Array(length).fill(1), [1, 1, length])
    for (let step = 0; step < options.steps; step++) {
      latent = Float32Array.from(yield* run(vectorEstimator, {
        noisy_latent: new ort.Tensor("float32", latent, [1, latentDim, length]),
        text_emb: textEmbedding, style_ttl: style.ttl, text_mask: textMask, latent_mask: latentMask,
        total_step: new ort.Tensor("float32", new Float32Array([options.steps]), [1]),
        current_step: new ort.Tensor("float32", new Float32Array([step]), [1]),
      }).pipe(Effect.flatMap((result) => output(result, "denoised_latent"))))
    }
    const audio = yield* run(vocoder, { latent: new ort.Tensor("float32", latent, [1, latentDim, length]) })
      .pipe(Effect.flatMap((result) => output(result, "wav_tts")))
    return audio.subarray(0, Math.floor(seconds * sampleRate))
  })

  return yield* Effect.forEach(lines, Effect.fnUntraced(function* (line, index) {
    const language = languages[index] ?? options.language
    const voice = voices[index] ?? options.voice
    const parts = yield* Effect.forEach(chunks(line.text, language === "ko" || language === "ja" ? 120 : 300), (part) =>
      say(part, language, voice, line.speed ?? 1.05))
    const breath = Math.floor(0.3 * sampleRate)
    const joined = new Float32Array(parts.reduce((total, part) => total + part.length, 0) + breath * (parts.length - 1))
    let offset = 0
    for (const part of parts) {
      joined.set(part, offset)
      offset += part.length + breath
    }
    return wav(joined, sampleRate)
  }))
})

/**
 * Supertonic 3 as the `Synthesizer`. The model, about 400 MB, downloads once into corte's cache
 * the first time a line is said; nothing loads until then.
 */
export const layer = (options: Options = {}): Layer.Layer<Synthesizer, never, FileSystem.FileSystem | Path.Path> =>
  Layer.effect(Synthesizer, Effect.gen(function* () {
    const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
    const settings: Required<Options> = { steps: options.steps ?? 10, voice: options.voice ?? "F1", language: options.language ?? "en" }
    return Synthesizer.of({
      // Lines that name no voice or language take the defaults, so they key the cache too.
      id: `supertonic-3@${revision.slice(0, 7)}/steps-${settings.steps}/${settings.voice}/${settings.language}`,
      speak: (lines) => lines.length === 0
        ? Effect.succeed([])
        : speakAll(lines, settings).pipe(Effect.scoped, Effect.provideContext(platform)),
    })
  }))
