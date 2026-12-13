import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { lengths, toneOf } from "../../../tests/fixtures/speech.ts"
import { stereoPcm16, wavSeconds } from "../../../tests/fixtures/wav.ts"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Speech, Video } from "corte-video"
import { services } from "../../../tests/support.ts"

const video = { width: 32, height: 16, fps: 10 }

class Narrator extends Speech.Voice<Narrator>()("speech/Narrator") {}
const Black = Video.view({ name: "Black", view: (h) => h.group() })

it.effect(
  "trims the silence around a take, whatever says it: a line starts when it's said, captioned while it's heard",
  () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont: Assets.font("Inter", inter),
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Narrator.say("Hello there.")
              yield* Effect.sleep("1 second")
            }),
          ),
        captions: { linger: "0.3 seconds" },
      }).pipe(
        Film.provide(Narrator.toLayer({ speak: (lines) => Effect.succeed(lines.map(({ text }) => toneOf(text))) })),
      )
      const prepared = yield* Film.prepare(film, undefined)
      // "Hello there." is 12 characters, 0.6 s of tone, and its take keeps 0.18 s around it of the
      // second of silence it was said with: 0.78 s, heard on 8 frames, and it lingers 3.
      expect(prepared.captions).toEqual([{ text: "Hello there.", startFrame: 0, endFrame: 11 }])
    }).pipe(Effect.provide(services)),
)

// A second of tone between half seconds of silence, mono, at 8 kHz, in 32-bit float samples.
const floatTone = (amplitude = 0.2) => {
  const frames = 16_000
  const wav = new Uint8Array(44 + frames * 4)
  const view = new DataView(wav.buffer)
  wav.set(new TextEncoder().encode("RIFF"), 0)
  view.setUint32(4, wav.length - 8, true)
  wav.set(new TextEncoder().encode("WAVEfmt "), 8)
  view.setUint32(16, 16, true)
  view.setUint16(20, 3, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 8000, true)
  view.setUint32(28, 32_000, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 32, true)
  wav.set(new TextEncoder().encode("data"), 36)
  view.setUint32(40, frames * 4, true)
  for (let frame = 4000; frame < 12_000; frame++) view.setFloat32(44 + frame * 4, amplitude, true)
  return wav
}

it.effect("trims above -40 dBFS on either channel, in both sample formats", () =>
  Effect.gen(function* () {
    // Full scale is 32768: 327 is just below the threshold and 328 just above.
    const pcm = stereoPcm16(8000, 16_000)
    for (let frame = 0; frame < 16_000; frame++) {
      pcm.write(frame, 327, frame >= 4000 && frame < 12_000 ? -328 : 0)
    }
    const takes = [pcm.bytes, floatTone(0.01005), floatTone(0.01)]
    const layout = yield* Film.layout(
      Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("Right.")
          yield* Narrator.say("Above.")
          yield* Narrator.say("At the threshold.")
        }),
      ),
    ).pipe(Effect.provide(Narrator.toLayer({ speak: () => Effect.succeed(takes) })))
    expect(lengths(layout)).toEqual([1.18, 1.18, 2])
    expect([...layout.takes.values()].map(wavSeconds)).toEqual([1.18, 1.18, 2])
  }).pipe(Effect.provide(services)),
)

it.effect(
  "plays a voice's takes whole when what says them sets trim: false, the silence around them the line's and its caption's",
  () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont: Assets.font("Inter", inter),
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Narrator.say("Hello there.")
              yield* Effect.sleep("1 second")
            }),
          ),
        captions: { linger: "0.3 seconds" },
      }).pipe(
        Film.provide(
          Narrator.toLayer({ trim: false, speak: (lines) => Effect.succeed(lines.map(({ text }) => toneOf(text))) }),
        ),
      )
      const prepared = yield* Film.prepare(film, undefined)
      // The whole take, 0.6 s of tone and the second of silence it was said with: 1.6 s, heard on
      // 16 frames, and it lingers 3. Trimmed, it ends on frame 11.
      expect(prepared.captions).toEqual([{ text: "Hello there.", startFrame: 0, endFrame: 19 }])
      expect([...prepared.layout.takes.values()]).toEqual([toneOf("Hello there.")])
    }).pipe(Effect.provide(services)),
)

it.effect("plays whole takes of 16-bit PCM and of 32-bit float samples as they were said, byte for byte", () =>
  Effect.gen(function* () {
    const said = [toneOf("Hello."), floatTone()]
    const layout = yield* Film.layout(
      Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("Hello.")
          yield* Narrator.say("Goodbye.")
        }),
      ),
    ).pipe(Effect.provide(Narrator.toLayer({ trim: false, speak: () => Effect.succeed(said) })))
    // "Hello." is 0.3 s of tone in a second of silence; the float take is two seconds long.
    expect(lengths(layout)).toEqual([1.3, 2])
    expect([...layout.takes.values()]).toEqual(said)
  }).pipe(Effect.provide(services)),
)

// A take that starts on a breath: half a second under -40 dBFS, half a second of word, and half a
// second of pause after it.
const breathed = () => {
  const take = stereoPcm16(48_000, 72_000)
  for (let i = 0; i < 24_000; i++) take.write(i, 200, 200)
  for (let i = 24_000; i < 48_000; i++) take.write(i, 4000, 4000)
  return take.bytes
}

it.effect("cuts a quiet breath and a pause off a take unless its voice keeps its takes whole", () =>
  Effect.gen(function* () {
    const timeline = Film.shot(Black, Narrator.say("I was there."))
    const speak = () => Effect.succeed([breathed()])
    // The word, with 30 ms of the breath before it and 150 ms of the pause after.
    const trimmed = yield* Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer({ speak })))
    expect(lengths(trimmed)).toEqual([0.68])
    // The breath, the word and the pause.
    const whole = yield* Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer({ trim: false, speak })))
    expect(lengths(whole)).toEqual([1.5])
    expect([...whole.takes.values()]).toEqual([breathed()])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a take whole that never gets above -40 dBFS: a whisper isn't silence", () =>
  Effect.gen(function* () {
    // Two seconds, all of it as quiet as a breath.
    const whisper = stereoPcm16(48_000, 96_000)
    for (let i = 0; i < 96_000; i++) whisper.write(i, 200, 200)
    const layout = yield* Film.layout(Film.shot(Black, Narrator.say("Come closer."))).pipe(
      Effect.provide(Narrator.toLayer({ speak: () => Effect.succeed([whisper.bytes]) })),
    )
    expect(lengths(layout)).toEqual([2])
    expect([...layout.takes.values()]).toEqual([whisper.bytes])
  }).pipe(Effect.provide(services)),
)
