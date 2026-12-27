import { expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Layer, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Film, Movie, Skia, Video } from "corte-video"
import { provided, withCache } from "../../../tests/support.ts"
import { Title as TitleView } from "../../../tests/fixtures/nested-film.ts"
import { defaultFont } from "../../../examples/hello-video/settings.ts"

const drawing = Skia.layer.pipe(Layer.provideMerge(provided))
const video = { width: 48, height: 32, fps: 24 }
const Blank = Video.view({ name: "Blank", view: (h) => h.group.style({ fill: "#FF0000" }) })
const memory = Film.make({ video, defaultFont, timeline: () => Film.shot(Blank, { length: "1 second" }) })

// Put the entry under the workspace so a real child runtime can resolve the same packages.
const file = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve("out")
  yield* fs.makeDirectory(root, { recursive: true })
  const directory = yield* fs.makeTempDirectoryScoped({ directory: root })
  const entry = path.join(directory, "Title.ts")
  const output = path.join(directory, "title.mp4")
  const cache = path.join(directory, "cache")
  const source = `
    import { Film, Video } from "corte-video"
    import { Effect, Schema } from "effect"
    const props = Schema.Struct({ color: Schema.String })
    const Title = Video.view({name:"Title",props,reads:{time:Video.Time},view:h=>{
      const frame = Video.frame(h.reads.time)
      const fill = frame < 9 ? h.props.color : frame < 16 ? "#FF0000" : frame < 23 ? "#0000FF" : "#FFFFFF"
      return h.group.style({fill})
    }})
    const film = Film.make({video:({color})=>({...${JSON.stringify(video)},width:color==="#FF00FF"?64:48}), props, timeline:input=>Effect.gen(function*(){
      yield* Film.shot(Title,Effect.succeed({color:"#00FF00"}),{key:"before",length:"0.5 seconds"})
      yield* Film.shot(Title,Effect.succeed(input),{key:"after",length:"2 seconds"})
    })})
  `
  yield* fs.writeFileString(entry, source + "export default Film.entry(film)")
  return { fs, entry, output, cache, directory, source }
})
const input = { color: "#FF00FF" }

it.live(
  "reopens file inputs in real workers, joins selected frames in order and reuses their segments",
  () =>
    Effect.gen(function* () {
      const { fs, entry, output, cache } = yield* file
      const prepared = yield* Movie.open(entry, { input })
      expect(prepared.video.width).toBe(64)
      const options = {
        output,
        title: "Corte",
        processes: 4,
        concurrency: 1,
        incremental: true,
        shot: "after",
        span: { startFrame: 2, durationInFrames: 28 },
      }
      const run = Movie.streamRender(prepared, options).pipe(
        Stream.runCollect,
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ CORTE_CACHE: cache })),
      )
      const cold = yield* run
      expect(cold.every(Schema.is(Movie.Progress))).toBe(true)
      expect(cold.at(-1)).toMatchObject({
        _tag: "Written",
        processes: 4,
        sceneProcesses: 4,
        incremental: { segmented: { segments: 4, reused: 0 } },
      })
      const frames = cold.filter((e) => e._tag === "Drawn")
      expect(frames.map((e) => e.done)).toEqual(Array.from({ length: 28 }, (_, i) => i + 1))
      const colors = ["#FF00FF", "#FF0000", "#0000FF", "#FFFFFF"]
      expect(
        frames.every(
          (e) =>
            e.worker !== undefined &&
            e.frame === e.index + 14 &&
            e.color.toUpperCase() === colors[Math.floor(e.index / 7)],
        ),
      ).toBe(true)
      expect(new Set(frames.map((e) => e.lane))).toEqual(new Set([0, 1, 2, 3]))
      expect(yield* fs.exists(cache)).toBe(true)
      const warm = yield* run
      expect(warm.at(-1)).toMatchObject({
        incremental: { stats: { hits: 0, misses: 0 }, segmented: { reused: 4, framesReused: 28 } },
      })
      expect(warm.filter((e) => e._tag === "Drawn" && e.origin === "segment")).toHaveLength(28)
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const metadata = yield* spawner.string(
        ChildProcess.make("ffprobe", [
          "-v",
          "error",
          "-show_entries",
          "stream=width,nb_frames:format_tags=title",
          "-of",
          "compact",
          output,
        ]),
      )
      expect(metadata).toContain("width=64")
      expect(metadata).toContain("nb_frames=28")
      expect(metadata).toContain("title=Corte")
    }).pipe(Effect.scoped, Effect.provide(drawing)),
  60_000,
)

