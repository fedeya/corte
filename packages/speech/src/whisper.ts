import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Model from "./model.ts"
import type { Sound } from "@corte/core/Speech"
import { SpeechError } from "./error.ts"

// Whisper small (OpenAI, MIT), as onnx-community exported it, quantized: a model that hears speech
// in 99 languages and writes it down. corte listens to its own mixes with it, to tell whether the
// lines can be made out over what plays under them. It reads 30 seconds at a time, at 16 kHz, as
// 80 bands of a log-mel spectrogram, and writes the words greedily, a token at a time.

const repository = "onnx-community/whisper-small"
const revision = "36050c46d777d46dc4b5f43f6d90574fc38f8732"

const files = {
  encoder: {
    path: "onnx/encoder_model_quantized.onnx",
    size: 92_326_160,
    sha256: "a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92",
  },
  decoder: {
    path: "onnx/decoder_model_quantized.onnx",
    size: 155_989_346,
    sha256: "0486afa8eb464bf2210d07aca0cb3f5d91d3f2f01cbe47f9f1e6ff9122abaaf6",
  },
  tokenizer: {
    path: "tokenizer.json",
    size: 2_480_466,
    sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
  },
} as const

export const model: Model.Download = {
  name: "whisper-small",
  title: "Whisper small",
  description: "Hears speech in 99 languages and writes it down: corte listen checks the lines can be made out",
  license: "MIT",
  repository,
  revision,
  files: Object.values(files),
  packages: ["onnxruntime-node"],
}

const rate = 16_000
const fftSize = 400
const hop = 160
const bands = 80
const window = 30 * rate
const frames = window / hop

// The mel scale as librosa's Slaney variant draws it: linear to 1 kHz, logarithmic above.
const toMel = (hz: number) => (hz < 1000 ? hz / (200 / 3) : 15 + Math.log(hz / 1000) / (Math.log(6.4) / 27))
const toHz = (mel: number) => (mel < 15 ? mel * (200 / 3) : 1000 * Math.exp((mel - 15) * (Math.log(6.4) / 27)))

/** 80 triangles over the 201 bins of a 400-point spectrum, each normalized by its width. */
const filters = (() => {
  const bins = fftSize / 2 + 1
  const top = toMel(rate / 2)
  const edges = Array.from({ length: bands + 2 }, (_, index) => toHz((top * index) / (bands + 1)))
  return Array.from({ length: bands }, (_, band) => {
    const [low = 0, middle = 0, high = 0] = [edges[band], edges[band + 1], edges[band + 2]]
    return Float32Array.from({ length: bins }, (_, bin) => {
      const hz = (bin * rate) / fftSize
      const weight = Math.max(0, Math.min((hz - low) / (middle - low), (high - hz) / (high - middle)))
      return weight * (2 / (high - low))
    })
  })
})()

const hann = Float32Array.from({ length: fftSize }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / fftSize))
const cosines = Float32Array.from({ length: (fftSize / 2 + 1) * fftSize }, (_, index) =>
  Math.cos((2 * Math.PI * Math.floor(index / fftSize) * (index % fftSize)) / fftSize),
)
const sines = Float32Array.from({ length: (fftSize / 2 + 1) * fftSize }, (_, index) =>
  Math.sin((2 * Math.PI * Math.floor(index / fftSize) * (index % fftSize)) / fftSize),
)

/**
 * Whisper's input: the log-mel spectrogram of 30 seconds at 16 kHz, padded with silence, 80 bands
 * by 3000 frames, band by band. Frames of the padding alone are silent and skipped.
 */
