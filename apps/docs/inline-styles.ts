import type { Plugin } from "vite"

/**
 * The stylesheet written into the page, as a `<style>`, in place of the `<link>` that would fetch
 * it: the first paint waits on no request but the page's own. It is the client build's
 * `index.html` that changes, and every prerendered page is filled from it. The site has one
 * stylesheet, a few kilobytes compressed, and a reader who goes on to another page doesn't load
 * it again: the router draws that page without fetching its HTML.
 */
export const inlineStyles = (): Plugin => ({
  name: "corte-docs:inline-styles",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html, { bundle }) =>
      bundle === undefined
        ? html
        : html.replaceAll(/<link rel="stylesheet" crossorigin href="\/(assets\/[^"]+\.css)">/g, (tag, file: string) => {
            const asset = bundle[file]
            return asset?.type === "asset" && typeof asset.source === "string" ? `<style>${asset.source}</style>` : tag
          }),
  },
})
