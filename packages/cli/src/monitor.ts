import * as Clock from "effect/Clock"
import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Stdio from "effect/Stdio"
import * as Painter from "./painter.ts"
import * as Screen from "./screen.ts"
import * as Terminal from "./terminal.ts"

// The render monitor on the screen. At a terminal, a live region on stderr that redraws itself a
// dozen times a second, with anything else written to the console printed above it so it never
// tears; for a program or an agent, a line at each tenth of the way; and between `corte render
// --processes` and its parts, a line for each frame that the parent reads.

/** How a render reports: live on a terminal, in lines to a program, or to its parent process. */
export type Mode = "live" | "lines" | "part"

/** Set by `corte render --processes` on each part it starts, for the part to report to it. */
export const partVariable = "CORTE_RENDER_PART"

const present = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Effect.map((value) => Option.isSome(value) && value.value !== ""),
    Effect.orElseSucceed(() => false),
  )

const variable = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Effect.map(Option.getOrUndefined),
    Effect.orElseSucceed(() => undefined),
  )

/** How this process can report, whether in colour and in how many, and how its terminal draws a picture. */
export const detect = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  const environment: Terminal.Environment = Object.fromEntries(
    yield* Effect.forEach(Terminal.variables, (name) => Effect.map(variable(name), (value) => [name, value] as const)),
  )
  const dumb = environment.TERM === "dumb"
  const part = yield* present(partVariable)
  const color = !(yield* present("NO_COLOR")) && !dumb
  const stderr = yield* stdio.stderrIsTerminal
  const stdout = yield* stdio.stdoutIsTerminal
  const ci = yield* present("CI")
  const mode: Mode = part ? "part" : stderr && !dumb && !ci ? "live" : "lines"
  const depth = Terminal.depthOf(environment)
  const inked = (on: boolean): Screen.Ink => (on ? { color: true, depth } : { color: false })
  return {
    mode,
    ink: inked(color && stderr),
    /** Colour for the answer on stdout, when it's a terminal too. */
    answer: inked(color && stdout && mode === "live"),
    /** How stdout's terminal draws a picture in an answer. */
    pictures: Terminal.picturesOf(environment),
  }
})

/** The terminal's size: stderr's, where the monitor draws, which Effect's Terminal doesn't give. */
export const size = Effect.sync(() => ({ columns: process.stderr.columns || 100, rows: process.stderr.rows || 40 }))
const memory = Effect.sync(() => process.memoryUsage().rss / 1024 / 1024)

/** How wide stdout is, for the card a render leaves there. */
export const answerColumns = Effect.sync(() => process.stdout.columns || 100)

/** How big stdout's terminal is, for what a command draws there. */
export const answerSize = Effect.sync(() => ({
  columns: process.stdout.columns || 100,
  rows: process.stdout.rows || 40,
}))

/**
 * Runs `body` under a live region on stderr that shows `draw`'s lines, drawn again a dozen times a
 * second until it ends, then erased. Whatever `body` writes to the console goes above the region.
 * The `Painter` writes it, from a worker thread unless something provides another.
 */
export const region = <A, E, R>(
  draw: (now: number, columns: number, rows: number) => ReadonlyArray<string>,
  body: Effect.Effect<A, E, R>,
  tick: Effect.Effect<void> = Effect.void,
): Effect.Effect<A, E, Exclude<R, Scope.Scope> | Stdio.Stdio> => redrawn(draw, () => body, tick)

/**
 * A region as `region` draws it, with `body` given the region's redraw: for work that keeps its
 * thread from the region's timer, so it hands the painter new lines itself as it goes.
 */
