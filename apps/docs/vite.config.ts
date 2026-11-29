import { plugin as serverRender } from "@effect/ui/html/HtmlServerVite"
import { markdown } from "@effect/ui/html/MarkdownVite"
import { defineConfig } from "vite"
import { GuideFrontmatter, GuideIslands } from "./src/markdown.ts"

export default defineConfig({
  plugins: [
    serverRender({ entry: "/src/entry.server.ts" }),
    markdown({ islands: GuideIslands, frontmatter: GuideFrontmatter }),
  ],
})
