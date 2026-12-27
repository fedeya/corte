import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, Duration, Effect, FileSystem } from "effect"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Mix, Moment, Speech, Tempo, Video } from "corte-video"
import { clipsOf, stripsOf } from "../../../tests/fixtures/mix.ts"
import { services } from "../../../tests/support.ts"

// A film's voices: roles cast by Layers, lines said in film time, their takes asked for between
// runs of the layout, and heard in the mix with their captions.

const video = { width: 40, height: 20, fps: 10 }
const at = (seconds: number) => Moment.makeUnsafe(Duration.seconds(seconds))
const seconds = (moment: Moment.Moment) => Moment.toSeconds(moment)

const Black = Video.view({ name: "Black", view: (h) => h.group() })

class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
class Fox extends Speech.Voice<Fox>()("film/Fox", { speaker: "FOX" }) {}

// A take a tenth of a second per character, at 24 kHz: a tone, so it's heard.
const takeOf = (text: string, speed = 1) => {
  const samples = Math.round((24_000 * text.length) / 10 / speed)
  const tone = stereoPcm16(24_000, samples)
  for (let i = 0; i < samples; i++) tone.write(i, 8000, 8000)
  return tone.bytes
}

// A voice that says each line as `takeOf` does, and keeps what it was asked, call by call.
const fake = (asked: Array<ReadonlyArray<string>>, language?: string): Speech.Voice.Implementation<"speed"> => ({
  acts: ["speed"],
  ...(language === undefined ? {} : { language }),
  speak: (lines) =>
    Effect.sync(() => {
      asked.push(lines.map(({ text }) => text))
      return lines.map(({ text, speed }) => takeOf(text, speed))
    }),
})

class Paced extends Speech.Voice<Paced>()("film/Paced", { acts: ["speed"] }) {}
const speedOptions = { speed: 1.2 }
export const paceTypes = (mixed: "kokoro" | "chatterbox", compatible: "kokoro" | "kitten-nano") => [
  Paced.toLayer(Speech.model(compatible)),
  Paced.toLayer(Speech.model("supertonic-3")),
  Paced.say("Hi.", speedOptions satisfies Speech.Voice.SayOptions<"speed">),
  Paced.take("Hi.", speedOptions satisfies Speech.Voice.TakeOptions<"speed">),
  // @ts-expect-error Chatterbox sets its own synthesis pace
  Paced.toLayer(Speech.model("chatterbox")),
  // @ts-expect-error Qwen sets its own synthesis pace
  Paced.toLayer(Speech.model("qwen3-tts")),
  // @ts-expect-error regional lexicons do not expand a model's supported languages
  Speech.model("kokoro", { language: "en-GB" }),
  // @ts-expect-error every possible engine must support speed
  Paced.toLayer(Speech.model(mixed)),
  // @ts-expect-error selecting between two casts must be as safe as selecting a model by name
  Paced.toLayer(mixed === "kokoro" ? Speech.model("kokoro") : Speech.model("chatterbox")),
  // @ts-expect-error an engine chosen at runtime may keep its own pace
  Speech.model(mixed, { speed: 1.2 }),
]

it.effect("rejects saved speed on a voice that never declared it before synthesis", () =>
  Effect.gen(function* () {
    const asked: Array<ReadonlyArray<string>> = []
    for (const action of [
      // @ts-expect-error saved options still require a voice that declares speed
      Effect.asVoid(Narrator.say("Cut.", speedOptions)),
      // @ts-expect-error takes use the same synthesis contract
      Effect.asVoid(Narrator.take("Cut.", speedOptions)),
    ]) {
      const outcome = yield* Effect.flip(
        Film.layout(Film.shot(Black, Effect.andThen(action, Effect.sleep("1 second")))).pipe(
          Effect.provide(Narrator.toLayer(fake(asked))),
        ),
      )
      expect(outcome.message).toContain('declare acts: ["speed"]')
    }
    expect(asked).toEqual([])
  }),
)

