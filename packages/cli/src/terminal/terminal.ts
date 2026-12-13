import * as Util from "node:util"
import { Worker } from "node:worker_threads"
import * as Console from "effect/Console"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Queue from "effect/Queue"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stdio from "effect/Stdio"
import * as Shown from "./shown.ts"

// The terminal a person runs a command at, while the command runs: a footer that shows what it's
// doing, lines printed above it, and the card it leaves in the scrollback. OpenTUI draws them all,
// on a worker thread of its own: a render keeps its thread busy for a moment at a time, and a
// footer drawn there would freeze with it.

/** What the command's thread tells the terminal's. */
export const Request = Schema.Union([
  /** Shows this at the foot of the terminal, or nothing. */
  Schema.TaggedStruct("Show", { shows: Schema.NullOr(Shown.Shows) }),
  /** Prints a line above the footer, as the console would. */
  Schema.TaggedStruct("Say", { text: Schema.String }),
  /** What the person typed, and what the terminal answered to a question about itself. */
  Schema.TaggedStruct("Keys", { bytes: Schema.Uint8Array }),
  /** Leaves this card in the scrollback, above the footer. */
  Schema.TaggedStruct("Leave", { shown: Shown.Shown }),
  /** Takes the footer away and gives the terminal back as it was. */
  Schema.TaggedStruct("Close", {}),
])
export type Request = typeof Request.Type

/** What the terminal's thread tells the command's. */
export const Reply = Schema.Union([
  Schema.TaggedStruct("Ready", {}),
  /** A card is in the scrollback, or couldn't be drawn. */
  Schema.TaggedStruct("Left", { drawn: Schema.Boolean }),
  /** The person pressed ctrl-c: the terminal reads keys itself, so no signal comes. */
  Schema.TaggedStruct("Interrupted", {}),
  Schema.TaggedStruct("Closed", {}),
])
export type Reply = typeof Reply.Type

const encodeRequest = Schema.encodeSync(Request)
const decodeReply = Schema.decodeUnknownOption(Reply)

/** The terminal, for as long as a command runs at one. */
export class Terminal extends Context.Service<
  Terminal,
  {
    /** Shows `shows` at the foot of the terminal, or nothing. */
    readonly show: (shows: Shown.Shows | undefined) => Effect.Effect<void>
    /** Leaves a card in the scrollback; `false` if the terminal couldn't draw it. */
    readonly leave: (shown: Shown.Shown) => Effect.Effect<boolean>
  }
>()("corte/cli/Terminal") {}

// The worker, from its source: a sibling of this module, built or not.
const workerUrl = new URL(`./terminal-worker.${import.meta.url.endsWith(".ts") ? "ts" : "js"}`, import.meta.url)

/** A worker drawing the terminal, and its replies. */
interface Link {
  readonly send: (request: Request) => void
  readonly replies: Queue.Queue<Reply>
}

// The terminal's keys are read here, on the main thread, and handed to the worker: a worker that
// reads a terminal in raw mode keeps the process alive after it lets go of it, in Bun.
const keys = (send: (request: Request) => void) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const forward = (bytes: Uint8Array) => send({ _tag: "Keys", bytes: new Uint8Array(bytes) })
      if (process.stdin.isTTY) process.stdin.setRawMode(true)
      process.stdin.on("data", forward)
      process.stdin.resume()
      return forward
    }),
    (forward) =>
      Effect.sync(() => {
        process.stdin.off("data", forward)
        if (process.stdin.isTTY) process.stdin.setRawMode(false)
        process.stdin.pause()
      }),
  )

// Starts the worker and waits until it has the terminal: nothing if it can't, in a few seconds.
const open = Effect.gen(function* () {
  // In a scope of its own: if the worker never gets the terminal, the keys and the worker are
  // given back at once, and ctrl-c is a signal again for the rest of the command.
  const own = yield* Scope.fork(yield* Effect.scope)
  const link = yield* starting.pipe(Scope.provide(own))
  if (Option.isNone(link)) yield* Scope.close(own, Exit.void)
  return link
})

const starting = Effect.gen(function* () {
  const replies = yield* Queue.unbounded<Reply>()
  const worker = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const started = new Worker(workerUrl)
      started.on("message", (message: unknown) => {
        const reply = decodeReply(message)
        if (Option.isNone(reply)) return
        // ctrl-c, as the shell would have sent it, for the runtime to interrupt the command.
        if (reply.value._tag === "Interrupted") process.kill(process.pid, "SIGINT")
        else Queue.offerUnsafe(replies, reply.value)
      })
      started.on("error", () => Queue.offerUnsafe(replies, { _tag: "Closed" }))
      return started
    }),
    (started) =>
      Effect.sync(() => started.postMessage(encodeRequest({ _tag: "Close" }))).pipe(
        Effect.andThen(until(replies, "Closed")),
        Effect.timeout("2 seconds"),
        Effect.ignore,
        // It has given the terminal back by now; whatever it still holds ends with it.
        Effect.andThen(
          Effect.sync(() => {
            started.unref()
            void started.terminate()
          }),
        ),
      ),
  )
  const send = (request: Request) => worker.postMessage(encodeRequest(request))
  yield* keys(send)
  const ready = yield* until(replies, "Ready").pipe(Effect.timeoutOption("3 seconds"))
  if (Option.isNone(ready) || ready.value._tag !== "Ready") return Option.none<Link>()
  const link: Link = { send, replies }
  return Option.some(link)
})

