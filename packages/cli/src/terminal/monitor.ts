import * as Clock from "effect/Clock"
import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stdio from "effect/Stdio"
import * as Reuse from "@corte/core/internal/reuse"
import * as Measure from "../measure.ts"
import type * as Shown from "./shown.ts"
import * as Screen from "./screen.ts"
import { Terminal } from "./terminal.ts"

// How a command reports while it works. At a terminal, a footer the terminal's own thread draws
// (see `terminal.ts`); for a program or an agent, a line at each tenth of the way; and between
// `corte render --processes` and its parts, a line for each frame that the parent reads.

/** How a render reports: live on a terminal, in lines to a program, or to its parent process. */
export type Mode = "live" | "lines" | "part"

/** Set by `corte render --processes` on each part it starts, for the part to report to it. */
export const partVariable = "CORTE_RENDER_PART"

const present = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Effect.map((value) => Option.isSome(value) && value.value !== ""),
    Effect.orElseSucceed(() => false),
  )

/** How this process reports, and whether it answers a person with a card. */
export const detect = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  const term = yield* Config.option(Config.String("TERM")).pipe(Effect.orElseSucceed(() => Option.none<string>()))
  const dumb = Option.exists(term, (each) => each === "dumb")
  const part = yield* present(partVariable)
  const stderr = yield* stdio.stderrIsTerminal
  const stdout = yield* stdio.stdoutIsTerminal
  const ci = yield* present("CI")
  const mode: Mode = part ? "part" : stderr && !dumb && !ci ? "live" : "lines"
  return {
    mode,
    /** Whether the answer on stdout is a card: when it's a terminal too. */
    cards: mode === "live" && stdout,
  }
})

const memory = Effect.sync(() => process.memoryUsage().rss / 1024 / 1024)

/** The CPU this process has used, every thread's, in milliseconds. */
export const cpuTime = Effect.sync(() => {
  const { user, system } = process.cpuUsage()
  return (user + system) / 1000
})

/** Shows `shows` at the foot of the terminal while `body` runs. */
const showing = <A, E, R>(shows: Shown.Shows, body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal
    yield* terminal.show(shows)
    return yield* body.pipe(Effect.ensuring(terminal.show(undefined)))
  })

/** A spinner while `body` runs, at a terminal; nothing more without one. */
export const spinning = <A, E, R>(label: string, body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    if ((yield* detect).mode !== "live") return yield* body
    return yield* showing({ _tag: "Spinning", label, startedAt: yield* Clock.currentTimeMillis }, body)
  })

/**
 * A bar while `body` works through `total` steps, at a terminal; nothing more without one. `body`
 * is given what to call as it finishes each.
 */
export const progress = <A, E, R>(
  label: string,
  total: number,
  body: (step: (done: number) => Effect.Effect<void>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    if ((yield* detect).mode !== "live") return yield* body(() => Effect.void)
    const terminal = yield* Terminal
    const startedAt = yield* Clock.currentTimeMillis
    let shownAt = 0
    // A dozen times a second at most: the terminal's thread draws in between.
    const step = (done: number) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        if (now - shownAt < 80 && done < total) return
        shownAt = now
        yield* terminal.show({ _tag: "Progress", label, startedAt, done, total })
      })
    return yield* showing({ _tag: "Progress", label, startedAt, done: 0, total }, body(step))
  })

/** What a render is, before it starts. */
export interface Plan {
  readonly file: string
  readonly scene: string | undefined
  readonly width: number
  readonly height: number
  readonly fps: number
  readonly how: string
  readonly offset: number
  readonly count: number
  readonly shots: ReadonlyArray<Screen.Shot>
  /** Each process's frames, among those drawn; one share for a render in one process. */
  readonly shares: ReadonlyArray<{ readonly from: number; readonly to: number }>
}