describe("Speech.Voice", () => {
  it.effect("asks for every take a run met, a voice's all at once, and lays the film out with their lengths", () =>
    Effect.gen(function* () {
      const narrator: Array<ReadonlyArray<string>> = []
      const fox: Array<ReadonlyArray<string>> = []
      const said: Array<Speech.Voice.Said> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          const pampas = yield* Paced.say("The pampas.")
          const fine = yield* Fox.say("¿Todo bien?", { caption: "You good?" })
          said.push(pampas, fine, yield* Paced.say("Flat.", { speed: 2 }))
        }),
      )
      const { timing, takes } = yield* Film.layout(timeline).pipe(
        Effect.provide([Paced.toLayer(fake(narrator, "en")), Fox.toLayer(fake(fox, "es"))]),
      )
      // One call a voice, between the first run and the second, which met every take.
      expect(narrator).toEqual([["The pampas.", "Flat."]])
      expect(fox).toEqual([["¿Todo bien?"]])
      // 11 characters, 1.1 s; 11 more; 5 at twice the pace, 0.25 s.
      expect(said.slice(-3).map(({ start, end }) => [seconds(start), seconds(end)])).toEqual([
        [0, 1.1],
        [1.1, 2.2],
        [2.2, 2.45],
      ])
      expect(seconds(timing.end)).toBe(2.45)
      expect(
        timing.lines.map(({ voice, speaker, text, caption, language }) => ({
          voice,
          speaker,
          text,
          caption,
          language,
        })),
      ).toEqual([
        { voice: "film/Paced", speaker: undefined, text: "The pampas.", caption: "The pampas.", language: "en" },
        { voice: "film/Fox", speaker: "FOX", text: "¿Todo bien?", caption: "You good?", language: "es" },
        { voice: "film/Paced", speaker: undefined, text: "Flat.", caption: "Flat.", language: "en" },
      ])
      expect(timing.lines.map(({ take }) => takes.get(take)?.length)).toEqual([
        takeOf("The pampas.").length,
        takeOf("¿Todo bien?").length,
        takeOf("Flat.", 2).length,
      ])
    }),
  )

  it.effect("goes on at once with `wait: false`, and cuts a line where it's interrupted or stopped", () =>
    Effect.gen(function* () {
      const times: Array<ReadonlyArray<number>> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          // Ten letters, a second: the fox talks over it, and it goes on at once.
          const over = yield* Narrator.say("Ten letter", { wait: false })
          times.push([seconds(over.start), seconds(over.end), seconds(yield* Film.now)])
          yield* Effect.sleep("0.2 seconds")
          // Twelve characters, cut at half a second, as a shot raced against a pause is.
          yield* Effect.race(Fox.say("Eleven chars"), Effect.sleep("0.5 seconds"))
          yield* Effect.sleep("0.3 seconds")
          // Ten letters again, stopped at 0.4 seconds.
          const stopped = yield* Narrator.say("Ten again.", { wait: false })
          yield* Effect.sleep("0.4 seconds")
          yield* stopped.stop
          yield* Effect.sleep("0.1 seconds")
        }),
      )
      const { timing } = yield* Film.layout(timeline).pipe(
        Effect.provide([Narrator.toLayer(fake([])), Fox.toLayer(fake([]))]),
      )
      expect(times.at(-1)).toEqual([0, 1, 0])
      expect(timing.lines.map(({ text, start, end }) => [text, seconds(start), seconds(end)])).toEqual([
        ["Ten letter", 0, 1],
        ["Eleven chars", 0.2, 0.7],
        ["Ten again.", 1, 1.4],
      ])
      expect(timing.problems).toEqual([])
    }),
  )

  it.effect("reports a line past the film's end, and a voice that talks over itself", () =>
    Effect.gen(function* () {
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("One two three", { wait: false })
          yield* Effect.sleep("0.5 seconds")
          yield* Narrator.say("Four", { wait: false })
          yield* Effect.sleep("0.5 seconds")
        }),
      )
      const { timing } = yield* Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer(fake([]))))
      expect(timing.problems).toEqual([
        { _tag: "LinePastEnd", voice: "film/Narrator", text: "One two three", end: at(1.3) },
        { _tag: "LinesOverlap", voice: "film/Narrator", first: "One two three", second: "Four", at: at(0.5) },
      ])
    }),
  )

  it.effect("fails when every run meets new lines, as one whose text changes from run to run does", () =>
    Effect.gen(function* () {
      let runs = 0
      const timeline = Film.shot(
        Black,
        Effect.suspend(() => {
          runs++
          return Narrator.say(`Take ${runs}`)
        }),
      )
      const error = yield* Effect.flip(Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer(fake([])))))
      expect(runs).toBe(8)
      expect(error.reason._tag).toBe("TakesKeepChangingError")
      expect(error.message).toBe(
        `Each of the timeline's 8 runs met lines it had no take for, the last "Take 8": what a line says mustn't change from one run to the next, as it does when it depends on how long other lines last`,
      )
    }),
  )

  it.effect("names the voice and the line it couldn't say, when one engine plays two voices too", () =>
    Effect.gen(function* () {
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("Hello.")
          yield* Fox.say("Hola.")
        }),
      )
      const busy = { _tag: "Busy", message: "Studio is busy" }
      const failing: Speech.Voice.Implementation<never, typeof busy> = { speak: () => Effect.fail(busy) }
      const error = yield* Effect.flip(
        Film.layout(timeline).pipe(Effect.provide([Narrator.toLayer(failing), Fox.toLayer(failing)])),
      )
      expect(error.reason._tag).toBe("UnsaidError")
      if (error.reason._tag === "UnsaidError") {
        expect(error.reason.cause).toBe(busy)
        expect(error.reason.lines).toEqual(["Hello."])
      }
      expect(error.message).toBe('"film/Narrator" couldn\'t say "Hello.": Studio is busy')
    }),
  )

  it.effect("fails on a take that isn't a WAV, one whose format is cut short or whose rate is 0 included", () =>
    Effect.gen(function* () {
      // RIFF, WAVE and a format chunk's name, but none of its 16 bytes.
      const cut = new Uint8Array(20)
      cut.set(new TextEncoder().encode("RIFF"), 0)
      cut.set(new TextEncoder().encode("WAVEfmt "), 8)
      const still = Speech.wav({ sampleRate: 0, channels: [new Float32Array(480)] })
      for (const take of [cut, still]) {
        const error = yield* Effect.flip(
          Film.layout(Film.shot(Black, Narrator.say("Hello."))).pipe(
            Effect.provide(Narrator.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => take)) })),
          ),
        )
        expect(error.reason._tag).toBe("UnsaidError")
        expect(error.message).toBe(
          '"film/Narrator" couldn\'t say "Hello.": its voice\'s take isn\'t a WAV corte reads: 16-bit PCM or 32-bit float samples, at a sample rate above 0, as Speech.wav writes',
        )
      }
    }),
  )

  it.effect("fails on two voices with one key, which the film can't tell apart", () =>
    Effect.gen(function* () {
      class Copy extends Speech.Voice<Copy>()("film/Narrator", { speaker: "COPY" }) {}
      const asked: Array<ReadonlyArray<string>> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("From the narrator.")
          yield* Copy.say("From the copy.")
        }),
      )
      const error = yield* Effect.flip(
        Film.layout(timeline).pipe(Effect.provide([Narrator.toLayer(fake(asked)), Copy.toLayer(fake(asked))])),
      )
      expect(error.reason._tag).toBe("DuplicateNameError")
      expect(error.message).toBe(
        'Two different voices are named "film/Narrator": the film finds each by its name, so make each once and give it a name of its own',
      )
      // It fails on the first run, before any take is asked for.
      expect(asked).toEqual([])
    }),
  )

  it.effect("fails on a voice cast again inside the film: another actor is another voice", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("Hello there.")
          yield* Narrator.say("Hello there.").pipe(Effect.provide(Narrator.toLayer(fake(asked))))
        }),
      )
      const error = yield* Effect.flip(Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer(fake(asked)))))
      expect(error.message).toBe(
        '"film/Narrator" is cast twice in one film: cast each voice once, with Film.provide, and give another actor a voice of its own (in the shot "Black", at 1.2 s)',
      )
      expect(asked).toEqual([])
    }),
  )

  it.effect("fails on an empty line, a speed that isn't one, or a gain below zero", () =>
    Effect.gen(function* () {
      const cast = Effect.provide(Paced.toLayer(fake([])))
      const empty = yield* Effect.flip(Film.layout(Film.shot(Black, Paced.say(" "))).pipe(cast))
      expect(empty.message).toBe('"film/Paced" says an empty line: a line has words (in the shot "Black", at 0 s)')
      const still = yield* Effect.flip(Film.layout(Film.shot(Black, Paced.say("Hi.", { speed: 0 }))).pipe(cast))
      expect(still.message).toBe(
        '"film/Paced" says "Hi." at a speed of 0: a speed is a number above 0 (in the shot "Black", at 0 s)',
      )
      const quiet = yield* Effect.flip(Film.layout(Film.shot(Black, Paced.say("Hi.", { gain: -1 }))).pipe(cast))
      expect(quiet.message).toBe(
        '"film/Paced" says "Hi." at a gain of -1: a gain is a number from 0 up (in the shot "Black", at 0 s)',
      )
      // A run that can't be a film whatever its takes asks for none: a cloud voice isn't paid for nothing.
      const asked: Array<ReadonlyArray<string>> = []
      const before = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Paced.say("Too quiet.", { gain: -1 })
          yield* Paced.say("Fine.")
        }),
      )
      yield* Effect.flip(Film.layout(before).pipe(Effect.provide(Paced.toLayer(fake(asked)))))
      expect(asked).toEqual([])
      // Refused after a line met without its take, it may be the guess's: the takes are said, and the
      // run that has them refuses it.
      const after = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Paced.say("Fine.")
          yield* Paced.say("Too quiet.", { gain: -1 })
        }),
      )
      const late = yield* Effect.flip(Film.layout(after).pipe(Effect.provide(Paced.toLayer(fake(asked)))))
      expect(asked).toEqual([["Fine."]])
      expect(late.reason).toMatchObject({ _tag: "InvalidValueError", what: "gain", shot: "Black" })
    }),
  )

  it.effect("fails on a model's pace that isn't one, naming the line, before a model loads", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const cast = Narrator.toLayer(Speech.model("kokoro", { speed: 0 }))
      const error = yield* Effect.flip(
        Film.layout(Film.shot(Black, Narrator.say("Hello."))).pipe(
          Effect.provide(cast),
          Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ CORTE_CACHE: directory })),
        ),
      )
      expect(error.message).toBe(
        '"film/Narrator" couldn\'t say "Hello.": "Hello." is said at a speed of 0: a speed is a number above 0',
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})

