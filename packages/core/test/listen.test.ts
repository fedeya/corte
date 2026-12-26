import { expect, expectTypeOf, it } from "@effect/vitest"
import { Context, Duration, Effect, Layer } from "effect"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Film, Footage, Mix, Moment, Movie, Sound, Speech, Video } from "corte-video"
import { clearMargin } from "../src/render/plan.ts"
import { prepare } from "corte-video/Film"
import * as Loudness from "@corte/audio/Loudness"
import * as Words from "../src/speech/words.ts"
import { services } from "../../../tests/support.ts"

// Listening to a mix: its loudness as BS.1770 measures it, how far each voice stands over what
// plays under it, and what a model that hears makes of the lines.

const format = { width: 32, height: 16, fps: 10 }
const tone = (hertz: number, amplitude: number, seconds: number) =>
  Float32Array.from(
    { length: Math.round(48_000 * seconds) },
    (_, index) => amplitude * Math.sin((2 * Math.PI * hertz * index) / 48_000),
  )

const Black = Video.view({ name: "Black", view: (h) => h.group() })

/** A voice that says anything as these samples, in `language` when it says. */
const saying = (samples: Float32Array, language?: string) => ({
  ...(language === undefined ? {} : { language }),
  speak: (lines: ReadonlyArray<Speech.Voice.Line>) =>
    Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [samples] }))),
})

/** Four seconds of film, at 10 fps: forty frames, under what `play` plays. */
const movie = <R>(play: Effect.Effect<void, Film.InvalidValueError, R>) =>
  Film.make({
    video: format,
    defaultFont,
    timeline: () => Film.shot(Black, Effect.andThen(play, Film.until(Moment.makeUnsafe("4 seconds")))),
  })

/** Waits until `seconds` into the film. */
const at = (seconds: number) => Film.until(Moment.makeUnsafe(Duration.seconds(seconds)))