it.live(
  "shares the recorder with in-memory films and keeps a GIF in one palette",
  () =>
    Effect.gen(function* () {
      const prepared = yield* Film.prepare(memory)
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
      const options = { output: `${dir}/output.mp4`, processes: 2, concurrency: 1, incremental: true }
      const events = yield* Movie.streamRender(prepared, options).pipe(Stream.runCollect)
      expect(events.at(-1)).toMatchObject({ processes: 2, sceneProcesses: 1 })
      const frames = events.filter((e) => e._tag === "Drawn")
      expect(frames.filter((e) => e.origin === "frame").length).toBeGreaterThan(0)
      const second = yield* Movie.render(prepared, options)
      expect(second.incremental?.segmented?.framesReused).toBe(24)
      expect(second.concurrency).toBe(1)
      expect(Schema.is(Movie.Progress)({ ...second, concurrency: 0 })).toBe(false)
      const gif = yield* Movie.render(prepared, { ...options, output: `${dir}/clip.gif` })
      expect(gif.processes).toBe(1)
      expect(gif.incremental?.segmented).toBeUndefined()
      for (const processes of [0, 1.5, 65]) {
        const error = yield* Effect.flip(Movie.render(prepared, { ...options, processes }))
        expect(Schema.isSchemaError(error)).toBe(true)
      }
    }).pipe(withCache, Effect.scoped, Effect.provide(drawing)),
  30_000,
)

it.live(
  "keeps the original output on a worker failure and removes staging files",
  () =>
    Effect.gen(function* () {
      const { fs, entry, output, directory, source } = yield* file
      const prepared = yield* Movie.open(entry, { input })
      yield* fs.writeFileString(output, "original")
      yield* fs.writeFileString(entry, source.replace("2 seconds", "3 seconds") + "export default Film.entry(film)")
      const changed = yield* Effect.flip(Movie.render(prepared, { output, processes: 2 }))
      expect(changed).toMatchObject({ _tag: "RenderError", reason: { _tag: "WorkerFailed" } })
      expect(yield* fs.readFileString(output)).toBe("original")
      yield* fs.remove(entry)
      const failure = yield* Effect.flip(Movie.render(prepared, { output, processes: 2 }))
      expect(failure).toMatchObject({ _tag: "RenderError", reason: { _tag: "WorkerFailed" } })
      expect(yield* fs.readFileString(output)).toBe("original")
      expect(yield* fs.readDirectory(directory)).toEqual(["title.mp4"])
    }).pipe(Effect.scoped, Effect.provide(drawing)),
  30_000,
)

it.live(
  "keeps layers in their original preparation while splitting encoding",
  () =>
    Effect.gen(function* () {
      const { fs, entry, output, source } = yield* file
      yield* fs.writeFileString(
        entry,
        source +
          `
      import { Layer } from "effect"
      export default film.pipe(Film.provide(Layer.empty),Film.entry)
    `,
      )
      const prepared = yield* Movie.open(entry, { input })
      yield* fs.remove(entry)
      const result = yield* Movie.render(prepared, { output, processes: 2 })
      expect(result).toMatchObject({ processes: 2, sceneProcesses: 1 })
    }).pipe(Effect.scoped, Effect.provide(drawing)),
  30_000,
)

it.live(
  "shares a file's prepared nests across edits and checks their timelines in isolated workers",
  () =>
    Effect.gen(function* () {
      const { fs, entry, output } = yield* file
      const source = yield* fs.readFileString("tests/fixtures/nested-film.ts")
      yield* fs.writeFileString(entry, source)
      const root = yield* Movie.open(entry)
      const fast = yield* Film.nestOf(root, "fast")
      const slow = yield* Film.nestOf(root, "slow")
      const title = yield* Film.nestOf(fast, "title")
      expect(title).toBe(yield* Film.nestOf(slow, "title"))
      expect(title).toBe(yield* Film.nestOf(root, "title"))
      expect([fast, slow, title].map((cut) => cut.video.durationInFrames)).toEqual([12, 48, 24])
      expect((yield* Film.nestOf(root, "unused")).video.durationInFrames).toBe(24)
      const missing = yield* Effect.flip(Film.nestOf(fast, "unused"))
      expect(missing.reason.available).toEqual(["title"])
      const hint = yield* Effect.flip(Film.still(fast, TitleView))
      expect(hint).toMatchObject({ reason: { _tag: "UnknownShotError", nests: ["title"] } })
      const options = { output, processes: 2 }
      const events = yield* Movie.streamRender(title, options).pipe(Stream.runCollect)
      expect(events.at(-1)).toMatchObject({ sceneProcesses: 2 })
      expect(events.filter((event) => event._tag === "Drawn").map((event) => event.color.toUpperCase())).toEqual(
        Array.from({ length: 24 }, () => "#00FF00"),
      )
      // Only a descendant's props change. The enclosing edit still lasts twelve frames.
      yield* fs.writeFileString(entry, source.replace("#00FF00", "#0000FF"))
      const changed = yield* Effect.flip(Movie.render(fast, options))
      expect(changed).toMatchObject({ _tag: "RenderError", reason: { _tag: "WorkerFailed" } })
    }).pipe(Effect.scoped, Effect.provide(drawing)),
  30_000,
)

