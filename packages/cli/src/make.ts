import * as Arr from "effect/Array"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Digest from "effect/crypto/Digest"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Prompt from "effect/cli/Prompt"
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Credits from "./credits.ts"
import { Cutout } from "./cutout.ts"
import * as Generate from "./generate.ts"
import * as Generators from "./generators.ts"
import { answering, Json, say } from "./report.ts"
import * as Sheet from "./sheet.ts"

// The commands that make a film's pictures: cut a subject out, or ask a generator for one. Each
// takes the fewest decisions it can (a size in pixels, a prompt), answers in one JSON object with
// --json, and writes a contact sheet to look at.

const pngOutput = (description: string) =>
  Flag.File("output").pipe(
    Flag.withSchema(Schema.String.check(Schema.isPattern(/\.png$/i))),
    Flag.withDescription(description),
  )

/** Where a film keeps its sheets: `out/sheets` beside the `assets` the file belongs to. */
const sheetFor = Effect.fnUntraced(function* (file: string, name: string) {
  const path = yield* Path.Path
  return path.join(yield* Generate.filmOf(file), "out", "sheets", `${name}.png`)
})

const relative = Effect.fnUntraced(function* (file: string) {
  const path = yield* Path.Path
  const near = path.relative(path.resolve("."), file)
  return near.startsWith("..") ? file : near
})

