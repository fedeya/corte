import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Option, Path, Schema, type Scope, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Footage, Mix, Moment, Movie, Scene, Skia, Sound, Video } from "corte-video"
import { soundtrack } from "../src/audio/placements.ts"
import { clipsOf } from "../../../tests/fixtures/mix.ts"
import { services } from "../../../tests/support.ts"

const checkClips = <E>(prepared: Film.Prepared<E>, options?: Movie.CheckOptions) =>
  Effect.map(Movie.check(prepared, options), ({ warnings }) => ({
    warnings,
    footage: warnings
      .filter((warning) => "video" in warning)
      .map((warning) => ("nest" in warning ? { ...warning, ...warning.local } : { ...warning, nest: undefined })),
  }))

// Footage: a clip of a video, its picture and its sound placed in film time from one mapping.
// Each check renders the film and finds, in its frames, when the video's flash is seen, and, in its
// mixed soundtrack, when the video's click is heard: they agree within a frame, however the film is
// trimmed, sped up or moved.

const fps = 30
const video = { width: 64, height: 36, fps }
const full = { width: 64, height: 36 }

const ffmpeg = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args]))
  if (code !== 0) return yield* Effect.die(`ffmpeg exited with ${code} making a test file`)
})

// What FFmpeg decodes from a file: raw bytes, in the format the args ask for.
const decode = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const handle = yield* spawner.spawn(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", ...args, "-"]))
  const chunks = yield* Stream.runCollect(handle.stdout)
  return Uint8Array.from(chunks.flatMap((chunk) => [...chunk]))
})

/**
 * A 4 second recording, 64x36, at `rate` frames a second: black, with a white flash on the frames
 * from 1 s and from 3 s, a tenth of a second each, and, unless `silent`, a click as each flash
 * starts, in a stereo AAC track. Returns where each flash starts, its first frame's time.
 */
const recording = Effect.fnUntraced(function* (
  directory: string,
  name: string,
  options: { readonly rate: string; readonly silent?: boolean },
) {
  const path = yield* Path.Path
  const file = path.join(directory, `${name}.mp4`)
  const [num = 30, den = 1] = options.rate.split("/").map(Number)
  // The first frame at or after each second: where the flash starts, and the click with it.
  const flashes = [1, 3].map((second) => (Math.ceil((second * num) / den - 1e-9) * den) / num)
  const lit = flashes.map((at) => String.raw`between(t\,${at - 1e-4}\,${at + 0.099})`).join("+")
  const clicks = flashes.map((at) => `between(t,${at},${at + 0.01})`).join("+")
  yield* ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `color=black:s=64x36:r=${options.rate}:d=4,drawbox=x=0:y=0:w=64:h=36:color=white:t=fill:enable='${lit}'`,
    ...(options.silent === true
      ? []
      : ["-f", "lavfi", "-i", `aevalsrc='0.8*sin(2*PI*1500*t)*(${clicks})':s=48000:c=stereo:d=4`]),
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    ...(options.silent === true ? [] : ["-c:a", "aac", "-b:a", "192k"]),
    file,
  ])
  return { file, flashes }
})

/** Where events start, in frames, from a signal sampled `perSecond` times a second: a rise past `above` after a lull. */
const onsets = (values: ArrayLike<number>, perSecond: number, above: number) => {
  const found: Array<number> = []
  let quietSince = 0
  for (let index = 0; index < values.length; index++) {
    if ((values[index] ?? 0) <= above) continue
    if (found.length === 0 || index - quietSince > perSecond * 0.15) found.push(Math.floor((index * fps) / perSecond))
    quietSince = index
  }
  return found
}

/** The frames a flash starts on, in a render, and the frames a click starts in, in its soundtrack. */
const seenAndHeard = Effect.fnUntraced(function* (prepared: Film.Prepared<unknown>, directory: string) {
  const path = yield* Path.Path
  const output = path.join(directory, "film.mp4")
  const wav = path.join(directory, "film.wav")
  yield* Movie.render(prepared, { output, audio: false }).pipe(Effect.provide(Skia.layer))
  yield* Movie.soundtrack(prepared, { output: wav })
  const pixels = yield* decode(["-i", output, "-f", "rawvideo", "-pix_fmt", "gray"])
  const size = video.width * video.height
  const brightness = Array.from({ length: pixels.length / size }, (_, frame) => {
    let total = 0
    for (let i = frame * size; i < (frame + 1) * size; i++) total += pixels[i] ?? 0
    return total / size
  })
  const pcm = yield* decode(["-i", wav, "-f", "f32le", "-ac", "1"])
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
  const loudness = Array.from(samples, Math.abs)
  return { seen: onsets(brightness, fps, 128), heard: onsets(loudness, 48_000, 0.2) }
})

const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip, title: Schema.String }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip, title } = h.props
    return h.group(
      h.video.clip(clip, h.reads.time).geometry(full),
      h.label
        .geometry({ at: { x: 2, y: 34 }, anchor: { y: "baseline" } })
        .style({ fontSize: 6, fill: "#FF0000" })
        .children(title),
    )
  },
})
const Black = Video.view({ name: "Black", view: (h) => h.group() })
const Split = (mutedFirst: boolean) =>
  Video.view({
    name: mutedFirst ? "SplitMutedFirst" : "Split",
    props: Schema.Struct({ heard: Footage.Clip, muted: Footage.Clip }),
    reads: { time: Video.Time },
    view: (h) => {
      const { heard, muted } = h.props
      const left = h.video
        .clip(heard, h.reads.time)
        .key("heard")
        .geometry({ at: { x: 0, y: 0 }, width: 32, height: 36 })
      const right = h.video
        .clip(muted, h.reads.time)
        .key("muted")
        .geometry({ at: { x: 32, y: 0 }, width: 32, height: 36 })
      return mutedFirst ? h.group(right, left) : h.group(left, right)
    },
  })

/** A shot of a clip, as long as it plays, titled. */
const shotOf = (
  clip: Effect.Effect<Footage.Playing, Film.InvalidValueError, Film.Timeline | Assets.Assets | Scope.Scope>,
  title: string,
) =>
  Film.shot(
    Screen,
    Effect.gen(function* () {
      const playing = yield* clip
      yield* Film.until(playing.end)
      return { clip: playing, title }
    }),
    { key: title },
  )

const prepare = (
  timeline: () => Effect.Effect<void, Film.InvalidValueError, Film.Timeline | Assets.Assets | Scope.Scope>,
) => Film.prepare(Film.make({ video, defaultFont, timeline }), undefined)

const seconds = (moment: Moment.Moment) => Number(Moment.toSeconds(moment).toFixed(6))