class Villain extends Speech.Voice<Villain>()("film/Villain", { speaker: "VORGOTH", acts: ["intensity"] }) {}

// An engine that acts an intensity, and keeps what it was asked, as "text @ intensity".
const actor = (asked: Array<string>): Speech.Voice.Implementation<"intensity"> => ({
  speak: (lines) =>
    Effect.sync(() =>
      lines.map(({ text, intensity }) => {
        asked.push(`${text} @ ${intensity}`)
        return takeOf(text)
      }),
    ),
})

describe("A voice that acts", () => {
  // `actor` is typed as acting an intensity and lists no `acts`: the type is what casts it.
  it.effect("hands each line's intensity to what plays it, a take for each, and none to a line that sets none", () =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Villain.say("People of Earth.", { intensity: 0.4 })
          yield* Villain.say("People of Earth.", { intensity: 2 })
          yield* Villain.say("People of Earth.")
        }),
      )
      const { timing, takes } = yield* Film.layout(timeline).pipe(Effect.provide(Villain.toLayer(actor(asked))))
      expect(asked).toEqual(["People of Earth. @ 0.4", "People of Earth. @ 2", "People of Earth. @ undefined"])
      expect(new Set(timing.lines.map(({ take }) => take)).size).toBe(3)
      expect(takes.size).toBe(3)
      // Captions show the words, however they're acted.
      expect(timing.lines.map(({ caption }) => caption)).toEqual(Array(3).fill("People of Earth."))
    }),
  )

  it.effect("fails on an intensity outside 0 to 2, and on one asked of a voice that doesn't act it", () =>
    Effect.gen(function* () {
      const loud = yield* Effect.flip(
        Film.layout(Film.shot(Black, Villain.say("Die.", { intensity: 3 }))).pipe(
          Effect.provide(Villain.toLayer(actor([]))),
        ),
      )
      expect(loud.message).toBe(
        '"film/Villain" says "Die." at an intensity of 3: an intensity goes from 0, flat, through 1, the voice\'s own, to 2 (in the shot "Black", at 0 s)',
      )
      // The type checker catches saved options too. Untyped callers still get a useful error.
      const acted: Speech.Voice.SayOptions & Speech.Voice.Acted = { intensity: 1.5 }
      const flat = yield* Effect.flip(
        // @ts-expect-error saved options still require a voice that acts them
        Film.layout(Film.shot(Black, Narrator.say("Hello.", acted))).pipe(Effect.provide(Narrator.toLayer(fake([])))),
      )
      expect(flat.message).toBe(
        '"film/Narrator" says "Hello." at an intensity of 1.5, but its voice doesn\'t act one: declare acts: ["intensity"] on its class, or leave intensity out (in the shot "Black", at 0 s)',
      )
    }),
  )
})

class Ghost extends Speech.Voice<Ghost>()("film/Ghost", { acts: ["direction", "intensity"] }) {}

// An engine that takes a direction and an intensity, and keeps what it was asked.
const director = (asked: Array<string>): Speech.Voice.Implementation<"direction" | "intensity"> => ({
  speak: (lines) =>
    Effect.sync(() =>
      lines.map(({ text, direction, intensity }) => {
        asked.push(`${text} (${direction ?? "-"}) @ ${intensity}`)
        return takeOf(text)
      }),
    ),
})

