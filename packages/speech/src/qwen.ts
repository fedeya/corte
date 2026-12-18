import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Random from "effect/Random"
import * as Schema from "effect/Schema"
import * as Model from "./model.ts"
import { SpeechError } from "./error.ts"

// Qwen3-TTS 1.7B VoiceDesign (Alibaba's Qwen team), Apache-2.0: a 1.7B language model that writes a
// voice made from a description in words, 16 codes every 80 ms, a smaller one that fills in all but
// the first of each 16, and a decoder that turns them into 24 kHz audio. The language models are the
// 4-bit ones onnx-community exported; the decoder, the 32-bit one WaveKat exported, which decodes a
// whole line at once where onnx-community's takes two seconds at a time and loses the voice at each
// seam. The loop follows the export's own Python runner, which matches Qwen's own code token for
// token, and samples as Qwen's generation config asks, from a seed taken from the line.

const repository = "onnx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign"
const revision = "f7d919ae545c1410acbc36d3c9d849c47f66ed76"
const wavekat = {
  repository: "wavekat/Qwen3-TTS-1.7B-VoiceDesign-ONNX",
  revision: "62c7863a68800d72bcee4f2931148c441571ace7",
}
// Qwen3's text tokenizer, which the speech model reads its text and its description with.
const qwen3 = { repository: "Qwen/Qwen3-0.6B", revision: "c1899de289a04d12100db370d81485cdf75e47ca" }

const files = {
  talker: {
    path: "cpu_int4/talker_cache.onnx",
    size: 911_514_323,
    sha256: "1a444cdfbb36267f3bb929f5a1dec16ac1d680b2b133b952937d67bf2481b63b",
  },
  predictor: {
    path: "cpu_int4/code_predictor.onnx",
    size: 113_841_219,
    sha256: "8ed3192f9e1ee202d58c48520766c654e7dee1fb6bef68991b004d30b339bded",
  },
  text: {
    path: "cpu_int4/text_embed.onnx",
    size: 204_732_501,
    sha256: "827ccda80535e7f74d7a6ca52cd2d36325e65b17b19dd4bd42ff6a5ae3cc34ec",
  },
  codec: {
    path: "cpu_int4/codec_embed.onnx",
    size: 4_031_014,
    sha256: "ff9ab8ff7af685a7f2bc846e02f939abec6c911e03a7e1a7101e93b30b3cfbfc",
  },
  residual: {
    path: "cpu_int4/residual_embed.onnx",
    size: 44_346_842,
    sha256: "8276e02fa4d460dc1d702db3f156985ccb1286a3eac501225aa9c2c0ab0b1c57",
  },
  decoder: {
    path: "fp32/vocoder.onnx",
    size: 3_154_931,
    sha256: "d1cf6f6b77d728c4484f9277ec886dcbf06b4f4b0310c99be34d7bc6a516959e",
    from: wavekat,
  },
  decoderData: {
    path: "fp32/vocoder.onnx.data",
    size: 912_219_264,
    sha256: "d29e56c20bc6ff8d996daaae914d5d1ec1cd8170be578dc792b44978208a9575",
    from: wavekat,
  },
  tokenizer: {
    path: "tokenizer.json",
    size: 11_422_654,
    sha256: "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
    from: qwen3,
  },
} as const

/** The languages Qwen3-TTS speaks, by ISO 639-1 code. */
export const Language = Schema.Literals(["en", "es", "zh", "ja", "ko", "de", "fr", "ru", "pt", "it"])
export type Language = typeof Language.Type

/** Who says a line when the cast describes no one. */
export const description = "A clear, warm adult voice, speaking naturally."

/**
 * What a designed voice says once, for a model to copy it from: the first sentence of "The North
 * Wind and the Sun", the fable phoneticians have recorded in every language for a century.
 */
export const casting: Record<Language, string> = {
  en: "The North Wind and the Sun were disputing which was the stronger, when a traveler came along wrapped in a warm cloak.",
  es: "El viento norte y el sol discutían sobre cuál de ellos era el más fuerte, cuando acertó a pasar un viajero envuelto en una capa.",
  zh: "有一回，北风跟太阳在那儿争论谁的本事大。正好有个人从那儿走过，身上穿着一件厚袍子。",
  ja: "北風と太陽が、どちらが強いかで言い争っていると、暖かいマントに身を包んだ旅人がやって来ました。",
  ko: "북풍과 해님이 서로 힘이 세다고 다투고 있을 때, 따뜻한 외투를 입은 나그네가 지나가고 있었습니다.",
  de: "Einst stritten sich Nordwind und Sonne, wer von ihnen beiden wohl der Stärkere wäre, als ein Wanderer, der in einen warmen Mantel gehüllt war, des Weges daherkam.",
  fr: "La bise et le soleil se disputaient, chacun assurant qu'il était le plus fort, quand ils ont vu un voyageur qui s'avançait, enveloppé dans son manteau.",
  ru: "Северный ветер и солнце спорили, кто из них сильнее, когда увидели путника, закутанного в тёплый плащ.",
  pt: "O vento norte e o sol discutiam qual dos dois era o mais forte, quando passou um viajante envolto numa capa.",
  it: "Si bisticciavano un giorno il vento di tramontana e il sole, l'uno pretendendo d'esser più forte dell'altro, quando videro un viaggiatore che veniva innanzi avvolto nel mantello.",
}