export const cutout = Command.make(
  "cutout",
  {
    picture: Argument.File("picture", { mustExist: true }).pipe(
      Argument.withDescription("The picture to lift the subject out of"),
    ),
    output: pngOutput("Path for the PNG"),
    crop: Flag.Boolean("crop").pipe(
      Flag.withDescription("Trim the PNG to the subjects, and say where it starts in the picture"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("CLI.cutout")(function* ({ picture, output, crop }) {
    const { subjects, box, output: written } = yield* (yield* Cutout).lift({ input: picture, output, crop })
    const path = yield* Path.Path
    const sheet = yield* Sheet.write(
      [{ file: output, label: path.basename(output) }],
      yield* sheetFor(output, path.basename(output, ".png")),
    )
    yield* say(
      {
        output: yield* relative(output),
        size: `${written.width}x${written.height}`,
        subjects,
        box,
        placed: { x: written.x, y: written.y },
        sheet: yield* relative(sheet),
      },
      [
        `${output} · ${written.width}×${written.height} · ${subjects} ${subjects === 1 ? "subject" : "subjects"} ` +
          `at ${box.x},${box.y} ${box.width}×${box.height} in the picture${crop ? `; the PNG starts at ${written.x},${written.y}` : ""}`,
        `Look at it on light and dark: ${yield* relative(sheet)}`,
      ],
    )
  }, answering),
).pipe(
  Command.withDescription(
    "Lift the subject out of a picture onto transparency, its edge cleaned, on this machine (Apple's Vision, macOS)",
  ),
  Command.withExamples([
    {
      command: "corte cutout photo.jpg --output assets/img/subject.png",
      description: "The subject on transparency, the picture's size",
    },
    {
      command: "corte cutout photo.jpg --output assets/img/subject.png --crop --json",
      description: "Trimmed to the subject; the JSON says where it stood",
    },
  ]),
)

// Asking before a reference that shows a person leaves the machine: in a terminal, a question;
// with --json or without a terminal, never, so an agent gets the question to put to its user.
const asker = Effect.fnUntraced(function* (shareFaces: boolean) {
  const terminal = yield* TerminalCapabilities.TerminalCapabilities
  const services = yield* Effect.context<Prompt.Environment>()
  const json = yield* Json
  return (notice: string) =>
    shareFaces
      ? Effect.succeed(true)
      : json || !terminal.canPrompt
        ? Effect.succeed(false)
        : Console.error(notice).pipe(
            Effect.andThen(Prompt.run(Prompt.Confirm({ message: "Send it?", initial: false }))),
            Effect.orElseSucceed(() => false),
            Effect.provide(services),
          )
})

const quoted = (word: string) => (/^[\w./:=@,+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)

/** This command again, with `--share-faces`: what to run once the user agrees. */
const withConsent = Effect.sync(
  () =>
    `corte ${process.argv
      .slice(2)
      .filter((word) => word !== "--share-faces")
      .map(quoted)
      .join(" ")} --share-faces`,
)

/** This command again, choosing one take: as it was typed, its `--takes` (and any `--take`, `--dry-run`) swapped for `--take <n>`. */
const pickCommand = Effect.sync(() => {
  const words = process.argv.slice(2)
  const kept: Array<string> = []
  for (let index = 0; index < words.length; index++) {
    const word = words[index] ?? ""
    if (word === "--takes" || word === "--take") index++
    else if (!word.startsWith("--takes=") && !word.startsWith("--take=") && word !== "--dry-run") kept.push(word)
  }
  return `corte ${kept.map(quoted).join(" ")} --take <n>`
})

/** What to say of takes of one picture that came out the same: the generator may ignore the take. */
const sameTakes = Effect.fnUntraced(
  function* (looks: ReadonlyArray<Generate.Look>) {
    const fs = yield* FileSystem.FileSystem
    const digest = yield* Digest.Digest
    const byPicture = new Map<string, Array<string>>()
    for (const looked of looks) {
      byPicture.set(looked.wish.prompt, [...(byPicture.get(looked.wish.prompt) ?? []), looked.take])
    }
    const warnings: Array<string> = []
    for (const [prompt, takes] of byPicture) {
      // Only the takes that were made: a failed one is reported with its picture.
      const made = yield* Effect.filter([...new Set(takes)], (take) =>
        fs.exists(take).pipe(Effect.orElseSucceed(() => false)),
      )
      if (made.length < 2) continue
      const hashes = yield* Effect.forEach(made, (take) =>
        fs.readFile(take).pipe(Effect.flatMap((bytes) => digest.digestHex(Digest.sha256, bytes))),
      )
      if (new Set(hashes).size < hashes.length) {
        warnings.push(`Some takes of "${prompt.slice(0, 40)}" came out the same: the generator may ignore the take`)
      }
    }
    return warnings
  },
  // A warning only: if the takes can't be read, there's nothing to say.
  Effect.orElseSucceed((): ReadonlyArray<string> => []),
)

/** This plan's command again, as it was typed, without `--dry-run`, choosing a take for each `image`. */
const chooseCommand = (images: ReadonlyArray<number>) =>
  Effect.sync(() => {
    const words = process.argv.slice(2).filter((word) => word !== "--dry-run")
    return `corte ${[...words.map(quoted), ...images.map((image) => `--choose ${image}=<n>`)].join(" ")}`
  })

/** The refusal again, with the command that sends once the user agrees. */
const withRetry = (refused: Generate.ConsentRequired) =>
  withConsent.pipe(
    Effect.flatMap((retry) =>
      Effect.fail(
        new Generate.ConsentRequired({ message: refused.message, files: refused.files, ask: refused.ask, retry }),
      ),
    ),
  )

const generator = Flag.String("with").pipe(
  Flag.withDescription(
    "Who makes it: auto (the first ready: OPENAI_API_KEY, GEMINI_API_KEY, then your ChatGPT plan through a signed-in Codex), " +
      "openai, gemini, chatgpt, or the path of a program of yours, which corte runs with the path of a JSON request " +
      "{ version, prompt, aspect, background, references, output } and which writes the PNG at output",
  ),
  Flag.withDefault("auto"),
)
const model = Flag.String("model").pipe(
  Flag.withDescription(
    "The provider's model, if not its default: gpt-image-2.6-sunburst for OpenAI, gemini-nano-banana-2.1 for Gemini",
  ),
  Flag.optional,
)
const size = Flag.String("size").pipe(
  Flag.withSchema(Generate.Size),
  Flag.withDescription(
    "The picture's size in pixels, as you'll use it: corte asks for the nearest shape and cuts to it exactly",
  ),
  Flag.withDefault({ width: 1920, height: 1080 }),
)
const shareFaces = Flag.Boolean("share-faces").pipe(
  Flag.withDescription(
    "Send references that show people without asking: only once the people in them, or whoever owns the photos, agreed. An agent asks its user first",
  ),
  Flag.withDefault(false),
)
const dryRun = Flag.Boolean("dry-run").pipe(
  Flag.withDescription("Say what would be sent, to whom, and what's already made, and send nothing"),
  Flag.withDefault(false),
)

const provide = (choice: string, chosen: Option.Option<string>) =>
  Effect.provide(Generators.choose(choice, Option.getOrUndefined(chosen)).pipe(Layer.provide(FetchHttpClient.layer)))

/** The default output: `assets/img/<prompt's first words>.png` in a film's folder, else beside here. */
const defaultOutput = Effect.fnUntraced(function* (prompt: string) {
  const fs = yield* FileSystem.FileSystem
  const name = `${Generate.slug(prompt)}.png`
  return (yield* fs.exists("assets").pipe(Effect.orElseSucceed(() => false))) ? `assets/img/${name}` : name
})

/** What a dry run reports of the pictures it looked at. */
const planned = Effect.fnUntraced(function* (looks: ReadonlyArray<Generate.Look>) {
  const generator = yield* Generate.Generator
  const pictures = yield* Effect.forEach(
    looks,
    Effect.fnUntraced(function* (looked) {
      return {
        output: yield* relative(looked.wish.output),
        size: `${looked.wish.size.width}x${looked.wish.size.height}`,
        aspect: looked.request.aspect,
        take: looked.wish.take,
        kept: looked.cached,
        cutout: looked.wish.cutout,
        background: looked.wish.background,
        references: yield* Effect.forEach(looked.request.references, (reference) => relative(reference.path)),
      }
    }),
  )
  const showing = yield* Effect.forEach(
    Generate.showing(looks),
    Effect.fnUntraced(function* (seen) {
      return { file: yield* relative(seen.path), faces: seen.faces ?? "unknown" }
    }),
  )
  const toMake = looks.filter((looked) => !looked.cached).length
  return {
    result: {
      dryRun: true,
      generator: generator.id,
      recipient: generator.recipient,
      pictures,
      showingPeople: showing,
      toMake,
    },
    lines: [
      `Would make ${toMake} of ${looks.length} ${looks.length === 1 ? "picture" : "pictures"} with ${generator.id} (sent to ${generator.recipient}); the rest are kept from before.`,
      ...pictures.map(
        (picture) =>
          `  ${picture.output} · ${picture.size} (asked as ${picture.aspect}) · take ${picture.take}${picture.cutout ? " · cut out" : ""}${picture.kept ? " · kept, nothing to send" : ""}`,
      ),
      ...(showing.length === 0
        ? []
        : [`It would ask first: ${showing.map((seen) => seen.file).join(", ")} may show people.`]),
    ],
  }
})

const generateImage = Command.make(
  "image",
  {
    prompt: Argument.String("prompt").pipe(
      Argument.withDescription("What to draw. Name the references Image 1, Image 2… in the order --ref gives them"),
    ),
    output: pngOutput("Path for the PNG (default: assets/img/<the prompt's first words>.png)").pipe(Flag.optional),
    size,
    references: Flag.File("ref", { mustExist: true }).pipe(
      Flag.between(0, 5),
      Flag.withDescription(
        "A reference picture, up to five: a style, a character to keep, a scene to change. It is sent to the generator",
      ),
    ),
    transparent: Flag.Boolean("transparent").pipe(
      Flag.withDescription("Ask the generator for a transparent background (rough edges: --cutout is usually cleaner)"),
      Flag.withDefault(false),
    ),
    cutout: Flag.Boolean("cutout").pipe(
      Flag.withDescription("Lift the subject onto transparency once it's made: ask for a plain background"),
      Flag.withDefault(false),
    ),
    take: Flag.Int("take").pipe(
      Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }))),
      Flag.withDescription(
        "Which take to use: another number makes another picture of the same prompt; a made one is kept and costs nothing",
      ),
      Flag.withDefault(1),
    ),
    takes: Flag.Int("takes").pipe(
      Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 6 }))),
      Flag.withDescription(
        "Make this many takes at once, from --take on, and a sheet of them to choose from; nothing goes in assets until you pick one with --take",
      ),
      Flag.optional,
    ),
    shareFaces,
    dryRun,
    generator,
    model,
  },
  Effect.fn("CLI.generateImage")(
    function* (input) {
      const path = yield* Path.Path
      const ask = yield* asker(input.shareFaces)
      const output = Option.isSome(input.output) ? input.output.value : yield* defaultOutput(input.prompt)
      const name = path.basename(output, ".png")
      const film = yield* Generate.filmOf(output)
      const count = Option.getOrElse(input.takes, () => 1)
      const several = Option.isSome(input.takes)
      const wishes = Array.from({ length: count }, (_, index): Generate.Wish => ({
        film,
        prompt: input.prompt,
        size: input.size,
        background: input.transparent ? "transparent" : "opaque",
        references: input.references,
        output: several ? path.join(film, "out", "takes", `${name}-${input.take + index}.png`) : output,
        take: input.take + index,
        cutout: input.cutout,
      }))
      const looks = yield* Effect.forEach(wishes, Generate.look, { concurrency: 4 })
      if (input.dryRun) {
        const { result, lines } = yield* planned(looks)
        return yield* say(result, lines)
      }
      const generator = yield* Generate.Generator
      yield* Generate.consent(looks, ask)
      const started = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
      const toMake = looks.filter((looked) => !looked.cached).length
      if (toMake > 0) {
        yield* Console.error(
          `Making ${toMake} ${toMake === 1 ? "picture" : "pictures"} with ${generator.id} (sent to ${generator.recipient})…`,
        )
      }
      const delivered = yield* Effect.forEach(
        looks,
        Effect.fnUntraced(function* (looked) {
          const made = yield* Generate.make(looked)
          return { looked, delivered: yield* Generate.deliver(looked, made) }
        }),
        { concurrency: 3 },
      )
      const seconds = ((yield* Effect.clockWith((clock) => clock.currentTimeMillis)) - started) / 1000
      const sheet = yield* Sheet.write(
        delivered.map(({ looked }) => ({
          file: looked.wish.output,
          label: several ? `take ${looked.wish.take}` : path.basename(output),
        })),
        path.join(film, "out", "sheets", `${name}${several ? "-takes" : ""}.png`),
      )
      if (several) {
        const takes = yield* Effect.forEach(
          delivered,
          Effect.fnUntraced(function* ({ looked, delivered: picture }) {
            return {
              take: looked.wish.take,
              file: yield* relative(looked.wish.output),
              generated: !looked.cached,
              source: `${picture.source.width}x${picture.source.height}`,
              enlarged: picture.enlarged,
            }
          }),
        )
        const pick = yield* pickCommand
        const warnings = [
          ...(yield* sameTakes(looks)),
          ...delivered.flatMap(({ looked, delivered: picture }) =>
            Generate.softness(path.basename(looked.wish.output), picture),
          ),
        ]
        return yield* say(
          { takes, sheet: yield* relative(sheet), generator: generator.id, seconds, warnings, next: pick },
          [
            `${takes.length} takes, labeled on the sheet: ${yield* relative(sheet)}`,
            ...takes.map((take) => `  take ${take.take}: ${take.file}${take.generated ? "" : " (kept from before)"}`),
            ...warnings.map((warning) => `Warning: ${warning}`),
            `Nothing is in ${yield* relative(output)} yet. Pick one: ${pick}`,
          ],
        )
      }
      const [only] = delivered
      if (only === undefined) return
      const { looked, delivered: picture } = only
      const credits = yield* Generate.credit(picture)
      yield* say(
        {
          output: yield* relative(output),
          size: `${picture.size.width}x${picture.size.height}`,
          generated: !looked.cached,
          from: yield* relative(looked.take),
          take: looked.wish.take,
          generator: generator.id,
          source: `${picture.source.width}x${picture.source.height}`,
          enlarged: picture.enlarged,
          credits: yield* relative(credits),
          sheet: yield* relative(sheet),
          seconds,
          warnings: Generate.softness(yield* relative(output), picture),
        },
        [
          `${yield* relative(output)} · ${picture.size.width}×${picture.size.height} · ${looked.cached ? `take ${looked.wish.take}, kept from before: nothing sent` : `made by ${generator.id} in ${seconds.toFixed(1)}s`}`,
          `Credited in ${yield* relative(credits)}`,
          ...Generate.softness(yield* relative(output), picture).map((warning) => `Warning: ${warning}`),
          `Look at it: ${yield* relative(sheet)}`,
        ],
      )
    },
    (effect, input) =>
      effect.pipe(
        Effect.catchTag("ConsentRequired", withRetry),
        provide(input.generator, input.model),
        Effect.scoped,
        answering,
      ),
  ),
).pipe(
  Command.withDescription(
    "Generate a picture from a prompt and reference pictures, cut to the size you'll use, kept and credited",
  ),
  Command.withExamples([
    {
      command: `corte generate image "a lighthouse at dusk, flat colors, no text" --size 1080x1920`,
      description: "A vertical background, in assets/img/",
    },
    {
      command: `corte generate image "Image 1 as a clay figure, plain grey background" --ref hero.png --cutout --size 800x800`,
      description: "A character from a reference, lifted onto transparency",
    },
    {
      command: `corte generate image "a red kite, plain background" --takes 3 --json`,
      description: "Three takes and a sheet to choose from; then --take <n>",
    },
    {
      command: `corte generate image "…" --ref photo.jpg --dry-run --json`,
      description: "What would be sent and to whom, sending nothing",
    },
  ]),
)