/** What the render tells the monitor as it goes. */
export interface Monitor {
  readonly mode: Mode
  readonly render: Screen.Render
  /** A frame drawn: by which process, which among those drawn, and its picture or colour. */
  readonly drawn: (frame: {
    readonly lane: number
    readonly index: number
    readonly picture?: Screen.Picture | undefined
    readonly color?: Screen.Rgb | undefined
    readonly sceneMs?: number | undefined
    readonly rasterMs?: number | undefined
    /**
     * How long its process waited for it, the CPU it used meanwhile and the memory it held, when a
     * part measured them itself.
     */
    readonly waitMs?: number | undefined
    readonly cpuMs?: number | undefined
    readonly rssMiB?: number | undefined
    /** What drawing it was made of, as the spans round its parts measured it. */
    readonly parts?: ReadonlyArray<Measure.Part> | undefined
  }) => Effect.Effect<void>
  /** A picture of a frame a process drew, without counting it: what a part sends now and then. */
  readonly picture: (lane: number, picture: Screen.Picture) => Effect.Effect<void>
  /** What it's doing besides drawing frames, or `undefined` once it's drawing them again. */
  readonly phase: (text: string | undefined) => Effect.Effect<void>
  /**
   * Frames start coming now: what came before, such as mixing the soundtrack, isn't a frame's
   * wait or CPU.
   */
  readonly begin: Effect.Effect<void>
}

// How small a picture a part sends its parent, and how often.
const thumbnail = { width: 96, height: 54, every: 100 } as const

// How big a picture the footer gets: about what its viewfinder shows, two pixels to a cell.
const shownWidth = 192

/** The render as it stands at `now`, for the footer: its pictures shrunk to what it shows. */
const snapshot = (render: Screen.Render, now: number, shrunk: (picture: Screen.Picture) => Screen.Picture) => {
  const rendering: Shown.Rendering = {
    _tag: "Rendering",
    file: render.file,
    ...(render.scene === undefined ? {} : { scene: render.scene }),
    width: render.width,
    height: render.height,
    fps: render.fps,
    how: render.how,
    offset: render.offset,
    count: render.count,
    shots: render.shots,
    lanes: render.lanes.map((lane) => ({
      from: lane.from,
      to: lane.to,
      done: lane.done,
      head: lane.head,
      ...(lane.picture === undefined ? {} : { picture: shrunk(lane.picture) }),
    })),
    colors: Array.from(render.colors),
    startedAt: render.startedAt,
    at: now,
    speed: Screen.speed(render, now),
    speeds: [...render.speeds],
    sceneMs: render.sceneMs,
    rasterMs: render.rasterMs,
    ...(render.phase === undefined ? {} : { phase: render.phase }),
    memory: render.memory,
  }
  return rendering
}

/**
 * Runs a render under its monitor: `body` gets the monitor to tell how far it's got, and the
 * monitor shows it, live, in lines, or to the parent process, as `detect` finds.
 */