type Of<Tag extends Reply["_tag"]> = Extract<Reply, { readonly _tag: Tag }>

const isOf = <Tag extends Reply["_tag"]>(reply: Reply, tag: Tag): reply is Of<Tag> => reply._tag === tag

// The next reply of a kind, or that the worker closed.
const until = <Tag extends Reply["_tag"]>(
  replies: Queue.Queue<Reply>,
  tag: Tag,
): Effect.Effect<Of<Tag> | Of<"Closed">> =>
  Queue.take(replies).pipe(
    Effect.flatMap((reply) =>
      isOf(reply, tag) ? Effect.succeed(reply) : isOf(reply, "Closed") ? Effect.succeed(reply) : until(replies, tag),
    ),
  )

// The one reply of a JSON command uses the original console, even while the film's
// ordinary Effect console messages go to stderr.
const ReplyConsole = Context.Reference<Console.Console | undefined>("corte/cli/ReplyConsole", {
  defaultValue: () => undefined,
})
export const reply = (line: string) =>
  Effect.flatMap(ReplyConsole, (original) =>
    original === undefined ? Console.log(line) : Effect.sync(() => original.log(line)),
  )

/**
 * Runs `effect` with the terminal: the worker starts the first time something is shown, and gives
 * the terminal back when `effect` ends. Meanwhile what `effect` writes to the console is printed
 * above the footer, so the two never tear.
 */
export const session = <A, E, R, J>(
  effect: Effect.Effect<A, E, R>,
  json: Effect.Effect<boolean, never, J>,
): Effect.Effect<A, E, Exclude<R, Terminal> | Stdio.Stdio | J> =>
  Effect.scoped(
    Effect.gen(function* () {
      const scope = yield* Effect.scope
      let opened: Link | undefined
      const link = yield* Effect.cached(
        Scope.provide(
          open.pipe(
            Effect.tap((each) => Effect.sync(() => (opened = Option.getOrUndefined(each)))),
            // Before the worker closes, the console writes to the terminal itself again.
            Effect.tap(() => Effect.addFinalizer(() => Effect.sync(() => (opened = undefined)))),
          ),
          scope,
        ),
      )
      const terminal = Terminal.of({
        show: (shows) =>
          Effect.gen(function* () {
            const each = shows === undefined && opened === undefined ? Option.none() : yield* link
            if (Option.isSome(each)) each.value.send({ _tag: "Show", shows: shows ?? null })
          }),
        leave: (shown) =>
          Effect.gen(function* () {
            const each = yield* link
            if (Option.isNone(each)) return false
            each.value.send({ _tag: "Leave", shown })
            const reply = yield* until(each.value.replies, "Left")
            return reply._tag === "Left" && reply.drawn
          }),
      })
      const base = yield* Console.Console
      const reserved = yield* json
      // The footer is on stderr: what goes there is printed above it, and what goes to stdout too
      // when stdout is the same terminal; redirected, stdout keeps what's written to it.
      const stdoutIsTerminal = yield* (yield* Stdio.Stdio).stdoutIsTerminal
      const above =
        (write: (...args: ReadonlyArray<unknown>) => void, stdout = false) =>
        (...args: ReadonlyArray<unknown>) => {
          if (reserved && stdout) base.error(...args)
          else if (opened === undefined || (stdout && !stdoutIsTerminal)) write(...args)
          else opened.send({ _tag: "Say", text: said(args) })
        }
      const routed: Console.Console = {
        assert: (condition: boolean, ...args: ReadonlyArray<unknown>) => base.assert(condition, ...args),
        clear: () => base.clear(),
        count: (label) => base.count(label),
        countReset: (label) => base.countReset(label),
        debug: above((...args) => base.debug(...args), true),
        dir: (item: unknown, options?: unknown) => base.dir(item, options),
        dirxml: (...args: ReadonlyArray<unknown>) => base.dirxml(...args),
        error: above((...args) => base.error(...args)),
        group: (...args: ReadonlyArray<unknown>) => base.group(...args),
        groupCollapsed: (...args: ReadonlyArray<unknown>) => base.groupCollapsed(...args),
        groupEnd: () => base.groupEnd(),
        info: above((...args) => base.info(...args), true),
        log: above((...args) => base.log(...args), true),
        table: (data: unknown, properties?: ReadonlyArray<string>) => base.table(data, properties),
        time: (label) => base.time(label),
        timeEnd: (label) => base.timeEnd(label),
        timeLog: (label?: string, ...args: ReadonlyArray<unknown>) => base.timeLog(label, ...args),
        trace: (...args: ReadonlyArray<unknown>) => base.trace(...args),
        warn: above((...args) => base.warn(...args)),
      }
      return yield* effect.pipe(
        Effect.provideService(Terminal, terminal),
        Effect.provideService(ReplyConsole, base),
        Effect.provideService(Console.Console, routed),
      )
    }),
  )

/**
 * What's logged, as the console writes it: format strings, errors' stacks, and any value, bigints
 * and circular objects included, in colour, since it's going to a terminal.
 */
export const said = (args: ReadonlyArray<unknown>) => Util.formatWithOptions({ colors: true }, ...args)
