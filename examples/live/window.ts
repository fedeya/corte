import { dlopen, FFIType, suffix } from "bun:ffi"
import { Clock, Config, Console, Effect, Option, Schema } from "effect"

// A native window from SDL3, through Bun's FFI: the simplest way to put pixels on screen. Each
// frame's RGBA is copied into a streaming texture and presented. SDL is opened at the edge of the
// program as a scoped resource, so closing the scope destroys the texture, the renderer and the
// window, in that order, and shuts SDL down.

/** SDL couldn't be loaded, or a call into it failed: `step` says which, `detail` what SDL said. */
export class WindowError extends Schema.TaggedError<WindowError>()("WindowError", {
  step: Schema.String,
  detail: Schema.String,
}) {
  override get message() {
    return `${this.step}: ${this.detail}`
  }
}

/** What the window reports: a key pressed, or the window asked to close. */
export type Input = { readonly _tag: "Key"; readonly key: string } | { readonly _tag: "Close" }

export interface Window {
  /** The renderer SDL picked, such as `metal`. */
  readonly renderer: string
  /** Copies `rgba`, `width × height × 4` bytes, into the window's texture and shows it. */
  readonly present: (
    rgba: Uint8Array,
  ) => Effect.Effect<{ readonly upload: number; readonly present: number }, WindowError>
  /** What happened since the last poll. Polling also keeps the window responsive. */
  readonly poll: Effect.Effect<ReadonlyArray<Input>>
}

const symbols = {
  SDL_Init: { args: [FFIType.u32], returns: FFIType.bool },
  SDL_Quit: { args: [], returns: FFIType.void },
  SDL_GetError: { args: [], returns: FFIType.cstring },
  SDL_CreateWindow: { args: [FFIType.ptr, FFIType.i32, FFIType.i32, FFIType.u64], returns: FFIType.ptr },
  SDL_DestroyWindow: { args: [FFIType.ptr], returns: FFIType.void },
  SDL_CreateRenderer: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
  SDL_DestroyRenderer: { args: [FFIType.ptr], returns: FFIType.void },
  SDL_GetRendererName: { args: [FFIType.ptr], returns: FFIType.cstring },
  SDL_SetRenderVSync: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.bool },
  SDL_CreateTexture: { args: [FFIType.ptr, FFIType.u32, FFIType.i32, FFIType.i32, FFIType.i32], returns: FFIType.ptr },
  SDL_DestroyTexture: { args: [FFIType.ptr], returns: FFIType.void },
  SDL_UpdateTexture: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.i32], returns: FFIType.bool },
  SDL_RenderTexture: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
  SDL_RenderPresent: { args: [FFIType.ptr], returns: FFIType.bool },
  SDL_PollEvent: { args: [FFIType.ptr], returns: FFIType.bool },
} as const

// From SDL3's headers.
const initVideo = 0x20
const rgba32 = 0x16_76_20_04 // SDL_PIXELFORMAT_ABGR8888: R, G, B, A bytes on a little-endian machine.
const streaming = 1
const eventQuit = 0x1_00
const eventCloseRequested = 0x2_10
const eventKeyDown = 0x3_00
const eventSize = 128
const keyOffset = 28
const repeatOffset = 37

// Where SDL3 usually is: Homebrew on either Mac, then the loader's own search.
const candidates = [
  `/opt/homebrew/lib/libSDL3.${suffix}`,
  `/usr/local/lib/libSDL3.${suffix}`,
  suffix === "so" ? "libSDL3.so.0" : `libSDL3.${suffix}`,
]

const isPointer = (value: unknown): value is number => typeof value === "number" && value !== 0

const keyName = (code: number) =>
  code === 0x1b ? "Escape" : code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : `0x${code.toString(16)}`

const millis = Effect.map(Clock.monotonicTimeNanos, (nanos) => Number(nanos) / 1e6)

/**
 * Opens a window of `width × height` titled `title`, for the life of the scope. Set `SDL3_LIBRARY`
 * to the library's path when it isn't installed where Homebrew puts it.
 */