export const spectrogram = (samples: Float32Array): Float32Array => {
  const audio = new Float32Array(window)
  audio.set(samples.subarray(0, window))
  // Centered frames, the signal reflected at its edges.
  const at = (index: number) => audio[index < 0 ? -index : index >= window ? 2 * window - index - 2 : index] ?? 0
  const bins = fftSize / 2 + 1
  const mel = new Float32Array(bands * frames)
  const power = new Float32Array(bins)
  const frame = new Float32Array(fftSize)
  const heard = Math.min(frames, Math.ceil((samples.length + fftSize) / hop))
  for (let column = 0; column < heard; column++) {
    const start = column * hop - fftSize / 2
    for (let index = 0; index < fftSize; index++) frame[index] = at(start + index) * (hann[index] ?? 0)
    for (let bin = 0; bin < bins; bin++) {
      let re = 0
      let im = 0
      const row = bin * fftSize
      for (let index = 0; index < fftSize; index++) {
        const value = frame[index] ?? 0
        re += value * (cosines[row + index] ?? 0)
        im -= value * (sines[row + index] ?? 0)
      }
      power[bin] = re * re + im * im
    }
    filters.forEach((weights, band) => {
      let sum = 0
      for (let bin = 0; bin < bins; bin++) sum += (weights[bin] ?? 0) * (power[bin] ?? 0)
      mel[band * frames + column] = sum
    })
  }
  let loudest = Number.NEGATIVE_INFINITY
  for (let index = 0; index < mel.length; index++) {
    const value = Math.log10(Math.max(mel[index] ?? 0, 1e-10))
    mel[index] = value
    loudest = Math.max(loudest, value)
  }
  for (let index = 0; index < mel.length; index++) mel[index] = (Math.max(mel[index] ?? 0, loudest - 8) + 4) / 4
  return mel
}

/** One channel at any rate as 16 kHz: low-passed under the new Nyquist frequency, then resampled. */
export const resample = (samples: Float32Array, from: number): Float32Array => {
  if (from === rate) return samples
  const cutoff = ((Math.min(from, rate) / 2) * 0.9) / from
  const taps = 32
  const kernel = Float32Array.from({ length: taps * 2 + 1 }, (_, index) => {
    const n = index - taps
    const sinc = n === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * n) / (Math.PI * n)
    return sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * index) / (taps * 2)))
  })
  const filtered =
    from > rate
      ? Float32Array.from(samples, (_, index) => {
          let sum = 0
          for (let k = 0; k < kernel.length; k++) sum += (kernel[k] ?? 0) * (samples[index + k - taps] ?? 0)
          return sum
        })
      : samples
  const length = Math.floor((samples.length * rate) / from)
  return Float32Array.from({ length }, (_, index) => {
    const position = (index * from) / rate
    const whole = Math.floor(position)
    const a = filtered[whole] ?? 0
    const b = filtered[whole + 1] ?? a
    return a + (b - a) * (position - whole)
  })
}

// GPT-2's bytes as printable characters, which its byte-level BPE writes tokens in.
const bytesOf = (() => {
  const printable = new Set([
    ...Array.from({ length: 94 }, (_, index) => 33 + index),
    ...Array.from({ length: 12 }, (_, index) => 161 + index),
    ...Array.from({ length: 82 }, (_, index) => 174 + index),
  ])
  const map = new Map<string, number>()
  let extra = 0
  for (let byte = 0; byte < 256; byte++) {
    if (printable.has(byte)) map.set(String.fromCharCode(byte), byte)
    else map.set(String.fromCharCode(256 + extra++), byte)
  }
  return map
})()

const Tokenizer = Schema.fromJsonString(
  Schema.Struct({
    model: Schema.Struct({ vocab: Schema.Record(Schema.String, Schema.Int) }),
    added_tokens: Schema.Array(Schema.Struct({ id: Schema.Int, content: Schema.String })),
  }),
)

const end = 50_257
const start = 50_258
const transcribe = 50_359
const noTimestamps = 50_363
const space = 220
/** The longest line it writes, in tokens: enough for 30 seconds of speech. */
const longest = 160

