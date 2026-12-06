import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Digest from "effect/crypto/Digest"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Output from "@corte/core/internal/output"
import * as Credits from "./credits.ts"

// Pictures made by a generator from a prompt and reference pictures. A generator is someone else's
// service: whatever goes in leaves this machine, so a reference that shows a person needs consent.
// Every take is kept in the film's out/takes, by what made it, so asking again sends nothing; the
// picture used is cut to the exact size asked and credited in CREDITS.md. The generators
// themselves are in generators.ts.

export const Aspect = Schema.Literals(["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"])
export type Aspect = typeof Aspect.Type

export const Background = Schema.Literals(["opaque", "transparent"])
export type Background = typeof Background.Type

const Side = Schema.Int.check(Schema.isBetween({ minimum: 16, maximum: 8192 }))

/** A size in pixels, `1080x1920`. */
export const Size = Schema.String.check(Schema.isPattern(/^\d{2,5}x\d{2,5}$/)).pipe(
  Schema.decodeTo(
    Schema.Struct({ width: Side, height: Side }),
    SchemaTransformation.transform({
      decode: (text: string) => {
        const [width = 0, height = 0] = text.split("x").map(Number)
        return { width, height }
      },
      encode: ({ width, height }: { readonly width: number; readonly height: number }) => `${width}x${height}`,
    }),
  ),
)
export type Size = typeof Size.Type

const ratios: Record<Aspect, number> = {
  "1:1": 1,
  "3:2": 3 / 2,
  "2:3": 2 / 3,
  "4:3": 4 / 3,
  "3:4": 3 / 4,
  "16:9": 16 / 9,
  "9:16": 9 / 16,
}

/** The shape generators make that is nearest to a size; the picture is cut to the size after. */
export const nearestAspect = ({ width, height }: Size): Aspect =>
  Aspect.literals.reduce((best, aspect) =>
    Math.abs(Math.log(width / height / ratios[aspect])) < Math.abs(Math.log(width / height / ratios[best]))
      ? aspect
      : best,
  )

/** A file name from a prompt: its first words, lowercase, in ASCII. */
export const slug = (prompt: string) => {
  const words =
    prompt
      .normalize("NFD")
      .replaceAll(/[̀-ͯ]/g, "")
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  return words.slice(0, 6).join("-").slice(0, 48).replace(/-$/, "") || "picture"
}

/** A reference picture, read once: the generator gets its bytes, the cache key its hash. */
export interface Reference {
  readonly path: string
  readonly bytes: Uint8Array
  readonly sha256: string
}

export interface Request {
  readonly prompt: string
  readonly aspect: Aspect
  readonly background: Background
  readonly references: ReadonlyArray<Reference>
}

