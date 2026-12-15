import * as Clock from "effect/Clock"
import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Schedule from "effect/Schedule"
import * as Scope from "effect/Scope"
import * as Stdio from "effect/Stdio"
import type * as Movie from "@corte/core/Movie"
import type * as Measure from "../measure.ts"
import type * as Shown from "./shown.ts"
import * as Screen from "./screen.ts"
import { Terminal } from "./terminal.ts"

/** A live terminal footer or lines to a program. */
export type Mode = "live" | "lines"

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
  const stderr = yield* stdio.stderrIsTerminal
  const stdout = yield* stdio.stdoutIsTerminal
  const ci = yield* present("CI")
  const mode: Mode = stderr && !dumb && !ci ? "live" : "lines"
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
  readonly shot: string | undefined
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
  /** A completed frame, including frames reused from the cache. */
  readonly drawn: (frame: {
    readonly lane: number
    readonly index: number
    readonly origin: Extract<Movie.Progress, { _tag: "Drawn" }>["origin"]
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
  /** What it's doing besides drawing frames, or `undefined` once it's drawing them again. */
  readonly phase: (text: string | undefined) => Effect.Effect<void>
  /**
   * Frames start coming now: what came before, such as mixing the soundtrack, isn't a frame's
   * wait or CPU.
   */
  readonly begin: Effect.Effect<void>
}

// How big a picture the footer gets: about what its viewfinder shows, two pixels to a cell.
const shownWidth = 192

/** The render as it stands at `now`, for the footer: its pictures shrunk to what it shows. */
const snapshot = (render: Screen.Render, now: number, shrunk: (picture: Screen.Picture) => Screen.Picture) => {
  const rendering: Shown.Rendering = {
    _tag: "Rendering",
    file: render.file,
    ...(render.shot === undefined ? {} : { shot: render.shot }),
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
 * monitor shows it, live or in lines, as `detect` finds.
 */
export const watch = <A, E, R>(plan: Plan, body: (monitor: Monitor) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { mode } = yield* detect
    const startedAt = yield* Clock.currentTimeMillis
    const startedNanos = yield* Clock.currentTimeNanos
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
    const drawn: Monitor["drawn"] = (frame) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const lane = render.lanes[frame.lane]
        if (lane === undefined) return
        const color = frame.color ?? (frame.picture === undefined ? undefined : Screen.average(frame.picture))
        if (color !== undefined && frame.index >= 0 && frame.index < render.count) render.colors[frame.index] = color
        if (frame.origin === "drawn") {
          const elapsed = Number((yield* Clock.currentTimeNanos) - startedNanos) / 1e6
          const draws = (render.draws ??= { firstMs: elapsed, lastMs: elapsed, count: 0 })
          draws.lastMs = elapsed
          draws.count++
        }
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
        if (mode === "lines") {
          const finished = Screen.done(render)
          const reached = Math.floor((finished / Math.max(1, render.count)) * 10)
          if (reached > decile || finished === render.count) {
            decile = reached
            yield* Console.error(`Drew ${finished}/${render.count} frames · ${reached * 10}%`)
          }
        } else yield* show(false)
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
    const monitor: Monitor = { mode, render, drawn, phase, begin }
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
