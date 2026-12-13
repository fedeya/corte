import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, type Scope } from "effect"
import { assets, defaultFont } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Moment, Sound, Video } from "corte-video"
import { Foley } from "corte-video/kit"
import { stereoPcm16 } from "../../../tests/fixtures/wav.ts"
import { clipsOf } from "../../../tests/fixtures/mix.ts"
import { services } from "../../../tests/support.ts"

// Sound files a film's timeline plays: decoded on first use and played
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

const prepare = (timeline: () => Effect.Effect<void, Film.InvalidValueError, Film.Timeline | Assets.Assets>) =>
  Film.prepare(Film.make({ video, defaultFont, timeline }), undefined)

describe("Sound files", () => {
  it.effect("play in a film by their points, at their own rate, every channel kept", () =>
    Effect.gen(function* () {
      const { file } = yield* writeWav
      const Hit = Assets.sound("hit", file, { points: { crack: "0.1 seconds" } })
      let length: Duration.Duration | undefined
      const prepared = yield* prepare(() =>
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
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("decode a compressed file, mono as mono, at its rate and to its length", () =>
    Effect.gen(function* () {
      const Line = Assets.sound("brief", brief, { role: "dialogue" })
      let length: Duration.Duration | undefined
      const prepared = yield* prepare(() =>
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
    }).pipe(Effect.provide(services)),
  )

  it.effect("play from partway in, their points where they are in them", () =>
    Effect.gen(function* () {
      const { file } = yield* writeWav
      const Hit = Assets.sound("hit", file, { points: { crack: "0.3 seconds" } })
      let at: { start: number; crack: number; end: number } | undefined
      const prepared = yield* prepare(() =>
        Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Effect.sleep("0.4 seconds")
            const playing = yield* Sound.play(Hit, { from: "0.2 seconds" })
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
      const trimmed = (from: Moment.Span, sync?: "crack") =>
        Effect.flip(
          prepare(() => Film.shot(Black, Effect.andThen(Sound.play(Hit, { from, sync }), Effect.sleep("1 second")))),
        )
      expect((yield* trimmed("1 second")).message).toBe(
        `"hit" plays from 1 second: a clip starts from 0 up to before its end, 500ms (in the shot "Black", at 0 s)`,
      )
      expect((yield* trimmed("0.4 seconds", "crack")).message).toBe(
        `"hit" plays on "crack", 300ms into it, outside the selected range from 400ms to 500ms (in the shot "Black", at 0 s)`,
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("loop until their shot ends", () =>
    Effect.gen(function* () {
      const { file } = yield* writeWav
      const Hit = Assets.sound("hit", file)
      const prepared = yield* prepare(() =>
        Film.shot(Black, Effect.andThen(Sound.loop(Hit), Effect.sleep("1.2 seconds"))),
      )
      const clip = clipsOf(prepared)[0]
      if (clip === undefined) return yield* Effect.die("no clip")
      // 1.2 seconds of it, two channels of 16 bits after the header.
      expect(clip.wav.byteLength - 44).toBe(Math.round(1.2 * 44_100) * 4)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("shares a sound built in the timeline across replays and rejects conflicting definitions", () =>
    Effect.gen(function* () {
      const { file } = yield* writeWav
      const play =
        (other: Assets.SoundFile, source: string | URL = file) =>
        () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Sound.play(Assets.sound("hit", source))
              yield* Sound.play(other)
              yield* Effect.sleep("1 second")
            }),
          )
      const literal = yield* Effect.flip(prepare(play(Assets.sound("hit", brief.href), brief)))
      expect(literal.message).toContain('Two sound files use "hit"')
      const film = yield* prepare(play(Assets.sound("hit", file)))
      expect(film.assets.sounds.size).toBe(1)
      expect(clipsOf(film)).toHaveLength(2)
      for (const other of [
        Assets.sound("hit", brief),
        Assets.sound("hit", file, { role: "music" }),
        Assets.sound("hit", file, { points: { crack: "0.1 seconds" } }),
      ]) {
        expect((yield* Effect.flip(prepare(play(other)))).message).toContain('Two sound files use "hit"')
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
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
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it("allows any playing sound where only the common points are needed", () => {
    expectTypeOf<Sound.Playing<"drop">>().toExtend<Sound.Playing>()
    expectTypeOf<Sound.Playing>().not.toExtend<Sound.Playing<"drop">>()
    expectTypeOf<Sound.Playing["at"]>().parameter(0).toEqualTypeOf<"start" | "end">()
    expectTypeOf<Sound.Playing["heard"]>().parameter(0).toEqualTypeOf<"start" | "end">()
  })

  it("name their points, which a placement checks, and need the film's assets to play", () => {
    const Track = Assets.sound("track", "track.wav", { role: "music", points: { drop: "12 seconds" } })
    expectTypeOf(Sound.play(Track, { sync: "drop" })).toEqualTypeOf<
      Effect.Effect<Sound.Playing<"drop">, Film.InvalidValueError, Film.Timeline | Assets.Assets>
    >()
    // @ts-expect-error the track has no point "peek"
    const peek = Sound.play(Track, { sync: "peek" })
    expect(Effect.isEffect(peek)).toBe(true)
    expectTypeOf(Sound.play(Foley.impact())).toEqualTypeOf<
      Effect.Effect<Sound.Playing, Film.InvalidValueError, Film.Timeline>
    >()
    // Either kind plays, and a file in it needs the film's assets.
    const either = (sound: Sound.Sound | Assets.SoundFile) => Sound.play(sound)
    expectTypeOf(either).returns.toEqualTypeOf<
      Effect.Effect<Sound.Playing, Film.InvalidValueError, Film.Timeline | Assets.Assets>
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
    const optional = (options: { points?: { drop: "2 seconds" } }) => Assets.sound("optional", "track.wav", options)
    expectTypeOf(optional).returns.toEqualTypeOf<Assets.SoundFile<never>>()
    const any: ReadonlyArray<Assets.SoundFile> = [Track, Assets.sound("hit", "hit.wav")]
    expect(any.every(Assets.isSoundFile)).toBe(true)
    expect(Assets.isSoundFile(Foley.impact())).toBe(false)
    expect(Track.points.get("drop")).toEqual(Duration.seconds(12))
  })
})
