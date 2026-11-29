/// <reference types="@effect/ui/html/MarkdownContent" />
import animation, { frontmatter as animationMeta } from "./content/animation.md"
import audio, { frontmatter as audioMeta } from "./content/audio-and-captions.md"
import compositions, { frontmatter as compositionsMeta } from "./content/compositions.md"
import drawing, { frontmatter as drawingMeta } from "./content/drawing.md"
import gettingStarted, { frontmatter as gettingStartedMeta } from "./content/getting-started.md"
import pixels, { frontmatter as pixelsMeta } from "./content/pixels-and-3d.md"
import rendering, { frontmatter as renderingMeta } from "./content/rendering.md"
import text, { frontmatter as textMeta } from "./content/text-and-layout.md"

// Explicit imports keep the guides in the client bundle the pages hydrate against.
const entries = [
  { slug: "getting-started", document: gettingStarted, meta: gettingStartedMeta },
  { slug: "compositions", document: compositions, meta: compositionsMeta },
  { slug: "drawing", document: drawing, meta: drawingMeta },
  { slug: "pixels-and-3d", document: pixels, meta: pixelsMeta },
  { slug: "text-and-layout", document: text, meta: textMeta },
  { slug: "animation", document: animation, meta: animationMeta },
  { slug: "audio-and-captions", document: audio, meta: audioMeta },
  { slug: "rendering", document: rendering, meta: renderingMeta },
]

export const guides = entries
  .map(({ slug, document, meta }) => ({
    slug,
    document,
    title: String(meta?.title ?? slug),
    summary: String(meta?.summary ?? ""),
    order: Number(meta?.order ?? 99),
  }))
  .sort((a, b) => a.order - b.order)

export type Guide = (typeof guides)[number]

export const findGuide = (slug: string) => guides.find((guide) => guide.slug === slug)