export class GenerateError extends Schema.TaggedError<GenerateError>()("GenerateError", {
  message: Schema.String,
  /** A command that fixes it. */
  next: Schema.optionalKey(Schema.String),
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** A reference corte didn't make may show a person, and nobody agreed to send it: nothing was sent. */
export class ConsentRequired extends Schema.TaggedError<ConsentRequired>()("ConsentRequired", {
  message: Schema.String,
  files: Schema.Array(Schema.String),
  /** The question to put to the user. */
  ask: Schema.String,
  /** The command that sends them once the user agrees. */
  retry: Schema.optionalKey(Schema.String),
}) {}

/** How CREDITS.md names a picture's source and license. */
export interface Credit {
  readonly credit: string
  readonly license: string
}

/** A service that makes pictures. It says how to credit each one it made. */
export class Generator extends Context.Service<
  Generator,
  {
    /** Part of the cache key: a different generator or model makes a different picture. */
    readonly id: string
    /** Who receives the prompt and the references, said before anything is sent. */
    readonly recipient: string
    readonly generate: (
      request: Request,
      output: string,
    ) => Effect.Effect<
      Credit,
      GenerateError,
      FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
    >
  }
>()("corte/cli/Generator") {}

/** Width and height from a PNG's header, or undefined when the bytes aren't a PNG. */
export const pngSize = (bytes: Uint8Array): Size | undefined => {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 26 || signature.some((byte, index) => bytes[index] !== byte)) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** Everything that decides a picture but its take, references by content. */
const asked = (generator: string, request: Request) => ({
  version: 1,
  generator,
  prompt: request.prompt,
  aspect: request.aspect,
  background: request.background,
  references: request.references.map((reference) => reference.sha256),
})

const hash = Effect.fnUntraced(function* (value: unknown) {
  const digest = yield* Digest.Digest
  return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(JSON.stringify(value)))
})

/** The cache key of a take: everything that decides the picture, references by content. */
export const key = (generator: string, request: Request, take: number) => hash({ ...asked(generator, request), take })

/**
 * A short name for what a request asks, whatever the take: the takes of one request and their
 * sheet share it, and a request that differs in anything, its prompt past the first words
 * included, gets another.
 */
export const requestId = (generator: string, request: Request) =>
  Effect.map(hash(asked(generator, request)), (hex) => hex.slice(0, 8))

/** The film a file belongs to: the folder that holds its `assets` folder, else the working one. */
export const filmOf = Effect.fn("Generate.filmOf")(function* (file: string) {
  const path = yield* Path.Path
  const { directory } = yield* Credits.locate(file)
  return path.basename(directory) === "assets" ? path.dirname(directory) : path.resolve(".")
})

/** One picture asked for. */
export interface Wish {
  /** The film's folder: its out/takes keeps the takes, whatever folder the output is in. */
  readonly film: string
  readonly prompt: string
  readonly size: Size
  readonly background: Background
  readonly references: ReadonlyArray<string>
  readonly output: string
  readonly take: number
}

/** A wish looked at before anything is sent: its request, its take on disk, and the references it would send that corte didn't make. */
export interface Look {
  readonly wish: Wish
  readonly request: Request
  readonly key: string
  /** The take as the generator made it, kept in the film's out/takes. */
  readonly take: string
  readonly cached: boolean
  /** References that aren't pictures corte generated: they may show a person, so they're sent only with consent. */
  readonly unmade: ReadonlyArray<string>
}

/**
 * Whether a picture is one corte generated: a take in a film's out/takes, or an asset its
 * CREDITS.md says was generated. Those went to a generator already; any other picture may show a
 * person, and corte can't tell.
 */
export const generated = Effect.fn("Generate.generated")(
  function* (file: string) {
    const path = yield* Path.Path
    const folder = path.dirname(file)
    if (path.basename(folder) === "takes" && path.basename(path.dirname(folder)) === "out") return true
    const source = yield* Credits.source(file)
    return Option.exists(source, (text) => text.startsWith("Generated with "))
  },
  Effect.orElseSucceed(() => false),
)

/** Reads a wish's references, keys its take, finds whether it's made, and, when it isn't, which references corte didn't make. */
export const look = Effect.fn("Generate.look")(function* (wish: Wish) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const generator = yield* Generator
  const digest = yield* Digest.Digest
  const references = yield* Effect.forEach(
    wish.references,
    Effect.fnUntraced(function* (file) {
      const bytes = yield* fs
        .readFile(file)
        .pipe(Effect.mapError((cause) => new GenerateError({ message: `Cannot read the reference ${file}`, cause })))
      const reference: Reference = {
        path: path.resolve(file),
        bytes,
        sha256: yield* digest.digestHex(Digest.sha256, bytes),
      }
      return reference
    }),
  )
  const request: Request = {
    prompt: wish.prompt,
    aspect: nearestAspect(wish.size),
    background: wish.background,
    references,
  }
  const id = yield* key(generator.id, request, wish.take)
  const take = path.join(wish.film, "out", "takes", `${id}.png`)
  const cached = yield* fs.exists(take).pipe(Effect.orElseSucceed(() => false))
  const unmade = cached
    ? []
    : yield* Effect.filter(
        references.map((reference) => reference.path),
        (file) => Effect.map(generated(file), (made) => !made),
      )
  const looked: Look = { wish, request, key: id, take, cached, unmade }
  return looked
})

/** The references about to be sent that corte didn't make, once each. */
export const unmade = (looks: ReadonlyArray<Look>): ReadonlyArray<string> => [
  ...new Set(looks.flatMap((looked) => looked.unmade)),
]

const shortest = (path: Path.Path, file: string) => {
  const relative = path.relative(path.resolve("."), file)
  return relative.startsWith("..") ? file : relative
}

/** Asks once whether the references that show people may be sent; fails with ConsentRequired when not. */
export const consent = Effect.fn("Generate.consent")(function* (
  looks: ReadonlyArray<Look>,
  ask: (notice: string) => Effect.Effect<boolean>,
) {
  const path = yield* Path.Path
  const generator = yield* Generator
  const files = unmade(looks)
  if (files.length === 0) return
  const names = files.map((file) => shortest(path, file)).join(", ")
  const one = files.length === 1
  const notice =
    `${names} ${one ? "isn't a picture" : "aren't pictures"} corte generated, so ${one ? "it" : "they"} may show a person. ` +
    `Generating sends ${one ? "it" : "them"} to ${generator.recipient}, outside this machine.`
  if (yield* ask(notice)) return
  return yield* new ConsentRequired({
    message: `${notice} Nothing was sent.`,
    files,
    ask: `May corte send ${names} to make this picture? ${one ? "It goes" : "They go"} to ${generator.recipient}. Ask whoever is in ${one ? "it" : "them"}, or owns ${one ? "it" : "them"}.`,
  })
})

/** The date here, for credits. */
const today = Effect.map(DateTime.now, (now) => DateTime.formatIsoDate(DateTime.setZone(now, DateTime.zoneMakeLocal())))

/** What the takes folder keeps beside each take. */
const Made = Schema.Struct({
  date: Schema.String,
  generator: Schema.String,
  credit: Schema.String,
  license: Schema.String,
})
export type Made = typeof Made.Type
const decodeMade = Schema.decodeUnknownEffect(Schema.fromJsonString(Made))