// A plan: many pictures in one file, made at once, each kept, so running it again makes only
// what changed. Paths are relative to the film's folder, the one that holds `assets`.

const PlanImage = Schema.Struct({
  prompt: Schema.String,
  output: Schema.optionalKey(Schema.String.check(Schema.isPattern(/\.png$/i))),
  refs: Schema.optionalKey(Schema.Array(Schema.String)),
  size: Schema.optionalKey(Generate.Size),
  cutout: Schema.optionalKey(Schema.Boolean),
  transparent: Schema.optionalKey(Schema.Boolean),
  /** Which take goes to `output`. */
  take: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }))),
  /** Make takes 1 to this, to choose from on the sheet; without `take`, nothing goes to `output` yet. */
  takes: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 6 }))),
})
export const Plan = Schema.Struct({
  with: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
  size: Schema.optionalKey(Generate.Size),
  images: Schema.NonEmptyArray(PlanImage),
})
export type Plan = typeof Plan.Type
const decodePlan = Schema.decodeUnknownEffect(Schema.fromJsonString(Plan))

const encodePlan = Schema.encodeEffect(Plan)

/** A plan with the takes chosen by `--choose image=take` written into it. */
const choose = Effect.fnUntraced(function* (plan: Plan, chosen: ReadonlyArray<string>) {
  let images = plan.images
  for (const pair of chosen) {
    const [image = 0, take = 0] = pair.split("=").map(Number)
    if (image < 1 || image > images.length) {
      return yield* new Generate.GenerateError({ message: `The plan has no image ${image}: it has ${images.length}` })
    }
    if (take < 1 || take > 99) {
      return yield* new Generate.GenerateError({ message: `A take is a number from 1 to 99, not ${take}` })
    }
    images = Arr.map(images, (each, index) => (index === image - 1 ? { ...each, take } : each))
  }
  const updated: Plan = { ...plan, images }
  return updated
})