it.effect("measures a mix as BS.1770 does: a 1 kHz sine at -20 dBFS in both channels is -20 LUFS", () =>
  Effect.gen(function* () {
    const sine = tone(1000, 0.1, 4)
    const prepared = yield* prepare(
      movie(Sound.play(Sound.fromSamples("sine", { sampleRate: 48_000, channels: [sine, sine], role: "music" }))),
      undefined,
    )
    const heard = yield* Movie.listen(prepared)
    expect(heard.loudness).toBeCloseTo(-20, 0)
    expect(heard.truePeak).toBeCloseTo(-20, 0)
    expect(heard.lines).toEqual([])
    // Far from what platforms play at.
    expect(heard.warnings.map(({ message }) => message)).toEqual([
      "The mix is -20.0 LUFS; platforms play videos at about -14, so it will sound quiet next to others: deliver it with loudness -14 (corte render --loudness -14), and listen with it too",
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("holds the mix's true peak under -1 dBTP, between samples too, and measures it there", () =>
  Effect.gen(function* () {
    // 12 kHz at a quarter of the sample rate, a quarter turn late: every sample is at 0.707, -3 dBFS,
    // and the wave peaks between them at full scale, 0 dBTP, which an encoder reaches.
    const between = Float32Array.from({ length: 48_000 * 4 }, (_, index) =>
      Math.sin((Math.PI * index) / 2 + Math.PI / 4),
    )
    expect(Loudness.truePeak([between])).toBeCloseTo(0, 0)
    const prepared = yield* prepare(
      movie(Sound.play(Sound.fromSamples("hot", { sampleRate: 48_000, channels: [between, between], role: "music" }))),
      undefined,
    )
    const heard = yield* Movie.listen(prepared)
    expect(heard.truePeak).toBeLessThan(-1)
    expect(heard.truePeak).toBeGreaterThan(-2.5)
    // Under 3 dB off its peaks, the limiter isn't worth a word.
    expect(heard.warnings.map(({ message }) => message).filter((message) => message.includes("limiter"))).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("says how far the limiter pulls a mix too loud for it down", () =>
  Effect.gen(function* () {
    // A sine at twice full scale, +6 dBFS, which the limiter takes down to -1.5 dBTP.
    const loud = tone(1000, 2, 4)
    const prepared = yield* prepare(
      movie(Sound.play(Sound.fromSamples("loud", { sampleRate: 48_000, channels: [loud, loud], role: "music" }))),
      undefined,
    )
    const heard = yield* Movie.listen(prepared)
    expect(heard.warnings.map(({ message }) => message)).toContainEqual(
      expect.stringMatching(/^The limiter pulls the mix's peaks down \d+\.\d dB: it may sound squashed/),
    )
  }).pipe(Effect.provide(services)),
)

class Loud extends Speech.Voice<Loud>()("listen/Loud", { speaker: "A" }) {}
class Soft extends Speech.Voice<Soft>()("listen/Soft") {}

it.effect("keeps the warning when the background crosses the programme gate under a quiet voice", () =>
  Effect.gen(function* () {
    for (const level of [-66.9, -67.1]) {
      const bed = tone(1000, 10 ** (level / 20), 4)
      const film = movie(
        Effect.gen(function* () {
          yield* Sound.play(Sound.fromSamples("bed", { sampleRate: 48_000, channels: [bed] }))
          yield* Soft.say("Quiet.")
        }),
      ).pipe(Film.provide(Soft.toLayer(saying(tone(1000, 0.00056, 1)))))
      const heard = yield* Movie.listen(yield* prepare(film, undefined))
      // A mono sine measures about 3 LU below its peak. The two beds straddle −70 LUFS.
      expect(heard.lines[0]?.dialogue.under).toBeCloseTo(level - 3, 1)
      expect(heard.lines[0]?.dialogue.margin).toBeCloseTo(-68.02 - (level - 3), 1)
      expect(heard.warnings).toContainEqual({ frame: 0, message: expect.stringContaining('("Quiet.") is only') })
    }
  }).pipe(Effect.provide(services)),
)

it.effect("distinguishes a trace of background from a missing voice", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Sound.play(Sound.fromSamples("residue", { sampleRate: 48_000, channels: [tone(1000, 5e-14, 4)] }))
        yield* Loud.say("Alone.")
        yield* at(2)
        yield* Soft.say("Missing.")
      }),
    ).pipe(Film.provide([Loud.toLayer(saying(tone(1000, 0.1, 1))), Soft.toLayer(saying(tone(1000, 0, 1)))]))
    const heard = yield* Movie.listen(yield* prepare(film, undefined))
    expect(heard.lines[0]?.dialogue.margin).toBeCloseTo(20 * Math.log10(0.1 / 5e-14), 1)
    expect(measured(heard.lines[0]?.balance).margin).toBeCloseTo(20 * Math.log10(0.1 / 5e-14), 1)
    expect(heard.lines[1]).toMatchObject({
      balance: { _tag: "BelowGate" },
      dialogue: { voice: -Infinity, margin: -Infinity },
    })
    expect(heard.warnings.filter(({ message }) => message.includes("too quiet"))).toEqual([
      { frame: 20, message: expect.stringContaining("Missing.") },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("says how far each line stands over what's under it, and warns when it's buried", () =>
  Effect.gen(function* () {
    // A steady tone under them, an effect the voices don't duck, in mono as they are.
    const hum = tone(1000, 0.1, 4)
    const film = movie(
      Effect.gen(function* () {
        yield* Sound.play(Sound.fromSamples("hum", { sampleRate: 48_000, channels: [hum] }))
        // Twelve decibels over it, then two under it.
        yield* at(0.5)
        yield* Loud.say("Clear.")
        yield* at(2.5)
        yield* Soft.say("Buried.")
      }),
    ).pipe(Film.provide([Loud.toLayer(saying(tone(1000, 0.4, 1))), Soft.toLayer(saying(tone(1000, 0.08, 1)))]))
    const prepared = yield* prepare(film, undefined)
    const heard = yield* Movie.listen(prepared)
    const [first, second] = heard.lines
    expect(first?.startFrame).toBe(5)
    expect(first?.endFrame).toBe(15)
    expect(first).toMatchObject({ _tag: "Line", speaker: "A" })
    expect(first?.dialogue.margin).toBeCloseTo(12, 0)
    expect(second?.dialogue.margin).toBeCloseTo(-1.9, 0)
    expect(heard.warnings.map(({ frame, message }) => `${frame} ${message}`)).toContain(
      '25 ("Buried.") is 1.9 dB below the rest of the mix and may be hard to make out',
    )
    // Line times are relative to a selection, warnings locate the problem in the film.
    const late = yield* Movie.listen(prepared, { span: { startFrame: 20, durationInFrames: 20 } })
    expect(late.warnings).toContainEqual({ frame: 25, message: expect.stringContaining("Buried.") })
    expect(late.lines.map((line) => `${line.startFrame} ${line._tag === "Line" ? line.text : line.name}`)).toEqual([
      "5 Buried.",
    ])
  }).pipe(Effect.provide(services)),
)

// A transcriber that writes down the same three things, and keeps what it was handed.
const heardBy: Array<{ readonly seconds: number; readonly language: string | undefined }> = []
const ears = Layer.succeed(
  Speech.Transcriber,
  Speech.Transcriber.of({
    transcribe: (sounds) =>
      Effect.sync(() => {
        for (const sound of sounds) {
          heardBy.push({ seconds: sound.samples.length / sound.sampleRate, language: sound.language })
        }
        return ["The herd has noticed, five thousand.", "The hood has no taste.", "Todo bien vaca"]
      }),
  }),
)

class English extends Speech.Voice<English>()("listen/English") {}

it.effect("keeps a transcriber's service requirement and original failure", () =>
  Effect.gen(function* () {
    class Decoder extends Context.Service<Decoder, string>()("test/Decoder") {}
    const film = movie(Effect.asVoid(English.say("Hello."))).pipe(
      Film.provide(English.toLayer(saying(tone(300, 0.3, 1)))),
    )
    const prepared = yield* prepare(film, undefined)
    const busy = { _tag: "Busy", retryAfter: 5 }
    const heard = Movie.listen(prepared, { transcribe: () => Effect.flatMap(Decoder, () => Effect.fail(busy)) })
    expectTypeOf<Extract<Effect.Error<typeof heard>, typeof busy>>().toEqualTypeOf<typeof busy>()
    expectTypeOf<Extract<Effect.Services<typeof heard>, Decoder>>().toEqualTypeOf<Decoder>()
    expect(yield* Effect.flip(heard.pipe(Effect.provideService(Decoder, "local")))).toBe(busy)
  }).pipe(Effect.provide(services)),
)

class Spanish extends Speech.Voice<Spanish>()("listen/Spanish") {}

it.effect("hands each line, from the finished mix, to whatever hears, and compares what it wrote down", () =>
  Effect.gen(function* () {
    const line = tone(300, 0.3, 1)
    const film = movie(
      Effect.gen(function* () {
        yield* English.say("The herd has noticed.")
        yield* at(1.2)
        yield* English.say("The herd has noticed.")
        yield* at(2.6)
        // A caption that translates: what's compared is what the voice said.
        yield* Spanish.say("¿Todo bien, vaca?", { caption: "¿Todo bien, vaca?\nYou good, cow?" })
      }),
    ).pipe(Film.provide([English.toLayer(saying(line)), Spanish.toLayer(saying(line, "es"))]))
    const prepared = yield* prepare(film, undefined)
    const transcriber = yield* Speech.Transcriber
    const heard = yield* Movie.listen(prepared, { transcribe: transcriber.transcribe })
    expect(heard.lines.map((line) => (line._tag === "Line" ? line.understood : undefined))).toEqual([1, 0.5, 1])
    expect(heard.warnings.map(({ message }) => message)).toEqual([
      '("The herd has noticed.") is heard as "The hood has no taste."',
    ])
    expect(heardBy.map(({ seconds }) => Math.round(seconds * 10) / 10)).toEqual([1, 1, 1])
    expect(heardBy.map(({ language }) => language)).toEqual([undefined, undefined, "es"])
  }).pipe(Effect.provide([services, ears])),
)

it.effect("names the pronounced words a line was heard without", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Spanish.say("El shadow pasa cada noche.")
        yield* at(1.5)
        yield* Spanish.say("Todo corre en AWS.")
      }),
    ).pipe(
      Film.provide([
        Speech.lexicon({ es: { shadow: { alias: "chádou" }, AWS: { alias: "a doble ve ese" } } }),
        Spanish.toLayer(saying(tone(300, 0.3, 1), "es")),
      ]),
    )
    const prepared = yield* prepare(film, undefined)
    const heard = yield* Movie.listen(prepared, {
      transcribe: () => Effect.succeed(["El charo pasa cada noche.", "Todo corre en AWS."]),
    })
    expect(heard.lines.map((line) => (line._tag === "Line" ? line.misheard : undefined))).toEqual([["shadow"], []])
    expect(heard.warnings.map(({ message }) => message)).toEqual([
      '("El shadow pasa cada noche.") is heard as "El charo pasa cada noche.", without "shadow": check how it\'s pronounced',
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("checks each prescribed occurrence against its own place in the transcript", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Spanish.say("corte y otra vez corte.")
        yield* Spanish.say([
          Speech.word("corte", { alias: "cortay" }),
          " y otra vez ",
          Speech.word("corte", { alias: "cortay" }),
          ".",
        ])
        yield* Spanish.say(["corte y otra vez ", Speech.word("corte", { alias: "cortay" }), "."])
      }),
    ).pipe(Film.provide([Spanish.toLayer(saying(tone(300, 0.3, 1), "es"))]))
    const prepared = yield* prepare(film, undefined)
    const heard = yield* Movie.listen(prepared, {
      transcribe: () => Effect.succeed(["corte y otra vez.", "corte y otra vez.", "corte y otra vez."]),
    })
    expect(heard.lines.map((line) => (line._tag === "Line" ? line.misheard : undefined))).toEqual([
      undefined,
      ["corte"],
      ["corte"],
    ])
    expect(heard.warnings.map(({ message }) => message)).toEqual([
      '("corte y otra vez corte.") is heard as "corte y otra vez.", without "corte": check how it\'s pronounced',
      '("corte y otra vez corte.") is heard as "corte y otra vez.", without "corte": check how it\'s pronounced',
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("reads numbers as the line's language says them", () =>
  Effect.gen(function* () {
    const understood = (said: string, heard: string, language?: string) =>
      Effect.map(Words.speller(language), (speller) => Words.compare(said, heard, speller, language).understood)
    expect(
      yield* understood("Tiene unos quinientos millones de neuronas", "Tiene unos 500 millones de neuronas", "es"),
    ).toBe(1)
    expect(yield* understood("Tres.", "3, 2, 1.", "es")).toBe(1)
    expect(yield* understood("Veintiún mil cuatrocientos treinta y dos", "21.432", "es")).toBe(1)
    expect(yield* understood("Five thousand.", "5,000.", "en")).toBe(1)
    expect(yield* understood("Five thousand.", "5,000.")).toBe(1)
    // "Una" is "uno" as a number spells it.
    expect(yield* understood("Una vaca", "1 vaca", "es")).toBe(1)
    // Two trillion is "dos billones" in Spanish, not a million millions.
    expect(yield* understood("Dos billones de estrellas", "2000000000000 de estrellas", "es")).toBe(1)
    // Any language n2words spells, by its whole tag or by its language alone.
    expect(yield* understood("Cinq cents vaches", "500 vaches", "fr")).toBe(1)
    expect(yield* understood("500 vaches", "cinq cents vaches", "fr-CA")).toBe(1)
    expect(yield* understood("Ich habe einundzwanzig Kühe", "Ich habe 21 Kühe", "de")).toBe(1)
    expect(yield* understood("Cinq cents vaches", "500 chats", "fr")).toBeLessThan(0.75)
    expect(yield* understood("Les vaches dorment 5", "5", "fr")).toBeLessThan(0.75)
    // A number heard as another number isn't understood, written in digits or in words.
    expect(yield* understood("500", "2", "fr")).toBe(0)
    expect(yield* understood("Il a 500 vaches", "Il a deux vaches", "fr")).toBe(0.6)
    expect(yield* understood("Il a 500 vaches", "Il a 0500 vaches", "fr")).toBe(1)
    // Languages written without spaces are compared a character at a time, numbers in their common numerals.
    expect(yield* understood("有一百头牛", "有100头牛", "zh")).toBe(1)
    expect(yield* understood("有100头牛", "有一百头牛", "zh-CN")).toBe(1)
    expect(yield* understood("我有一百頭牛", "我有100頭牛", "zh-TW")).toBe(1)
    expect(yield* understood("牛が百頭いる", "牛が１００頭いる", "ja")).toBe(1)
    expect(yield* understood("ฉันมีวัวห้าร้อยตัว", "ฉันมีวัว 500 ตัว", "th")).toBe(1)
    expect(yield* understood("有一百头牛", "有200头牛", "zh")).toBe(0.8)
    expect(yield* understood("有一百头牛", "没有马", "zh")).toBeLessThan(0.5)
    // A language n2words doesn't spell takes a number for any words, but not for another number.
    expect(yield* understood("Mu 500 inek", "Mu beş yüz inek", "zz")).toBeGreaterThanOrEqual(0.75)
    expect(yield* understood("500", "2", "zz")).toBe(0)
    expect(yield* understood("Mu 500 inek", "Mu 0500 inek", "../en")).toBe(1)
  }),
)

// A transcriber that writes down each sound as a word it wasn't told.
const garbled = Layer.succeed(
  Speech.Transcriber,
  Speech.Transcriber.of({ transcribe: (sounds) => Effect.succeed(sounds.map(() => "Wow.")) }),
)

class Host extends Speech.Voice<Host>()("listen/Host") {}

it.effect("measures a recording played as dialogue, and doesn't hold a stopped or overlapped line to its text", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Sound.play(
          Sound.fromSamples("bed", { sampleRate: 48_000, channels: [tone(220, 0.02, 4)], role: "music" }),
        )
        // A founder's recording, ten decibels and more over the music.
        yield* Sound.play(
          Sound.fromSamples("demo", { sampleRate: 48_000, channels: [tone(300, 0.3, 1)], role: "dialogue" }),
        )
        yield* at(1)
        // A recording's tail where it says nothing.
        yield* Sound.play(
          Sound.fromSamples("tail", {
            sampleRate: 48_000,
            channels: [new Float32Array(48_000 * 0.4)],
            role: "dialogue",
          }),
        )
        yield* at(1.5)
        // Stopped half way.
        const cut = yield* Host.say("Surprise!", { wait: false })
        yield* at(1.8)
        yield* cut.stop
        // Two said over each other.
        yield* at(2.5)
        yield* Host.say("Whoa!", { wait: false })
        yield* at(2.7)
        yield* English.say("Wow, okay.")
      }),
    ).pipe(Film.provide([Host.toLayer(saying(tone(300, 0.3, 1))), English.toLayer(saying(tone(300, 0.3, 1)))]))
    const prepared = yield* prepare(film, undefined)
    const transcriber = yield* Speech.Transcriber
    const heard = yield* Movie.listen(prepared, { transcribe: transcriber.transcribe })
    const recording = heard.lines.find((line) => line._tag === "Recording" && line.name === "demo")
    expect(recording).toEqual(
      expect.objectContaining({ _tag: "Recording", startFrame: 0, endFrame: 10, transcript: "Wow." }),
    )
    expect(recording?.dialogue.margin).toBeGreaterThan(10)
    expect(heard.lines.some((line) => line._tag === "Recording" && line.name === "tail")).toBe(false)
    // Each line heard wrong, none warned about.
    expect(heard.lines.flatMap((line) => (line._tag === "Line" ? [line.understood] : []))).toEqual([0, 0, 0.5])
    expect(heard.warnings.filter(({ message }) => message.includes("is heard as"))).toEqual([])
  }).pipe(Effect.provide([services, garbled])),
)

it.effect("tells a recording silent where it's listened to by its samples there", () =>
  Effect.gen(function* () {
    // A second said, then a second of nothing.
    const said = new Float32Array(48_000 * 2)
    said.set(tone(300, 0.3, 1))
    const prepared = yield* prepare(
      movie(Sound.play(Sound.fromSamples("demo", { sampleRate: 48_000, channels: [said], role: "dialogue" }))),
      undefined,
    )
    const names = (heard: Movie.Listening) => heard.lines.map((line) => (line._tag === "Recording" ? line.name : ""))
    expect(names(yield* Movie.listen(prepared))).toEqual(["demo"])
    expect(names(yield* Movie.listen(prepared, { span: { startFrame: 5, durationInFrames: 10 } }))).toEqual(["demo"])
    // Its silent second alone: nothing said there.
    expect(names(yield* Movie.listen(prepared, { span: { startFrame: 10, durationInFrames: 10 } }))).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("holds lines said back to back, or over a recording, to their text, and hears a recording mixed low", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Sound.play(
          Sound.fromSamples("bed", { sampleRate: 48_000, channels: [tone(220, 0.3, 4)], role: "music" }),
        )
        // An interview, turned far down under the music: the most buried thing in the film.
        yield* Sound.play(
          Sound.fromSamples("interview", { sampleRate: 48_000, channels: [tone(300, 0.3, 1)], role: "dialogue" }),
          { gain: 0.02 },
        )
        yield* at(0.5)
        // Said over it.
        yield* Host.say("Over the interview.")
        // Back to back, each starting where the last ended, mid-frame.
        yield* Host.say("One.")
        yield* Host.say("Two.")
      }),
    ).pipe(Film.provide([Host.toLayer(saying(tone(300, 0.3, 0.73)))]))
    const prepared = yield* prepare(film, undefined)
    const transcriber = yield* Speech.Transcriber
    const heard = yield* Movie.listen(prepared, { transcribe: transcriber.transcribe })
    const interview = heard.lines.find((line) => line._tag === "Recording" && line.name === "interview")
    expect(interview?.dialogue.margin).toBeLessThan(clearMargin)
    expect(heard.warnings.map(({ message }) => message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('The recording "interview" is '),
        expect.stringContaining('("Over the interview.") is heard as "Wow."'),
        expect.stringContaining('("One.") is heard as "Wow."'),
        expect.stringContaining('("Two.") is heard as "Wow."'),
      ]),
    )
  }).pipe(Effect.provide([services, garbled])),
)

it.effect("tells a recording's silence from its own samples, whatever its gain or what's said over it", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        // Turned all but off: it still says something, too quiet to hear.
        yield* Sound.play(
          Sound.fromSamples("whisper", { sampleRate: 48_000, channels: [tone(300, 0.3, 1)], role: "dialogue" }),
          { gain: 0.0001 },
        )
        yield* at(1.5)
        // Silent, under a narrator: the narrator's words aren't its own.
        yield* Sound.play(
          Sound.fromSamples("room", { sampleRate: 48_000, channels: [new Float32Array(48_000)], role: "dialogue" }),
        )
        yield* Host.say("Over the silence.")
      }),
    ).pipe(Film.provide([Host.toLayer(saying(tone(300, 0.3, 1)))]))
    const prepared = yield* prepare(film, undefined)
    const heard = yield* Movie.listen(prepared)
    expect(heard.lines.map((line) => (line._tag === "Line" ? line.text : line.name))).toEqual([
      "whisper",
      "Over the silence.",
    ])
    expect(heard.warnings.map(({ message }) => message)).toContain(
      'The recording "whisper" is too quiet in the mix to be heard: turn it up',
    )
  }).pipe(Effect.provide(services)),
)