const sampleRate = 24_000
const hidden = 2048
const groups = 16
// Its text tokens around the speech, and its codes for a line's frame, from the model's config.json.
const ttsPad = 151_671
const ttsBos = 151_672
const ttsEos = 151_673
const vocabulary = 3072
const codecPad = 2148
const codecBos = 2149
const codecEos = 2150
const think = 2154
const thinkBos = 2156
const thinkEos = 2157
const languageCodes: Record<Language, number> = {
  en: 2050,
  de: 2053,
  es: 2054,
  zh: 2055,
  ja: 2058,
  fr: 2061,
  ko: 2064,
  ru: 2069,
  it: 2070,
  pt: 2071,
}
// Its sampling, from its generation_config.json.
const temperature = 0.9
const topK = 50
const penalty = 1.05
// The language model's cache: 8 heads of 128, a key and a value for each of its 28 layers.
const heads = 8
const headSize = 128
// 12.5 frames a second, for a part at most 80 seconds, several times what one runs, and less for a
// shorter one (`Model.longestFor`). A part that reaches it without stopping was not said whole: it's
// drawn again from the next seed, twice, and refused rather than cut.
const framesPerSecond = 12.5
const longestSeconds = 80
const attempts = 3

// A part that ran on: drawn again from another seed.
class RanOn extends Schema.TaggedError<RanOn>("corte/Qwen/RanOn")("RanOn", { seconds: Schema.Finite }) {}

// What corte reads of @huggingface/tokenizers, as Chatterbox reads it.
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
const tokenizers = Effect.tryPromise({
  try: () => import("@huggingface/tokenizers"),
  catch: Model.failed(
    "Qwen3-TTS reads text through @huggingface/tokenizers. Install it next to corte: bun add @huggingface/tokenizers",
  ),
}).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(Module)),
  Effect.mapError(Model.failed("@huggingface/tokenizers has no Tokenizer corte can read with")),
)

/**
 * What Qwen3-TTS is told about the voice and the line, as it was taught: who says it, then how. A
 * description that doesn't end a sentence ends one.
 */
export const instruction = (voice: string, direction: string | undefined) => {
  const who = voice.trim()
  const sentence = /[.!?。]$/.test(who) ? who : `${who}.`
  return direction === undefined || direction.trim() === "" ? sentence : `${sentence} ${direction.trim()}`
}

const failed = (message: string) => new SpeechError({ message })

// The most likely `topK` codes, weighed at its temperature, and one of them drawn.
const draw = (scores: ArrayLike<number>, random: Random.Random) => {
  const order: Array<number> = []
  for (let code = 0; code < scores.length; code++) if (Number.isFinite(scores[code] ?? Number.NaN)) order.push(code)
  order.sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0))
  const kept = order.slice(0, topK)
  const top = scores[kept[0] ?? 0] ?? 0
  const weights = kept.map((code) => Math.exp(((scores[code] ?? 0) - top) / temperature))
  let left = random.nextDoubleUnsafe() * weights.reduce((total, weight) => total + weight, 0)
  for (const [index, weight] of weights.entries()) {
    left -= weight
    if (left <= 0) return kept[index] ?? 0
  }
  return kept.at(-1) ?? 0
}

