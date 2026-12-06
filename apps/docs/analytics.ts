import type { Plugin } from "vite"

/**
 * The Rybbit site the docs count visits on, at rybbit.fedeminaya.com, as wisp's site and the
 * portfolio do.
 */
const site = "f9087bb7f68d"

/**
 * Rybbit's tracker in every page's `<head>`, from the site's own origin: `vercel.json` sends
 * `/_fm/*` on to Rybbit, its tracking endpoints only, so a blocker that drops third-party
 * trackers doesn't drop it and the dashboard stays unexposed. The script finds where to report
 * from its own `src`, and counts each page the router draws through `history.pushState`.
 *
 * Only a production deployment loads it (`VERCEL_ENV` is `production`): previews, local builds
 * and the dev server count nothing.
 */
export const analytics = ({ enabled }: { readonly enabled: boolean }): Plugin => ({
  name: "corte-docs:analytics",
  apply: "build",
  transformIndexHtml: () =>
    enabled
      ? [{ tag: "script", attrs: { src: "/_fm/script.js", "data-site-id": site, defer: true }, injectTo: "head" }]
      : [],
})