it.effect("hears a line as the master turns it, and says so when the master takes it away", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Sound.play(
          Sound.fromSamples("voice", { sampleRate: 48_000, channels: [tone(300, 0.3, 1)], role: "dialogue" }),
        )
        yield* at(2).pipe(Mix.fade("master", { to: 0 }))
      }),
    )
    const heard = yield* Movie.listen(yield* prepare(film, undefined))
    const messages = heard.warnings.map(({ message }) => message)
    expect(messages).toContain(
      'The recording "voice" is silent in the final mix: check its routing, gain and master effects',
    )
    expect(messages.some((message) => message.includes("Infinity") || message.includes("NaN"))).toBe(false)
  }).pipe(Effect.provide(services)),
)

it.effect("measures and transcribes adjacent dialogue by sample even when both touch the same frame", () =>
  Effect.gen(function* () {
    const play = (name: string, amplitude: number, seconds: number, role: "dialogue" | "music") =>
      Sound.play(Sound.fromSamples(name, { sampleRate: 48_000, channels: [tone(1000, amplitude, seconds)], role }))
    const margins = []
    for (const fps of [10, 20]) {
      const film = Film.make({
        video: { ...format, fps },
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* play("bed", 0.02, 1, "music")
              yield* at(0.1)
              yield* play("quiet", 0.002, 0.15, "dialogue")
              yield* at(0.25)
              yield* play("loud", 0.3, 0.15, "dialogue")
              yield* at(1)
            }),
          ),
      })
      const heard = yield* Movie.listen(yield* prepare(film, undefined), {
        span: { startFrame: fps / 10, durationInFrames: fps / 2 },
        transcribe: (sounds) => {
          expect(sounds.map(({ samples }) => samples.length)).toEqual([7200, 7200])
          return Effect.succeed(["quiet", "loud"])
        },
      })
      expect(heard.lines[0]?.dialogue.margin).toBeCloseTo(-20, 0)
      expect(measured(heard.lines[0]?.balance).margin).toBeCloseTo(-20, 0)
      expect(heard.lines[0]?.window.end).toEqual(heard.lines[1]?.window.start)
      expect(heard.lines[0]?.window.end).toEqual(Moment.makeUnsafe("150 millis"))
      margins.push(heard.lines.map(({ dialogue }) => dialogue.margin))
    }
    expect(margins[0]).toEqual(margins[1])
  }).pipe(Effect.provide(services)),
)

