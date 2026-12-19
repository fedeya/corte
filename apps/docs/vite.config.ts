import { plugin as serverRender } from "effect/ui/html/HtmlServerVite"
import { Config, Effect } from "effect"
import { defineConfig } from "vite"
import { patchCssModules } from "vite-css-modules"
import { analytics } from "./analytics.ts"
import { content } from "./content.ts"
import { crawlers } from "./crawlers.ts"
import { inlineStyles } from "./inline-styles.ts"

// Where the site is served, for canonical URLs, the sitemap and link cards: `SITE_URL` to build it
// for another origin.
const origin = Effect.runSync(
  Config.String("SITE_URL").pipe(
    Config.withDefault("https://corte.film"),
    Config.map((url) => url.replace(/\/+$/, "")),
  ),
)

// Vercel's deployment kind: Rybbit counts visits on `production` only, not on previews.
const production = Effect.runSync(
  Config.String("VERCEL_ENV").pipe(
    Config.map((env) => env === "production"),
    Config.withDefault(false),
  ),
)

export default defineConfig(({ command }) => ({
  define: { "import.meta.env.SITE_URL": JSON.stringify(origin) },
  // One stylesheet for the whole site, the CSS Modules of every page in it, written into each page
  // by `inlineStyles`: a page prerendered from a lazy chunk is styled before its chunk loads.
  build: { cssCodeSplit: false },
  // A class is named for where it's from while the site is worked on, and by its hash alone in the
  // build: a module's page draws thousands of code tokens, each with its class.
  css: { modules: { generateScopedName: command === "build" ? "_[hash:base64:5]" : "[name]_[local]_[hash:base64:4]" } },
  plugins: [
    // Each `*.module.css` gets a `.d.ts` beside it with its class names, so a view's
    // `styles.heroStage` is checked; `bun run styles` writes them without a build.
    patchCssModules({ exportMode: "default", generateSourceTypes: true }),
    serverRender({ entry: "/src/entry.server.ts" }),
    content({
      content: "src/content",
      reference: "src/generated/api.json",
      features: "features",
      fontFamilies: "../../packages/assets/google-fonts.jsonl",
      repository: "../..",
    }),
    crawlers({
      origin,
      content: "src/content",
      reference: "src/generated/api.json",
      features: "features",
      repository: "../..",
    }),
    inlineStyles(),
    analytics({ enabled: production }),
  ],
}))
