import { BunServices } from "@effect/platform-bun"
import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, type Scope } from "effect"
import { assets } from "../examples/hello-video/settings.ts"
import { Assets, Composition, Film, Moment, Sound, Video } from "corte"
import { stereoPcm16 } from "./fixtures/wav.ts"
import { clipsOf } from "./fixtures/mix.ts"

// Sound files a film's timeline plays: declared in its assets, decoded when they load, and played
// as any sound, by their points.

const video = { width: 40, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })
const brief = new URL("./fixtures/brief.flac", import.meta.url)

const header = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  return { channels: view.getUint16(22, true), rate: view.getUint32(24, true) }
}

/** A stereo WAV at 44.1 kHz, half a second long: left at a half, right at a quarter below. */
const writeWav = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-sound-files-" })
  const samples = 22_050
  const wav = stereoPcm16(44_100, samples)
  for (let index = 0; index < samples; index++) wav.write(index, 16_384, -8192)
  const file = path.join(directory, "hit.wav")
  yield* fs.writeFileString(path.join(directory, "notes.txt"), "not a sound")
  yield* fs.writeFile(file, wav.bytes)
  return { directory, file }
})

const prepare = (
  sounds: ReadonlyArray<Assets.SoundFile>,
  timeline: () => Effect.Effect<void, Film.InvalidValueError, Film.Timeline | Assets.Assets>,
) => Composition.prepare(Film.composition({ video, assets: { ...assets, sounds }, timeline }), undefined)