/** Makes a take unless it's made; returns how to credit it. */
export const make = Effect.fn("Generate.make")(function* (looked: Look) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const generator = yield* Generator
  const about = looked.take.replace(/\.png$/, ".json")
  if (!looked.cached) {
    yield* fs.makeDirectory(path.dirname(looked.take), { recursive: true })
    const partial = looked.take.replace(/\.png$/, ".partial.png")
    const { credit, license } = yield* generator.generate(looked.request, partial)
    if (pngSize(yield* fs.readFile(partial)) === undefined) {
      return yield* new GenerateError({ message: `${generator.id} returned something that isn't a PNG` })
    }
    yield* fs.writeFileString(
      about,
      JSON.stringify(
        {
          date: yield* today,
          generator: generator.id,
          credit,
          license,
          prompt: looked.wish.prompt,
          aspect: looked.request.aspect,
          background: looked.wish.background,
          take: looked.wish.take,
          references: looked.request.references.map(({ path: file, sha256 }) => ({ file, sha256 })),
        },
        null,
        2,
      ),
    )
    yield* fs.rename(partial, looked.take)
  }
  const made = yield* fs.readFileString(about).pipe(Effect.flatMap(decodeMade), Effect.option)
  return Option.getOrElse(made, (): Made => ({
    date: "an unknown date",
    generator: generator.id,
    credit: generator.id,
    license: "Machine-generated",
  }))
})

/** The take cut to an exact size, filling it and trimming what's over, with FFmpeg; opaque unless asked otherwise. */
const fit = Effect.fnUntraced(function* (
  take: string,
  output: string,
  { width, height }: Size,
  background: Background,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(
    ChildProcess.make("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      "-y",
      "-i",
      take,
      "-vf",
      `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height}`,
      "-frames:v",
      "1",
      "-pix_fmt",
      background === "opaque" ? "rgb24" : "rgba",
      "-f",
      "image2",
      "-c:v",
      "png",
      output,
    ]),
  )
  if (code !== 0) return yield* new GenerateError({ message: `FFmpeg couldn't cut ${take} to ${width}×${height}` })
})

/** Where a picture ended up, how much its take was enlarged to fill it, and the row that credits it. */
export interface Delivered {
  readonly output: string
  readonly size: Size
  /** The take's own size. */
  readonly source: Size
  /** How many times larger the take was drawn to fill the size: over 1, it was enlarged. */
  readonly enlarged: number
  /** Its CREDITS.md row, which `credit` writes. */
  readonly entry: Omit<Credits.Entry, "asset">
}

/**
 * Puts the take at the wish's output at its size. The picture is made aside and takes the output's
 * place only once it's whole, so a failure leaves what was there.
 */
export const deliver = Effect.fn("Generate.deliver")(function* (looked: Look, made: Made) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { wish } = looked
  const source = pngSize(yield* fs.readFile(looked.take)) ?? wish.size
  const enlarged = Math.round(Math.max(wish.size.width / source.width, wish.size.height / source.height) * 100) / 100
  const staging = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "corte-deliver-" }), "picture.png")
  yield* fit(looked.take, staging, wish.size, wish.background)
  yield* fs.makeDirectory(path.dirname(path.resolve(wish.output)), { recursive: true })
  yield* Output.publish(wish.output, (temporary) => fs.copyFile(staging, temporary))
  const { directory } = yield* Credits.locate(wish.output)
  const listed = looked.request.references.map(
    (reference) => `\`${path.relative(directory, reference.path).split(path.sep).join("/")}\``,
  )
  const delivered: Delivered = {
    output: wish.output,
    size: wish.size,
    source,
    enlarged,
    entry: {
      source:
        `Generated with ${made.credit} on ${made.date}${wish.take > 1 ? `, take ${wish.take}` : ""}. Prompt: "${wish.prompt}"` +
        (listed.length === 0 ? "" : `. References: ${listed.join(", ")}`),
      license: made.license,
      changes: `Cut to ${wish.size.width}×${wish.size.height}${enlarged > 1.05 ? ` from ${source.width}×${source.height}, enlarged ${enlarged}×` : ""}`,
    },
  }
  return delivered
}, Effect.scoped)

/**
 * Writes a delivered picture's row in its CREDITS.md and returns that file. A read, a change and a
 * write: run the credits of many pictures one after another, never at once.
 */
export const credit = (delivered: Delivered) => Credits.record(delivered.output, delivered.entry)

/** What to say of a picture enlarged enough to look soft. */
export const softness = (output: string, delivered: Pick<Delivered, "source" | "enlarged">) =>
  delivered.enlarged > 1.5
    ? [
        `${output} was enlarged ${delivered.enlarged}× from ${delivered.source.width}×${delivered.source.height} and may look soft: ask for a smaller --size, or use it smaller`,
      ]
    : []