describe("A voice that's directed", () => {
  it.effect("hands each line's direction to what plays it, a take for each, the caption its words", () =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Ghost.say("Still here.", { direction: "whispering, from far away" })
          yield* Ghost.say("Still here.", { direction: "screaming" })
          yield* Ghost.say("Still here.", { direction: "screaming", intensity: 2 })
          yield* Ghost.say("Still here.", { intensity: 2 })
          yield* Ghost.say("Still here.")
        }),
      )
      const { timing, takes } = yield* Film.layout(timeline).pipe(Effect.provide(Ghost.toLayer(director(asked))))
      expect(asked).toEqual([
        "Still here. (whispering, from far away) @ undefined",
        "Still here. (screaming) @ undefined",
        "Still here. (screaming) @ 2",
        "Still here. (-) @ 2",
        "Still here. (-) @ undefined",
      ])
      expect(takes.size).toBe(5)
      expect(timing.lines.map(({ caption }) => caption)).toEqual(Array(5).fill("Still here."))
    }),
  )

  it.effect("fails on an empty direction, and on one asked of a voice that doesn't take one", () =>
    Effect.gen(function* () {
      const empty = yield* Effect.flip(
        Film.layout(Film.shot(Black, Ghost.say("Boo.", { direction: " " }))).pipe(
          Effect.provide(Ghost.toLayer(director([]))),
        ),
      )
      expect(empty.message).toBe(
        '"film/Ghost" says "Boo." with an empty direction: a direction says how it\'s said, "whispering", or leave it out (in the shot "Black", at 0 s)',
      )
      const directed: Speech.Voice.SayOptions & Speech.Voice.Acted = { direction: "whispering" }
      const flat = yield* Effect.flip(
        // @ts-expect-error saved options still require a voice that acts them
        Film.layout(Film.shot(Black, Villain.say("Die.", directed))).pipe(Effect.provide(Villain.toLayer(actor([])))),
      )
      expect(flat.message).toBe(
        '"film/Villain" says "Die." directed "whispering", but its voice doesn\'t take a direction: declare acts: ["direction"] on its class, or leave direction out (in the shot "Black", at 0 s)',
      )
    }),
  )
})

class Narrador extends Speech.Voice<Narrador>()("film/Narrador") {}

// An engine that keeps what it was given: the said text, and each pronounced word in its parts.
const reader = (
  asked: Array<string>,
  options: { readonly language?: string; readonly reads?: ReadonlyArray<"ipa">; readonly lexicon?: Speech.Words } = {},
): Speech.Voice.Implementation => ({
  ...options,
  speak: (lines) =>
    Effect.sync(() =>
      lines.map(({ text, parts }) => {
        const words = (parts ?? []).flatMap((part) =>
          typeof part === "string" ? [] : [`${part.written}=${part.alias ?? "-"}/${part.ipa ?? "-"}`],
        )
        asked.push(words.length === 0 ? text : `${text} [${words.join(" ")}]`)
        return takeOf(text)
      }),
    ),
})

const lexicon = Speech.lexicon({
  es: { shadow: { alias: "chádou" }, AWS: { alias: "a doble ve ese" }, "pull request": { alias: "pul ricuést" } },
  en: { Portcullis: { ipa: "pɔːtˈkʌlɪs" } },
})

