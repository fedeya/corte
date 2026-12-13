import { expect, it } from "@effect/vitest"
import { Effect, Path, Schema } from "effect"
import { Assets } from "corte-video"
import { assets } from "../../../examples/hello-video/settings.ts"
import { writeWav } from "../../../tests/fixtures/wav.ts"
import { services } from "../../../tests/support.ts"

it.effect("reports why a sound file can't be read or decoded, or two share a name", () =>
  Effect.gen(function* () {
    const { directory, file } = yield* writeWav
    const path = yield* Path.Path
    const load = (sounds: ReadonlyArray<Assets.SoundFile>) =>
      Effect.flip(Assets.load({ ...assets, sounds }, { fps: 10, width: 40 }))
    const missing = yield* load([Assets.sound("gone", path.join(directory, "gone.wav"))])
    expect(missing.reason).toMatchObject({ _tag: "AssetUnreadableError", kind: "sound", asset: "gone" })
    const notes = path.join(directory, "notes.txt")
    const text = yield* load([Assets.sound("notes", notes)])
    expect(text.reason).toBeInstanceOf(Assets.NoSoundError)
    Schema.asserts(Assets.AssetError, text)
    const codec = Schema.toCodecJson(Assets.AssetError)
    const copy = yield* Schema.decodeEffect(codec)(yield* Schema.encodeEffect(codec)(text))
    expect(copy.reason).toBeInstanceOf(Assets.NoSoundError)
    expect(copy.message).toBe(text.message)
    expect(text.message).toBe(`The sound "notes" has no sound FFmpeg can read in it: ${notes}`)
    const folder = yield* load([Assets.sound("folder", directory)])
    expect(folder.reason).toBeInstanceOf(Assets.NotAFileError)
    expect(folder.message).toBe(`The sound "folder" is not a regular file: ${directory}`)
    const twice = yield* load([Assets.sound("hit", file), Assets.sound("hit", file)])
    expect(twice.message).toBe(`Two sounds are both named "hit"`)
    // One file declared twice is one file.
    const Hit = Assets.sound("hit", file)
    const loaded = yield* Assets.load({ ...assets, sounds: [Hit, Hit] }, { fps: 10, width: 40 })
    expect([...loaded.sounds.keys()]).toEqual(["hit"])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("preserves a WAV's rate, channel order and named cue when read from a URL", () =>
  Effect.gen(function* () {
    const { file } = yield* writeWav
    const path = yield* Path.Path
    const track = Assets.sound("hit", yield* path.toFileUrl(file), { role: "music", points: { drop: "0.1 seconds" } })
    const loaded = yield* Assets.load({ ...assets, sounds: [track] }, { fps: 30, width: 320 })
    const sound = loaded.sounds.get("hit")
    if (sound === undefined) return expect.fail("no decoded sound")
    expect(sound.file).toBe(track)
    expect(sound.path).toBe(file)
    expect(sound.file.role).toBe("music")
    expect(sound.file.points.has("drop")).toBe(true)
    expect(sound.sampleRate).toBe(44_100)
    expect(sound.channels.map((channel) => [channel.length, channel[0]])).toEqual([
      [22_050, 0.5],
      [22_050, -0.25],
    ])
  }).pipe(Effect.scoped, Effect.provide(services)),
)