describe("Footage", () => {
  it.effect("plays one range on a video and a separate recording, with the same source and film times", () =>
    Effect.gen(function* () {
      const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
      const { file } = yield* recording(directory, "shared", { rate: "30" })
      const demo = Assets.video("Demo", file)
      const dub = Sound.synth("Dub", { length: "4 seconds", points: { hit: "3 seconds" }, render: () => 0.25 })
      const cut = { from: "2 seconds", to: "3.5 seconds", rate: 2 } satisfies Footage.PlayRange
      const prepared = yield* prepare(() =>
        Film.shot(
          Screen,
          Effect.gen(function* () {
            const clip = yield* Footage.play(demo, cut)
            const track = yield* Sound.play(dub, cut)
            expect(track.at("hit")).toEqual(clip.at("3 seconds"))
            yield* Film.until(clip.end)
            return { clip, title: "Dub" }
          }),
        ),
      )
      expect(
        prepared.layout.timing.sounds.map(({ sound, start, end, from, rate }) => [
          sound,
          seconds(start),
          seconds(end),
          Duration.toSeconds(from),
          rate,
        ]),
      ).toEqual([
        ["Demo", 0, 0.75, 2, 2],
        ["Dub", 0, 0.75, 2, 2],
      ])
      const invalid = (options: typeof cut | { readonly rate: 2; readonly trimStart: "2 seconds" }) => {
        // @ts-expect-error a stale key in one possible range would silently drop the trim
        const stale = Sound.play(dub, options)
        // @ts-expect-error a loop repeats the whole sound
        const loop = Sound.loop(dub, cut)
        const cue = { ...cut, sync: "hit" } as const
        // @ts-expect-error a video cannot sync to a sound's marker
        const synced = Footage.play(demo, cue)
        return { stale, loop, synced }
      }
      expect(invalid).toBeDefined()
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live(
    "shows a flash on the frame its click is heard in, at 1x and 2x, after a trim changes and a shot is inserted before",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const directory = yield* fs.makeTempDirectoryScoped()
        const { file, flashes } = yield* recording(directory, "demo", { rate: "30" })
        const Demo = Assets.video("Demo", file)
        // Two clips: one around the first flash as it was shot, one around the second twice as fast.
        const film = (options: { readonly first: Footage.PlayOptions; readonly before?: Duration.Input }) => () =>
          Effect.gen(function* () {
            if (options.before !== undefined) yield* Film.shot(Black, Effect.sleep(options.before))
            yield* shotOf(Footage.play(Demo, options.first), "one")
            yield* shotOf(Footage.play(Demo, { from: "2.2 seconds", to: "3.8 seconds", rate: 2 }), "two")
          })
        // Each film, and the frames its two flashes are heard in: the second at twice the speed is
        // half as far into its clip.
        const cases: ReadonlyArray<{
          readonly first: Footage.PlayOptions
          readonly before?: Duration.Input
          readonly heard: ReadonlyArray<number>
        }> = [
          // 0.4 s into the first, which lasts 1 s; 0.8 s of the video into the second, 0.4 s of film.
          { first: { from: "0.6 seconds", to: "1.6 seconds" }, heard: [12, 42] },
          // The first trimmed, in later and out sooner: its flash sooner into it, the second sooner in the film.
          { first: { from: "0.5 seconds", to: "1.3 seconds" }, heard: [15, 36] },
          // A shot before both that ends between two frames, at 0.37 s: both a frame later, and more.
          { first: { from: "0.6 seconds", to: "1.6 seconds" }, before: "0.37 seconds", heard: [23, 53] },
        ]
        for (const options of cases) {
          const prepared = yield* prepare(film(options))
          const { timing } = prepared.layout
          // Where each clip's flash falls in the film: its start, plus the video's time to it at its rate.
          const flashAt = timing.sounds.map(
            (clip, index) =>
              Moment.toSeconds(clip.start) + ((flashes[index] ?? 0) - Duration.toSeconds(clip.from)) / (clip.rate ?? 1),
          )
          expect(flashAt.map((at) => Math.floor(at * fps + 1e-6))).toEqual(options.heard)
          // A flash on a whole frame of the video is seen on the very frame its click is heard in.
          expect(yield* seenAndHeard(prepared, directory)).toEqual({ seen: options.heard, heard: options.heard })
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "keeps a 29.97 fps recording's flash on its click in a 30 fps film",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const directory = yield* fs.makeTempDirectoryScoped()
        const { file } = yield* recording(directory, "ntsc", { rate: "30000/1001" })
        const Ntsc = Assets.video("Ntsc", file)
        const prepared = yield* prepare(() =>
          Effect.gen(function* () {
            yield* Film.shot(Black, Effect.sleep("0.25 seconds"))
            yield* shotOf(Footage.play(Ntsc, { from: "0.4 seconds", to: "3.5 seconds" }), "ntsc")
          }),
        )
        const { seen, heard } = yield* seenAndHeard(prepared, directory)
        // Its flashes start on its frames 30 and 90, at 1.001 s and 3.003 s: 0.601 s and 2.603 s into
        // the clip, which starts at 0.25 s. A frame of the video falls between two of the film's,
        // so the flash may be seen a frame after it's heard, never before.
        expect(heard).toEqual([25, 85])
        expect(seen).toHaveLength(2)
        for (const [index, frame] of seen.entries()) {
          const lag = frame - (heard[index] ?? Number.NaN)
          expect(lag).toBeGreaterThanOrEqual(0)
          expect(lag).toBeLessThanOrEqual(1)
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "keeps a flash on its click when the recording's picture starts after its file does",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const directory = yield* fs.makeTempDirectoryScoped()
        const { file: picture, flashes } = yield* recording(directory, "picture", { rate: "30", silent: true })
        // The picture starts 0.2 s into the file, its sound at 0: a click 0.2 s after each flash's
        // time in the picture, with it in a player.
        const late = flashes.map((at) => at + 0.2)
        const clicks = late.map((at) => `between(t,${at},${at + 0.01})`).join("+")
        const file = path.join(directory, "offset.mp4")
        yield* ffmpeg([
          "-itsoffset",
          "0.2",
          "-i",
          picture,
          "-f",
          "lavfi",
          "-i",
          `aevalsrc='0.8*sin(2*PI*1500*t)*(${clicks})':s=48000:c=stereo:d=4.2`,
          "-map",
          "0:v",
          "-map",
          "1:a",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          file,
        ])
        const Offset = Assets.video("Offset", file)
        const prepared = yield* prepare(() => shotOf(Footage.play(Offset, { to: "4 seconds" }), "offset"))
        const source = prepared.assets.videos.get(Scene.AssetId.make(Offset.name))
        if (source?.kind !== "raster") return expect.fail("missing video")
        const first = yield* source.frameAt(Duration.zero)
        expect(first.index).toBe(0)
        expect(Duration.toNanosUnsafe(first.start)).toBe(200_000_000n)
        expect((yield* source.frameAt(first.start)).index).toBe(first.index)
        // Each flash at 1.2 s and 3.2 s of the file, seen and heard on the same frame.
        expect(yield* seenAndHeard(prepared, directory)).toEqual({ seen: [36, 96], heard: [36, 96] })
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live("plays a recording without sound silent, its picture as any", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const { file } = yield* recording(directory, "mute", { rate: "30", silent: true })
      const Mute = Assets.video("Mute", file)
      let info: Assets.VideoInfo | undefined
      const prepared = yield* prepare(() =>
        Effect.gen(function* () {
          info = yield* Effect.orDie(Assets.info(Mute))
          yield* shotOf(Footage.play(Mute, { from: "0.5 seconds", to: "1.5 seconds" }), "mute")
        }),
      )
      expect(info?.sound).toBe(false)
      expect(prepared.layout.timing.sounds).toEqual([])
      expect(clipsOf(prepared)).toEqual([])
      const { seen, heard } = yield* seenAndHeard(prepared, directory)
      expect([seen, heard]).toEqual([[15], []])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live("goes round a part of a recording with Footage.loop, its sound with its picture, until its shot ends", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const { file } = yield* recording(directory, "round", { rate: "30" })
      const Round = Assets.video("Round", file)
      const prepared = yield* prepare(() =>
        Film.shot(
          Screen,
          Effect.gen(function* () {
            const clip = yield* Footage.loop(Round, { from: "0.5 seconds", to: "1.5 seconds" })
            yield* Effect.sleep("3 seconds")
            return { clip, title: "round" }
          }),
        ),
      )
      expect(
        prepared.layout.timing.sounds.map(({ loop, end }) => [loop, end === undefined ? undefined : seconds(end)]),
      ).toEqual([[true, 3]])
      // The flash and the click at 1 s of the recording, half a second into each time round.
      const { seen, heard } = yield* seenAndHeard(prepared, directory)
      expect([seen, heard]).toEqual([
        [15, 45, 75],
        [15, 45, 75],
      ])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live("goes round with its picture when its sound is shorter than it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      // Two seconds of picture, a flash at 0.5 s, and one second of sound, a click with the flash.
      const file = path.join(directory, "short.mp4")
      yield* ffmpeg([
        "-f",
        "lavfi",
        "-i",
        String.raw`color=black:s=64x36:r=30:d=2,drawbox=x=0:y=0:w=64:h=36:color=white:t=fill:enable='between(t\,0.4999\,0.599)'`,
        "-f",
        "lavfi",
        "-i",
        "aevalsrc='0.8*sin(2*PI*1500*t)*between(t,0.5,0.51)':s=48000:c=stereo:d=1",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        file,
      ])
      const Short = Assets.video("Short", file)
      const prepared = yield* prepare(() =>
        Film.shot(
          Screen,
          Effect.gen(function* () {
            const clip = yield* Footage.loop(Short)
            yield* Effect.sleep("4 seconds")
            return { clip, title: "short" }
          }),
        ),
      )
      // Each time round, two seconds: the click with the flash, never a second sooner.
      const { seen, heard } = yield* seenAndHeard(prepared, directory)
      expect([seen, heard]).toEqual([
        [15, 75],
        [15, 75],
      ])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a group stop wakes the clip and cuts the track while its picture keeps playing", () =>
    Effect.gen(function* () {
      const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
      const { file } = yield* recording(directory, "group-stop", { rate: "30" })
      const Demo = Assets.video("Demo", file)
      const Room = Mix.group("Room", { role: "effects" })
      const prepared = yield* prepare(() =>
        Film.shot(
          Screen,
          Effect.gen(function* () {
            const clip = yield* Footage.play(Demo, { through: Room })
            yield* Effect.forkScoped(Effect.andThen(Effect.sleep("2 seconds"), Mix.stop(Room)))
            expect(seconds(yield* clip.ended)).toBe(2)
            yield* Film.until(clip.end)
            return { clip, title: "stopped" }
          }),
        ),
      )
      expect(seconds(prepared.layout.timing.sounds[0]!.end)).toBe(2)
      const { seen, heard } = yield* seenAndHeard(prepared, directory)
      expect(seen).toEqual([30, 90])
      expect(heard).toHaveLength(1)
      expect(Math.abs(heard[0]! - 30)).toBeLessThanOrEqual(1)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("places its sound as its picture, cut where it's stopped or its shot ends, and mutes at gain 0", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const { file } = yield* recording(directory, "demo", { rate: "30" })
      const Demo = Assets.video("Demo", file)
      const ended: Array<number> = []
      const prepared = yield* prepare(() =>
        Effect.gen(function* () {
          // Stopped a second in: what waits for its end wakes there.
          yield* Film.shot(
            Screen,
            Effect.gen(function* () {
              const clip = yield* Footage.play(Demo, { from: "1 second", rate: 1.5 })
              yield* Effect.forkScoped(Effect.andThen(Effect.sleep("1 second"), clip.stop))
              // 2.5 s of the video is 1.5 s past its in point, a second of film at 1.5x.
              const placed = seconds(clip.at("2.5 seconds"))
              ended.push(placed, seconds(yield* clip.ended))
              return { clip, title: "stopped" }
            }),
            { key: "stopped" },
          )
          // A shot shorter than its clip cuts its sound with its picture.
          yield* Film.shot(
            Screen,
            Effect.map(Footage.play(Demo, { gain: 0.5 }), (clip) => ({ clip, title: "held" })),
            { key: "held", length: "0.5 seconds" },
          )
          // Muted: placed, and not mixed.
          yield* shotOf(Footage.play(Demo, { length: "0.2 seconds", gain: 0 }), "muted")
        }),
      )
      expect(ended).toEqual([1, 1])
      const sounds = prepared.layout.timing.sounds.map(({ sound, start, end, from, gain, rate }) => ({
        sound,
        start: seconds(start),
        end: seconds(end),
        from: Duration.toSeconds(from),
        gain,
        rate,
      }))
      expect(sounds).toEqual([
        { sound: "Demo", start: 0, end: 1, from: 1, gain: 1, rate: 1.5 },
        { sound: "Demo", start: 1, end: 1.5, from: 0, gain: 0.5, rate: undefined },
        { sound: "Demo", start: 1.5, end: 1.7, from: 0, gain: 0, rate: undefined },
      ])
      // Mixed at its rate: the first clip's samples at one and a half times the file's.
      expect(clipsOf(prepared).map(({ name, startFrame }) => [name, startFrame])).toEqual([
        ["Demo", 0],
        ["Demo", 30],
      ])
      const header = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(24, true)
      expect(clipsOf(prepared).map(({ wav }) => header(wav))).toEqual([72_000, 48_000])
      // Its picture: the video's time each frame shows, from the same values.
      const timeOn = (frame: number) =>
        Effect.map(
          prepared.sceneAt(Film.FrameIndex.make(frame)),
          (scene) => JSON.stringify(scene).match(/"time":([0-9.e-]+)/)?.[1],
        )
      expect(yield* Effect.forEach([0, 15, 29, 31], timeOn)).toEqual(["1", "1.75", "2.45", "0.03333333333333333"])
      // Its sound has the video's name, which no other sound of the film may have.
      const clash = yield* Effect.flip(
        prepare(() =>
          Effect.gen(function* () {
            yield* Sound.play(Sound.synth("Demo", { length: "0.1 seconds", render: () => 0 }))
            yield* shotOf(Footage.play(Demo, { length: "0.2 seconds" }), "clash")
          }),
        ),
      )
      expect(clash.message).toContain(`A sound and a video are both named "Demo"`)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("fades its sound out by its out point, not past it, and rings past a stop", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const { file } = yield* recording(directory, "demo", { rate: "30" })
      const Demo = Assets.video("Demo", file)
      const prepared = yield* prepare(() =>
        Effect.gen(function* () {
          // Cut at its out point, a second in, of a four-second recording: its fade ends there.
          yield* shotOf(Footage.play(Demo, { to: "1 second", fadeOut: "0.4 seconds" }), "trimmed")
          // Stopped half a second in: its fade rings 0.4 s past the stop.
          yield* Film.shot(
            Screen,
            Effect.gen(function* () {
              const clip = yield* Footage.play(Demo, { fadeOut: "0.4 seconds" })
              yield* Effect.sleep("0.5 seconds")
              yield* clip.stop
              yield* Effect.sleep("1 second")
              return { clip, title: "stopped" }
            }),
          )
        }),
      )
      const layout = prepared.layout
      const sounds = layout.timing.sounds
      expect(
        sounds.map(({ end, ringsTo }) => [seconds(end), ringsTo === undefined ? undefined : seconds(ringsTo)]),
      ).toEqual([
        [1, undefined],
        [1.5, 1.9],
      ])
      const lengths = soundtrack(layout, prepared.video.fps).clips.map(
        ({ channels, sampleRate }) => (channels[0]?.length ?? 0) / sampleRate,
      )
      expect(lengths[0]).toBeCloseTo(1, 2)
      expect(lengths[1]).toBeCloseTo(0.9, 2)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("keeps its sound on its picture at a rate that isn't a whole number of samples a second", () =>
    Effect.gen(function* () {
      // 40 s at 8,000 Hz, silent until 30 s and loud from there: 0.1000625x is 800.5 samples a second.
      const own = 8000
      const samples = new Float32Array(40 * own)
      samples.fill(0.5, 30 * own)
      const step = Sound.fromSamples("Step", { sampleRate: own, channels: [samples] })
      const prepared = yield* Film.prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Sound.play(step)
                yield* Effect.sleep("320 seconds")
              }),
            ),
        }),
        undefined,
      )
      const layout = prepared.layout
      // Placed as a clip played at that rate, to the film's end.
      const rate = 0.1000625
      const sounds = layout.timing.sounds.map((placed) => ({ ...placed, end: layout.timing.end, rate }))
      const [clip] = soundtrack({ ...layout, timing: { ...layout.timing, sounds } }, prepared.video.fps).clips
      const wav = clip ?? expect.fail("the sound is mixed")
      const loud = wav.channels[0]?.findIndex((value) => value > 0.25) ?? -1
      // Its picture shows the video's 30 s at 30 / rate film seconds: its sound is heard there too,
      // within two of the clip's samples, not 0.19 s early from a rate rounded to 801 samples a second.
      const heard = (clip?.startFrame ?? 0) / fps + loud / wav.sampleRate
      expect(Math.abs(heard - 30 / rate)).toBeLessThan(2 / wav.sampleRate)
    }).pipe(Effect.provide(services)),
  )

  it.effect("refuses a range, a rate or a video a film can't keep, saying what to change", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const { file } = yield* recording(directory, "demo", { rate: "30", silent: true })
      const Demo = Assets.video("Demo", file)
      const refused = (options: Footage.PlayOptions) =>
        Effect.map(Effect.flip(prepare(() => shotOf(Footage.play(Demo, options), "refused"))), (error) => error.message)
      expect(yield* refused({ from: "4 seconds" })).toBe(
        `"Demo" plays from 4 seconds: a clip starts from 0 up to before its end, 4s (in the shot "refused", at 0 s)`,
      )
      expect(yield* refused({ from: "2 seconds", to: "1 second" })).toBe(
        `"Demo" plays to 1 second: a clip ends after where it starts, 2s, and by its end, 4s (in the shot "refused", at 0 s)`,
      )
      expect(yield* refused({ from: "3 seconds", length: "1 second", rate: 2 })).toBe(
        `"Demo" plays for 1 second at a rate of 2 from 3s: that's 2s of it, past its end, 4s. Play it for 500ms at most, or from earlier (in the shot "refused", at 0 s)`,
      )
      expect(yield* refused({ rate: 0 })).toBe(
        `"Demo" plays at a rate of 0: a rate is from 0.1 to 10, 1 as it is and 2 twice as fast (in the shot "refused", at 0 s)`,
      )
      expect(yield* refused({ rate: -1 })).toContain("a rate is from 0.1 to 10")
      expect(yield* refused({ gain: -1 })).toContain("a gain is a number from 0 up")
      // @ts-expect-error a clip ends at its out point or lasts its length, not both
      const both: Footage.PlayOptions = { to: "1 second", length: "1 second" }
      expect(both).toBeDefined()
      // @ts-expect-error a bare number is milliseconds to Effect and seconds to a video: say which
      const bare: Footage.PlayOptions = { from: 2 }
      expect(bare).toBeDefined()
      // Caught, it's a value the timeline can recover from.
      const caught = yield* prepare(() =>
        Effect.gen(function* () {
          const recovered = yield* Effect.option(Footage.play(Demo, { rate: 100 }))
          yield* Film.shot(Black, Effect.sleep("0.5 seconds"))
          expect(Option.isNone(recovered)).toBe(true)
        }),
      )
      expect(caught.layout.timing.problems.map(({ _tag }) => _tag)).toEqual(["Refused"])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "warns in corte check of a clip heard and never drawn, and of a picture played on after its sound stopped",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const directory = yield* fs.makeTempDirectoryScoped()
        const { file } = yield* recording(directory, "demo", { rate: "30" })
        const Demo = Assets.video("Demo", file)
        const footageOf = (
          timeline: () => Effect.Effect<void, Film.InvalidValueError, Film.Timeline | Assets.Assets | Scope.Scope>,
        ) =>
          Effect.map(
            Effect.flatMap(prepare(timeline), (prepared) => checkClips(prepared)),
            ({ footage }) =>
              footage.map(({ code, video, shot, firstFrame, frames }) => ({ code, video, shot, firstFrame, frames })),
          )
        // Played, and its view draws something else.
        const unseen = yield* footageOf(() =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              const clip = yield* Footage.play(Demo, { from: "1 second", to: "2 seconds" })
              yield* Film.until(clip.end)
            }),
            { key: "forgot" },
          ),
        )
        expect(unseen).toEqual([{ code: "footage_unseen", video: "Demo", shot: "forgot", firstFrame: 0, frames: 30 }])
        // Two plays of the very same frames at the same time. Only the second is drawn.
        for (const nested of [false, true]) {
          const twice = yield* Film.prepare(
            Film.make({
              video,
              defaultFont,
              timeline: () =>
                Effect.gen(function* () {
                  const source = nested
                    ? yield* Film.nest("inset", shotOf(Footage.play(Demo, { to: "1 second" }), "inside"), {
                        size: full,
                      })
                    : Demo
                  yield* Film.shot(
                    Screen,
                    Effect.gen(function* () {
                      yield* Footage.play(source, { to: "1 second" })
                      const clip = yield* Footage.play(source, { to: "1 second" })
                      yield* Film.until(clip.end)
                      return { clip, title: "second" }
                    }),
                  )
                }),
            }),
            undefined,
          )
          const checked = yield* checkClips(twice)
          expect(checked.footage).toMatchObject([
            {
              code: "footage_unseen",
              video: nested ? "inset" : "Demo",
              firstFrame: 0,
              frames: 30,
              playback: { _tag: nested ? "Nest" : "Sound", index: 0 },
            },
          ])
        }
        // Stopped half a second in, and the shot held to where it was placed to end.
        const silent = yield* footageOf(() =>
          Film.shot(
            Screen,
            Effect.gen(function* () {
              const clip = yield* Footage.play(Demo, { to: "2 seconds" })
              yield* Effect.forkScoped(Effect.andThen(Effect.sleep("0.5 seconds"), clip.stop))
              yield* Film.until(clip.end)
              return { clip, title: "held" }
            }),
            { key: "held" },
          ),
        )
        expect(silent).toEqual([{ code: "footage_silent", video: "Demo", shot: "held", firstFrame: 15, frames: 45 }])
        // Stopped the moment it starts: all of its picture plays on without it.
        const stoppedAtOnce = yield* footageOf(() =>
          Film.shot(
            Screen,
            Effect.gen(function* () {
              const clip = yield* Footage.play(Demo, { to: "1 second" })
              yield* clip.stop
              yield* Film.until(clip.end)
              return { clip, title: "at once" }
            }),
            { key: "at once" },
          ),
        )
        expect(stoppedAtOnce).toEqual([
          { code: "footage_silent", video: "Demo", shot: "at once", firstFrame: 0, frames: 30 },
        ])
        // A nest that plays it heard and draws something else: the nest is named, as the shot to look in.
        const root = yield* Film.prepare(
          Film.make({
            video,
            defaultFont,
            timeline: () =>
              Effect.gen(function* () {
                const inset = yield* Film.nest(
                  "inset",
                  Film.shot(
                    Black,
                    Effect.gen(function* () {
                      const clip = yield* Footage.play(Demo, { to: "1 second" })
                      yield* Film.until(clip.end)
                    }),
                  ),
                  { size: { width: 64, height: 36 } },
                )
                const outer = yield* Film.nest("outer", shotOf(Footage.play(inset), "screen"), {
                  size: { width: 64, height: 36 },
                })
                yield* shotOf(Footage.play(outer), "whole")
              }),
          }),
        )
        const outer = yield* Film.nestOf(root, "outer")
        const nested = yield* checkClips(outer)
        expect((yield* checkClips(root)).footage).toEqual(nested.footage)
        const selected = yield* checkClips(outer, { shot: "screen", span: { startFrame: 5, durationInFrames: 3 } })
        expect(selected.footage).toMatchObject([{ video: "Demo", nest: "inset", firstFrame: 5, lastFrame: 7 }])
        expect(nested.footage.map(({ code, nest }) => [code, nest])).toEqual([["footage_unseen", "inset"]])
        expect(nested.footage[0]?.message).toContain(
          `of the nest "inset" with sound scheduled, but no frame references this playback`,
        )
        // A nest played and heard, whose own clip is drawn, and the shot that plays it draws something
        // else: the nest is what's unseen, in the film.
        const nestUndrawn = yield* Effect.flatMap(
          Film.prepare(
            Film.make({
              video,
              defaultFont,
              timeline: () =>
                Effect.gen(function* () {
                  const inset = yield* Film.nest("inset", shotOf(Footage.play(Demo, { to: "1 second" }), "inside"), {
                    size: { width: 64, height: 36 },
                  })
                  yield* Film.shot(
                    Black,
                    Effect.gen(function* () {
                      const clip = yield* Footage.play(inset)
                      yield* Film.until(clip.end)
                    }),
                    { key: "forgot the nest" },
                  )
                }),
            }),
            undefined,
          ),
          (prepared) => checkClips(prepared),
        )
        expect(
          nestUndrawn.footage.map(({ code, video, nest, shot, frames }) => ({ code, video, nest, shot, frames })),
        ).toEqual([{ code: "footage_unseen", video: "inset", nest: undefined, shot: "forgot the nest", frames: 30 }])
        // The same, its master turned all the way down inside it: nothing of it is heard, so its
        // picture isn't missed.
        const nestMuted = yield* Effect.flatMap(
          Film.prepare(
            Film.make({
              video,
              defaultFont,
              timeline: () =>
                Effect.gen(function* () {
                  const inset = yield* Film.nest(
                    "inset",
                    Effect.gen(function* () {
                      yield* Mix.fadeScoped("master", { to: 0, over: "0 seconds" })
                      yield* shotOf(Footage.play(Demo, { to: "1 second" }), "inside")
                    }),
                    { size: { width: 64, height: 36 } },
                  )
                  yield* Film.shot(
                    Black,
                    Effect.gen(function* () {
                      const clip = yield* Footage.play(inset)
                      yield* Film.until(clip.end)
                    }),
                    { key: "forgot the nest" },
                  )
                }),
            }),
            undefined,
          ),
          (prepared) => checkClips(prepared),
        )
        expect(nestMuted.footage).toEqual([])
        // The same nest in two shots: drawn in the first, not in the second, which is unseen alone.
        const nestTwice = yield* Effect.flatMap(
          Film.prepare(
            Film.make({
              video,
              defaultFont,
              timeline: () =>
                Effect.gen(function* () {
                  const inset = yield* Film.nest("inset", shotOf(Footage.play(Demo, { to: "1 second" }), "inside"), {
                    size: { width: 64, height: 36 },
                  })
                  yield* shotOf(Footage.play(inset), "drawn")
                  yield* Film.shot(
                    Black,
                    Effect.gen(function* () {
                      const clip = yield* Footage.play(inset)
                      yield* Film.until(clip.end)
                    }),
                    { key: "forgot it the second time" },
                  )
                }),
            }),
            undefined,
          ),
          (prepared) => checkClips(prepared),
        )
        expect(
          nestTwice.footage.map(({ code, video, shot, firstFrame, frames }) => ({
            code,
            video,
            shot,
            firstFrame,
            frames,
          })),
        ).toEqual([
          { code: "footage_unseen", video: "inset", shot: "forgot it the second time", firstFrame: 30, frames: 30 },
        ])
        // A nest whose clip is stopped half a second in and held, placed from its second second: its
        // sound isn't in the film's span, and its picture moves on without it, in the nest's frames.
        const nestedSilent = yield* Effect.flatMap(
          Film.prepare(
            Film.make({
              video,
              defaultFont,
              timeline: () =>
                Effect.gen(function* () {
                  const inset = yield* Film.nest(
                    "inset",
                    Film.shot(
                      Screen,
                      Effect.gen(function* () {
                        const clip = yield* Footage.play(Demo, { to: "2 seconds" })
                        yield* Effect.forkScoped(Effect.andThen(Effect.sleep("0.5 seconds"), clip.stop))
                        yield* Film.until(clip.end)
                        return { clip, title: "inside" }
                      }),
                      { key: "inside" },
                    ),
                    { size: { width: 64, height: 36 } },
                  )
                  yield* shotOf(Footage.play(inset, { from: "1 second" }), "outer")
                }),
            }),
            undefined,
          ),
          (prepared) => checkClips(prepared),
        )
        expect(
          nestedSilent.footage.map(({ code, nest, shot, firstFrame, frames }) => ({
            code,
            nest,
            shot,
            firstFrame,
            frames,
          })),
        ).toEqual([{ code: "footage_silent", nest: "inset", shot: "inside", firstFrame: 15, frames: 45 }])
        // Nothing to say: drawn, ending on its own with the shot held on its last frame, stopped with
        // the shot ending at the stop, muted and not drawn, and played again in the next shot.
        const fine = yield* footageOf(() =>
          Effect.gen(function* () {
            yield* Film.shot(
              Screen,
              Effect.gen(function* () {
                const clip = yield* Footage.play(Demo, { from: "1 second", to: "2 seconds" })
                yield* Film.until(Moment.add(clip.end, Duration.seconds(1)))
                return { clip, title: "held on its last frame" }
              }),
              { key: "ends" },
            )
            yield* Film.shot(
              Screen,
              Effect.gen(function* () {
                const clip = yield* Footage.play(Demo)
                yield* Effect.forkScoped(Effect.andThen(Effect.sleep("0.5 seconds"), clip.stop))
                yield* clip.ended
                return { clip, title: "stopped" }
              }),
              { key: "stopped" },
            )
            yield* Film.shot(
              Black,
              Effect.gen(function* () {
                const clip = yield* Footage.play(Demo, { length: "0.5 seconds", gain: 0 })
                yield* Film.until(clip.end)
              }),
              { key: "muted" },
            )
            yield* shotOf(Footage.play(Demo, { from: "2 seconds", to: "3 seconds" }), "again")
            // Heard for half a second, then the rest of the take with no sound, as it was placed to go on.
            yield* Film.shot(
              Screen,
              Effect.gen(function* () {
                const heard = yield* Footage.play(Demo, { to: "0.5 seconds" })
                yield* Film.until(heard.end)
                const muted = yield* Footage.play(Demo, { from: "0.5 seconds", to: "1.5 seconds", gain: 0 })
                yield* Film.until(muted.end)
                return { clip: { ...heard, end: muted.end, to: muted.to }, title: "muted after" }
              }),
              { key: "muted after" },
            )
            // At 1.3 times, its end off a frame, held a second on its last frame.
            yield* Film.shot(
              Screen,
              Effect.gen(function* () {
                const clip = yield* Footage.play(Demo, { to: "1.24 seconds", rate: 1.3 })
                yield* Film.until(Moment.add(clip.end, Duration.seconds(1)))
                return { clip, title: "faster" }
              }),
              { key: "faster" },
            )
            // Split, the same video twice, heard for a second on one side and muted for two on the
            // other, drawn in both orders.
            for (const order of ["heard first", "muted first"] as const) {
              yield* Film.shot(
                Split(order === "muted first"),
                Effect.gen(function* () {
                  const heard = yield* Footage.play(Demo, { to: "1 second" })
                  const muted = yield* Footage.play(Demo, { to: "2 seconds", gain: 0 })
                  yield* Film.until(muted.end)
                  return { heard, muted }
                }),
                { key: order },
              )
            }
          }),
        )
        expect(fine).toEqual([])
        // Stopped, and a still of the video in the next shot on the time it would have shown then: it
        // doesn't move, and a sound named as the video, played as a sound, isn't footage.
        const still = Video.view({
          name: "Still",
          view: (h) =>
            h.video
              .source(Demo)
              .time(1)
              .geometry({ at: { x: 0, y: 0 }, width: 64, height: 36 }),
        })
        const notMoving = yield* footageOf(() =>
          Effect.gen(function* () {
            yield* Film.shot(
              Screen,
              Effect.gen(function* () {
                const clip = yield* Footage.play(Demo, { to: "2 seconds" })
                yield* Effect.forkScoped(Effect.andThen(Effect.sleep("0.5 seconds"), clip.stop))
                yield* clip.ended
                return { clip, title: "stopped" }
              }),
              { key: "stopped" },
            )
            yield* Film.shot(still, Effect.sleep("1 second"), { key: "still" })
          }),
        )
        expect(notMoving).toEqual([])
        const named = yield* footageOf(() =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Sound.play(
                Sound.synth("Demo", { length: "1 second", render: (age) => Math.sin(2 * Math.PI * 440 * age) }),
              )
              yield* Effect.sleep("1 second")
            }),
            { key: "named" },
          ),
        )
        expect(named).toEqual([])
        // All of a 4 s video, and a view that times it itself, as it was placed, for a second past
        // its end: the decoder holds its last frame there, so it doesn't move.
        const timedByHand = Video.view({
          name: "TimedByHand",
          reads: { time: Video.Time },
          view: (h) => {
            return h.video
              .source(Demo)
              .time(h.reads.time.age)
              .geometry({ at: { x: 0, y: 0 }, width: 64, height: 36 })
          },
        })
        const pastItsEnd = yield* footageOf(() =>
          Film.shot(
            timedByHand,
            Effect.gen(function* () {
              const clip = yield* Footage.play(Demo)
              yield* Film.until(Moment.add(clip.end, Duration.seconds(1)))
            }),
            { key: "past its end" },
          ),
        )
        expect(pastItsEnd).toEqual([])
        // Its role faded to nothing before it plays, and not drawn: nothing of it is heard.
        const roleMuted = yield* footageOf(() =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Mix.fadeScoped("effects", { to: 0 })
              const clip = yield* Footage.play(Demo, { to: "1 second" })
              yield* Film.until(clip.end)
            }),
            { key: "role muted" },
          ),
        )
        expect(roleMuted).toEqual([])
      }).pipe(Effect.scoped, Effect.provide(services)),
    30_000,
  )

  it.effect(
    "scopes a nest's footage check to the local windows played in the selected scene or range",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const directory = yield* fs.makeTempDirectoryScoped()
        const { file } = yield* recording(directory, "demo", { rate: "30" })
        const Demo = Assets.video("Demo", file)
        const nestBuilt: Array<string> = []
        const Inside = (label: string) =>
          Video.view({
            name: label,
            reads: { time: Video.Time },
            view: (h) => {
              nestBuilt.push(`${label}:${Video.frame(h.reads.time)}`)
              return h.rect.geometry({ width: 64, height: 36 }).style({ fill: "#111111" })
            },
          })
        const InsideA = Inside("InsideA")
        const InsideB = Inside("InsideB")
        const InsideC = Inside("InsideC")
        const nestedScoped = yield* Film.prepare(
          Film.make({
            video,
            defaultFont,
            timeline: () =>
              Effect.gen(function* () {
                const inset = yield* Film.nest(
                  "inset",
                  Effect.gen(function* () {
                    yield* Film.shot(
                      InsideA,
                      Effect.gen(function* () {
                        const clip = yield* Footage.play(Demo, { to: "1 second" })
                        yield* Film.until(clip.end)
                      }),
                      { key: "first" },
                    )
                    yield* Film.shot(InsideB, Effect.sleep("1 second"), { key: "middle" })
                    yield* Film.shot(
                      InsideC,
                      Effect.gen(function* () {
                        const clip = yield* Footage.play(Demo, { to: "1 second" })
                        yield* Film.until(clip.end)
                      }),
                      { key: "last" },
                    )
                  }),
                  { size: { width: 64, height: 36 } },
                )
                // Only the clean middle second of inset is played here.
                yield* shotOf(Footage.play(inset, { from: "1 second", to: "2 seconds" }), "middle-slice")
                // Two disjoint placements of inset: first half of Shot 1 and first half of Shot 3.
                yield* Film.shot(
                  Black,
                  Effect.gen(function* () {
                    const firstHalf = yield* Footage.play(inset, { from: "0 seconds", to: "0.5 seconds" })
                    yield* Film.until(firstHalf.end)
                    const lastHalf = yield* Footage.play(inset, { from: "2 seconds", to: "2.5 seconds" })
                    yield* Film.until(lastHalf.end)
                  }),
                  { key: "two-slices" },
                )
                // Two overlapping placements of inset: [0s..0.4s) and [0.2s..0.6s) merge into frames 0..17 once.
                yield* Film.shot(
                  Black,
                  Effect.gen(function* () {
                    const first = yield* Footage.play(inset, { from: "0 seconds", to: "0.4 seconds" })
                    yield* Film.until(first.end)
                    const second = yield* Footage.play(inset, { from: "0.2 seconds", to: "0.6 seconds" })
                    yield* Film.until(second.end)
                  }),
                  { key: "overlapping-slices" },
                )
                yield* Film.shot(Black, Effect.sleep("1 second"), { key: "plain" })
              }),
          }),
          undefined,
        )
        // Shot without the nest skips it completely.
        nestBuilt.length = 0
        const plainShot = yield* checkClips(nestedScoped, { shot: "plain" })
        expect(plainShot.footage).toEqual([])
        expect(nestBuilt).toEqual([])
        // Shot playing only the clean middle second builds only InsideB and reports no warnings from InsideA/InsideC.
        nestBuilt.length = 0
        const middleShot = yield* checkClips(nestedScoped, { shot: "middle-slice" })
        expect(middleShot.footage).toEqual([])
        expect([...new Set(nestBuilt)]).toEqual(Array.from({ length: 30 }, (_, frame) => `InsideB:${frame}`))
        // Shot with two disjoint placements builds only those two 15-frame windows and reports both unseen clips.
        nestBuilt.length = 0
        const twoSlices = yield* checkClips(nestedScoped, { shot: "two-slices" })
        const inside = twoSlices.warnings.find((warning) => "nest" in warning)
        expect(inside).toMatchObject({ nest: "inset", local: { shot: "first", firstFrame: 0, lastFrame: 14 } })
        expect(inside).not.toHaveProperty("firstFrame")
        expect(
          twoSlices.footage.map(({ code, video, nest, shot, firstFrame, lastFrame, frames }) => ({
            code,
            video,
            nest,
            shot,
            firstFrame,
            lastFrame,
            frames,
          })),
        ).toEqual([
          {
            code: "footage_unseen",
            video: "inset",
            nest: undefined,
            shot: "two-slices",
            firstFrame: 30,
            lastFrame: 44,
            frames: 15,
          },
          {
            code: "footage_unseen",
            video: "inset",
            nest: undefined,
            shot: "two-slices",
            firstFrame: 45,
            lastFrame: 59,
            frames: 15,
          },
          {
            code: "footage_unseen",
            video: "Demo",
            nest: "inset",
            shot: "first",
            firstFrame: 0,
            lastFrame: 14,
            frames: 15,
          },
          {
            code: "footage_unseen",
            video: "Demo",
            nest: "inset",
            shot: "last",
            firstFrame: 60,
            lastFrame: 74,
            frames: 15,
          },
        ])
        expect(nestBuilt).toEqual([
          ...Array.from({ length: 15 }, (_, frame) => `InsideA:${frame}`),
          ...Array.from({ length: 15 }, (_, frame) => `InsideC:${frame}`),
        ])
        // Overlapping placements merge into one ascending frame span with no duplicate frame builds.
        nestBuilt.length = 0
        const overlapping = yield* checkClips(nestedScoped, { shot: "overlapping-slices" })
        expect(nestBuilt).toEqual(Array.from({ length: 18 }, (_, frame) => `InsideA:${frame}`))
        expect(
          overlapping.footage
            .filter(({ nest }) => nest === "inset")
            .map(({ code, video, firstFrame, lastFrame, frames }) => ({ code, video, firstFrame, lastFrame, frames })),
        ).toEqual([{ code: "footage_unseen", video: "Demo", firstFrame: 0, lastFrame: 17, frames: 18 }])
      }).pipe(Effect.scoped, Effect.provide(services)),
    30_000,
  )
})