it.live(
  "builds voices and speaks only in the owner while workers draw the same timed edit and mix",
  () =>
    Effect.gen(function* () {
      const { fs, entry, output, source, directory } = yield* file
      const cast =
        source +
        `
        import { Cut, Mix, Speech } from "corte-video"
        import { Option } from "effect"
        class Guide extends Speech.Voice()("render/Guide", {acts:["speed"]}) {}
        class Pilot extends Speech.Voice()("render/Pilot") {}
        const owner = () => {
          if (process.pid !== ${process.pid}) throw new Error("a worker called a voice provider")
        }
        const voice = Effect.sync(() => {
          owner()
          return {
            language: "en",
            acts: ["speed"],
            speak: (lines) => Effect.sync(() => {
              owner()
              const samples = new Float32Array(8000)
              for(let i=2000;i<4000;i++) samples[i]=0.3*Math.sin(i/3)
              return lines.map(() => Speech.wav({sampleRate:8000,channels:[samples]}))
            })
          }
        })
        const Meter = Video.view({
          name: "Meter",
          props: Schema.Struct({ heard: Mix.Listening }),
          reads: { time: Video.Time, cut: Cut.Cut },
          view: h => {
            const db = Option.getOrThrow(Cut.level(h.reads.cut, h.props.heard, h.reads.time.at))
            return h.group.style({ fill: db > -45 ? "#00FF00" : "#FF0000" })
          }
        })
        const guided = Film.make({video:${JSON.stringify(video)}, timeline:()=>Effect.gen(function*(){
          yield* Film.shot(Meter,Effect.gen(function*(){
            const clock = yield* Guide.take("clock", {speed:1.1})
            const hello = yield* Guide.take("hello")
            const quick = yield* hello.fit("250 millis")
            yield* quick.say()
            yield* Effect.sleep(clock.length)
            yield* Pilot.say("world")
            return {heard: yield* Mix.listen("master")}
          }))
        })})
        export default guided.pipe(Film.provide([Guide.toLayer(voice),Pilot.toLayer(voice)]), Film.entry)
      `
      yield* fs.writeFileString(entry, cast)
      const prepared = yield* Movie.open(entry)
      expect(prepared.layout.takes.size).toBe(4)
      expect(prepared.video.durationInFrames).toBe(27)
      const serial = output + ".serial.mp4"
      const colors = (events: ReadonlyArray<Movie.Progress>) =>
        events
          .flatMap((event) => (event._tag === "Drawn" ? [[event.index, event.color] as const] : []))
          .sort(([a], [b]) => a - b)
      const reference = yield* Movie.streamRender(prepared, { output: serial, processes: 1, concurrency: 1 }).pipe(
        Stream.runCollect,
      )
      const run = yield* Movie.streamRender(prepared, { output, processes: 2, concurrency: 1 }).pipe(Stream.runCollect)
      expect(run.at(-1)).toMatchObject({ sceneProcesses: 2 })
      expect(colors(run)).toEqual(colors(reference))
      expect(new Set(colors(run).map(([, color]) => color)).size).toBe(2)
      const frames = run.filter((event) => event._tag === "Drawn")
      expect(frames.every((frame) => frame.worker !== undefined)).toBe(true)
      expect(new Set(frames.map((frame) => frame.lane))).toEqual(new Set([0, 1]))
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const hash = (path: string) =>
        spawner.string(ChildProcess.make("ffmpeg", ["-v", "error", "-i", path, "-map", "0:a:0", "-f", "hash", "-"]))
      expect(yield* hash(output)).toEqual(yield* hash(serial))
      expect((yield* fs.readDirectory(directory)).some((name) => name.startsWith(".video-"))).toBe(false)
      yield* fs.writeFileString(entry, cast.replace('Guide.take("hello")', 'Guide.take("different")'))
      const changed = yield* Effect.flip(Movie.render(prepared, { output, processes: 2 }))
      expect(changed).toMatchObject({ _tag: "RenderError", reason: { _tag: "WorkerFailed" } })
    }).pipe(Effect.scoped, Effect.provide(drawing)),
  60_000,
)

it.live(
  "keeps other services local when provided alongside a voice",
  () =>
    Effect.gen(function* () {
      const { fs, entry, output, source } = yield* file
      yield* fs.writeFileString(
        entry,
        source +
          `
        import { Speech } from "corte-video"
        import { Layer } from "effect"
        class Narrator extends Speech.Voice()("render/Narrator") {}
        const voice = Narrator.toLayer({ speak: () => Effect.succeed([]) })
        export default film.pipe(Film.provide([voice, Layer.empty]), Film.provide(voice), Film.entry)
      `,
      )
      const prepared = yield* Movie.open(entry, { input })
      yield* fs.remove(entry)
      const result = yield* Movie.render(prepared, { output, processes: 2 })
      expect(result).toMatchObject({ processes: 2, sceneProcesses: 1 })
    }).pipe(Effect.scoped, Effect.provide(drawing)),
  30_000,
)