/** The folder a plan's paths start from: the film's, when the plan is in its `assets`; else the plan's own. */
export const planFolder = Effect.fnUntraced(function* (plan: string) {
  const path = yield* Path.Path
  const { directory } = yield* Credits.locate(plan)
  return path.basename(directory) === "assets" ? path.dirname(directory) : path.dirname(path.resolve(plan))
})

/** One picture a plan makes: a take to choose from, or a picture that goes to its output, credited. */
export interface Job {
  /** Which of the plan's images, from 1. */
  readonly image: number
  readonly wish: Generate.Wish
  readonly credit: boolean
}

/** A plan's pictures as jobs, their paths made absolute from the film's folder. */
export const jobsOf = Effect.fnUntraced(function* (plan: Plan, folder: string) {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const assets = yield* fs.exists(path.join(folder, "assets")).pipe(Effect.orElseSucceed(() => false))
  return plan.images.flatMap((image, index): ReadonlyArray<Job> => {
    const output = path.resolve(
      folder,
      image.output ??
        (assets
          ? path.join("assets", "img", `${Generate.slug(image.prompt)}.png`)
          : `${Generate.slug(image.prompt)}.png`),
    )
    const wish = (take: number, to: string): Generate.Wish => ({
      film: folder,
      prompt: image.prompt,
      size: image.size ?? plan.size ?? { width: 1920, height: 1080 },
      background: image.transparent === true ? "transparent" : "opaque",
      references: (image.refs ?? []).map((reference) => path.resolve(folder, reference)),
      output: to,
      take,
      cutout: image.cutout === true,
    })
    const name = path.basename(output, ".png")
    const takes = Array.from({ length: image.takes ?? 0 }, (_, take): Job => ({
      image: index + 1,
      // The image's number in the name: two images may share a file name in different folders.
      wish: wish(take + 1, path.join(folder, "out", "takes", `${index + 1}-${name}-${take + 1}.png`)),
      credit: false,
    }))
    const chosen = image.takes === undefined || image.take !== undefined
    return [...takes, ...(chosen ? [{ image: index + 1, wish: wish(image.take ?? 1, output), credit: true }] : [])]
  })
})

