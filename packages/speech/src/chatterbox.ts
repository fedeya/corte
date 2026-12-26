import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import { resample } from "@corte/runtime/Resample"
import * as Wav from "@corte/runtime/Wav"
import * as Model from "./model.ts"
import { SpeechError } from "./error.ts"

// Chatterbox Multilingual (Resemble AI), as onnx-community exported it: a 0.5B Llama that writes
// speech tokens from the text, a voice copied from a recording, and how much it acts, which it
// calls exaggeration; a flow decoder turns them into 24 kHz audio. MIT. Its language model is the
// 4-bit one. The loop follows the export's own Python runner: the most likely token each step, with
// a repetition penalty of 1.2, so a line is said the same way every time.

const repository = "onnx-community/chatterbox-multilingual-ONNX"
const revision = "452d3f434aa592098f1eedac9099f33642ab2da5"

const files = {
  tokenizer: {
    path: "tokenizer.json",
    size: 71_798,
    sha256: "29d48c4a178f6af3ad5130097c34744639e9294847b38a7b912c8c68027cb819",
  },
  voice: {
    path: "default_voice.wav",
    size: 714_320,
    sha256: "3ebc531cdaba358a327099c1c4f0448026719957bcf4d8e9868767f227e02f4e",
  },
  embed: {
    path: "onnx/embed_tokens.onnx",
    size: 13_286,
    sha256: "f785819ca4f6271262d5bb8971d62796c3a909e3b031982c113dbe83a4c3b854",
  },
  embedData: {
    path: "onnx/embed_tokens.onnx_data",
    size: 68_390_912,
    sha256: "2a15f7dd73b2ee47f6edf87740324011594b5a528ed6471ae55e327ed6cad68c",
  },
  encoder: {
    path: "onnx/speech_encoder.onnx",
    size: 1_184_608,
    sha256: "8f1c8a0f89b77bf9cd5dd8f2e034eb2c79dc00fe70d41196b28c257643b00ccb",
  },
  encoderData: {
    path: "onnx/speech_encoder.onnx_data",
    size: 591_274_880,
    sha256: "92f8f290fc9720e169bc2412c507209e20b03f6564bc3243739e25c56f7dfb8f",
  },
  language: {
    path: "onnx/language_model_q4.onnx",
    size: 227_911,
    sha256: "7f8cdca83b2493536cbf3acf421199808a3d68736f55f4eabd20ef8a99da4313",
  },
  languageData: {
    path: "onnx/language_model_q4.onnx_data",
    size: 353_621_248,
    sha256: "e79ab8784122a501718868b9631ff46e151c552d9b24e50f25d721f375e3526c",
  },
  decoder: {
    path: "onnx/conditional_decoder.onnx",
    size: 6_350_448,
    sha256: "1656d0d31332bae1854839959a3139300ebb67c178651dfa3f8c5fbfa5351351",
  },
  decoderData: {
    path: "onnx/conditional_decoder.onnx_data",
    size: 533_970_816,
    sha256: "51d58345a272747665ec9d5bb61e01835258a940e321a288582ac4c18cf01b5a",
  },
} as const

/**
 * The languages it speaks as text is written. Chinese, Japanese, Hebrew and Korean need a reader of
 * their own first, which corte lacks.
 */
export const languages = [
  "ar",
  "da",
  "de",
  "el",
  "en",
  "es",
  "fi",
  "fr",
  "hi",
  "it",
  "ms",
  "nl",
  "no",
  "pl",
  "pt",
  "ru",
  "sv",
  "sw",
  "tr",
] as const
export type Language = (typeof languages)[number]

/** Its own voice. Any other it copies from a recording, named by its file URL. */
export const voices = ["default"] as const

const sampleRate = 24_000
// Its tokens: the text's frame, speech's start and stop, and the silence it ends a take with.
const exaggerationToken = 6563
const startToken = 255
const stopTextToken = 0
const startSpeech = 6561
const stopSpeech = 6562
const silence = 4299
// The language model's cache: 30 layers of 16 heads of 64.
const layers = 30
const heads = 16
const headSize = 64
const penalty = 1.2
// 25 tokens a second, for a part at most 40 seconds, more than twice what one runs, and less for a
// shorter one (`Model.longestFor`). A part that reaches it without stopping was not said whole, and
// is refused rather than cut: greedy, it would loop the same way again.
const tokensPerSecond = 25
const longestSeconds = 40
// The recording it copies a voice from, at most: longer ones only cost time.
const referenceSeconds = 10