export const watch = <A, E, R>(plan: Plan, body: (monitor: Monitor) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { mode } = yield* detect
    const startedAt = yield* Clock.currentTimeMillis
    const startedCpu = yield* cpuTime
    const render: Screen.Render = {
      ...plan,
      lanes: plan.shares.map((share) => ({
        ...share,
        done: 0,
        head: share.from,
        picture: undefined,
        lastAt: startedAt,
        lastCpuMs: startedCpu,
      })),
      colors: new Int32Array(plan.count).fill(-1),
      startedAt,
      stamps: [],
      speeds: [],
      sceneMs: 0,
      rasterMs: 0,
      spent: Screen.unspent(plan.count),
      phase: undefined,
      memory: 0,
    }
    // At a terminal: what the footer shows, a dozen times a second at most, and whenever the
    // render's thread is free.
    const terminal = mode === "live" ? yield* Terminal : undefined
    const shrunk = new WeakMap<Screen.Picture, Screen.Picture>()
    const shrink = (picture: Screen.Picture) => {
      const known = shrunk.get(picture)
      if (known !== undefined) return known
      const height = Math.max(1, Math.round((shownWidth * picture.height) / Math.max(1, picture.width)))
      const made = Screen.shrink(picture, shownWidth, height)
      shrunk.set(picture, made)
      return made
    }
    let shownAt = 0
    const show = (force: boolean) =>
      Effect.gen(function* () {
        if (terminal === undefined) return
        const now = yield* Clock.currentTimeMillis
        if (!force && now - shownAt < 80) return
        shownAt = now
        yield* terminal.show(snapshot(render, now, shrink))
      })
    let decile = 0
    let sentAt = 0
    const drawn: Monitor["drawn"] = (frame) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const lane = render.lanes[frame.lane]
        if (lane === undefined) return
        const color = frame.color ?? (frame.picture === undefined ? undefined : Screen.average(frame.picture))
        if (color !== undefined && frame.index >= 0 && frame.index < render.count) render.colors[frame.index] = color
        lane.done++
        lane.head = frame.index
        if (frame.picture !== undefined) lane.picture = frame.picture
        render.sceneMs += frame.sceneMs ?? 0
        render.rasterMs += frame.rasterMs ?? 0
        // What this frame cost: its work, and the wait for it since its process's last one, with
        // the CPU the process used meanwhile and the memory it holds now.
        const waitMs = frame.waitMs ?? Math.max(0, now - lane.lastAt)
        lane.lastAt = now
        const cpuNow = frame.cpuMs === undefined ? yield* cpuTime : lane.lastCpuMs
        const cpuMs = frame.cpuMs ?? Math.max(0, cpuNow - lane.lastCpuMs)
        lane.lastCpuMs = cpuNow
        const rssMiB = frame.rssMiB ?? (yield* memory)
        if (frame.index >= 0 && frame.index < render.count) {
          render.spent.sceneMs[frame.index] = frame.sceneMs ?? 0
          render.spent.rasterMs[frame.index] = frame.rasterMs ?? 0
          render.spent.waitMs[frame.index] = waitMs
          render.spent.cpuMs[frame.index] = cpuMs
          render.spent.rssMiB[frame.index] = rssMiB
          render.spent.parts[frame.index] = frame.parts
        }
        render.stamps.push(now)
        if (render.stamps.length > 240) render.stamps.splice(0, render.stamps.length - 240)
        if (mode === "part") {
          // To the parent: the picture now and then, and every frame's colour.
          if (frame.picture !== undefined && now - sentAt >= thumbnail.every) {
            sentAt = now
            yield* Console.error(
              picturePart(frame.index, Screen.shrink(frame.picture, thumbnail.width, thumbnail.height)),
            )
          }
          yield* Console.error(
            framePart({
              index: frame.index,
              color: color ?? -1,
              sceneMs: frame.sceneMs ?? 0,
              rasterMs: frame.rasterMs ?? 0,
              waitMs,
              cpuMs,
              rssMiB,
              parts: frame.parts ?? [],
            }),
          )
        } else if (mode === "lines") {
          const finished = Screen.done(render)
          const reached = Math.floor((finished / Math.max(1, render.count)) * 10)
          if (reached > decile || finished === render.count) {
            decile = reached
            yield* Console.error(`Drew ${finished}/${render.count} frames · ${reached * 10}%`)
          }
        } else yield* show(false)
      })
    const picture: Monitor["picture"] = (index, shown) =>
      Effect.sync(() => {
        const lane = render.lanes[index]
        if (lane !== undefined) lane.picture = shown
      })
    const phase = (text: string | undefined) =>
      Effect.gen(function* () {
        render.phase = text
        if (mode === "lines" && text !== undefined) yield* Console.error(text.charAt(0).toUpperCase() + text.slice(1))
        else yield* show(true)
      })
    const begin = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const cpuNow = yield* cpuTime
      for (const lane of render.lanes) {
        lane.lastAt = now
        lane.lastCpuMs = cpuNow
      }
    })
    const monitor: Monitor = { mode, render, drawn, picture, phase, begin }
    if (terminal === undefined) return { result: yield* body(monitor), render }
    // Now and then, the speed and the memory, for the sparkline and the numbers.
    const sample = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      render.speeds.push(Screen.speed(render, now))
      if (render.speeds.length > 64) render.speeds.shift()
      render.memory = yield* memory
      yield* show(true)
    })
    // In a scope of its own: what `body` opens in its caller's scope stays open as long as that.
    const sampling = yield* Scope.make()
    yield* sample
    yield* Effect.forkIn(Effect.repeat(sample, Schedule.spaced("250 millis")), sampling)
    const result = yield* body(monitor).pipe(
      Effect.ensuring(Scope.close(sampling, Exit.void)),
      Effect.ensuring(terminal.show(undefined)),
      // Stopped: where it got to.
      Effect.onInterrupt(() =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) =>
            Console.error(
              `■ stopped at ${Screen.done(render)}/${render.count} frames after ${Screen.clock(now - render.startedAt)}`,
            ),
          ),
        ),
      ),
    )
    return { result, render }
  })

