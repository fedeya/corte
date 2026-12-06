import { PassThrough } from "node:stream"
import * as Tty from "node:tty"
import { parentPort } from "node:worker_threads"
import * as OT from "@opentui/core"
import * as OpenTuiHost from "@effect/ui-opentui/OpenTuiHost"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Queue from "effect/Queue"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import * as Renderer from "effect/ui/Renderer"
import * as Cards from "./cards/index.ts"
import * as Footer from "./footer.ts"
import type * as Shown from "./shown.ts"
import type * as Terminal from "./terminal.ts"
import { Request } from "./terminal.ts"
import * as Tui from "./tui.ts"

// The terminal's thread: OpenTUI's renderer on stderr, in split-footer mode, so what a command
// prints and the cards it leaves go to the scrollback above a footer that redraws itself. It owns
// the terminal while it's open: it reads its keys, so a ctrl-c comes to it, not as a signal.

const decodeRequest = Schema.decodeUnknownOption(Request)

const reply = (message: Terminal.Reply) => parentPort?.postMessage(message)

const main = Effect.gen(function* () {
  const port = parentPort
  if (port === null) return
  // Its own stream on stderr's descriptor: a worker's `process.stderr` goes through the main
  // thread, and would wait while it's busy. Its keys come from the main thread, which reads them.
  const output = new Tty.WriteStream(2)
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => input })
  const renderer = yield* Effect.acquireRelease(
    Effect.promise(() =>
      OT.createCliRenderer({
        stdout: output,
        // OpenTUI types its input as a terminal's stream; what it uses of one, this has.
        // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion
        stdin: input as unknown as NodeJS.ReadStream,
        screenMode: "split-footer",
        footerHeight: 1,
        // What the command prints, written to `stdout` here, goes above the footer.
        externalOutputMode: "capture-stdout",
        exitOnCtrlC: false,
        exitSignals: [],
        useMouse: false,
      }),
    ),
    (each) =>
      Effect.promise(async () => {
        each.destroy()
        await each.closed
        input.end()
      }),
  )
  renderer.keyInput.on("keypress", (key: OT.KeyEvent) => {
    if (key.ctrl && key.name === "c") reply({ _tag: "Interrupted" })
  })
  const host = OpenTuiHost.layerFromRenderer(renderer, { renderables: Tui.renderables })

  // The footer, mounted while there's something to show.
  let footer:
    | { readonly scope: Scope.Closeable; readonly root: Renderer.Root<unknown, never, Footer.Props> }
    | undefined
  let shows: Shown.Shows | null = null
  const propsNow = (each: Shown.Shows): Footer.Props => ({
    shows: each,
    columns: renderer.terminalWidth,
    rows: renderer.terminalHeight,
  })
  const fit = (props: Footer.Props) => {
    const height = Footer.height(props)
    if (renderer.footerHeight !== height) renderer.footerHeight = height
  }
  const show = Effect.fnUntraced(function* (next: Shown.Shows | null) {
    shows = next
    if (next === null) {
      if (footer !== undefined) yield* Scope.close(footer.scope, Exit.void)
      footer = undefined
      renderer.footerHeight = 1
      return
    }
    const props = propsNow(next)
    fit(props)
    if (footer !== undefined) return footer.root.setProps(props)
    const scope = yield* Scope.make()
    const root = yield* Renderer.mount(Footer.Footer, props, renderer.root).pipe(
      Effect.provide(host),
      Scope.provide(scope),
    )
    footer = { scope, root }
  })
  renderer.on("resize", () => {
    if (footer === undefined || shows === null) return
    const props = propsNow(shows)
    fit(props)
    footer.root.setProps(props)
  })

  // A card, drawn on a surface of the scrollback and committed there once its pictures are in.
  const leave = (shown: Cards.Shown) =>
    Effect.gen(function* () {
      const surface = yield* Effect.acquireRelease(
        Effect.sync(() => renderer.createScrollbackSurface({ startOnNewLine: true })),
        (each) => Effect.sync(() => each.destroy()),
      )
      // OpenTUI's host builds its nodes on the renderer it's given, and a surface's nodes have to
      // be built on the surface's own context: a card only draws, so that context is all it uses.
      // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion
      const onSurface = OpenTuiHost.layerFromRenderer(surface.renderContext as unknown as OT.CliRenderer, {
        renderables: Tui.renderables,
      })
      yield* Renderer.mount(
        Cards.Card,
        { shown, columns: renderer.terminalWidth, rows: renderer.terminalHeight },
        surface.root,
      ).pipe(Effect.provide(onSurface))
      surface.render()
      yield* Effect.promise(() => surface.settle(3000))
      surface.render()
      surface.commitRows(0, surface.height, { trailingNewline: true })
      yield* Effect.promise(() => renderer.idle())
    }).pipe(
      Effect.scoped,
      Effect.as(true),
      Effect.catchCause(() => Effect.succeed(false)),
      Effect.flatMap((drawn) => Effect.sync(() => reply({ _tag: "Left", drawn }))),
    )

  const requests = Stream.callback<Request>((queue) =>
    Effect.sync(() =>
      port.on("message", (message: unknown) => {
        const request = decodeRequest(message)
        if (Option.isSome(request)) Queue.offerUnsafe(queue, request.value)
      }),
    ),
  )
  reply({ _tag: "Ready" })
  yield* requests.pipe(
    Stream.takeUntil((request) => request._tag === "Close"),
    Stream.runForEach((request) => {
      switch (request._tag) {
        case "Show":
          return show(request.shows)
        case "Say":
          return Effect.sync(() => output.write(`${request.text}\n`))
        case "Keys":
          return Effect.sync(() => input.write(request.bytes))
        case "Leave":
          return leave(request.shown)
        case "Close":
          return show(null)
      }
    }),
  )
})

Effect.runFork(
  Effect.scoped(main).pipe(
    Effect.ensuring(Effect.sync(() => reply({ _tag: "Closed" }))),
    Effect.ensuring(Effect.sync(() => parentPort?.close())),
  ),
)