it.effect("skips a silent master interval and keeps later transcripts aligned when a model abstains", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Mix.insertScoped("master", Mix.gate({ threshold: -30 }))
        yield* at(0.2)
        yield* Sound.play(
          Sound.fromSamples("quiet", { sampleRate: 48_000, channels: [tone(1000, 0.01, 0.5)], role: "dialogue" }),
        )
        yield* at(0.8)
        yield* English.say("One.")
        yield* at(2)
        yield* English.say("Two.")
      }),
    ).pipe(Film.provide(English.toLayer(saying(tone(300, 0.3, 1)))))
    const heard = yield* Movie.listen(yield* prepare(film, undefined), {
      transcribe: (sounds) => {
        expect(sounds).toHaveLength(2)
        return Effect.succeed(["  ", "Two."])
      },
    })
    expect(heard.lines[0]).toMatchObject({ dialogue: { voice: -Infinity, margin: -Infinity } })
    expect(heard.lines.map(({ transcript }) => transcript)).toEqual([undefined, undefined, "Two."])
    expect(heard.lines.map(({ recognition }) => recognition)).toEqual(["silent", "noWords", "recognized"])
    expect(heard.lines[1]).not.toHaveProperty("understood")
    expect(heard.lines[2]).toMatchObject({ understood: 1 })
    expect(heard.warnings.map(({ message }) => message)).toContainEqual(
      expect.stringContaining("silent in the final mix"),
    )
  }).pipe(Effect.provide(services)),
)

