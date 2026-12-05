import { execFile } from "node:child_process"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { promisify } from "node:util"
import { Schema } from "effect"
import { readGuides } from "../crawlers.ts"
import { guideCard, homeCard, moduleCard } from "../src/cards.ts"
import { plainText, Reference } from "../src/reference.ts"

// Renders every page's card with og/card.ts: the home's, one per guide and one per module of the API,
// as JPEGs in public/ at the paths src/cards.ts gives. Run it after adding or retitling a guide or a
// module: `bun run --cwd apps/docs og`. The build fails while a page points at a card that isn't
// there.

const run = promisify(execFile)
const docs = path.resolve(import.meta.dirname, "..")
const cli = path.resolve(docs, "../../packages/cli/src/cli.ts")
const composition = path.resolve(docs, "og/card.ts")

/** A summary short enough for the wall: its first sentences up to `limit`, else the first cut at a word. */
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

const guides = await readGuides(path.join(docs, "src/content"))
const modules = Schema.decodeUnknownSync(Reference)(
  JSON.parse(await fs.readFile(path.join(docs, "src/generated/api.json"), "utf8")),
)

const cards = [
  {
    path: homeCard,
    props: {
      eyebrow: "CORTE",
      title: "Give your agent a film studio.",
      summary: "Picture, 3D, voices, music and captions in TypeScript, checked frame by frame.",
    },
  },
  ...guides.map((guide) => ({
    path: guideCard(guide.slug),
    props: { eyebrow: "CORTE · GUIDE", title: guide.title, summary: brief(guide.summary) },
  })),
  ...modules.map((module) => ({
    path: moduleCard(module.slug),
    props: {
      eyebrow: "CORTE · API",
      title: module.name,
      summary: brief(plainText(module.summary).replaceAll("`", "")),
    },
  })),
]

const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "corte-og-"))
try {
  // A few at a time: each render is its own corte process.
  for (let start = 0; start < cards.length; start += 4) {
    await Promise.all(
      cards.slice(start, start + 4).map(async (card, index) => {
        const input = path.join(scratch, `${start + index}.json`)
        const png = path.join(scratch, `${start + index}.png`)
        const jpg = path.join(docs, "public", card.path)
        await fs.writeFile(input, JSON.stringify(card.props))
        await run("bun", [cli, "frame", composition, "--input", input, "--at", "0", "--output", png])
        await fs.mkdir(path.dirname(jpg), { recursive: true })
        await run("ffmpeg", ["-loglevel", "error", "-y", "-i", png, "-q:v", "3", jpg])
        process.stdout.write(`${card.path}\n`)
      }),
    )
  }
} finally {
  await fs.rm(scratch, { recursive: true, force: true })
}