describe("A word said as a film says it", () => {
  it.effect("gives the voice each word of its language's lexicon as its alias, and keeps the words as written", () =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrador.say("El shadow corre en AWS, y el shadows no.")
          yield* Narrador.say("Abrí un pull request.")
          yield* Narrador.say("La sombra.")
        }),
      )
      const { timing } = yield* Film.layout(timeline).pipe(
        Effect.provide([lexicon, Narrador.toLayer(reader(asked, { language: "es" }))]),
      )
      expect(asked).toEqual([
        "El chádou corre en a doble ve ese, y el shadows no. [shadow=chádou/- AWS=a doble ve ese/-]",
        "Abrí un pul ricuést. [pull request=pul ricuést/-]",
        "La sombra.",
      ])
      expect(timing.lines.map(({ caption }) => caption)).toEqual([
        "El shadow corre en AWS, y el shadows no.",
        "Abrí un pull request.",
        "La sombra.",
      ])
      expect(timing.lines.map(({ said }) => said)).toEqual([
        "El chádou corre en a doble ve ese, y el shadows no.",
        "Abrí un pul ricuést.",
        undefined,
      ])
      expect(timing.lines[0]?.pronounced).toEqual([
        { word: "shadow", alias: "chádou" },
        { word: "AWS", alias: "a doble ve ese" },
      ])
    }),
  )

  it.effect("matches private, historical and extended language tags", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      for (const [key, language] of [
        ["X-Corte", "x-corte"],
        ["i-klingon", "tlh"],
        ["zh-yue-HK", "ZH-YUE-hk"],
      ] as const) {
        yield* Film.layout(Film.shot(Black, Narrador.say("AWS"))).pipe(
          Effect.provide([
            Speech.lexicon({ [key]: { AWS: { alias: "cloud" } } }),
            Narrador.toLayer(fake(asked, language)),
          ]),
        )
      }
      expect(asked.flat()).toEqual(["cloud", "cloud", "cloud"])
    }),
  )

  it.effect("inherits individual words from the base language", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      yield* Film.layout(Film.shot(Black, Narrador.say("AWS"))).pipe(
        Effect.provide([Speech.lexicon({ pt: { AWS: { alias: "nuvem" } } }), Narrador.toLayer(fake(asked, "pt-BR"))]),
      )
      expect(asked).toEqual([["nuvem"]])
    }),
  )

  it.effect("canonicalizes language tags and keeps regional, phrase, cast and explicit priorities", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const dictionary = Speech.lexicon({
        EN: { AWS: { alias: "cloud" }, "pull request": { alias: "review" }, pull: { alias: "move" } },
        "EN-gb": { AWS: { alias: "British" }, cast: { alias: "wrong" } },
        "en-US": { AWS: { alias: "American" } },
      })
      for (const language of ["en-GB", "EN-us", "en-AU"]) {
        const voice = { ...fake(asked, language), lexicon: { cast: { alias: "role" } } }
        yield* Film.layout(
          Film.shot(Black, Narrador.say(["AWS pull request cast ", Speech.word("AWS", { alias: "once" })])),
        ).pipe(Effect.provide([dictionary, Narrador.toLayer(voice)]))
      }
      expect(asked.flat()).toEqual(["British review role once", "American review role once", "cloud review role once"])
      const invalid = yield* Effect.flip(
        Film.layout(Film.shot(Black, Narrador.say("AWS"))).pipe(
          Effect.provide([dictionary, Narrador.toLayer(fake(asked, "pt_BR"))]),
        ),
      )
      expect(invalid.message).toContain("BCP 47")
      const duplicate = Speech.lexicon({ "en-US": {}, "EN-us": {} })
      const error = yield* Effect.flip(Film.layout(Film.shot(Black, Effect.void)).pipe(Effect.provide(duplicate)))
      expect(error.message).toContain("en-US")
    }),
  )

  it.effect("matches whole words across text fragments and respects explicit and cast readings", () =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrador.say(["shadow", "s"])
          yield* Narrador.say(["shadow", Speech.word("s", { alias: "z" })])
          yield* Narrador.say(["sha", "dow, pull ", "request, ", Speech.word("AWS", { alias: "A W S" }), "."])
        }),
      )
      const cast = Narrador.toLayer(
        reader(asked, { language: "es", lexicon: { shadow: { alias: "shado" }, AWS: { alias: "otro" } } }),
      )
      yield* Film.layout(timeline).pipe(Effect.provide([lexicon, cast]))
      expect(asked).toEqual([
        "shadows",
        "shadowz [s=z/-]",
        "shado, pul ricuést, A W S. [shadow=shado/- pull request=pul ricuést/- AWS=A W S/-]",
      ])
    }),
  )

  it.effect("lets a cast's lexicon win over the film's, and a word in a line over both", () =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrador.say("El shadow.")
          yield* Narrador.say(["El ", Speech.word("shadow", { alias: "shádo" }), "."])
        }),
      )
      const cast = Narrador.toLayer(reader(asked, { language: "es", lexicon: { shadow: { alias: "shadou" } } }))
      const { takes } = yield* Film.layout(timeline).pipe(Effect.provide([lexicon, cast]))
      expect(asked).toEqual(["El shadou. [shadow=shadou/-]", "El shádo. [shadow=shádo/-]"])
      expect(takes.size).toBe(2)
    }),
  )

  it.effect("gives an engine that reads IPA a word's phonemes, and refuses one by IPA only to one that doesn't", () =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      const timeline = Film.shot(Black, Effect.asVoid(Narrator.say("Welcome to Portcullis.")))
      yield* Film.layout(timeline).pipe(
        Effect.provide([lexicon, Narrator.toLayer(reader(asked, { language: "en", reads: ["ipa"] }))]),
      )
      expect(asked).toEqual(["Welcome to Portcullis. [Portcullis=-/pɔːtˈkʌlɪs]"])
      const unread = yield* Effect.flip(
        Film.layout(timeline).pipe(Effect.provide([lexicon, Narrator.toLayer(reader([], { language: "en" }))])),
      )
      expect(unread.message).toBe(
        '"film/Narrator" says "Portcullis" in "Welcome to Portcullis." by its IPA only, but its cast reads text: give it an alias too, { alias: "…", ipa: "pɔːtˈkʌlɪs" } (in the shot "Black", at 0 s)',
      )
    }),
  )

  it.effect(
    "refuses a lexicon word in a line whose cast has no language, and a lexicon that doesn't say what it is",
    () =>
      Effect.gen(function* () {
        const timeline = Film.shot(Black, Effect.asVoid(Narrator.say("Hello from AWS.")))
        const lost = yield* Effect.flip(
          Film.layout(timeline).pipe(Effect.provide([lexicon, Narrator.toLayer(reader([]))])),
        )
        expect(lost.message).toBe(
          '"film/Narrator" says "Hello from AWS.", which has a word of the film\'s "es" lexicon, but its cast has no language to say it in: give the cast a language (in the shot "Black", at 0 s)',
        )
        const refusal = (languages: Parameters<typeof Speech.lexicon>[0]) =>
          Effect.flip(Film.layout(Film.shot(Black, Effect.void)).pipe(Effect.provide(Speech.lexicon(languages)))).pipe(
            Effect.map(({ message }) => message),
          )
        expect(yield* refusal({ en_US: { AWS: { alias: "A W S" } } })).toBe(
          'Speech.lexicon has the language "en_US": use a BCP 47 tag such as "en" or "pt-BR"',
        )
        expect(yield* refusal({ en: { Portcullis: { alias: "pɔːtˈkʌlɪs" } } })).toBe(
          'Speech.lexicon\'s "en" gives "Portcullis" the alias "pɔːtˈkʌlɪs", which is written in IPA: write it as { ipa: "pɔːtˈkʌlɪs" }, or respell it in letters',
        )
        expect(yield* refusal({ en: { " ": { alias: "x" } } })).toBe(
          'Speech.lexicon\'s "en" has an empty word: write the word as lines write it',
        )
      }),
  )

  it.effect(
    "keeps the key of a take with no pronounced word, and says a line again when its word's pronunciation changes",
    () =>
      Effect.gen(function* () {
        const timeline = Film.shot(Black, Effect.asVoid(Narrador.say("El shadow.")))
        const cast = Narrador.toLayer(reader([], { language: "es" }))
        const plain = yield* Film.layout(timeline).pipe(Effect.provide(cast))
        const withLexicon = yield* Film.layout(timeline).pipe(Effect.provide([lexicon, cast]))
        const other = yield* Film.layout(timeline).pipe(
          Effect.provide([Speech.lexicon({ es: { shadow: { alias: "shádo" } } }), cast]),
        )
        expect(plain.timing.lines[0]?.take).toBe(JSON.stringify(["film/Narrador", "El shadow.", null]))
        expect(new Set([plain, withLexicon, other].map(({ timing }) => timing.lines[0]?.take)).size).toBe(3)
      }),
  )
})