/** Writes down each sound, with the model's files in `directory`. */
export const hear = Effect.fnUntraced(function* (directory: string, sounds: ReadonlyArray<Sound>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const local = (file: string) => path.join(directory, file)
  const tokenizer = yield* fs
    .readFileString(local(files.tokenizer.path))
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Tokenizer)),
      Effect.mapError(Model.failed("Whisper's tokenizer.json is not what corte expects")),
    )
  const pieces = new Map<number, string>(Object.entries(tokenizer.model.vocab).map(([piece, id]) => [id, piece]))
  const languages = new Map(
    tokenizer.added_tokens.flatMap(({ id, content }) => {
      const match = /^<\|([a-z]{2,3}|haw)\|>$/.exec(content)
      return match?.[1] === undefined || id <= start || id >= 50_358 ? [] : [[match[1], id] as const]
    }),
  )
  const ort = yield* Model.runtime
  const encoder = yield* Model.session(ort, local(files.encoder.path))
  const decoder = yield* Model.session(ort, local(files.decoder.path))

  const text = (tokens: ReadonlyArray<number>) =>
    new TextDecoder()
      .decode(
        Uint8Array.from(
          tokens.flatMap((token) => Array.from(pieces.get(token) ?? "", (character) => bytesOf.get(character) ?? 32)),
        ),
      )
      .trim()

  const logits = (tokens: ReadonlyArray<number>, states: Model.Tensor) =>
    Effect.tryPromise({
      try: () =>
        decoder.run({
          input_ids: new ort.Tensor("int64", BigInt64Array.from(tokens, BigInt), [1, tokens.length]),
          encoder_hidden_states: states,
        }),
      catch: Model.failed("Whisper failed to hear a line"),
    }).pipe(
      Effect.flatMap((result) => {
        const data = result.logits?.data
        if (!Schema.is(Model.Float32Data)(data)) {
          return Effect.fail(new SpeechError({ message: "Whisper returned no logits" }))
        }
        const size = data.length / tokens.length
        return Effect.succeed(data.subarray(size * (tokens.length - 1)))
      }),
    )

  const best = (scores: Float32Array, allowed: (token: number) => boolean) => {
    let found = end
    let highest = Number.NEGATIVE_INFINITY
    for (let token = 0; token < scores.length; token++) {
      const score = scores[token] ?? Number.NEGATIVE_INFINITY
      if (score > highest && allowed(token)) {
        highest = score
        found = token
      }
    }
    return found
  }

  return yield* Effect.forEach(
    sounds,
    Effect.fnUntraced(function* (sound) {
      const samples = resample(sound.samples, sound.sampleRate)
      const parts: Array<string> = []
      // Thirty seconds at a time.
      for (let offset = 0; offset < Math.max(1, samples.length); offset += window) {
        const features = spectrogram(samples.subarray(offset, offset + window))
        const encoded = yield* Effect.tryPromise({
          try: () => encoder.run({ input_features: new ort.Tensor("float32", features, [1, bands, frames]) }),
          catch: Model.failed("Whisper failed to hear a line"),
        })
        const states = encoded.last_hidden_state
        if (states === undefined) return yield* new SpeechError({ message: "Whisper's encoder returned nothing" })
        const named = sound.language === undefined ? undefined : languages.get(sound.language)
        const language =
          named ?? best(yield* logits([start], states), (token) => [...languages.values()].includes(token))
        const prompt = [start, language, transcribe, noTimestamps]
        const written: Array<number> = []
        while (written.length < longest) {
          const scores = yield* logits([...prompt, ...written], states)
          // Not a space or nothing to begin with; then words, or the end.
          const token = best(scores, (candidate) =>
            written.length === 0 ? candidate < end && candidate !== space : candidate <= end,
          )
          if (token === end) break
          written.push(token)
          // A token said over and over is the model stuck in a loop, not speech.
          if (written.length > 8 && written.slice(-8).every((repeated) => repeated === token)) break
        }
        parts.push(text(written))
      }
      return parts.join(" ").trim()
    }),
  )
})
