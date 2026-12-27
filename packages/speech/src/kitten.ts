import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Struct from "effect/Struct"
import * as English from "./english.ts"
import * as Model from "./model.ts"
import { SpeechError } from "./error.ts"

// Kitten TTS Nano 0.8 (KittenML), int8: a 15M-parameter StyleTTS 2 model, 24 MB, that reads
// espeak-ng's English phonemes at 24 kHz. The lightest of the three. Apache-2.0. The inference
// follows KittenML's own ONNX runner.

const repository = "KittenML/kitten-tts-nano-0.8-int8"
const revision = "84781d74e29ee25217551556398b42f80593a813"

const files = {
  model: {
    path: "kitten_tts_nano_v0_8.onnx",
    size: 24_369_971,
    sha256: "f7b0afcbee92870b32b8e0276d855b954dc25470c9f051b376ac7eee537c76fc",
  },
  voices: {
    path: "voices.npz",
    size: 3_278_902,
    sha256: "8aa7cee235abb0739cb51e6559685f65a4dacd95568833d05699b1633f519b3f",
  },
} as const

// Kitten's names for its voices, what voices.npz calls them, and the pace each reads at
// (config.json at this commit).
const cast = {
  Bella: { key: "expr-voice-2-f", pace: 0.8 },
  Jasper: { key: "expr-voice-2-m", pace: 0.8 },
  Luna: { key: "expr-voice-3-f", pace: 0.8 },
  Bruno: { key: "expr-voice-3-m", pace: 0.8 },
  Rosie: { key: "expr-voice-4-f", pace: 0.8 },
  Hugo: { key: "expr-voice-4-m", pace: 0.9 },
  Kiki: { key: "expr-voice-5-f", pace: 0.8 },
  Leo: { key: "expr-voice-5-m", pace: 0.8 },
} as const

/** Kitten's voices: Bella, Luna, Rosie and Kiki are women; Jasper, Bruno, Hugo and Leo, men. */
export type Voice = keyof typeof cast
export const voices: ReadonlyArray<Voice> = Struct.keys(cast)

// StyleTTS 2's symbols: the pad, punctuation, Latin letters, then IPA. A symbol listed twice keeps
// its last index, as the Python dictionary that numbers them does.
const symbols = new Map<string, number>()
for (const [index, symbol] of Array.from(
  "$" +
    ';:,.!?\u00a1\u00bf\u2014\u2026"\u00ab\u00bb"" ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz\u0251\u0250\u0252\u00e6\u0253\u0299\u03b2\u0254\u0255\u00e7\u0257\u0256\u00f0\u02a4\u0259\u0258\u025a\u025b\u025c\u025d\u025e\u025f\u0284\u0261\u0260\u0262\u029b\u0266\u0267\u0127\u0265\u029c\u0268\u026a\u029d\u026d\u026c\u026b\u026e\u029f\u0271\u026f\u0270\u014b\u0273\u0272\u0274\u00f8\u0275\u0278\u03b8\u0153\u0276\u0298\u0279\u027a\u027e\u027b\u0280\u0281\u027d\u0282\u0283\u0288\u02a7\u0289\u028a\u028b\u2c71\u028c\u0263\u0264\u028d\u03c7\u028e\u028f\u0291\u0290\u0292\u0294\u02a1\u0295\u02a2\u01c0\u01c1\u01c2\u01c3\u02c8\u02cc\u02d0\u02d1\u02bc\u02b4\u02b0\u02b1\u02b2\u02b7\u02e0\u02e4\u02de\u2193\u2191\u2192\u2197\u2198\'\u0329\'\u1d7b',
).entries()) {
  symbols.set(symbol, index)
}