it.effect(
  "keeps the whole placement path through repeated nests and clips a retimed recording to a fractional-rate selection",
  () =>
    Effect.gen(function* () {
      const size = { width: 32, height: 16 }
      const film = Film.make({
        video: { ...size, fps: 24_000 / 1001 },
        timeline: () =>
          Effect.gen(function* () {
            const take = Sound.fromSamples("take", {
              role: "dialogue",
              sampleRate: 44_100,
              channels: [tone(440, 0.2, 1).subarray(0, 44_100)],
            })
            const inner = yield* Film.nest(
              "inner",
              Film.shot(
                Black,
                Effect.gen(function* () {
                  yield* Sound.play(take, { gain: 0 })
                  yield* Sound.play(take)
                  yield* Effect.sleep("1 second")
                }),
              ),
              { size },
            )
            const outer = yield* Film.nest(
              "outer",
              Film.shot(
                Black,
                Effect.gen(function* () {
                  yield* Footage.play(inner, { rate: 2 })
                  yield* Effect.sleep("500 millis")
                }),
              ),
              { size },
            )
            yield* Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Footage.play(outer)
                yield* Footage.play(outer)
                yield* Effect.sleep("1 second")
              }),
            )
          }),
      })
      const prepared = yield* prepare(film, undefined)
      const span = { startFrame: 3, durationInFrames: 12 }
      const heard = yield* Movie.listen(prepared, {
        span,
        transcribe: (sounds) => {
          expect(sounds.map(({ samples }) => samples.length)).toEqual([24_000 - 6006, 24_000 - 6006])
          return Effect.succeed(["one", "two"])
        },
      })
      expect(heard.lines.map(({ playback }) => playback)).toEqual(
        [0, 1].map((index) => ({
          _tag: "Sound",
          index: 1,
          through: [
            { _tag: "Nest", index },
            { _tag: "Nest", index: 0 },
          ],
        })),
      )
      const problem = yield* Effect.flip(Movie.listen(prepared, { span, transcribe: () => Effect.succeed(["two"]) }))
      expect(problem.message).toContain("one transcript for each of the 2 sounds")
    }).pipe(Effect.provide(services)),
)