// What starts a part's line to its parent: a record separator no frame of text holds.
const marker = "\u001ecorte "

/** A frame a part drew, by its place among the part's frames, and its average colour. */
const PartFrame = Schema.TaggedStruct("Frame", {
  index: Schema.Int,
  color: Schema.Int,
  sceneMs: Schema.Finite,
  rasterMs: Schema.Finite,
  /** How long the part waited for it, from its last frame or from when it started drawing. */
  waitMs: Schema.Finite,
  /** The CPU the part used in that wait, every thread's, and the memory it held when it came. */
  cpuMs: Schema.Finite,
  rssMiB: Schema.Finite,
  /** What drawing it was made of. */
  parts: Schema.Array(Measure.Part),
})

/** A small picture of a frame a part drew, opaque RGBA, in Base64 on the wire. */
const PartPicture = Schema.TaggedStruct("Picture", {
  index: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
  rgba: Schema.Uint8ArrayFromBase64,
})

/** What reusing frames did in a part, which its parent adds up. */
const PartReused = Schema.TaggedStruct("Reused", { stats: Reuse.Stats })

/** What a part tells its parent, one JSON object a line after the marker. */
const PartMessage = Schema.fromJsonString(Schema.Union([PartFrame, PartPicture, PartReused]))
const encodePart = Schema.encodeSync(PartMessage)
const decodePart = Schema.decodeUnknownOption(PartMessage)

/** A part's line for a frame it drew. */
export const framePart = (frame: Omit<typeof PartFrame.Type, "_tag">) => marker + encodePart(PartFrame.make(frame))

/** A part's line with a picture of a frame it drew. */
export const picturePart = (index: number, picture: Screen.Picture) =>
  marker + encodePart(PartPicture.make({ index, width: picture.width, height: picture.height, rgba: picture.rgba }))

/** A part's line with what reusing frames did in it. */
export const reusedPart = (stats: Reuse.Stats) => marker + encodePart(PartReused.make({ stats }))

/** A line from a part, read: a frame it drew, a picture of one, what it reused, or anything else it said. */
export type PartLine =
  | typeof PartFrame.Type
  | typeof PartReused.Type
  | { readonly _tag: "Picture"; readonly index: number; readonly picture: Screen.Picture }
  | { readonly _tag: "Said"; readonly line: string }

export const readPart = (line: string): PartLine => {
  if (!line.startsWith(marker)) return { _tag: "Said", line }
  const message = decodePart(line.slice(marker.length))
  if (Option.isNone(message)) return { _tag: "Said", line }
  const read = message.value
  if (read._tag === "Frame" || read._tag === "Reused") return read
  return read.rgba.length === read.width * read.height * 4
    ? {
        _tag: "Picture",
        index: read.index,
        picture: { width: read.width, height: read.height, rgba: read.rgba, transparent: false },
      }
    : { _tag: "Said", line }
}
