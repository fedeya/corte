import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"
import * as English from "./english.ts"
import * as Model from "./model.ts"
import { SpeechError } from "./error.ts"

// Kokoro 82M v1.0 (hexgrad), as onnx-community exported it: an 82M-parameter StyleTTS 2 model that
// reads English phonemes, the most natural of the three, at 24 kHz. Apache-2.0. Its American and
// British voices read through espeak-ng; the voices of other languages need readers corte lacks.

const repository = "onnx-community/Kokoro-82M-v1.0-ONNX"
const revision = "1939ad2a8e416c0acfeecc08a694d14ef25f2231"

const files = {
  model: {
    path: "onnx/model.onnx",
    size: 325_532_232,
    sha256: "8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb",
  },
  tokenizer: {
    path: "tokenizer.json",
    size: 3497,
    sha256: "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34",
  },
} as const

// Every voice is 510 styles of 256 floats, one for each length of line in phonemes.
const voiceFiles = {
  af_alloy: "c4a6b876047fd7fb472edf4ebd63cfac7c3b958a7cae7c106e8f038ca6308c45",
  af_aoede: "4a004c33430762e2461eedb2013fad808ef4ab3121f5300f554476caf58d8361",
  af_bella: "f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b",
  af_heart: "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b",
  af_jessica: "a240a5e3c15b43563d6e923bdca8ef5613a23471d9b77653694012435df23bd8",
  af_kore: "9be5221b6a941c04b561959b8ff0b06e809444dcc4ab7e75a7b23606f691819e",
  af_nicole: "cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a",
  af_nova: "18778272caa0d0eebaea251c35fd635f038434f9eee5e691d02a174bd328414f",
  af_river: "00a2bcf82b1d86e8f19902ede58c65ccf6c0e43b44b7d74fad54e5d8933c9c30",
  af_sarah: "4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a",
  af_sky: "4435255c9744f3f31659e0d714ab7689bf65d9e77ec1cce060f083912614f0b9",
  am_adam: "162b035ed91cfc48b6046982184c645f72edcdd1b82843347f605d7bf7b15716",
  am_echo: "3968b92c3c4cd1c4416dbded36c13eaa388a90d5788d02a13e4d781f5f8cf3c3",
  am_eric: "e8b5be17edd1e3636901ce7598baafe2dc8dd8ff707a0c23bf9e461add7e2832",
  am_fenrir: "c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43",
  am_liam: "52403be32fd047c6a44517cb0bcd6b134f2a18baa73e70ef41651e0eab921ade",
  am_michael: "1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1",
  am_onyx: "da5d135b424164916d75a68ffb4c2abce3d7d5ccc82dd1ee6cf447ce286145e6",
  am_puck: "fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0",
  am_santa: "61150cf726ab6c5ed7a99f90a304f91f5a72c00c592e89ec94e5df11c319227a",
  bf_alice: "08afa6ba24da61ea5e8efa139e5aadc938d83f0a6da5a900adaf763ac1da5573",
  bf_emma: "669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73",
  bf_isabella: "3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f",
  bf_lily: "5e0ee32ebe64a467124976b14e69590746f1c4ce41a12b587a50c862edfea335",
  bm_daniel: "6b3194bbceffb746733cbc22c8f593dd44e401a71d53895a2dca891bc595a1e8",
  bm_fable: "f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1",
  bm_george: "c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc",
  bm_lewis: "b8f671cef828c30e66fdf0b0756a76bba58f6bb3398cbbf27058642acbcedb97",
} as const

/** Kokoro's English voices: `af_`/`am_` American women and men, `bf_`/`bm_` British. */
export type Voice = keyof typeof voiceFiles
export const voices: ReadonlyArray<Voice> = Struct.keys(voiceFiles)

const Tokenizer = Schema.fromJsonString(
  Schema.Struct({ model: Schema.Struct({ vocab: Schema.Record(Schema.String, Schema.Int) }) }),
)

// Kokoro's own touches on espeak-ng's reading, from kokoro-js.
const retouch = (phonemes: string, accent: "en-us" | "en-gb") => {
  const touched = phonemes
    .replaceAll("kəkˈoːɹoʊ", "kˈoʊkəɹoʊ")
    .replaceAll("kəkˈɔːɹəʊ", "kˈəʊkəɹəʊ")
    .replaceAll("ʲ", "j")
    .replaceAll("r", "ɹ")
    .replaceAll("x", "k")
    .replaceAll("ɬ", "l")
    .replaceAll(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, " ")
    .replaceAll(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, "z")
  return (accent === "en-us" ? touched.replaceAll(/(?<=nˈaɪn)ti(?!ː)/g, "di") : touched).trim()
}