it.effect("checks a scheduled nest without claiming its gated dialogue reached the final mix", () =>
  Effect.gen(function* () {
    for (const role of ["dialogue", "master"] as const) {
      const film = Film.make({
        video: format,
        timeline: () =>
          Effect.gen(function* () {
            const take = Sound.fromSamples("quiet", {
              role: "dialogue",
              sampleRate: 48_000,
              channels: [tone(400, 0.01, 1)],
            })
            const nest = yield* Film.nest(
              "inset",
              Film.shot(Black, Effect.andThen(Sound.play(take), Effect.sleep("1 second"))),
              { size: { width: 32, height: 16 } },
            )
            yield* Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Mix.insertScoped(role, Mix.gate({ threshold: -30 }))
                yield* Effect.sleep("200 millis")
                yield* Footage.play(nest)
                yield* Effect.sleep("1200 millis")
              }),
            )
          }),
      })
      const prepared = yield* prepare(film, undefined)
      const { warnings } = yield* Movie.check(prepared)
      expect(warnings.filter(({ code }) => code === "footage_unseen")).toMatchObject([
        { playback: { _tag: "Nest", index: 0 }, message: expect.stringContaining("sound scheduled") },
      ])
      const heard = yield* Movie.listen(prepared, {
        transcribe: () => Effect.die("silent interval sent for transcription"),
      })
      expect(heard.lines).toMatchObject([
        { recognition: "silent", balance: { _tag: "Silent" }, dialogue: { voice: -Infinity, margin: -Infinity } },
      ])
      expect(heard.truePeak).toBe(-Infinity)
    }
  }).pipe(Effect.provide(services)),
)

const measured = (balance: Movie.Balance | undefined) => {
  if (balance?._tag !== "Measured") throw new Error(`Expected playback levels, got ${balance?._tag}`)
  return balance
}

const note = (name: string, role: Mix.Role, amplitude = 0.1) =>
  Sound.fromSamples(name, { role, sampleRate: 48_000, channels: [tone(1000, amplitude, 1)] })

it.effect("compares each overlapping playback against the signed sum of all the others", () =>
  Effect.gen(function* () {
    const take = note("same take", "dialogue")
    const group = Mix.group("booth", { role: "dialogue", gain: 0.5 })
    const film = movie(
      Effect.gen(function* () {
        yield* at(1)
        yield* Sound.play(take, { through: group, gain: 0.01 })
        yield* Sound.play(take, { through: group })
        yield* Sound.play(note("click", "effects", 0.01))
        yield* Sound.play(note("return", "ambience", -0.01))
      }),
    )
    const heard = yield* Movie.listen(yield* prepare(film, undefined), {
      span: { startFrame: 10, durationInFrames: 5 },
    })
    const [quiet, loud] = heard.lines
    expect(heard.selectionStart).toBe(10)
    expect(quiet?.dialogue.margin).toBe(Infinity)
    expect(loud?.dialogue).toEqual(quiet?.dialogue)
    expect(measured(quiet?.balance).margin).toBeCloseTo(-40, 2)
    expect(measured(loud?.balance).margin).toBeCloseTo(40, 2)
    expect(heard.sounds.map(({ role }) => role)).toEqual(["effects", "ambience"])
    expect(measured(heard.sounds[0]?.balance).margin).toBeCloseTo(20 * Math.log10(0.01 / 0.0405), 2)
    expect(heard.warnings.filter(({ message }) => message.includes("same take"))).toEqual([
      { frame: 10, message: expect.stringContaining("40.0 dB below") },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("uses the envelope driven by the other role even when measuring the ducked music", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Mix.insertScoped("music", Mix.compress({ sidechain: "dialogue", threshold: -40, ratio: 5 }))
        yield* Sound.play(note("voice", "dialogue"))
        yield* Sound.play(note("bed", "music"))
      }),
    )
    const heard = yield* Movie.listen(yield* prepare(film, undefined), { span: { startFrame: 4, durationInFrames: 5 } })
    const voice = measured(heard.lines[0]?.balance)
    const music = measured(heard.sounds[0]?.balance)
    expect(voice.margin).toBeGreaterThan(10)
    expect(music.level).toBeCloseTo(heard.lines[0]?.dialogue.under ?? Number.NaN, 2)
    expect(music.margin).toBeCloseTo(-voice.margin, 3)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the real limiter reduction on an individual playback, including in a late selection", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare(
      movie(
        Effect.gen(function* () {
          yield* at(1)
          yield* Sound.play(note("hot", "effects", 4))
        }),
      ),
      undefined,
    )
    const whole = yield* Movie.listen(prepared)
    const cut = yield* Movie.listen(prepared, { span: { startFrame: 13, durationInFrames: 5 } })
    for (const result of [whole, cut]) {
      const level = measured(result.sounds[0]?.balance)
      expect(level.margin).toBe(Infinity)
      expect(level.level).toBeCloseTo(-1.5, 0)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("names shared processing without assigning a group's level to each voice", () =>
  Effect.gen(function* () {
    for (const stage of ["master", "dialogue", "booth"] as const) {
      const film = movie(
        Effect.gen(function* () {
          const filter = Mix.loudness(-20)
          const through = Mix.group("booth", { role: "dialogue", filters: stage === "booth" ? [filter] : [] })
          if (stage !== "booth") yield* Mix.insertScoped(stage, filter)
          yield* Sound.play(note("A", "dialogue"), { through })
          yield* Sound.play(note("B", "dialogue"), { through })
        }),
      )
      const heard = yield* Movie.listen(yield* prepare(film, undefined))
      const name = stage === "booth" ? "group booth" : stage
      expect(heard.lines.map(({ balance }) => balance)).toEqual(Array(2).fill({ _tag: "Shared", stage: name }))
      // Not measured apart, but never in silence: measured together with what shares the stage.
      const apart = heard.warnings.map(({ message }) => message).filter((message) => message.includes("apart"))
      expect(apart).toHaveLength(2)
      for (const [index, sound] of ["A", "B"].entries()) {
        expect(apart[index]).toMatch(
          new RegExp(
            `^The recording "${sound}" can't be measured apart from what plays with it through ${name}; with what shares it, it is [\\d.∞]+ dB above the rest of the mix$`,
          ),
        )
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect("follows two voices through the same nested stem at a different rate", () =>
  Effect.gen(function* () {
    const film = Film.make({
      video: format,
      timeline: () =>
        Effect.gen(function* () {
          const scene = yield* Film.nest(
            "scene",
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Sound.play(note("quiet", "dialogue", 0.01))
                yield* Sound.play(note("loud", "dialogue"))
                yield* Effect.sleep("1 second")
              }),
            ),
            { size: format },
          )
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Footage.play(scene, { rate: 2 })
              yield* Effect.sleep("1 second")
            }),
          )
        }),
    })
    const heard = yield* Movie.listen(yield* prepare(film, undefined))
    expect(measured(heard.lines[0]?.balance).margin).toBeCloseTo(-20, 2)
    expect(measured(heard.lines[1]?.balance).margin).toBeCloseTo(20, 2)
    expect(heard.lines[0]?.endFrame).toBe(5)
  }).pipe(Effect.provide(services)),
)

it.effect("measures a return fed by one playback even when another plays on that strip later", () =>
  Effect.gen(function* () {
    const film = movie(
      Effect.gen(function* () {
        yield* Sound.play(note("first", "dialogue"))
        yield* Effect.sleep("1 second").pipe(Mix.insert("master", Mix.loudness(-30)))
        yield* Sound.play(note("next", "dialogue"))
      }),
    )
    const heard = yield* Movie.listen(yield* prepare(film, undefined))
    const first = measured(heard.lines[0]?.balance)
    expect(first.level).toBeCloseTo(-30, 0)
    expect(first.margin).toBe(Infinity)
    expect(measured(heard.lines[1]?.balance).level).toBeCloseTo(-23, 0)
  }).pipe(Effect.provide(services)),
)

const consecutive = (route: "direct" | "group" | "nest", fps: number, together: boolean, rate = 48_000) => {
  const take = (name: string, role: Mix.Role) =>
    Sound.fromSamples(name, {
      role,
      sampleRate: rate,
      channels: [Float32Array.from({ length: rate * 0.15 }, (_, i) => 0.1 * Math.sin((i * 2000 * Math.PI) / rate))],
    })
  const path = route === "group" ? { through: Mix.group("booth", { role: "dialogue" }) } : {}
  const voices = Effect.gen(function* () {
    yield* Sound.play(take("first", "dialogue"), path)
    yield* Effect.sleep("150 millis")
    yield* Sound.play(take("next", "dialogue"), path)
    yield* Effect.sleep("850 millis")
  })
  return Film.make({
    video: { ...format, fps },
    defaultFont,
    timeline: () =>
      Effect.gen(function* () {
        const scene =
          route === "nest" ? yield* Film.nest("pair", Film.shot(Black, voices), { size: format }) : undefined
        yield* Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Sound.play(take("bed", "music"))
            yield* Effect.forkScoped(
              Effect.sleep(together ? "300 millis" : "150 millis").pipe(Mix.insert("dialogue", Mix.loudness(-30))),
            )
            if (scene === undefined) yield* voices
            else {
              yield* Footage.play(scene)
              yield* Effect.sleep("1 second")
            }
          }),
        )
      }),
  })
}

