import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { readGuides } from "../crawlers.ts"
import { run } from "../scripts/command.ts"
import { guideCard, homeCard, moduleCard } from "../src/cards.ts"
import { plainText, ReferenceJson } from "../src/reference.ts"

// Renders every page's card with og/card.ts: the home's, one per guide and one per module of the API,
// as JPEGs in public/ at the paths src/cards.ts gives. Run it after adding or retitling a guide or a
// module: `bun run --cwd apps/docs og`. The build fails while a page points at a card that isn't
// there.

/** A summary short enough for the card: its first sentences up to `limit`, else the first cut at a word. */
const brief = (text: string, limit = 170) => {
  // A sentence ends at a stop and a space: `Film.now` doesn't end one.
  const sentences = text.split(/(?<=[.!?])\s+/)
  let kept = ""
  for (const sentence of sentences) {
    const next = kept === "" ? sentence : `${kept} ${sentence}`
    if (next.length > limit) break
    kept = next
  }
  if (kept !== "") return kept
  const cut = text.slice(0, limit)
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`
}

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const docs = yield* path.fromFileUrl(new URL("..", import.meta.url))
  const cli = path.resolve(docs, "../../packages/cli/src/cli.ts")
  const composition = path.resolve(docs, "og/card.ts")

  const guides = yield* readGuides(path.join(docs, "src/content"))
  const modules = yield* Schema.decodeEffect(ReferenceJson)(
    yield* fs.readFileString(path.join(docs, "src/generated/api.json")),
  )
  const cards = [
    {
      path: homeCard,
      props: {
        eyebrow: "FOR CODING AGENTS",
        title: "Give your agent a film studio.",
        summary: "Picture, 3D, voices, music and captions in TypeScript, checked frame by frame.",
      },
    },
    ...guides.map((guide) => ({
      path: guideCard(guide.slug),
      props: { eyebrow: "GUIDE", title: guide.title, summary: brief(guide.summary) },
    })),
    ...modules.map((module) => ({
      path: moduleCard(module.slug),
      // Some summaries carry code spans as plain backticks: on a card they're noise.
      props: {
        eyebrow: "API REFERENCE",
        title: module.name,
        summary: brief(plainText(module.summary).replaceAll("`", "")),
      },
    })),
  ]

  const scratch = yield* fs.makeTempDirectoryScoped({ prefix: "corte-og-" })
  // A few at a time: each render is its own corte process.
  yield* Effect.forEach(
    cards,
    (card, index) =>
      Effect.gen(function* () {
        const input = path.join(scratch, `${index}.json`)
        const png = path.join(scratch, `${index}.png`)
        const jpg = path.join(docs, "public", card.path)
        yield* fs.writeFileString(input, JSON.stringify(card.props))
        yield* run("bun", [cli, "frame", composition, "--input", input, "--at", "0", "--output", png])
        yield* fs.makeDirectory(path.dirname(jpg), { recursive: true })
        yield* run("ffmpeg", ["-loglevel", "error", "-y", "-i", png, "-q:v", "3", jpg])
        yield* Console.log(card.path)
      }),
    { concurrency: 4, discard: true },
  )
})

BunRuntime.runMain(program.pipe(Effect.scoped, Effect.provide(BunServices.layer)))