it.effect("samples silent nested footage at two speeds, with an exclusive hold and a loop off the film grid", () =>
  Effect.gen(function* () {
    const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
    const { file } = yield* recording(directory, "silent", { rate: "120", silent: true })
    const source = Assets.video("HighSpeed", file)
    const Pair = Video.view({
      name: "Pair",
      props: Schema.Struct({ slow: Footage.Clip, loop: Footage.Clip }),
      reads: { time: Video.Time },
      view: (h) =>
        h.group(
          h.video.clip(h.props.slow, h.reads.time).geometry(full),
          h.video.clip(h.props.loop, h.reads.time).geometry(full),
        ),
    })
    const prepared = yield* Film.prepare(
      Film.make({
        video,
        defaultFont,
        timeline: () =>
          Effect.gen(function* () {
            const nested = yield* Film.nest(
              "pair",
              Film.shot(
                Pair,
                Effect.gen(function* () {
                  const slow = yield* Footage.play(source, { rate: 0.25, to: "1 second" })
                  const loop = yield* Footage.loop(source, { from: "13 millis", to: "113 millis" })
                  yield* Effect.sleep("4.2 seconds")
                  return { slow, loop }
                }),
              ),
              { size: full },
            )
            yield* shotOf(Footage.play(nested), "screen")
          }),
      }),
      undefined,
    )
    const [clip] = prepared.assets.videos.values()
    if (clip?.kind !== "raster") return expect.fail("missing clip")
    const picture = yield* clip.frameAt(Duration.seconds(62 / 120))
    expect(picture.index).toBe(Assets.PictureIndex.make(62))
    expect((yield* clip.frameAt(picture.start)).index).toBe(picture.index)
    // @ts-expect-error a source picture number is not a film frame
    const wrong = () => prepared.sceneAt(picture.index)
    expect(wrong).toBeDefined()
    const read = Effect.fnUntraced(function* (frame: number) {
      const scene = yield* prepared.sceneAt(Film.FrameIndex.make(frame))
      const videos = (node: Scene.Node): ReadonlyArray<number> =>
        node._tag === "Group"
          ? node.children.flatMap(videos)
          : node._tag === "Video" && node.asset === "HighSpeed"
            ? [node.time]
            : []
      const times = videos(scene.root)
      return yield* Effect.forEach(times, (t) => Effect.map(clip.frameAt(Duration.seconds(t)), (f) => f.index))
    })
    expect(yield* read(122)).toEqual([119, 9])
    expect(yield* read(62)).toEqual([62, 9])
    expect(yield* read(3)).toEqual([3, 1])
    expect(yield* read(1)).toEqual([1, 5])
    expect(yield* read(120)).toEqual([119, 1])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("keeps each exact source out point through the clip schema when two film ends coincide", () =>
  Effect.gen(function* () {
    const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
    for (const silent of [true, false]) {
      const { file } = yield* recording(directory, silent ? "mute" : "sound", { rate: "30", silent })
      const source = Assets.video("CloseCuts", file)
      for (const order of [
        [0, 1],
        [1, 0],
      ]) {
        const prepared = yield* prepare(() =>
          Film.shot(
            Split(false),
            Effect.gen(function* () {
              const clips = yield* Effect.forEach(order, (ns) =>
                Footage.play(source, { rate: 10, to: Duration.nanos(1_000_000_000n + BigInt(ns)) }),
              )
              const [heard, muted] = clips
              if (!heard || !muted) return expect.fail("missing pair")
              expect(heard.end).toEqual(muted.end)
              expect([heard.to, muted.to].map(Duration.toNanosUnsafe)).toEqual(
                order.map((ns) => 1_000_000_000n + BigInt(ns)),
              )
              const roundTrip = Schema.toCodecJson(Footage.Clip)
              const copy = (clip: Footage.Clip) =>
                Schema.encodeEffect(roundTrip)(clip).pipe(Effect.flatMap(Schema.decodeEffect(roundTrip)), Effect.orDie)
              yield* Effect.sleep("300 millis")
              return { heard: yield* copy(heard), muted: yield* copy(muted) }
            }),
          ),
        )
        const [video] = prepared.assets.videos.values()
        if (video?.kind !== "raster") return expect.fail("missing video")
        for (const frame of [3, 5]) {
          const scene = yield* prepared.sceneAt(Film.FrameIndex.make(frame))
          const times = scene.root.children.flatMap((child) => (child._tag === "Video" ? [child.time] : []))
          const shown = yield* Effect.forEach(times, (t) =>
            Effect.map(video.frameAt(Duration.seconds(t)), (f) => f.index),
          )
          expect(shown).toEqual(order.map((ns) => 29 + ns))
        }
      }
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it("rejects missing, empty and reversed source intervals for both kinds of clip", () => {
  const isClip = Schema.is(Footage.Clip)
  const fields = { video: "Example", start: Moment.zero, rate: 1, from: Duration.seconds(1) }
  const once = { ...fields, end: Moment.makeUnsafe("1 second") }
  expect(isClip(once)).toBe(false)
  for (const clip of [once, { ...fields, loop: true }]) {
    expect(isClip({ ...clip, to: Duration.seconds(2) })).toBe(true)
    expect(isClip({ ...clip, to: Duration.seconds(1) })).toBe(false)
    expect(isClip({ ...clip, to: Duration.zero })).toBe(false)
  }
})

it.effect(
  "places copied high-speed cuts on one film frame, before a shot or at the end",
  () =>
    Effect.gen(function* () {
      const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
      const { file } = yield* recording(directory, "dial", { rate: "120" })
      const dial = Assets.video("Dial", file)
      const next = Video.view({ name: "Next", view: (h) => h.group() })
      const intervals = [
        { from: "0.516666667 seconds", to: "0.525 seconds", rate: 0.25 },
        { from: "0.533333333 seconds", to: "0.541666667 seconds", rate: 0.25 },
      ] as const
      for (const cut of intervals) {
        const dub = Sound.synth("Dub", { length: "4 seconds", points: { stop: cut.to }, render: () => 0 })
        for (const followed of [false, true]) {
          const prepared = yield* prepare(() =>
            Effect.gen(function* () {
              yield* Film.shot(
                Screen,
                Effect.gen(function* () {
                  const clip = yield* Footage.play(dial, cut)
                  const audio = yield* Sound.play(dub, cut)
                  expect(clip.end).toEqual(Moment.fromFrameUnsafe(1, Moment.FrameRate.make(fps)))
                  expect(clip.at(cut.to)).toEqual(clip.end)
                  expect(clip.at(clip.to)).toEqual(clip.end)
                  expect(audio.at("stop")).toEqual(clip.end)
                  expect(audio.end).toEqual(clip.end)
                  yield* Film.until(clip.end)
                  return { clip, title: "Flash" }
                }),
              )
              if (followed) yield* Film.shot(next, { length: "1 frame" })
            }),
          )
          expect(prepared.video.durationInFrames).toBe(followed ? 2 : 1)
          expect(prepared.shots.map((s) => s.startFrame)).toEqual(followed ? [0, 1] : [0])
          expect(prepared.layout.timing.sounds.map((s) => s.end.flicks)).toEqual([23_520_000, 23_520_000])
        }
      }
      yield* prepare(() =>
        Film.shot(
          Screen,
          Effect.gen(function* () {
            // These two distinct nanoseconds round to the same source flick.
            const tiny = yield* Footage.play(dial, {
              from: Duration.nanos(66_666_666n),
              to: Duration.nanos(66_666_667n),
              rate: 0.25,
            })
            expect(tiny.end).toEqual(Moment.makeUnsafe(Duration.nanos(4n)))
            expect(tiny.at(tiny.to)).toEqual(tiny.end)
            const clip = yield* Footage.play(dial, { from: "0.533333333 seconds", length: "1 frame", rate: 0.25 })
            expect(clip.end.flicks).toBe(23_520_000)
            expect(clip.at(clip.to)).toEqual(clip.end)
            yield* Film.until(clip.end)
            return { clip, title: "Counted" }
          }),
        ),
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  30_000,
)
it("rejects contradictory edits at end even when a saved clip also claims to loop", () => {
  const clip = {
    video: "Demo",
    start: Moment.zero,
    end: Moment.makeUnsafe("1 second"),
    from: Duration.zero,
    to: Duration.seconds(5),
    rate: 5,
  }
  const codec = Schema.toCodecJson(Footage.Clip)
  const original = Schema.encodeSync(codec)(clip)
  expect(Schema.decodeSync(codec)(original)).toEqual(clip)
  const stored = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(original)
  const stale = { ...stored, rate: 1 }
  const read = Schema.decodeUnknownSync(codec)
  expect(() => read(stale)).toThrow(/Expected end at 3528000000 flicks.*received 705600000.*Footage\.play/)
  expect(() => read(stale)).toThrow(/\["end"\]/)
  expect(() => read({ ...stale, loop: true })).toThrow()
  expect(Schema.is(Footage.Clip)({ ...clip, rate: 1, loop: true })).toBe(false)
  expect(Schema.is(Footage.Clip)({ ...clip, end: Moment.zero })).toBe(false)
  // A counted end may be clamped at the source end by at most one microsecond.
  const decodeAll = Schema.decodeUnknownResult(Footage.Clip, { errors: "all" })
  expect(decodeAll({ ...clip, to: Duration.infinity })._tag).toBe("Failure")
  expect(decodeAll({ ...clip, from: Duration.negativeInfinity })._tag).toBe("Failure")
  const valid = Schema.is(Footage.Clip)
  expect(valid({ ...clip, to: Duration.nanos(4_999_999_000n) })).toBe(true)
  expect(valid({ ...clip, to: Duration.nanos(4_999_998_999n) })).toBe(false)
  expect(valid({ ...clip, to: Duration.nanos(5_000_000_100n) })).toBe(false)
})

it.effect(
  "round-trips stopped and counted clips, implicit nest ends and clamped source cuts without a film rate",
  () =>
    Effect.gen(function* () {
      const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
      const silent = Assets.video("Silent", (yield* recording(directory, "silent", { rate: "30", silent: true })).file)
      const heard = Assets.video("Heard", (yield* recording(directory, "heard", { rate: "30" })).file)
      const Blank = Video.view({ name: "Blank", view: (h) => h.group() })
      const codec = Schema.fromJsonString(Schema.toCodecJson(Footage.Clip))
      const verify = Effect.fnUntraced(function* (clip: Footage.Playing) {
        yield* clip.stop
        const encoded = yield* Schema.encodeEffect(codec)(clip)
        const decoded = yield* Schema.decodeEffect(codec)(encoded)
        expect(decoded).toMatchObject({ start: clip.start, end: clip.end, rate: clip.rate })
        expect(Duration.toNanosUnsafe(decoded.to)).toBe(Duration.toNanosUnsafe(clip.to))
        expect(clip.at(clip.to)).toEqual(clip.end)
      })
      for (const fps of [29, 30_000 / 1001]) {
        for (const rate of [0.1, 10]) {
          const frame = Moment.fromFrameUnsafe(1, Moment.FrameRate.make(fps))
          const length = Duration.seconds(Moment.toSeconds(frame) * rate - 250e-9)
          yield* Film.prepare(
            Film.make({
              video: { ...video, fps },
              defaultFont,
              timeline: () =>
                Effect.gen(function* () {
                  const nested = yield* Film.nest("Short", Film.shot(Blank, { length }), { size: full })
                  yield* Film.shot(
                    Blank,
                    Effect.gen(function* () {
                      const counted = yield* Footage.play(nested, { length: "1 frame", rate })
                      expect(counted.end).toEqual(frame)
                      expect(Duration.toSeconds(counted.to)).toBeLessThan(Moment.toSeconds(frame) * rate)
                      yield* verify(counted)
                      yield* verify(yield* Footage.play(nested, { rate }))
                      for (const file of [silent, heard]) {
                        yield* verify(
                          yield* Footage.play(file, { length: "2 frames", rate, from: "0.516666667 seconds" }),
                        )
                        yield* verify(yield* Footage.play(file, { rate, from: "0.533333333 seconds" }))
                      }
                      yield* Effect.sleep("100 millis")
                    }),
                  )
                }),
            }),
            undefined,
          )
        }
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  30_000,
)