/**
 * corte's intensity as Chatterbox's exaggeration: 0, flat, is its 0.25; 1, the voice's own, its
 * default 0.5; 2, the most, its 2.
 */
export const exaggeration = (intensity: number | undefined): number =>
  intensity === undefined ? 0.5 : intensity <= 1 ? 0.25 + 0.25 * intensity : 0.5 + 1.5 * (intensity - 1)

// What corte reads of @huggingface/tokenizers. Its own declarations import their files without an
// extension, which NodeNext doesn't resolve, so the module is read as data and checked here.
const TokenizerJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
type Json = typeof TokenizerJson.Type
interface Encoding {
  readonly ids: ReadonlyArray<number>
}
interface Reader {
  readonly encode: (text: string, options: { readonly add_special_tokens: boolean }) => Encoding
}
const Module = Schema.Struct({
  Tokenizer: Schema.declare((input): input is new (json: Json, config: Json) => Reader => typeof input === "function"),
})

// Loaded only when Chatterbox says a line.
const tokenizers = Effect.tryPromise({
  try: () => import("@huggingface/tokenizers"),
  catch: Model.failed(
    "Chatterbox reads text through @huggingface/tokenizers. Install it next to corte: bun add @huggingface/tokenizers",
  ),
}).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(Module)),
  Effect.mapError(Model.failed("@huggingface/tokenizers has no Tokenizer corte can read with")),
)
const Tokens = Schema.instanceOf(BigInt64Array)

// Chatterbox reads a line better whole: one capital to start, one stop to end.
const normalize = (text: string) => {
  const spaced = text.replaceAll(/\s+/g, " ").trim()
  const capital = spaced.charAt(0).toLocaleUpperCase() + spaced.slice(1)
  return /[.!?…。,;:]$/.test(capital) ? capital : `${capital}.`
}

// The most of a line it says at once: some 15 seconds, well inside the tokens it writes at most.
const partLength = 250

// Pieces packed, one after another, into parts of at most `limit` characters where they allow.
const pack = (pieces: ReadonlyArray<string>, limit: number) => {
  const packed: Array<string> = []
  for (const piece of pieces) {
    const last = packed.at(-1)
    if (last !== undefined && last.length + piece.length + 1 <= limit) packed[packed.length - 1] = `${last} ${piece}`
    else packed.push(piece)
  }
  return packed
}

/**
 * A line in the parts Chatterbox says one at a time: its sentences, and a sentence too long for one
 * part at its commas, then between its words, so no part runs past the tokens it writes at most.
 */
export const parts = (text: string): ReadonlyArray<string> =>
  Model.chunks(normalize(text), partLength).flatMap((chunk) =>
    chunk.length <= partLength
      ? [chunk]
      : pack(chunk.split(/(?<=[,;:])\s+/), partLength).flatMap((clause) =>
          clause.length <= partLength ? [clause] : pack(clause.split(" "), partLength),
        ),
  )

const failed = (message: string) => new SpeechError({ message })