/** The float32 arrays of a NumPy `.npz`, a zip of `.npy` files stored as they are. */
export const npz = (
  bytes: Uint8Array,
): ReadonlyMap<string, { readonly shape: ReadonlyArray<number>; readonly data: Float32Array }> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  const arrays = new Map<string, { readonly shape: ReadonlyArray<number>; readonly data: Float32Array }>()
  for (let at = 0; at + 30 <= bytes.length && view.getUint32(at, true) === 0x04_03_4b_50;) {
    const method = view.getUint16(at + 8, true)
    let size = view.getUint32(at + 18, true)
    const nameLength = view.getUint16(at + 26, true)
    const extraLength = view.getUint16(at + 28, true)
    const name = text(at + 30, at + 30 + nameLength)
    const extra = at + 30 + nameLength
    // NumPy writes zip64 entries, whose sizes are in the extra field.
    for (let field = extra; size === 0xff_ff_ff_ff && field + 4 <= extra + extraLength;) {
      if (view.getUint16(field, true) === 1) size = Number(view.getBigUint64(field + 12, true))
      field += 4 + view.getUint16(field + 2, true)
    }
    const start = extra + extraLength
    const entry = bytes.subarray(start, start + size)
    at = start + size
    if (method !== 0 || entry[0] !== 0x93 || text(start + 1, start + 6) !== "NUMPY") continue
    const version = entry[6] ?? 1
    const headerLength = version === 1 ? view.getUint16(start + 8, true) : view.getUint32(start + 8, true)
    const headerStart = version === 1 ? 10 : 12
    const header = text(start + headerStart, start + headerStart + headerLength)
    const shape = (/'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .map(Number)
    if (!header.includes("'<f4'") || header.includes("'fortran_order': True")) continue
    const count = shape.reduce((total, length) => total * length, 1)
    const data = Model.floats(entry.subarray(headerStart + headerLength, headerStart + headerLength + count * 4))
    arrays.set(name.replace(/\.npy$/, ""), { shape, data })
  }
  return arrays
}

// Kitten's reading: lowercase, punctuation kept, and an end that pauses.
const prepare = (text: string) => {
  const lowered = English.normalize(text).toLowerCase().trim()
  return /[.!?,;:]$/.test(lowered) ? lowered : `${lowered},`
}

const sampleRate = 24_000

const speak = Effect.fnUntraced(function* (directory: string, takes: ReadonlyArray<Model.Take>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const local = (file: string) => path.join(directory, file)
  const styles = npz(
    yield* fs.readFile(local(files.voices.path)).pipe(Effect.mapError(Model.failed("Cannot read Kitten's voices"))),
  )
  const ort = yield* Model.runtime
  const session = yield* Model.session(ort, local(files.model.path))
  const output = session.outputNames[0] ?? "waveform"

  const say = Effect.fnUntraced(function* (text: string, ipa: ReadonlyArray<string>, voice: Voice, speed: number) {
    const style = styles.get(cast[voice].key)
    const [rows = 0, width = 0] = style?.shape ?? []
    if (style === undefined || rows === 0) {
      return yield* new SpeechError({ message: `Kitten's voice ${voice} is not in voices.npz` })
    }
    // Words and marks apart, as KittenML's runner splits them, padded, with a closing ellipsis.
    const unknown = English.unread(ipa, (symbol) => symbols.has(symbol))
    if (unknown.length > 0) {
      return yield* new SpeechError({
        message: `Kitten has no phoneme for ${unknown.map((symbol) => `"${symbol}"`).join(", ")} in the IPA ${ipa.map((word) => `"${word}"`).join(", ")}: write it with the symbols espeak-ng writes, as "pˈɔːɹtkʌlɪs"`,
      })
    }
    const phonemes = (yield* English.phonemes(text, "en-us", ipa)).match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu) ?? []
    const ids = [0, ...Array.from(phonemes.join(" ")).flatMap((symbol) => symbols.get(symbol) ?? []), 10, 0]
    const row = Math.min(Array.from(text).length, rows - 1)
    const audio = yield* Model.run(
      "Kitten",
      session,
      {
        input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
        style: new ort.Tensor("float32", style.data.slice(row * width, (row + 1) * width), [1, width]),
        speed: new ort.Tensor("float32", new Float32Array([speed * cast[voice].pace]), [1]),
      },
      output,
    )
    // The model ends every part with a tail of noise.
    return audio.subarray(0, Math.max(0, audio.length - 5000))
  })

  return yield* Model.speak(takes, {
    sampleRate,
    breath: 0,
    parts: (take) => Model.chunks(English.hold(take).text, 400),
    say: (part, take) =>
      say(prepare(part), English.hold(take).ipa, voices.find((name) => name === take.voice) ?? "Leo", take.speed ?? 1),
  })
})

export const model: Model.Model<"speed"> = {
  acts: ["speed"],
  name: "kitten-nano",
  title: "Kitten TTS Nano",
  description: "English with 8 voices, the lightest: 15M parameters, 24 MB; reads through phonemizer",
  license: "Apache-2.0",
  repository,
  revision,
  files: Object.values(files),
  packages: ["onnxruntime-node", "phonemizer"],
  voices,
  languages: ["en"],
  voice: "Leo",
  language: "en",
  // 2: its voices were read from the wrong bytes before, and droned instead of speaking.
  takes: 2,
  reads: ["ipa"],
  speak,
}