/** Some pictures of a plan failed; what was made is reported with them. */
export class SomeFailed extends Schema.TaggedError<SomeFailed>()("SomeFailed", {
  message: Schema.String,
  /** Its report is out already: say nothing more on stdout. */
  reported: Schema.Literal(true),
}) {}

const generateImages = Command.make(
  "images",
  {
    plan: Argument.File("plan", { mustExist: true }).pipe(
      Argument.withDescription(
        'A JSON plan: { "with"?, "size"?: "1080x1920", "images": [{ "prompt", "output"?, "refs"?, "size"?, "cutout"?, "transparent"?, "takes"?, "take"? }] }. ' +
          "Paths start from the film's folder, the one that holds assets/",
      ),
    ),
    choose: Flag.String("choose").pipe(
      Flag.withSchema(Schema.String.check(Schema.isPattern(/^\d+=\d+$/))),
      Flag.between(0, 50),
      Flag.withDescription('Choose a take: 2=3 sets image 2\'s "take" to 3 in the plan, then makes the plan'),
    ),
    shareFaces,
    dryRun,
    generator: Flag.String("with").pipe(
      Flag.withDescription("Overrides the plan's \"with\": auto, openai, gemini, chatgpt, or a program's path"),
      Flag.optional,
    ),
    model,
  },
  Effect.fn("CLI.generateImages")(
    function* (input) {
      const path = yield* Path.Path
      const fs = yield* FileSystem.FileSystem
      const read = yield* decodePlan(yield* fs.readFileString(input.plan))
      const plan = yield* choose(read, input.choose)
      if (input.choose.length > 0) {
        yield* fs.writeFileString(input.plan, `${JSON.stringify(yield* encodePlan(plan), null, 2)}\n`)
      }
      const choice = Option.getOrElse(input.generator, () => plan.with ?? "auto")
      const chosen = Option.orElse(input.model, () => Option.fromNullishOr(plan.model))
      return yield* Effect.gen(function* () {
        const ask = yield* asker(input.shareFaces)
        const folder = yield* planFolder(input.plan)
        const jobs = yield* jobsOf(plan, folder)
        const looks = yield* Effect.forEach(jobs, (job) => Generate.look(job.wish), { concurrency: 4 })
        if (input.dryRun) {
          const { result, lines } = yield* planned(looks)
          return yield* say(result, lines)
        }
        const generator = yield* Generate.Generator
        yield* Generate.consent(looks, ask)
        const toMake = new Set(looks.filter((looked) => !looked.cached).map((looked) => looked.key)).size
        if (toMake > 0) {
          yield* Console.error(
            `Making ${toMake} of ${looks.length} pictures with ${generator.id} (sent to ${generator.recipient})…`,
          )
        }
        // A chosen take is often one of the image's takes too: each take is made once, then delivered.
        const unique = [...new Map(looks.map((looked) => [looked.key, looked])).values()]
        const made = new Map(
          yield* Effect.forEach(
            unique,
            (looked) =>
              Generate.make(looked).pipe(
                Effect.result,
                Effect.map((result) => [looked.key, result] as const),
              ),
            { concurrency: 3 },
          ),
        )
        const results = yield* Effect.forEach(
          jobs,
          (job, index) =>
            Effect.gen(function* () {
              const looked = looks[index]
              const take = looked === undefined ? undefined : made.get(looked.key)
              if (looked === undefined || take === undefined) {
                return yield* new Generate.GenerateError({ message: "A picture of the plan was never looked at" })
              }
              if (Result.isFailure(take)) return yield* take.failure
              return yield* Generate.deliver(looked, take.success)
            }).pipe(
              Effect.result,
              Effect.map((result) => ({ job, cached: looks[index]?.cached === true, result })),
            ),
          { concurrency: 3 },
        )
        // Every chosen picture's credits, one after another: they share a CREDITS.md.
        for (const { job, result } of results) {
          if (job.credit && Result.isSuccess(result)) yield* Generate.credit(result.success)
        }
        const pictures = yield* Effect.forEach(
          results,
          Effect.fnUntraced(function* ({ job, cached, result }, index) {
            const looked = looks[index]
            return {
              image: job.image,
              kind: job.credit ? "picture" : "take",
              output: yield* relative(job.wish.output),
              take: job.wish.take,
              from: looked === undefined ? null : yield* relative(looked.take),
              ok: Result.isSuccess(result),
              generated: Result.isSuccess(result) && !cached,
              source: Result.isSuccess(result)
                ? `${result.success.source.width}x${result.success.source.height}`
                : null,
              enlarged: Result.isSuccess(result) ? result.success.enlarged : null,
              error: Result.isFailure(result)
                ? result.failure instanceof Error
                  ? result.failure.message
                  : String(result.failure)
                : null,
            }
          }),
        )
        const warnings = [
          ...(yield* sameTakes(
            looks.filter((_, index) => {
              const result = results[index]?.result
              return jobs[index]?.credit === false && result !== undefined && Result.isSuccess(result)
            }),
          )),
          ...results.flatMap(({ job, result }) =>
            Result.isSuccess(result) && job.credit
              ? Generate.softness(path.basename(job.wish.output), result.success)
              : [],
          ),
        ]
        const shown = results.filter(({ result }) => result._tag === "Success")
        const sheet =
          shown.length === 0
            ? undefined
            : yield* Sheet.write(
                shown.map(({ job }) => ({
                  file: job.wish.output,
                  label: job.credit
                    ? `${job.image} ${path.basename(job.wish.output)}`
                    : `${job.image} take ${job.wish.take}`,
                })),
                path.join(folder, "out", "sheets", `${path.basename(input.plan, path.extname(input.plan))}.png`),
              )
        const failed = pictures.filter((picture) => !picture.ok)
        const toChoose = plan.images.flatMap((image, index) =>
          image.takes !== undefined && image.take === undefined ? [index + 1] : [],
        )
        yield* say(
          {
            ok: failed.length === 0,
            generator: generator.id,
            pictures,
            generated: pictures.filter((picture) => picture.ok && picture.generated).length,
            kept: pictures.filter((picture) => picture.ok && !picture.generated).length,
            failed: failed.length,
            sheet: sheet === undefined ? null : yield* relative(sheet),
            warnings,
            ...(toChoose.length === 0 ? {} : { choose: toChoose, next: yield* chooseCommand(toChoose) }),
          },
          [
            ...pictures.map(
              (picture) =>
                `${picture.ok ? "✓" : "✗"} ${picture.image} ${picture.output}${picture.kind === "picture" ? ` (take ${picture.take})` : ""}` +
                (picture.ok ? (picture.generated ? "" : " · kept") : ` · ${picture.error ?? ""}`),
            ),
            ...(sheet === undefined ? [] : [`Look at them, labeled by image and file: ${yield* relative(sheet)}`]),
            ...warnings.map((warning) => `Warning: ${warning}`),
            ...(toChoose.length === 0
              ? []
              : [
                  `Image ${toChoose.join(", ")} ${toChoose.length === 1 ? "waits" : "wait"} for a take. Choose on the sheet, then: ${yield* chooseCommand(toChoose)}`,
                ]),
          ],
        )
        if (failed.length > 0) {
          return yield* new SomeFailed({
            message: `${failed.length} of ${pictures.length} pictures failed`,
            reported: true,
          })
        }
      }).pipe(Effect.catchTag("ConsentRequired", withRetry), provide(choice, chosen))
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription(
    "Generate every picture of a JSON plan at once: kept, so running it again makes only what changed, credited, and on one sheet",
  ),
  Command.withExamples([
    {
      command: "corte generate images assets/images.json",
      description: "Make what the plan asks for that isn't made yet",
    },
    {
      command: "corte generate images assets/images.json --dry-run --json",
      description: "What would be made and sent, and to whom",
    },
  ]),
)

export const generate = Command.make("generate").pipe(
  Command.withDescription("Make pictures with a generator: one (image), or a plan of many (images)"),
  Command.withSubcommands([generateImage, generateImages]),
)