describe("A line that ends on a mark", () => {
  const spans = (layout: { readonly timing: Film.Timing }) =>
    layout.timing.lines.map(({ start, end }) => [
      Number(Moment.toSeconds(start).toFixed(3)),
      Number(Moment.toSeconds(end).toFixed(3)),
    ])
  const at = (seconds: number) => Moment.makeUnsafe(Duration.seconds(seconds))
  // "Twenty letters here." is a take of 2 s: takeOf says ten characters a second.
  const said = (
    end: Speech.Voice.SayOptions["end"],
    voice: Speech.Voice.Implementation | Speech.Voice.Implementation<"speed"> = fake([]),
  ) =>
    Film.layout(Film.shot(Black, Effect.asVoid(Narrator.say("Twenty letters here.", { end })))).pipe(
      Effect.provide(Narrator.toLayer(voice)),
    )
  // A voice whose takes are kept whole, each with half a second of quiet after it.
  const trailing: Speech.Voice.Implementation = {
    trim: false,
    speak: (lines) =>
      Effect.sync(() =>
        lines.map(({ text }) => {
          const samples = (24_000 * text.length) / 10
          const tone = stereoPcm16(24_000, samples + 12_000)
          for (let i = 0; i < samples; i++) tone.write(i, 8000, 8000)
          return tone.bytes
        }),
      ),
  }

  it.effect("starts it as long before the mark as its take lasts, as its voice said it, and waits for the mark", () =>
    Effect.gen(function* () {
      const natural = yield* said(undefined)
      expect(spans(natural)).toEqual([[0, 2]])
      const placed = yield* said(at(3))
      expect(spans(placed)).toEqual([[1, 3]])
      expect(placed.timing.lines[0]?.playbackSpeed).toBeUndefined()
      // The shot that says it lasts until the mark.
      expect(Moment.toSeconds(placed.timing.shots[0]?.end ?? Moment.zero)).toBe(3)
      // Its end is its last sound: the quiet after a take isn't part of what lands on the mark.
      expect(spans(yield* said(undefined, trailing))).toEqual([[0, 2.5]])
      expect(spans(yield* said(at(3), trailing))).toEqual([[1, 3]])
    }),
  )

  for (const unavailable of [false, true]) {
    it.effect(`never asks a discarded ${unavailable ? "unavailable" : "metered"} voice to speak`, () =>
      Effect.gen(function* () {
        const asked: Array<ReadonlyArray<string>> = []
        const charged: Array<ReadonlyArray<string>> = []
        const timeline = Film.shot(
          Black,
          Effect.gen(function* () {
            // The first estimate is 0.8 s. The recording lasts only 0.4 s.
            const take = yield* Narrator.take("Cut.")
            if (Duration.toSeconds(take.length) > 0.5) yield* Fox.say("Fallback")
            else yield* take.say()
            yield* Narrator.say("Cut.")
          }),
        )
        const fallback = unavailable
          ? Fox.toLayer({ speak: () => Effect.fail(new Speech.SpeechError({ message: "unavailable" })) })
          : Fox.toLayer(fake(charged))
        const layout = yield* Film.layout(timeline).pipe(Effect.provide([Narrator.toLayer(fake(asked)), fallback]))
        expect(spans(layout)).toEqual([
          [0, 0.4],
          [0.4, 0.8],
        ])
        expect(asked).toEqual([["Cut."]])
        expect(charged).toEqual([])
      }),
    )
  }

  it.effect("removes a line stopped before its scheduled start", () =>
    Effect.gen(function* () {
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          const line = yield* Narrator.say("Cut.", { end: at(10), wait: false })
          yield* Effect.sleep("1 second")
          yield* line.stop
          yield* Effect.sleep("1 second")
        }),
      )
      const { timing } = yield* Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer(fake([]))))
      expect(timing.problems).toEqual([])
      expect(timing.lines).toEqual([])
    }),
  )

  it.effect("lands two voices on one mark, neither waiting for the other", () =>
    Effect.gen(function* () {
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            const count = yield* Narrator.say("Twenty letters here.", { end: at(4), wait: false })
            expect(Moment.toSeconds(count.start)).toBe(2)
            yield* Fox.say("Ten there.", { end: at(4) })
          }),
        ),
      ).pipe(Effect.provide([Narrator.toLayer(fake([])), Fox.toLayer(fake([]))]))
      expect(spans(layout)).toEqual([
        [2, 4],
        [3, 4],
      ])
      expect(layout.timing.problems).toEqual([])
    }),
  )

  it.effect("measures once, lands on the first bar with room and reuses the original after retiming", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            const take = yield* Narrator.take("Twenty letters here.")
            const hit = yield* Tempo.atOrAfter("bar", Moment.add(yield* Film.now, take.spokenLength))
            yield* take.say({ end: hit.at })
            const slow = yield* take.speed(0.8)
            yield* slow.say({ caption: "Slowly." })
            const fast = yield* slow.fit("1.8 seconds")
            yield* fast.say({ end: at(7) })
            yield* take.say({ caption: false })
          }),
        ),
      ).pipe(Effect.provide([Narrator.toLayer(fake(asked)), Tempo.layer({ bpm: 120 })]))
      expect(asked).toEqual([["Twenty letters here."]])
      expect(spans(layout)).toEqual([
        [0, 2],
        [2, 4.5],
        [5.2, 7],
        [7, 9],
      ])
      const [first, slow, fast, last] = layout.timing.lines
      expect(slow?.playbackSpeed).toBe(0.8)
      expect(slow?.caption).toBe("Slowly.")
      expect(fast?.playbackSpeed).toBeCloseTo(2 / 1.8)
      expect(first?.take).toEqual(last?.take)
      expect(last?.caption).toBeUndefined()
      expect(layout.takes.size).toBe(3)
    }),
  )

  it.effect("measures ordinary playback separately from the last sound", () =>
    Effect.gen(function* () {
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          const take = yield* Narrator.take("Twenty letters here.")
          expect(Duration.toSeconds(take.length)).toBe(2.5)
          expect(Duration.toSeconds(take.spokenLength)).toBe(2)
          yield* take.say()
          yield* take.say({ end: at(4.5) })
        }),
      )
      expect(spans(yield* Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer(trailing))))).toEqual([
        [0, 2.5],
        [2.5, 4.5],
      ])
    }),
  )

  it.effect("keeps the full pause when it fits, trims it before changing speed and measures both lengths", () =>
    Effect.gen(function* () {
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            const take = yield* Narrator.take("Twenty letters here.")
            const fits = yield* take.fit("3 seconds")
            expect(fits).toBe(take)
            yield* Effect.sleep(take.spokenLength)
            yield* Effect.sleep(take.length)
            yield* fits.say()
            const shorter = yield* take.fit("2.2 seconds")
            yield* shorter.say()
            const fastest = yield* take.fit("1.6 seconds")
            yield* fastest.say()
          }),
        ),
      ).pipe(Effect.provide(Narrator.toLayer(trailing)))
      expect(spans(layout)).toEqual([
        [4.5, 7],
        [7, 9.2],
        [9.2, 10.8],
      ])
      expect(layout.timing.lines.map((line) => line.playbackSpeed)).toEqual([undefined, undefined, 1.25])
    }),
  )

  it.effect("makes progress through more than eight successive measurements", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          for (let i = 0; i < 10; i++) {
            const take = yield* Narrator.take(String(i))
            expect(Duration.toSeconds(take.length)).toBe(0.1)
            yield* take.say()
          }
        }),
      )
      const layout = yield* Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer(fake(asked))))
      expect(asked.flat()).toEqual(Array.from({ length: 10 }, (_, i) => String(i)))
      expect(seconds(layout.timing.end)).toBe(1)
    }),
  )

  it.effect("keeps a measurement without playing it and uses it to place a different line", () =>
    Effect.gen(function* () {
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            const take = yield* Narrator.take("OneLongWord")
            yield* Narrator.say("Ten there.", { end: Moment.add(yield* Film.now, take.spokenLength) })
          }),
        ),
      ).pipe(Effect.provide(Narrator.toLayer(fake([]))))
      expect(layout.takes.size).toBe(2)
      expect(spans(layout)).toEqual([[0.1, 1.1]])
    }),
  )

  it.effect("composes adjustments without double processing or exceeding the original speed limit", () =>
    Effect.gen(function* () {
      const layout = yield* Film.layout(
        Film.shot(
          Black,
          Effect.gen(function* () {
            const take = yield* Narrator.take("Twenty letters here.")
            const slower = yield* take.speed(0.8)
            const normal = yield* slower.speed(1.25)
            yield* normal.say()
            const quick = yield* take.speed(1.25)
            yield* quick.say()
            yield* (yield* take.fit("1.6 seconds")).say()
          }),
        ),
      ).pipe(Effect.provide(Narrator.toLayer(fake([]))))
      expect(spans(layout)).toEqual([
        [0, 2],
        [2, 3.6],
        [3.6, 5.2],
      ])
      expect(layout.takes.size).toBe(2)
      expect(layout.timing.lines[1]?.take).toBe(layout.timing.lines[2]?.take)
    }),
  )

  it.effect("rejects invalid marks, spans and cumulative speeds with a typed error", () =>
    Effect.gen(function* () {
      const refuse = (change: (take: Speech.Voice.Take) => Effect.Effect<Speech.Voice.Take, Film.InvalidValueError>) =>
        Film.layout(Film.shot(Black, Effect.flatMap(Narrator.take("Twenty letters here."), change))).pipe(
          Effect.provide(Narrator.toLayer(fake([]))),
          Effect.flip,
          Effect.map(({ reason }) => reason),
        )
      expect(yield* refuse((t) => t.fit("1.5 seconds"))).toMatchObject({
        _tag: "InvalidValueError",
        what: "line",
        detail: expect.stringContaining("exceed 1.25"),
      })
      expect(yield* refuse((t) => t.fit("0 seconds"))).toMatchObject({
        detail: expect.stringContaining("positive finite"),
      })
      for (const rate of [0, 0.7, 1.26, Number.NaN, Infinity]) {
        expect(yield* refuse((t) => t.speed(rate))).toMatchObject({ detail: expect.stringContaining("combined speed") })
      }
      expect(yield* refuse((t) => Effect.flatMap(t.speed(1.2), (f) => f.speed(1.1)))).toMatchObject({
        detail: expect.stringContaining("combined speed"),
      })
      expect((yield* Effect.flip(said(at(1.5)))).message).toContain("start 0.5 s before now")
      expect((yield* Effect.flip(said(Moment.zero))).message).toContain("isn't after now")
    }),
  )

  it.effect("uses the declared pronunciation when a cast has no language and keeps ordinary letters", () =>
    Effect.gen(function* () {
      const asked: Array<ReadonlyArray<string>> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          const take = yield* Narrator.take(["Hello ", Speech.word("Joe", { alias: "garçon" }), "."])
          yield* take.say()
          yield* take.say()
        }),
      )
      const layout = yield* Film.layout(timeline).pipe(
        Effect.provide([Speech.lexicon({ es: { AWS: { alias: "otro" } } }), Narrator.toLayer(fake(asked))]),
      )
      expect(asked).toEqual([["Hello garçon."]])
      expect(layout.timing.lines.map((line) => line.caption)).toEqual(["Hello Joe.", "Hello Joe."])
    }),
  )
})

