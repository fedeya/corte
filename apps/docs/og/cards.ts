import { BunRuntime, BunServices } from "@effect/platform-bun"
import cortePackage from "corte-og/package.json" with { type: "json" }
import { Console, Effect, FileSystem, Path } from "effect"
import { readGuides } from "../crawlers.ts"
import { run } from "../scripts/command.ts"
import { page as agents } from "../src/agents.ts"
import { agentsCard, featuresCard, guideCard, homeCard, moduleCard } from "../src/cards.ts"
import { page as features } from "../src/features.ts"
import { plainText } from "../src/reference.ts"
import { readReference } from "../src/reference-files.ts"
import { sources } from "../sources.ts"

// Renders every page's card with og/card.ts: the home's, the Features and For agents pages', one per
// guide and one per module of the API, as JPEGs in public/og at the paths src/cards.ts gives. The
// build runs it before Vite copies public/, so the cards always match the pages and none is kept in
// git; `bun run --cwd apps/docs og` makes them for `vite dev`. The build fails while a page points at
// a card that isn't there.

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
  // The film imports the same npm release, which ships with prebuilt Skia.
  const cli = yield* path.fromFileUrl(new URL(cortePackage.bin.corte, import.meta.resolve("corte-og/package.json")))
  const film = path.resolve(docs, "og/card.ts")

  // The released version's pages have cards; a next page, kept out of search, shows the home's.
  const released = (yield* sources(docs)).released
  const guides = yield* readGuides(released.guides)
  const { modules } = yield* readReference(released.reference)
  const cards = [
    {
      path: homeCard,
      props: {
        eyebrow: "FOR CODING AGENTS",
        title: "Give your agent a film studio.",
        summary: "Picture, 3D, voices, music and captions in TypeScript, checked frame by frame.",
      },
    },
    { path: featuresCard, props: { eyebrow: "FEATURES", title: features.headline, summary: brief(features.summary) } },
    { path: agentsCard, props: { eyebrow: "FOR AGENTS", title: agents.headline, summary: agents.card } },
    ...guides.map((guide) => ({
      path: guideCard(guide.slug),
      props: {
        // A guide in a section is named by its section: `3D`.
        eyebrow:
          guide.kind === "section"
            ? "GUIDES"
            : (guides.find((section) => section.slug === guide.section)?.title.toUpperCase() ?? "GUIDE"),
        title: guide.title,
        summary: brief(guide.summary),
      },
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
        const jpg = path.join(docs, "public", card.path)
        yield* fs.writeFileString(input, JSON.stringify(card.props))
        yield* fs.makeDirectory(path.dirname(jpg), { recursive: true })
        yield* run("bun", [cli, "frame", film, "--input", input, "--at", "0", "--output", jpg])
        yield* Console.log(card.path)
      }),
    { concurrency: 4, discard: true },
  )
})

BunRuntime.runMain(program.pipe(Effect.scoped, Effect.provide(BunServices.layer)))
