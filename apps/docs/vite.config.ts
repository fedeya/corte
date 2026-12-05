import { plugin as serverRender } from "effect/ui/html/HtmlServerVite"
import { markdown } from "effect/ui/html/MarkdownVite"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"
import { crawlers } from "./crawlers.ts"
import { GuideFrontmatter, GuideIslands } from "./src/markdown.ts"

// Where the site is served, for canonical URLs, the sitemap and link cards: `SITE_URL` to build it
// for another origin.
const origin = (process.env["SITE_URL"] ?? "https://corte.fedeya.sh").replace(/\/+$/, "")

export default defineConfig({
  define: { "import.meta.env.SITE_URL": JSON.stringify(origin) },
  plugins: [
    serverRender({ entry: "/src/entry.server.ts" }),
    markdown({ islands: GuideIslands, frontmatter: GuideFrontmatter }),
    crawlers({
      origin,
      content: fileURLToPath(new URL("src/content", import.meta.url)),
      reference: fileURLToPath(new URL("src/generated/api.json", import.meta.url)),
    }),
  ],
})