export const takeTypes = (take: Speech.Voice.Take) => {
  const options = { speed: 1.1, gain: 1, end: at(2), direction: "whisper" }
  return [
    // @ts-expect-error placement options are separate from synthesis
    Ghost.take("Boo.", options),
    // @ts-expect-error prepared audio cannot be redirected
    take.say(options),
    // @ts-expect-error the deadline is a moment, never an implicit speed adjustment
    Narrator.say("Hello.", { end: { by: at(2) } }),
    // @ts-expect-error a span must carry its unit
    take.fit(2),
    Ghost.take("Boo.", { direction: "whisper" }),
  ]
}

// A line is a string, or its parts, among them a word said as it says.
export const parted = Narrador.say(["Welcome to ", Speech.word("Portcullis", { ipa: "pɔːtˈkʌlɪs" }), "."])
// @ts-expect-error a pronunciation is an alias or an IPA, not a bare string
export const bare = Speech.word("Portcullis", "pɔːtˈkʌlɪs")

// A voice whose lines are directed is cast only with what takes a direction.
// @ts-expect-error an engine that acts only an intensity doesn't play a voice whose lines are directed
export const undirected = Ghost.toLayer(actor([]))
// @ts-expect-error Villain's lines aren't directed
export const undirectedLine = Villain.say("Die.", { direction: "whispering" })

// Chatterbox acts an intensity, for its cast and for each line, and copies a voice from a recording.
export const chatterbox = Villain.toLayer(
  Speech.model("chatterbox", { language: "es", intensity: 1.3, voice: new URL("./villain.wav", import.meta.url) }),
)