for (const route of ["direct", "group", "nest"] as const) {
  it.effect(`counts the samples feeding the effect across frame boundaries (${route})`, () =>
    Effect.gen(function* () {
      for (const [fps, rate] of [
        [10, 48_000],
        [20, 48_000],
        [20, 44_100],
        [24_000 / 1001, 48_000],
      ] as const) {
        const film = yield* prepare(consecutive(route, fps, false, rate), undefined)
        const heard = yield* Movie.listen(film)
        const margin = measured(heard.lines[0]?.balance).margin
        expect(margin).toBeCloseTo(-5.77, 1)
        expect(margin).toBeCloseTo(-measured(heard.sounds[0]?.balance).margin, 2)
        expect(heard.warnings.some(({ message }) => message.includes('"first"'))).toBe(true)
        if (fps === 20) {
          const cut = yield* Movie.listen(film, { span: { startFrame: 0, durationInFrames: 3 } })
          expect(cut.lines[0]?.balance).toEqual(heard.lines[0]?.balance)
        }
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect(`counts the next recording when resampling reaches into the effect (${route})`, () =>
    Effect.gen(function* () {
      for (const fps of [10, 24_000 / 1001]) {
        const film = yield* prepare(consecutive(route, fps, false, 44_100), undefined)
        const heard = yield* Movie.listen(film)
        expect(heard.lines[0]?.balance).toEqual({ _tag: "Shared", stage: "dialogue" })
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect(`keeps the second input to a shared gain outside the selected interval (${route})`, () =>
    Effect.gen(function* () {
      const film = yield* prepare(consecutive(route, 20, true), undefined)
      const heard = yield* Movie.listen(film, { span: { startFrame: 0, durationInFrames: 3 } })
      expect(heard.lines[0]?.balance).toEqual({ _tag: "Shared", stage: "dialogue" })
    }).pipe(Effect.provide(services)),
  )
}

it.effect("tracks which roles fed a nested master through a trim and a speed change", () =>
  Effect.gen(function* () {
    for (const together of [false, true]) {
      const film = Film.make({
        video: format,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            const scene = yield* Film.nest(
              "scene",
              Film.shot(
                Black,
                Effect.gen(function* () {
                  yield* Effect.sleep("200 millis")
                  yield* Sound.play(note("voice", "dialogue"))
                  yield* Effect.forkScoped(
                    Effect.sleep(together ? "2 seconds" : "1 second").pipe(Mix.insert("master", Mix.loudness(-26))),
                  )
                  yield* Effect.sleep("1 second")
                  yield* Sound.play(note("music", "music"))
                  yield* Effect.sleep("1 second")
                }),
              ),
              { size: format },
            )
            yield* Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Footage.play(scene, { from: "200 millis", rate: 2 })
                yield* Effect.sleep("1 second")
              }),
            )
          }),
      })
      const prepared = yield* prepare(film, undefined)
      for (const durationInFrames of [4, 5]) {
        const heard = yield* Movie.listen(prepared, { span: { startFrame: 0, durationInFrames } })
        const line = heard.lines[0]
        if (line === undefined) throw new Error("Expected the nested recording")
        if (together) {
          expect(line.balance).toEqual({ _tag: "Shared", stage: "nest master" })
        } else if (durationInFrames === 4) {
          expect(measured(line.balance).margin).toBe(Infinity)
        } else {
          // At the cut the resampler can draw on the next frame. Compare
          // against the actual dialogue stem, including those samples.
          expect(measured(line.balance).margin).toBeCloseTo(line.dialogue.margin, 6)
        }
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect("counts a retimed nest's next input only as far back as its resampler reads", () =>
  Effect.gen(function* () {
    const impulse = new Float32Array(14_400)
    impulse[0] = 1
    const next = Sound.fromSamples("next", { role: "dialogue", sampleRate: 48_000, channels: [impulse] })
    for (const duration of ["149 millis", "150 millis"] as const) {
      const film = Film.make({
        video: format,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            const scene = yield* Film.nest(
              "pair",
              Film.shot(
                Black,
                Effect.gen(function* () {
                  yield* Sound.play(
                    Sound.fromSamples("first", {
                      role: "dialogue",
                      sampleRate: 48_000,
                      channels: [tone(1000, 0.1, 0.3)],
                    }),
                  )
                  yield* Effect.sleep("300 millis")
                  yield* Sound.play(next)
                  yield* Effect.sleep("300 millis")
                }),
              ),
              { size: format },
            )
            yield* Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Effect.forkScoped(Effect.sleep(duration).pipe(Mix.insert("dialogue", Mix.loudness(-30))))
                yield* Footage.play(scene, { rate: 2 })
                yield* Effect.sleep("1 second")
              }),
            )
          }),
      })
      const heard = yield* Movie.listen(yield* prepare(film, undefined))
      const balance = heard.lines[0]?.balance
      if (duration === "149 millis") expect(balance?._tag).toBe("Measured")
      else expect(balance).toEqual({ _tag: "Shared", stage: "dialogue" })
    }
  }).pipe(Effect.provide(services)),
)

// A voice's own strip is part of its lines: each is measured through it as the mix heard it.
class Plain extends Speech.Voice<Plain>()("listen/Plain") {}
class Cleaned extends Speech.Voice<Cleaned>()("listen/Cleaned", { filters: [Mix.highpass(90)] }) {}
class Broadcast extends Speech.Voice<Broadcast>()("listen/Broadcast", {
  filters: [Mix.highpass(90), Mix.compress(0.4), Mix.limit(-10)],
}) {}

/** Two lines over a bed, the second while a compressor would still be coming back from the first. */
const twoLines = <R>(say: (text: string) => Effect.Effect<unknown, Film.InvalidValueError, R>) =>
  movie(
    Effect.gen(function* () {
      yield* Sound.play(Sound.fromSamples("bed", { sampleRate: 48_000, channels: [tone(1000, 0.1, 4)], role: "music" }))
      yield* at(0.5)
      yield* say("First.")
      yield* at(1.55)
      yield* say("Second.")
    }),
  )

it.effect("measures each line through its voice's own filters, linear or not, after the line before it", () =>
  Effect.gen(function* () {
    const voiced = saying(tone(1000, 0.12, 1))
    const films = [
      twoLines((text) => Plain.say(text)).pipe(Film.provide(Plain.toLayer(voiced))),
      twoLines((text) => Cleaned.say(text)).pipe(Film.provide(Cleaned.toLayer(voiced))),
      twoLines((text) => Broadcast.say(text)).pipe(Film.provide(Broadcast.toLayer(voiced))),
    ]
    for (const film of films) {
      const heard = yield* Movie.listen(yield* prepare(film, undefined))
      expect(heard.lines).toHaveLength(2)
      for (const line of heard.lines) {
        // Alone on dialogue, a line is the dialogue stem: both measures agree.
        const { margin } = measured(line.balance)
        expect(margin).toBeCloseTo(line.dialogue.margin, 1)
        const text = line._tag === "Line" ? line.text : ""
        expect(
          heard.warnings.some(({ message }) => message.includes(text) && message.includes("hard to make out")),
        ).toBe(margin < clearMargin)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect("measures a nest of many sounds about as fast as the same sounds placed directly", () =>
  Effect.gen(function* () {
    const drop = (index: number) =>
      Sound.fromSamples(`drop ${index}`, { role: "effects", sampleRate: 48_000, channels: [tone(2000, 0.05, 0.04)] })
    const drops = Effect.gen(function* () {
      for (let index = 0; index < 400; index++) {
        yield* Effect.forkScoped(Effect.andThen(Effect.sleep(Duration.millis(index * 9)), Sound.play(drop(index))))
      }
      yield* Effect.sleep("4 seconds")
    })
    const direct = movie(drops)
    const nested = Film.make({
      video: format,
      defaultFont,
      timeline: () =>
        Effect.gen(function* () {
          const rain = yield* Film.nest("rain", Film.shot(Black, drops), { size: format })
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Footage.play(rain)
              yield* Effect.sleep("4 seconds")
            }),
          )
        }),
    })
    const timed = (film: typeof direct) =>
      Effect.gen(function* () {
        const prepared = yield* prepare(film, undefined)
        const started = performance.now()
        const heard = yield* Movie.listen(prepared)
        return { heard, took: performance.now() - started }
      })
    const plain = yield* timed(direct)
    const through = yield* timed(nested)
    expect(through.heard.sounds).toHaveLength(400)
    expect(through.heard.sounds.map(({ balance }) => balance._tag)).toEqual(
      plain.heard.sounds.map(({ balance }) => balance._tag),
    )
    // Each sound in the nest is separated over its own span, not the whole nest's.
    expect(through.took).toBeLessThan(Math.max(4 * plain.took, 2000))
  }).pipe(Effect.provide(services)),
)
