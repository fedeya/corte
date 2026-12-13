import { expect, expectTypeOf, it } from "@effect/vitest"
import { Context, Duration, Effect, Layer } from "effect"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Film, Mix, Moment, Movie, Sound, Speech, Video } from "corte-video"
import { clearMargin } from "../src/render/plan.ts"
import { prepare } from "corte-video/Film"
import * as Loudness from "../src/audio/loudness.ts"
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
      expect(heard.lines[0]?.under).toBeCloseTo(level - 3, 1)
      expect(heard.lines[0]?.margin).toBeCloseTo(-68.02 - (level - 3), 1)
      expect(heard.warnings).toContainEqual({ frame: 0, message: expect.stringContaining('("Quiet.") stands only') })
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
    expect(heard.lines[0]?.margin).toBeCloseTo(20 * Math.log10(0.1 / 5e-14), 1)
    expect(heard.lines[1]).toMatchObject({ voice: -Infinity, margin: -Infinity })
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
    expect(first?.margin).toBeCloseTo(12, 0)
    expect(second?.margin).toBeCloseTo(-1.9, 0)
    expect(heard.warnings.map(({ frame, message }) => `${frame} ${message}`)).toContain(
      '25 ("Buried.") stands only -1.9 dB over what plays under it: it may be hard to make out',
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
      '("The herd has noticed.") is heard as "The hood has no taste.", over a clear mix: the voice itself may say it unclearly',
    ])
    // A second each, a quarter before it and a third after, but none before the start.
    expect(heardBy.map(({ seconds }) => Math.round(seconds * 10) / 10)).toEqual([1.4, 1.6, 1.6])
    expect(heardBy.map(({ language }) => language)).toEqual([undefined, undefined, "es"])
  }).pipe(Effect.provide([services, ears])),
)

it.effect("reads numbers as the line's language says them", () =>
  Effect.gen(function* () {
    const understood = (said: string, heard: string, language?: string) =>
      Effect.map(Words.speller(language), (speller) => Words.understood(said, heard, speller, language))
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
    expect(recording?.margin).toBeGreaterThan(10)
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
    expect(interview?.margin).toBeLessThan(clearMargin)
    expect(heard.warnings.map(({ message }) => message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('The recording "interview" stands only'),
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
    expect(messages).toContain('The recording "voice" is too quiet in the mix to be heard: turn it up')
    expect(messages.some((message) => message.includes("Infinity") || message.includes("NaN"))).toBe(false)
  }).pipe(Effect.provide(services)),
)
