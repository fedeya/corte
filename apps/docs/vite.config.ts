import { plugin as serverRender } from "effect/ui/html/HtmlServerVite"
import { markdown } from "effect/ui/html/MarkdownVite"
import { Config, Effect } from "effect"
import { defineConfig } from "vite"
import { crawlers } from "./crawlers.ts"
import { GuideFrontmatter, GuideIslands } from "./src/markdown.ts"

// Where the site is served, for canonical URLs, the sitemap and link cards: `SITE_URL` to build it
// for another origin.
const origin = Effect.runSync(
  Config.String("SITE_URL").pipe(
    Config.withDefault("https://corte.fedeya.sh"),
    Config.map((url) => url.replace(/\/+$/, "")),
  ),
)

export default defineConfig({
  define: { "import.meta.env.SITE_URL": JSON.stringify(origin) },
  plugins: [
    serverRender({ entry: "/src/entry.server.ts" }),
    markdown({ islands: GuideIslands, frontmatter: GuideFrontmatter }),
    crawlers({ origin, content: "src/content", reference: "src/generated/api.json" }),
  ],
})