const redrawn = <A, E, R>(
  draw: (now: number, columns: number, rows: number) => ReadonlyArray<string>,
  body: (redraw: Effect.Effect<void>) => Effect.Effect<A, E, R>,
  tick: Effect.Effect<void> = Effect.void,
): Effect.Effect<A, E, Exclude<R, Scope.Scope> | Stdio.Stdio> =>
  Effect.scoped(
    Effect.gen(function* () {
      const painter = yield* Painter.Painter
      const canvas = yield* painter.open
      const frame = Effect.gen(function* () {
        yield* tick
        const now = yield* Clock.currentTimeMillis
        const { columns, rows } = yield* size
        yield* canvas.show(draw(now, columns, rows), columns)
      })
      yield* frame
      yield* Effect.forkScoped(Effect.repeat(frame, Schedule.spaced("80 millis")))
      const base = yield* Console.Console
      const above = (...args: ReadonlyArray<unknown>) => canvas.say(args.map(text).join(" "))
      const routed: Console.Console = {
        assert: (condition: boolean, ...args: ReadonlyArray<unknown>) => base.assert(condition, ...args),
        clear: () => base.clear(),
        count: (label) => base.count(label),
        countReset: (label) => base.countReset(label),
        debug: above,
        dir: (item: unknown, options?: unknown) => base.dir(item, options),
        dirxml: (...args: ReadonlyArray<unknown>) => base.dirxml(...args),
        error: above,
        group: (...args: ReadonlyArray<unknown>) => base.group(...args),
        groupCollapsed: (...args: ReadonlyArray<unknown>) => base.groupCollapsed(...args),
        groupEnd: () => base.groupEnd(),
        info: above,
        log: above,
        table: (data: unknown, properties?: ReadonlyArray<string>) => base.table(data, properties),
        time: (label) => base.time(label),
        timeEnd: (label) => base.timeEnd(label),
        timeLog: (label?: string, ...args: ReadonlyArray<unknown>) => base.timeLog(label, ...args),
        trace: (...args: ReadonlyArray<unknown>) => base.trace(...args),
        warn: above,
      }
      return yield* Effect.provideService(body(frame), Console.Console, routed)
    }),
  )

const text = (value: unknown) =>
  typeof value === "string" ? value : value instanceof Error ? (value.stack ?? value.message) : JSON.stringify(value)

/** A spinner on one line while `body` runs, at a terminal; nothing more without one. */
export const spinning = <A, E, R>(label: string, body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { mode, ink } = yield* detect
    if (mode !== "live") return yield* body
    const started = yield* Clock.currentTimeMillis
    return yield* region(
      (now, columns) => [
        Screen.clip(
          ` ${Screen.fg(ink, Screen.palette.cyan, Screen.ticking.spin(now))} ${Screen.badge(ink)} ${Screen.fg(ink, Screen.palette.white, label)} ${Screen.fg(ink, Screen.palette.faint, Screen.ticking.since(started, now))}`,
          columns - 1,
        ),
      ],
      body,
    )
  })

/**
 * A bar on one line while `body` works through `total` steps, at a terminal; nothing more without
 * one. `body` is given what to call as it finishes each.
 */