describe("Sound files", () => {
  it.effect("play in a film by their points, at their own rate, every channel kept", () =>
    Effect.gen(function* () {
      const { file } = yield* writeWav
      const Hit = Assets.sound("hit", file, { points: { crack: "0.1 seconds" } })
      let length: Duration.Duration | undefined
      const prepared = yield* prepare([Hit], () =>
        Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Effect.sleep("0.3 seconds")
            const playing = yield* Sound.play(Hit, { sync: "crack" })
            length = Moment.distance(playing.start, playing.end)
            yield* Sound.play(Hit, { offset: "0.5 seconds" })
            yield* Effect.sleep("1 second")
          }),
        ),
      )
      expect(length === undefined ? undefined : Duration.toSeconds(length)).toBe(0.5)
      const clips = clipsOf(prepared)
      expect(clips.map(({ name, startFrame }) => [name, startFrame])).toEqual([
        ["hit", 2],
        ["hit", 8],
      ])
      const clip = clips[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      expect(header(clip.wav)).toEqual({ channels: 2, rate: 44_100 })
      const view = new DataView(clip.wav.buffer, clip.wav.byteOffset + 44)
      const sample = (index: number, channel: number) => view.getInt16((index * 2 + channel) * 2, true) / 32_767
      expect(sample(0, 0)).toBeCloseTo(0.5, 3)
      expect(sample(0, 1)).toBeCloseTo(-0.25, 3)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("decode a compressed file, mono as mono, at its rate and to its length", () =>
    Effect.gen(function* () {
      const Line = Assets.sound("brief", brief, { role: "dialogue" })
      let length: Duration.Duration | undefined
      const prepared = yield* prepare([Line], () =>
        Film.shot(
          Black,
          Effect.gen(function* () {
            const playing = yield* Sound.play(Line)
            length = Moment.distance(playing.start, playing.end)
            yield* Film.until(playing.end)
          }),
        ),
      )
      expect(length === undefined ? undefined : Duration.toSeconds(length)).toBeCloseTo(1.728, 3)
      expect(prepared.video.durationInFrames).toBe(18)
      const clip = clipsOf(prepared)[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      expect(header(clip.wav)).toEqual({ channels: 1, rate: 48_000 })
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("play from partway in, their points where they are in them", () =>
    Effect.gen(function* () {
      const { file } = yield* writeWav
      const Hit = Assets.sound("hit", file, { points: { crack: "0.3 seconds" } })
      let at: { start: number; crack: number; end: number } | undefined
      const prepared = yield* prepare([Hit], () =>
        Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Effect.sleep("0.4 seconds")
            const playing = yield* Sound.play(Hit, { trimStart: "0.2 seconds" })
            at = {
              start: Moment.toSeconds(playing.start),
              crack: Moment.toSeconds(playing.at("crack")),
              end: Moment.toSeconds(playing.end),
            }
            yield* Effect.sleep("1 second")
          }),
        ),
      )
      expect(at).toEqual({ start: 0.4, crack: 0.5, end: 0.7 })
      const clip = clipsOf(prepared)[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      expect(clip.startFrame).toBe(4)
      // What's heard is what's left of it: 0.3 seconds, two channels of 16 bits after the header.
      expect(clip.wav.byteLength - 44).toBe(Math.round(0.3 * 44_100) * 4)
      const trimmed = (trimStart: Duration.Input, sync?: "crack") =>
        Effect.flip(
          prepare([Hit], () =>
            Film.shot(Black, Effect.andThen(Sound.play(Hit, { trimStart, sync }), Effect.sleep("1 second"))),
          ),
        )
      expect((yield* trimmed("1 second")).message).toBe(
        `"hit" is played with a trimStart of 1 second: a trim is from none up to less than its length, 500ms (in the shot "Black", at 0 s)`,
      )
      expect((yield* trimmed("0.4 seconds", "crack")).message).toBe(
        `"hit" plays on "crack", 300ms into it, which its trimStart of 400ms cuts (in the shot "Black", at 0 s)`,
      )
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("loop until their shot ends", () =>
    Effect.gen(function* () {
      const { file } = yield* writeWav
      const Hit = Assets.sound("hit", file)
      const prepared = yield* prepare([Hit], () =>
        Film.shot(Black, Effect.andThen(Sound.loop(Hit), Effect.sleep("1.2 seconds"))),
      )
      const clip = clipsOf(prepared)[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      // 1.2 seconds of it, two channels of 16 bits after the header.
      expect(clip.wav.byteLength - 44).toBe(Math.round(1.2 * 44_100) * 4)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("fail the film when the one played isn't in its assets, saying what to declare", () =>
    Effect.gen(function* () {
      const { file } = yield* writeWav
      const Hit = Assets.sound("hit", file)
      const play = (sound: Assets.SoundFile) => () =>
        Film.shot(Black, Effect.andThen(Sound.play(sound), Effect.sleep("1 second")))
      const twice = (sound: Assets.SoundFile) => () =>
        Film.shot(Black, Effect.all([Sound.play(Hit), Sound.play(sound), Effect.sleep("1 second")]))
      const missing = yield* Effect.flip(prepare([], play(Hit)))
      expect(missing.message).toBe(
        `The sound file "hit" isn't in the film's assets: declare it in assets.sounds (in the shot "Black", at 0 s)`,
      )
      // Played again, it's still the file to declare, not two sounds of one name.
      expect((yield* Effect.flip(prepare([], twice(Hit)))).message).toBe(missing.message)
      const other = yield* Effect.flip(prepare([Hit], play(Assets.sound("hit", file))))
      expect(other.message).toBe(
        `"hit" names another sound file in assets.sounds: make each file once, as a value, and declare that one (in the shot "Black", at 0 s)`,
      )
      expect((yield* Effect.flip(prepare([Hit], twice(Assets.sound("hit", file))))).message).toBe(other.message)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("fail to load when one can't be read or decoded, or two share a name", () =>
    Effect.gen(function* () {
      const { directory, file } = yield* writeWav
      const path = yield* Path.Path
      const load = (sounds: ReadonlyArray<Assets.SoundFile>) =>
        Effect.flip(Assets.load({ ...assets, sounds }, { fps: 10, width: 40 }))
      const missing = yield* load([Assets.sound("gone", path.join(directory, "gone.wav"))])
      expect(missing.reason).toMatchObject({ _tag: "AssetUnreadableError", kind: "sound", asset: "gone" })
      const notes = path.join(directory, "notes.txt")
      const text = yield* load([Assets.sound("notes", notes)])
      expect(text.reason._tag).toBe("NoSoundError")
      expect(text.message).toBe(`The sound "notes" has no sound FFmpeg can read in it: ${notes}`)
      const folder = yield* load([Assets.sound("folder", directory)])
      expect(folder.message).toBe(`The sound "folder" is not a regular file: ${directory}`)
      const twice = yield* load([Assets.sound("hit", file), Assets.sound("hit", file)])
      expect(twice.message).toBe(`Two sounds are both named "hit"`)
      // One file declared twice is one file.
      const Hit = Assets.sound("hit", file)
      const loaded = yield* Assets.load({ ...assets, sounds: [Hit, Hit] }, { fps: 10, width: 40 })
      expect([...loaded.sounds.keys()]).toEqual(["hit"])
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it("name their points, which a placement checks, and need the film's assets to play", () => {
    const Track = Assets.sound("track", "track.wav", { role: "music", points: { drop: "12 seconds" } })
    expectTypeOf(Sound.play(Track, { sync: "drop" })).toEqualTypeOf<
      Effect.Effect<Sound.Playing<"drop">, Film.InvalidValueError, Film.Timeline | Assets.Assets>
    >()
    // @ts-expect-error the track has no point "peek"
    const peek = Sound.play(Track, { sync: "peek" })
    expect(Effect.isEffect(peek)).toBe(true)
    expectTypeOf(Sound.play(Sound.impact)).toEqualTypeOf<
      Effect.Effect<Sound.Playing<never>, Film.InvalidValueError, Film.Timeline>
    >()
    // Either kind plays, and a file in it needs the film's assets.
    const either = (sound: Sound.Sound | Assets.SoundFile) => Sound.play(sound)
    expectTypeOf(either).returns.toEqualTypeOf<
      Effect.Effect<Sound.Playing<never>, Film.InvalidValueError, Film.Timeline | Assets.Assets>
    >()
    expectTypeOf(Sound.loop(Track)).toEqualTypeOf<
      Effect.Effect<Sound.Looping, Film.InvalidValueError, Film.Timeline | Scope.Scope | Assets.Assets>
    >()
    expect(() =>
      // @ts-expect-error only a video or a sound is a path that isn't a file
      Assets.NotAFileError.make({ kind: "font", asset: "x", path: "/x" }),
    ).toThrow()
    // @ts-expect-error start and end are every sound's own points
    Assets.sound("bad", "bad.wav", { points: { start: "0 seconds" } })
    const any: ReadonlyArray<Assets.SoundFile> = [Track, Assets.sound("hit", "hit.wav")]
    expect(any.every(Assets.isSoundFile)).toBe(true)
    expect(Assets.isSoundFile(Sound.impact)).toBe(false)
    expect(Track.points.get("drop")).toEqual(Duration.seconds(12))
  })
})