// A voice whose lines act is cast only with what acts them: the error names what's missing.
// @ts-expect-error Kokoro doesn't act an intensity
export const miscast = Villain.toLayer(Speech.model("kokoro", { voice: "am_onyx" }))
// @ts-expect-error an engine of your own that doesn't list it in `acts` doesn't either
export const forgot = Villain.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => takeOf("x"))) })
export const cast = Villain.toLayer(actor([]))
// A voice that asks for nothing takes no intensity, and any cast plays it.
// @ts-expect-error Narrator's lines don't act
export const unasked = Narrator.say("Hello.", { intensity: 1 })
export const anyCast = Narrator.toLayer(actor([]))
// A model takes an intensity for its cast only when it acts one.
// @ts-expect-error Kokoro doesn't act an intensity
export const flatModel = Speech.model("kokoro", { intensity: 1.2 })

describe("A film's voices in the mix", () => {
  it.effect("opens only the file chosen by the actual duration of a line", () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              const line = yield* Narrator.say("OneLongWord")
              const path = seconds(line.end) < 1 ? "./missing.png" : "../../../examples/showcase/assets/wave.png"
              yield* Assets.info(Assets.image("Card", new URL(path, import.meta.url)))
            }),
          ),
      }).pipe(Film.provide([Narrator.toLayer(fake([]))]))
      const prepared = yield* Film.prepare(film)
      expect(prepared.assets.images.size).toBe(1)
      expect(prepared.video.durationInFrames).toBe(11)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "plays each line's take from its moment, with its caption, speaker and script, under the dialogue's fades",
    () =>
      Effect.gen(function* () {
        const film = Film.make({
          video,
          defaultFont,
          timeline: () =>
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Effect.sleep("0.25 seconds")
                yield* Narrator.say("Hello.", { caption: false })
                yield* Effect.andThen(
                  Fox.say("Hola, vaca.", { caption: "Hi, cow." }),
                  Effect.sleep("0.5 seconds"),
                ).pipe(Mix.fade("dialogue", { to: 0.5, over: "0 seconds" }))
              }),
            ),
        }).pipe(Film.provide([Narrator.toLayer(fake([], "en")), Fox.toLayer(fake([], "es"))]))
        const prepared = yield* Film.prepare(film, undefined)
        // 0.25 + 0.6 + 1.1 + 0.5 seconds.
        expect(prepared.video.durationInFrames).toBe(25)
        const clips = clipsOf(prepared)
        expect(clips.map(({ startFrame, role, name }) => ({ startFrame, role, name }))).toEqual([
          { startFrame: 2, role: "dialogue", name: "film/Narrator" },
          { startFrame: 8, role: "dialogue", name: "film/Fox" },
        ])
        // What each line says and in what language, who says it and its caption, for listen and captions.
        expect(
          prepared.layout.timing.lines.map(({ text, language, speaker, caption }) => ({
            text,
            language,
            speaker,
            caption,
          })),
        ).toEqual([
          { text: "Hello.", language: "en", speaker: undefined, caption: undefined },
          { text: "Hola, vaca.", language: "es", speaker: "FOX", caption: "Hi, cow." },
        ])
        // The narrator starts half a frame into its frame, 1,200 samples of silence at 24 kHz; the fox
        // starts half a frame in too, under the fade, which halves the dialogue's sum after its filters.
        const [first, second] = clips
        if (first === undefined || second === undefined) return yield* Effect.die("no clips")
        const level = (bytes: Uint8Array, sample: number) =>
          new DataView(bytes.buffer, bytes.byteOffset).getInt16(44 + sample * 2, true)
        expect([level(first.wav, 1199), level(first.wav, 1200)]).toEqual([0, 8000])
        expect(level(second.wav, 1200 + 10)).toBe(8000)
        const gain = stripsOf(prepared).dialogue?.gain
        if (gain === undefined) return expect.fail("the dialogue's fade moves its gain")
        expect(gain(Moment.toSeconds(prepared.layout.timing.lines[1]?.start ?? Moment.zero))).toBe(0.5)
        expect(prepared.captions).toEqual([{ text: "Hi, cow.", speaker: "FOX", startFrame: 8, endFrame: 23 }])
        expect(prepared.warnings).toEqual([])
      }).pipe(Effect.provide(services)),
  )

  it.effect("plays a take at a rate whose samples fall between flicks, from the sample it starts on", () =>
    Effect.gen(function* () {
      // At 22,000 Hz a sample is 32,072.7… flicks.
      const tone = stereoPcm16(22_000, 2200)
      for (let i = 0; i < 2200; i++) tone.write(i, 8000, 8000)
      const film = Film.make({
        video,
        defaultFont,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Effect.sleep("0.10001 seconds")
              yield* Narrator.say("Hi.")
            }),
          ),
      }).pipe(Film.provide(Narrator.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => tone.bytes)) })))
      const prepared = yield* Film.prepare(film, undefined)
      const clip = clipsOf(prepared)[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      // Sample 2,201 is the first after 0.10001 s, one into frame 1, which starts on sample 2,200.
      expect(clip.startFrame).toBe(1)
      const view = new DataView(clip.wav.buffer, clip.wav.byteOffset)
      expect(view.getUint32(24, true)).toBe(22_000)
      expect([view.getInt16(44, true), view.getInt16(46, true)]).toEqual([0, 8000])
    }).pipe(Effect.provide(services)),
  )
})

// The type checker sees a voice that isn't cast: it stays in the film's requirements.
export const uncast = Film.make({ video, defaultFont, timeline: () => Film.shot(Black, Narrator.say("Hi.")) })
// @ts-expect-error `Narrator` isn't provided, and the command doesn't provide it
export const refused = Film.entry(uncast)
// A model's voices and languages are its own: a typo doesn't compile.
// @ts-expect-error Kokoro has no voice "af_hart"
export const typo = Speech.model("kokoro", { voice: "af_hart" })
// Cast with a model, it needs nothing but what the command provides.
export const accepted = Film.entry(uncast.pipe(Film.provide(Narrator.toLayer(Speech.model("kokoro")))))