export const progress = <A, E, R>(
  label: string,
  total: number,
  body: (step: (done: number) => Effect.Effect<void>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { mode, ink } = yield* detect
    if (mode !== "live") return yield* body(() => Effect.void)
    const started = yield* Clock.currentTimeMillis
    let reached = 0
    let drawn = started
    return yield* redrawn(
      (now, columns) => {
        const share = total === 0 ? 1 : Math.min(1, reached / total)
        const left = ` ${Screen.fg(ink, Screen.palette.cyan, Screen.ticking.spin(now))} ${Screen.badge(ink)} ${Screen.fg(ink, Screen.palette.white, label)} `
        const right = ` ${Screen.fg(ink, Screen.palette.white, `${reached}/${total}`)} ${Screen.fg(ink, Screen.palette.faint, Screen.ticking.since(started, now))}`
        const room = Math.max(8, Math.min(48, columns - Screen.width(left) - Screen.width(right) - 2))
        return [Screen.clip(`${left}${Screen.bar(ink, share, room)}${right}`, columns - 1)]
      },
      // Work that holds its thread draws as it goes, a dozen times a second at most.
      (redraw) =>
        body((done) =>
          Effect.gen(function* () {
            reached = done
            const now = yield* Clock.currentTimeMillis
            if (now - drawn < 80) return
            drawn = now
            yield* redraw
          }),
        ),
    )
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
  readonly ink: Screen.Ink
  readonly answer: Screen.Ink
  readonly render: Screen.Render
  /** A frame drawn: by which process, which among those drawn, and its picture or colour. */
  readonly drawn: (frame: {
    readonly lane: number
    readonly index: number
    readonly picture?: Screen.Picture | undefined
    readonly color?: Screen.Rgb | undefined
    readonly sceneMs?: number | undefined
    readonly rasterMs?: number | undefined
  }) => Effect.Effect<void>
  /** A picture of a frame a process drew, without counting it: what a part sends now and then. */
  readonly picture: (lane: number, picture: Screen.Picture) => Effect.Effect<void>
  /** What it's doing besides drawing frames, or `undefined` once it's drawing them again. */
  readonly phase: (text: string | undefined) => Effect.Effect<void>
}

// How small a picture a part sends its parent, and how often.
const thumbnail = { width: 96, height: 54, every: 100 } as const

/**
 * Runs a render under its monitor: `body` gets the monitor to tell how far it's got, and the
 * monitor shows it, live, in lines, or to the parent process, as `detect` finds.
 */
export const watch = <A, E, R>(plan: Plan, body: (monitor: Monitor) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { mode, ink, answer } = yield* detect
    const startedAt = yield* Clock.currentTimeMillis
    const render: Screen.Render = {
      ...plan,
      lanes: plan.shares.map((share) => ({ ...share, done: 0, head: share.from, picture: undefined })),
      colors: new Int32Array(plan.count).fill(-1),
      startedAt,
      stamps: [],
      speeds: [],
      sceneMs: 0,
      rasterMs: 0,
      phase: undefined,
      memory: 0,
    }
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
            }),
          )
        } else if (mode === "lines") {
          const finished = Screen.done(render)
          const reached = Math.floor((finished / Math.max(1, render.count)) * 10)
          if (reached > decile || finished === render.count) {
            decile = reached
            yield* Console.error(`Drew ${finished}/${render.count} frames · ${reached * 10}%`)
          }
        }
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
      })
    const monitor: Monitor = { mode, ink, answer, render, drawn, picture, phase }
    if (mode !== "live") return { result: yield* body(monitor), render, answer }
    let sampledAt = 0
    const tick = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      if (now - sampledAt < 250) return
      sampledAt = now
      render.speeds.push(Screen.speed(render, now))
      if (render.speeds.length > 64) render.speeds.shift()
      render.memory = yield* memory
    })
    const result = yield* region(
      (now, columns, rows) => Screen.monitor(ink, render, now, columns, rows),
      body(monitor),
      tick,
    ).pipe(
      // Stopped: where it got to, once the region's gone.
      Effect.onInterrupt(() =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) =>
            Console.error(
              ` ${Screen.fg(ink, Screen.palette.rec, "■")} ${Screen.fg(ink, Screen.palette.white, `stopped at ${Screen.done(render)}/${render.count} frames`)}${Screen.fg(ink, Screen.palette.label, ` after ${Screen.clock(now - render.startedAt)}`)}`,
            ),
          ),
        ),
      ),
    )
    return { result, render, answer }
  })

// What starts a part's line to its parent: a record separator no frame of text holds.
const marker = "\u001ecorte "

/** A frame a part drew, by its place among the part's frames, and its average colour. */
const PartFrame = Schema.TaggedStruct("Frame", {
  index: Schema.Int,
  color: Schema.Int,
  sceneMs: Schema.Finite,
  rasterMs: Schema.Finite,
})

/** A small picture of a frame a part drew, opaque RGBA, in Base64 on the wire. */
const PartPicture = Schema.TaggedStruct("Picture", {
  index: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
  rgba: Schema.Uint8ArrayFromBase64,
})

/** What a part tells its parent, one JSON object a line after the marker. */
const PartMessage = Schema.fromJsonString(Schema.Union([PartFrame, PartPicture]))
const encodePart = Schema.encodeSync(PartMessage)
const decodePart = Schema.decodeUnknownOption(PartMessage)

/** A part's line for a frame it drew. */
export const framePart = (frame: Omit<typeof PartFrame.Type, "_tag">) => marker + encodePart(PartFrame.make(frame))

/** A part's line with a picture of a frame it drew. */
export const picturePart = (index: number, picture: Screen.Picture) =>
  marker + encodePart(PartPicture.make({ index, width: picture.width, height: picture.height, rgba: picture.rgba }))

/** A line from a part, read: a frame it drew, a picture of one, or anything else it said. */
export type PartLine =
  | typeof PartFrame.Type
  | { readonly _tag: "Picture"; readonly index: number; readonly picture: Screen.Picture }
  | { readonly _tag: "Said"; readonly line: string }

export const readPart = (line: string): PartLine => {
  if (!line.startsWith(marker)) return { _tag: "Said", line }
  const message = decodePart(line.slice(marker.length))
  if (Option.isNone(message)) return { _tag: "Said", line }
  const read = message.value
  if (read._tag === "Frame") return read
  return read.rgba.length === read.width * read.height * 4
    ? {
        _tag: "Picture",
        index: read.index,
        picture: { width: read.width, height: read.height, rgba: read.rgba, transparent: false },
      }
    : { _tag: "Said", line }
}