export const open = Effect.fn("Live.Window.open")(function* (options: {
  readonly title: string
  readonly width: number
  readonly height: number
}) {
  const given = yield* Config.option(Config.String("SDL3_LIBRARY"))
  const paths = Option.match(given, { onNone: () => candidates, onSome: (path) => [path] })
  const library = yield* Effect.firstSuccessOf(
    paths.map((path) => Effect.try({ try: () => dlopen(path, symbols), catch: String })),
  ).pipe(
    Effect.mapError(
      (detail) =>
        new WindowError({
          step: "Loading SDL3",
          detail: `${detail}. Install it (brew install sdl3) or set SDL3_LIBRARY`,
        }),
    ),
  )
  const sdl = library.symbols
  const failed = (step: string) => new WindowError({ step, detail: String(sdl.SDL_GetError()) })

  yield* Effect.acquireRelease(
    Effect.suspend(() => (sdl.SDL_Init(initVideo) === true ? Effect.void : Effect.fail(failed("SDL_Init")))),
    () =>
      Effect.sync(() => {
        sdl.SDL_Quit()
        library.close()
      }).pipe(Effect.andThen(Console.error("window closed: texture, renderer and window destroyed, SDL shut down"))),
  )
  const window = yield* Effect.acquireRelease(
    Effect.suspend(() => {
      const made = sdl.SDL_CreateWindow(
        new TextEncoder().encode(`${options.title}\0`),
        options.width,
        options.height,
        0,
      )
      return isPointer(made) ? Effect.succeed(made) : Effect.fail(failed("SDL_CreateWindow"))
    }),
    (made) => Effect.sync(() => sdl.SDL_DestroyWindow(made)),
  )
  const renderer = yield* Effect.acquireRelease(
    Effect.suspend(() => {
      const made = sdl.SDL_CreateRenderer(window, null)
      return isPointer(made) ? Effect.succeed(made) : Effect.fail(failed("SDL_CreateRenderer"))
    }),
    (made) => Effect.sync(() => sdl.SDL_DestroyRenderer(made)),
  )
  // The host paces frames itself; waiting for the display here would stall its loop.
  sdl.SDL_SetRenderVSync(renderer, 0)
  const texture = yield* Effect.acquireRelease(
    Effect.suspend(() => {
      const made = sdl.SDL_CreateTexture(renderer, rgba32, streaming, options.width, options.height)
      return isPointer(made) ? Effect.succeed(made) : Effect.fail(failed("SDL_CreateTexture"))
    }),
    (made) => Effect.sync(() => sdl.SDL_DestroyTexture(made)),
  )

  const event = new Uint8Array(eventSize)
  const view = new DataView(event.buffer)
  const pitch = options.width * 4
  const expected = pitch * options.height

  const result: Window = {
    renderer: String(sdl.SDL_GetRendererName(renderer)),
    present: Effect.fnUntraced(function* (rgba: Uint8Array) {
      if (rgba.byteLength !== expected) {
        return yield* new WindowError({
          step: "present",
          detail: `a frame of ${rgba.byteLength} bytes, not ${expected}`,
        })
      }
      const start = yield* millis
      if (sdl.SDL_UpdateTexture(texture, null, rgba, pitch) !== true) return yield* failed("SDL_UpdateTexture")
      const uploaded = yield* millis
      if (sdl.SDL_RenderTexture(renderer, texture, null, null) !== true) return yield* failed("SDL_RenderTexture")
      if (sdl.SDL_RenderPresent(renderer) !== true) return yield* failed("SDL_RenderPresent")
      return { upload: uploaded - start, present: (yield* millis) - uploaded }
    }),
    poll: Effect.sync(() => {
      const inputs: Array<Input> = []
      while (sdl.SDL_PollEvent(event) === true) {
        const type = view.getUint32(0, true)
        if (type === eventQuit || type === eventCloseRequested) inputs.push({ _tag: "Close" })
        else if (type === eventKeyDown && event[repeatOffset] === 0) {
          inputs.push({ _tag: "Key", key: keyName(view.getUint32(keyOffset, true)) })
        }
      }
      return inputs
    }),
  }
  return result
})
