import * as BunHttpServer from "@effect/platform-bun/BunHttpServer"
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { type Cause, Console, Effect, Layer, Option, PubSub, Queue, Ref, Schema, Stream } from "effect"
import { Command, Flag } from "effect/cli"
import { SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { FetchHttpClient, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Skia } from "corte-video"
import { height, propsAt, width } from "./Broadcast.ts"
import * as Match from "./match.ts"
import { page } from "./page.ts"
import * as Stage from "./stage.ts"

// The live broadcast as a web page: one match drawn on this machine, watched by everyone who has
// the link. The buttons send the agent's events with the sender's name; each is folded into the
// match at the next frame, as the window's keys are. Frames go out as MJPEG, a JPEG each, which
// an <img> plays with no script. The link carries a random key, and only requests with it are served.

/** A frame's JPEGs from FFmpeg: RGBA in, `-f mpjpeg` out, each part's length in its header. */
const jpegs = Effect.fn("Live.jpegs")(function* (options: {
  readonly width: number
  readonly height: number
  readonly quality: number
  readonly onFrame: (jpeg: Uint8Array) => Effect.Effect<void>
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  // Two frames waiting at most: an encoder that falls behind drops frames, not the match.
  const input = yield* Queue.sliding<Uint8Array, Cause.Done>(2)
  const process = yield* spawner.spawn(
    ChildProcess.make(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        `${options.width}x${options.height}`,
        "-i",
        "-",
        "-f",
        "mpjpeg",
        "-q:v",
        String(options.quality),
        "-flush_packets",
        "1",
        "-",
      ],
      // FFmpeg reading a pipe ignores a polite stop: killed after two seconds.
      { stderr: "inherit", forceKillAfter: "2 seconds" },
    ),
  )
  yield* Stream.fromQueue(input).pipe(Stream.run(process.stdin), Effect.forkScoped)
  // Closing its input first lets it finish on its own; the finalizers run last-added first.
  yield* Effect.addFinalizer(() => Queue.end(input))

  const separator = new TextEncoder().encode("\r\n\r\n")
  const decoder = new TextDecoder()
  const find = (bytes: Uint8Array, from: number) => {
    for (let at = from; at + separator.length <= bytes.length; at++) {
      if (separator.every((byte, i) => bytes[at + i] === byte)) return at
    }
    return -1
  }
  let pending = new Uint8Array(0)
  yield* process.stdout.pipe(
    Stream.runForEach((chunk) =>
      Effect.gen(function* () {
        const joined = new Uint8Array(pending.length + chunk.length)
        joined.set(pending)
        joined.set(chunk, pending.length)
        pending = joined
        for (;;) {
          const end = find(pending, 0)
          if (end < 0) return
          const length = Number(/content-length:\s*(\d+)/i.exec(decoder.decode(pending.subarray(0, end)))?.[1])
          const start = end + separator.length
          if (!Number.isFinite(length)) {
            pending = pending.subarray(start)
            continue
          }
          if (pending.length < start + length) return
          yield* options.onFrame(pending.slice(start, start + length))
          pending = pending.subarray(start + length)
        }
      }),
    ),
    Effect.catch((error) => Console.error(`the JPEG encoder stopped: ${error.message}`)),
    Effect.forkScoped,
  )
  return { encode: (rgba: Uint8Array) => Queue.offer(input, rgba) }
})

const Sent = Schema.Struct({ k: Schema.String, type: Match.Kind, by: Schema.optionalKey(Schema.String) })

const serve = Effect.fn("Live.web")(function* (options: {
  readonly port: number
  readonly fps: number
  readonly scale: number
  readonly quality: number
  readonly key: Option.Option<string>
}) {
  const random = yield* SecureRandom.SecureRandom
  // A key given keeps an earlier link working after a restart.
  const key = Option.isSome(options.key) ? options.key.value : Base64Url.encode(yield* random.randomBytes(12))
  const stage = yield* Stage.open
  const size = { width: Math.round(width * options.scale), height: Math.round(height * options.scale) }

  const latest = yield* Ref.make<Uint8Array | undefined>(undefined)
  const frames = yield* PubSub.sliding<Uint8Array>(1)
  const encoder = yield* jpegs({
    ...size,
    quality: options.quality,
    onFrame: (jpeg) => Ref.set(latest, jpeg).pipe(Effect.andThen(PubSub.publish(frames, jpeg)), Effect.asVoid),
  })

  const arrivals = yield* Queue.unbounded<{
    readonly kind: Match.Kind
    readonly by: string
    readonly received: number
  }>()
  const viewers = yield* Ref.make(0)
  const lastBy = new Map<string, number>()
  const start = yield* Stage.millis
  const log: Array<Match.Event> = []
  let state = Match.kickoff

  // ─── The server ──────────────────────────────────────────────────────────────────────────
  const denied = HttpServerResponse.text("Este link no es válido", { status: 403 })
  const keyed = Effect.map(HttpServerRequest.ParsedSearchParams, (search) => search["k"] === key)
  const boundary = new TextEncoder()
  const part = (jpeg: Uint8Array) => {
    const head = boundary.encode(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`)
    const bytes = new Uint8Array(head.length + jpeg.length + 2)
    bytes.set(head)
    bytes.set(jpeg, head.length)
    bytes.set([13, 10], head.length + jpeg.length)
    return bytes
  }
  const stream = Effect.gen(function* () {
    if (!(yield* keyed)) return denied
    const first = yield* Ref.get(latest)
    const watching = Stream.fromPubSub(frames).pipe(
      Stream.prepend(first === undefined ? [] : [first]),
      Stream.map(part),
      Stream.onStart(Ref.update(viewers, (n) => n + 1)),
      Stream.ensuring(Ref.update(viewers, (n) => n - 1)),
    )
    return HttpServerResponse.stream(watching, {
      contentType: "multipart/x-mixed-replace; boundary=frame",
      headers: { "cache-control": "no-store" },
    })
  })
  const event = Effect.gen(function* () {
    const sent = yield* HttpServerRequest.schemaBodyJson(Sent)
    if (sent.k !== key) return denied
    const by = (sent.by ?? "").trim().slice(0, 16) || "Alguien"
    const received = yield* Stage.millis
    // One event per name every 300 ms: a held button isn't a flood.
    if (received - (lastBy.get(by) ?? -Infinity) < 300) return HttpServerResponse.empty({ status: 429 })
    lastBy.set(by, received)
    yield* Queue.offer(arrivals, { kind: sent.type, by, received })
    return HttpServerResponse.empty({ status: 204 })
  }).pipe(Effect.orElseSucceed(() => HttpServerResponse.text("Evento inválido", { status: 400 })))
  const status = Effect.gen(function* () {
    if (!(yield* keyed)) return denied
    return yield* HttpServerResponse.json({
      time: state.time,
      viewers: yield* Ref.get(viewers),
      score: Match.score(state),
      events: log
        .slice(-8)
        .reverse()
        .map(({ kind, at, by }) => ({ type: kind, at, by })),
    })
  })
  const routes = HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      yield* router.add("GET", "/", HttpServerResponse.text(page, { contentType: "text/html; charset=utf-8" }))
      yield* router.add("GET", "/stream.mjpg", stream)
      yield* router.add("POST", "/event", event)
      yield* router.add("GET", "/state", status)
    }),
  )
  yield* Layer.build(
    HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(
      Layer.provide(BunHttpServer.layer({ port: options.port })),
    ),
  )
  yield* Console.log(`http://localhost:${options.port}/?k=${key}`)

  // ─── The match, a frame at a time ────────────────────────────────────────────────────────
  let drawn = -1
  for (;;) {
    const now = yield* Stage.millis
    const due = Math.floor(((now - start) / 1000) * options.fps)
    if (due > drawn) {
      for (const arrival of yield* Queue.clear(arrivals)) {
        const event: Match.Event = {
          kind: arrival.kind,
          at: (arrival.received - start) / 1000,
          seq: log.length,
          by: arrival.by,
        }
        log.push(event)
        state = Match.apply(state, event)
      }
      state = Match.advance(state, Math.max(state.time, due / options.fps))
      const { rgba } = yield* stage.draw(propsAt(log, state), options.scale)
      yield* encoder.encode(rgba)
      drawn = due
    }
    const next = start + ((drawn + 1) / options.fps) * 1000 - (yield* Stage.millis)
    yield* Effect.sleep(`${Math.max(1, next)} millis`)
  }
})

const command = Command.make(
  "web",
  {
    key: Flag.String("key").pipe(
      Flag.withDescription("The link's key, to keep an earlier link working; a random one by default"),
      Flag.optional,
    ),
    port: Flag.Int("port").pipe(Flag.withDescription("The port to serve on"), Flag.withDefault(8733)),
    fps: Flag.Int("fps").pipe(Flag.withDescription("Frames a second sent to viewers"), Flag.withDefault(20)),
    scale: Flag.Finite("scale").pipe(
      Flag.withDescription("The picture's size, as a share of 1280×720"),
      Flag.withDefault(0.5),
    ),
    quality: Flag.Int("quality").pipe(
      Flag.withDescription("JPEG quality, FFmpeg's -q:v: 2 is best, 31 smallest"),
      Flag.withDefault(6),
    ),
  },
  (options) => serve(options).pipe(Effect.scoped),
)

BunRuntime.runMain(
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(Skia.layerGpu),
    Effect.provide([BunServices.layer, FetchHttpClient.layer, SecureRandom.layerWebCrypto]),
  ),
)