const sampleRate = 24_000
const styleSize = 256
const breath = 0.2

// Budget after expansion. A placeholder can stand for many phonemes, and even
// one sentence can exceed the model window. Prefer sentence and word boundaries.
export const tokenGroups = (phonemes: string, vocab: ReadonlyMap<string, number>) => {
  const tokens = Array.from(phonemes).flatMap((symbol) => {
    const id = vocab.get(symbol)
    return id === undefined ? [] : [{ symbol, id }]
  })
  const groups: Array<Array<number>> = []
  const limit = 510
  for (let start = 0; start < tokens.length;) {
    let end = Math.min(start + limit, tokens.length)
    if (end < tokens.length) {
      let space = 0
      for (let index = end - 1; index > start; index--) {
        const symbol = tokens[index]?.symbol
        if (symbol === " " && space === 0) space = index + 1
        if (symbol === "." || symbol === "!" || symbol === "?") {
          end = index + 1
          space = 0
          break
        }
      }
      if (space > 0) end = space
    }
    groups.push(tokens.slice(start, end).map(({ id }) => id))
    start = end
  }
  return groups
}

const speak = Effect.fnUntraced(function* (directory: string, takes: ReadonlyArray<Model.Take>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const local = (file: string) => path.join(directory, file)
  const tokenizer = yield* fs
    .readFileString(local(files.tokenizer.path))
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Tokenizer)),
      Effect.mapError(Model.failed("Kokoro's tokenizer.json is not what corte expects")),
    )
  const vocab = new Map(Object.entries(tokenizer.model.vocab))
  const ort = yield* Model.runtime
  const session = yield* Model.session(ort, local(files.model.path))
  const styles = new Map<string, Float32Array>()
  for (const voice of new Set(takes.map((take) => take.voice))) {
    const bytes = yield* fs
      .readFile(local(`voices/${voice}.bin`))
      .pipe(Effect.mapError(Model.failed(`Cannot read Kokoro's voice ${voice}`)))
    styles.set(voice, Model.floats(bytes))
  }

  const say = Effect.fnUntraced(function* (
    text: string,
    ipa: ReadonlyArray<string>,
    style: Float32Array,
    accent: "en-us" | "en-gb",
    speed: number,
  ) {
    const unknown = English.unread(ipa, (symbol) => vocab.has(symbol))
    if (unknown.length > 0) {
      return yield* new SpeechError({
        message: `Kokoro has no phoneme for ${unknown.map((symbol) => `"${symbol}"`).join(", ")} in the IPA ${ipa.map((word) => `"${word}"`).join(", ")}: write it with the symbols espeak-ng writes, as "pˈɔːɹtkʌlɪs"`,
      })
    }
    const phonemes = retouch(yield* English.phonemes(text, accent, ipa), accent)
    const groups = tokenGroups(phonemes, vocab)
    if (groups.length === 0) {
      return yield* new SpeechError({
        message: `Kokoro found no readable phonemes in "${text}". Give it words or a pronunciation.`,
      })
    }
    const pieces = yield* Effect.forEach(groups, (group) => {
      const ids = [0, ...group, 0]
      const offset = styleSize * Math.min(Math.max(ids.length - 2, 0), 509)
      return Model.run(
        "Kokoro",
        session,
        {
          input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
          style: new ort.Tensor("float32", style.slice(offset, offset + styleSize), [1, styleSize]),
          speed: new ort.Tensor("float32", new Float32Array([speed]), [1]),
        },
        "waveform",
      )
    })
    return Model.join(pieces, sampleRate, breath)
  })

  return yield* Model.speak(takes, {
    sampleRate,
    breath,
    parts: (take) => Model.chunks(English.normalize(English.hold(take).text), 300),
    say: (part, take) => {
      const style = styles.get(take.voice)
      if (style === undefined) {
        return Effect.fail(new SpeechError({ message: `Kokoro's voice ${take.voice} did not load` }))
      }
      return say(part, English.hold(take).ipa, style, take.voice.startsWith("b") ? "en-gb" : "en-us", take.speed ?? 1)
    },
  })
})

export const model: Model.Model<"speed"> = {
  acts: ["speed"],
  name: "kokoro",
  takes: 2,
  title: "Kokoro 82M",
  description: "English with 28 American and British voices, the most natural; reads through phonemizer",
  license: "Apache-2.0",
  repository,
  revision,
  files: [
    ...Object.values(files),
    ...voices.map((voice) => ({ path: `voices/${voice}.bin`, size: 522_240, sha256: voiceFiles[voice] })),
  ],
  packages: ["onnxruntime-node", "phonemizer"],
  voices,
  languages: ["en"],
  voice: "af_heart",
  language: "en",
  reads: ["ipa"],
  speak,
}