const speak = Effect.fnUntraced(function* (directory: string, takes: ReadonlyArray<Model.Take>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const local = (file: string) => path.join(directory, file)
  const paced = takes.find((take) => take.speed !== undefined && take.speed !== 1)
  if (paced !== undefined) {
    return yield* failed(
      `Chatterbox keeps its own pace, and "${paced.text}" is said at a speed of ${paced.speed}: leave speed out of its lines and its cast`,
    )
  }
  const { Tokenizer } = yield* tokenizers
  const tokenizerJson = yield* fs
    .readFileString(local(files.tokenizer.path))
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(TokenizerJson)),
      Effect.mapError(Model.failed("Chatterbox's tokenizer.json is not what corte expects")),
    )
  const tokenizer = new Tokenizer(tokenizerJson, {})
  const ort = yield* Model.runtime
  const embed = yield* Model.session(ort, local(files.embed.path))
  const encoder = yield* Model.session(ort, local(files.encoder.path))
  const language = yield* Model.session(ort, local(files.language.path))
  const decoder = yield* Model.session(ort, local(files.decoder.path))

  const run = (session: Model.Session, feeds: Record<string, Model.Tensor>) =>
    Effect.tryPromise({ try: () => session.run(feeds), catch: Model.failed("Chatterbox failed to say a line") })
  const output = (result: Record<string, Model.Tensor>, name: string) => {
    const tensor = result[name]
    return tensor === undefined ? Effect.fail(failed(`Chatterbox returned no ${name}`)) : Effect.succeed(tensor)
  }
  const floatsOf = (tensor: Model.Tensor, name: string): Effect.Effect<Float32Array, SpeechError> => {
    const data = tensor.data
    return Schema.is(Model.Float32Data)(data)
      ? Effect.succeed(data)
      : Effect.fail(failed(`Chatterbox's ${name} isn't floats`))
  }
  // The language model's cache, as its inputs name it.
  const cache = (tensor: (layer: number, kind: string) => Effect.Effect<Model.Tensor, SpeechError>) =>
    Effect.map(
      Effect.forEach(
        Array.from({ length: layers }, (_, layer) => layer).flatMap((layer) =>
          ["key", "value"].map((kind) => [layer, kind] as const),
        ),
        ([layer, kind]) =>
          Effect.map(tensor(layer, kind), (value) => [`past_key_values.${layer}.${kind}`, value] as const),
      ),
      (entries) => Object.fromEntries(entries),
    )
  const integers = (values: ReadonlyArray<number>) =>
    new ort.Tensor("int64", BigInt64Array.from(values, BigInt), [1, values.length])

  // A voice, from its recording: its first seconds, as one channel at 24 kHz.
  const reference = Effect.fnUntraced(function* (voice: string) {
    const file =
      voice === "default"
        ? local(files.voice.path)
        : yield* Effect.try({ try: () => new URL(voice), catch: Model.failed(`"${voice}" isn't a file URL`) }).pipe(
            Effect.flatMap((url) => path.fromFileUrl(url)),
            Effect.mapError(Model.failed(`Chatterbox copies a voice from a WAV file, and "${voice}" isn't one`)),
          )
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(Model.failed(`Cannot read the voice ${file}`)))
    const read = Wav.read(bytes)
    const [first] = read?.channels ?? []
    if (read === undefined || first === undefined || first.length === 0) {
      return yield* failed(`${file} isn't a WAV corte reads: 16-bit PCM or 32-bit float samples`)
    }
    const mono = first.map((_, index) => {
      let sum = 0
      for (const channel of read.channels) sum += channel[index] ?? 0
      return sum / read.channels.length
    })
    const [at24] = resample([mono], read.sampleRate, sampleRate)
    const samples = (at24 ?? mono).slice(0, referenceSeconds * sampleRate)
    const encoded = yield* run(encoder, { audio_values: new ort.Tensor("float32", samples, [1, samples.length]) })
    const tokens = (yield* output(encoded, "audio_tokens")).data
    if (!Schema.is(Tokens)(tokens)) return yield* failed("Chatterbox's voice tokens aren't integers")
    return {
      features: yield* output(encoded, "audio_features"),
      tokens: Array.from(tokens, Number),
      embeddings: yield* output(encoded, "speaker_embeddings"),
      speaker: yield* output(encoded, "speaker_features"),
    }
  })
  type Reference = Effect.Success<ReturnType<typeof reference>>

  const say = Effect.fnUntraced(function* (text: string, take: Model.Take, voice: Reference) {
    const words = tokenizer.encode(`[${take.language}]${text}`, { add_special_tokens: false }).ids
    // The frame its tokenizer's template puts around the text, written out: its JavaScript port
    // reads those special tokens as unknown.
    const ids = [exaggerationToken, startToken, ...words, stopTextToken, startSpeech, startSpeech]
    const acting = new ort.Tensor("float32", new Float32Array([exaggeration(take.intensity)]), [1])
    const prompt = yield* run(embed, {
      input_ids: integers(ids),
      position_ids: integers(ids.map((id, index) => (id >= startSpeech ? 0 : index - 1))),
      exaggeration: acting,
    }).pipe(Effect.flatMap((result) => output(result, "inputs_embeds")))
    // The voice's features first, then the text's.
    const [, voiceLength = 0, width = 0] = voice.features.dims
    const [, promptLength = 0] = prompt.dims
    const voiceFeatures = yield* floatsOf(voice.features, "audio_features")
    const promptFeatures = yield* floatsOf(prompt, "inputs_embeds")
    const joined = new Float32Array(voiceFeatures.length + promptFeatures.length)
    joined.set(voiceFeatures)
    joined.set(promptFeatures, voiceFeatures.length)
    let inputs: Model.Tensor = new ort.Tensor("float32", joined, [1, voiceLength + promptLength, width])
    // What it has read so far, layer by layer: nothing at first, then what each step returns.
    const empty = () => Effect.succeed(new ort.Tensor("float32", new Float32Array(0), [1, heads, 0, headSize]))
    let past = yield* cache(empty)
    let length = voiceLength + promptLength
    const said = [startSpeech]
    const longest = Math.ceil(Model.longestFor(text, longestSeconds) * tokensPerSecond)
    for (let step = 0; step < longest; step++) {
      const result = yield* run(language, {
        inputs_embeds: inputs,
        attention_mask: integers(Array.from({ length }, () => 1)),
        ...past,
      })
      const logits = yield* output(result, "logits")
      const scores = yield* floatsOf(logits, "logits")
      const vocabulary = logits.dims.at(-1) ?? 0
      const last = scores.slice(scores.length - vocabulary)
      for (const token of new Set(said)) {
        const score = last[token] ?? 0
        last[token] = score < 0 ? score * penalty : score / penalty
      }
      let next = 0
      for (let token = 1; token < last.length; token++) if ((last[token] ?? 0) > (last[next] ?? 0)) next = token
      said.push(next)
      if (next === stopSpeech) break
      past = yield* cache((layer, kind) => output(result, `present.${layer}.${kind}`))
      inputs = yield* run(embed, {
        input_ids: integers([next]),
        position_ids: integers([step + 1]),
        exaggeration: acting,
      }).pipe(Effect.flatMap((embedded) => output(embedded, "inputs_embeds")))
      length += 1
    }
    if (said.at(-1) !== stopSpeech) {
      return yield* failed(
        `Chatterbox ran on past ${(longest / tokensPerSecond).toFixed(1)} seconds saying "${text}", and a take cut short isn't kept: it loops, as it can at a high intensity; lower the line's intensity, or say it in shorter sentences`,
      )
    }
    const spoken = said.slice(1, -1)
    const wave = yield* run(decoder, {
      speech_tokens: integers([...voice.tokens, ...spoken, silence, silence, silence]),
      speaker_embeddings: voice.embeddings,
      speaker_features: voice.speaker,
    }).pipe(Effect.flatMap((result) => output(result, "waveform")))
    return yield* floatsOf(wave, "waveform")
  })

  const references = new Map<string, Reference>()
  for (const voice of new Set(takes.map((take) => take.voice))) references.set(voice, yield* reference(voice))
  return yield* Model.speak(takes, {
    sampleRate,
    breath: 0.2,
    parts: (take) => parts(take.text),
    say: (part, take) => {
      const voice = references.get(take.voice)
      if (voice === undefined) return Effect.fail(failed(`Chatterbox's voice ${take.voice} did not load`))
      return say(part, take, voice)
    },
  })
})

export const model: Model.Model<"intensity"> = {
  name: "chatterbox",
  // Earlier takes could run on for 40 seconds even for a single word.
  takes: 2,
  title: "Chatterbox Multilingual",
  description:
    "19 languages, acts a line from flat to a shout, and copies a voice from a recording; slower than real time",
  license: "MIT",
  repository,
  revision,
  files: Object.values(files),
  packages: ["onnxruntime-node", "@huggingface/tokenizers"],
  voices,
  languages,
  voice: "default",
  language: "en",
  acts: ["intensity"],
  copies: true,
  speak,
}