const speak = Effect.fnUntraced(function* (directory: string, takes: ReadonlyArray<Model.Take>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const local = (file: string) => path.join(directory, file)
  const paced = takes.find((take) => take.speed !== undefined && take.speed !== 1)
  if (paced !== undefined) {
    return yield* failed(
      `Qwen3-TTS keeps its own pace, and "${paced.text}" is said at a speed of ${paced.speed}: leave speed out of its lines and its cast, and ask for a pace in its direction, "slowly"`,
    )
  }
  const { Tokenizer } = yield* tokenizers
  const tokenizer = new Tokenizer(
    yield* fs
      .readFileString(local(files.tokenizer.path))
      .pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(TokenizerJson)),
        Effect.mapError(Model.failed("Qwen3's tokenizer.json is not what corte expects")),
      ),
    {},
  )
  const tokens = (text: string) => tokenizer.encode(text, { add_special_tokens: false }).ids
  const ort = yield* Model.runtime
  const [talker, predictor, text, codec, residual, decoder] = yield* Effect.all([
    Model.session(ort, local(files.talker.path)),
    Model.session(ort, local(files.predictor.path)),
    Model.session(ort, local(files.text.path)),
    Model.session(ort, local(files.codec.path)),
    Model.session(ort, local(files.residual.path)),
    Model.session(ort, local(files.decoder.path)),
  ])
  const integers = (values: ReadonlyArray<number>, dims: ReadonlyArray<number>) =>
    new ort.Tensor("int64", BigInt64Array.from(values, BigInt), dims)
  const floats = (values: Float32Array, dims: ReadonlyArray<number>) => new ort.Tensor("float32", values, dims)
  const run = (session: Model.Session, feeds: Record<string, Model.Tensor>, output: string) =>
    Model.run("Qwen3-TTS", session, feeds, output)
  const floatsOf = (result: Model.Outputs, name: string): Effect.Effect<Float32Array, SpeechError> => {
    const data = result[name]?.data
    return Schema.is(Model.Float32Data)(data)
      ? Effect.succeed(data)
      : Effect.fail(failed(`Qwen3-TTS returned no ${name}`))
  }
  // The model's names for its outputs, some of which its export left as it found them.
  const [logitsName = "", hiddenName = ""] = talker.outputNames
  const [codecName = ""] = codec.outputNames
  const pastNames = talker.inputNames.slice(3)
  const presentNames = talker.outputNames.slice(2)

  const embedText = (ids: ReadonlyArray<number>) =>
    run(text, { text_ids: integers(ids, [1, ids.length]) }, "text_embeds")
  const embedCodec = (ids: ReadonlyArray<number>) =>
    run(codec, { codec_ids: integers(ids, [1, ids.length]) }, codecName)
  const row = (rows: Float32Array, index: number) => rows.subarray(index * hidden, (index + 1) * hidden)
  const sum = (a: Float32Array, b: Float32Array) => a.map((value, index) => value + (b[index] ?? 0))

  // What it reads before it speaks, as Qwen's own code lays it out without streaming: the
  // instruction, the assistant's turn, the language, then the text over padding codes.
  const prompt = Effect.fnUntraced(function* (part: string, language: Language, instruct: string) {
    const turn = tokens(`<|im_start|>assistant\n${part}<|im_end|>\n<|im_start|>assistant\n`)
    const special = yield* embedText([ttsBos, ttsEos, ttsPad])
    const [bos, eos, pad] = [row(special, 0), row(special, 1), row(special, 2)]
    const tags = [think, thinkBos, languageCodes[language], thinkEos, codecPad, codecBos]
    const tagged = yield* embedCodec(tags)
    const rows: Array<Float32Array> = []
    const told = yield* embedText(tokens(`<|im_start|>user\n${instruct}<|im_end|>\n`))
    for (let index = 0; index < told.length / hidden; index++) rows.push(row(told, index))
    const role = yield* embedText(turn.slice(0, 3))
    for (let index = 0; index < 3; index++) rows.push(row(role, index))
    for (let index = 0; index < tags.length - 1; index++) {
      rows.push(sum(index < tags.length - 2 ? pad : bos, row(tagged, index)))
    }
    const body = turn.slice(3, -5)
    const words = yield* embedText(body)
    const pads = yield* embedCodec(Array.from({ length: body.length + 1 }, () => codecPad))
    for (let index = 0; index < body.length; index++) rows.push(sum(row(words, index), row(pads, index)))
    const start = yield* embedCodec([codecBos])
    rows.push(sum(eos, row(pads, body.length)), sum(pad, start))
    const joined = new Float32Array(rows.length * hidden)
    rows.forEach((values, index) => joined.set(values, index * hidden))
    return { rows: joined, length: rows.length, pad }
  })

  const say = Effect.fnUntraced(function* (part: string, take: Model.Take) {
    const language = Schema.is(Language)(take.language) ? take.language : "en"
    const instruct = instruction(take.description ?? description, take.direction)
    const random = yield* Random.Random
    const { rows, length, pad } = yield* prompt(part, language, instruct)
    let past: Record<string, Model.Tensor> = Object.fromEntries(
      pastNames.map((name) => [name, floats(new Float32Array(0), [1, heads, 0, headSize])]),
    )
    // One step of the language model: what it reads now, where, and how much it has read in all.
    const step = Effect.fnUntraced(function* (embeds: Float32Array, at: number, total: number) {
      const count = embeds.length / hidden
      const result = yield* Effect.tryPromise({
        try: () =>
          talker.run({
            inputs_embeds: floats(embeds, [1, count, hidden]),
            position_ids: integers(
              Array.from({ length: 3 * count }, (_, index) => at + (index % count)),
              [3, 1, count],
            ),
            attention_mask: integers(
              Array.from({ length: total }, () => 1),
              [1, total],
            ),
            ...past,
          }),
        catch: Model.failed("Qwen3-TTS failed to say a line"),
      })
      const scores = yield* floatsOf(result, logitsName)
      const state = yield* floatsOf(result, hiddenName)
      past = Object.fromEntries(
        pastNames.map((name, index) => [name, result[presentNames[index] ?? ""] ?? floats(new Float32Array(0), [0])]),
      )
      return { scores: scores.slice((count - 1) * vocabulary), state: state.slice((count - 1) * hidden) }
    })
    let { scores, state } = yield* step(rows, 0, length)
    let total = length
    const frames: Array<ReadonlyArray<number>> = []
    const said = new Set<number>()
    const longest = Math.ceil(Model.longestFor(part, longestSeconds) * framesPerSecond)
    for (;;) {
      if (frames.length === longest) return yield* new RanOn({ seconds: longest / framesPerSecond })
      // Its first code of a frame: a code of speech, or the end; the codes above them are for its prompt.
      const first = Float64Array.from(scores)
      for (let code = vocabulary - 1024; code < vocabulary; code++) if (code !== codecEos) first[code] = -Infinity
      for (const code of said) {
        const score = first[code] ?? 0
        first[code] = score < 0 ? score * penalty : score / penalty
      }
      const head = draw(first, random)
      if (head === codecEos) break
      said.add(head)
      const frame = [head, ...Array.from({ length: groups - 1 }, () => 0)]
      for (let group = 1; group < groups; group++) {
        const predicted = yield* run(
          predictor,
          { talker_hidden: floats(state, [1, hidden]), codec_ids: integers(frame, [1, groups]) },
          "group_logits",
        )
        frame[group] = draw(predicted.subarray((group - 1) * 2048, group * 2048), random)
      }
      frames.push(frame)
      const next = yield* run(residual, { codec_ids: integers(frame, [1, groups]) }, "step_embed")
      ;({ scores, state } = yield* step(sum(next, pad), total, total + 1))
      total += 1
    }
    if (frames.length === 0) return new Float32Array(0)
    // The decoder reads each of the 16 codes along the line.
    const codes = Array.from({ length: groups * frames.length }, (_, index) => {
      const group = Math.floor(index / frames.length)
      return frames[index % frames.length]?.[group] ?? 0
    })
    return yield* run(decoder, { codes: integers(codes, [1, groups, frames.length]) }, "waveform")
  })

  return yield* Model.speak(takes, {
    sampleRate,
    breath: 0.25,
    parts: (take) => Model.chunks(take.text, 400),
    // Each part draws from its own seed: the part, its language, what it was told, and the audition.
    say: (part, take) => {
      const seed = [
        part,
        take.language,
        instruction(take.description ?? description, take.direction),
        take.audition ?? 1,
      ]
      // The first draw from the part's own seed; another from the next, only when one runs on.
      const drawn = (attempt: number): Effect.Effect<Float32Array, SpeechError> =>
        say(part, take).pipe(
          Random.withSeed(JSON.stringify(attempt === 0 ? seed : [...seed, attempt])),
          Effect.catchTag("RanOn", ({ seconds }) =>
            attempt + 1 < attempts
              ? drawn(attempt + 1)
              : Effect.fail(
                  failed(
                    `Qwen3-TTS ran on past ${seconds.toFixed(1)} seconds saying "${part}", ${attempts} times, and a take cut short isn't kept: say it in shorter sentences, or direct it more plainly`,
                  ),
                ),
          ),
        )
      return drawn(0)
    },
  })
})

export const model: Model.Model<"direction"> = {
  name: "qwen3-tts",
  title: "Qwen3-TTS VoiceDesign",
  description:
    "10 languages, Spanish among them, in a voice made from a description, each line directed in words; slower than real time",
  license: "Apache-2.0",
  repository,
  revision,
  files: Object.values(files),
  packages: ["onnxruntime-node", "@huggingface/tokenizers"],
  voices: [],
  languages: Language.literals,
  voice: "described",
  language: "en",
  acts: ["direction"],
  describes: description,
  speak,
}
