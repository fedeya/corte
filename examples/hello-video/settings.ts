import { Assets } from "corte-video"

export const title = "Built with Effect"

export const inter = new URL("./assets/Inter-SemiBold.otf", import.meta.url)

/** The examples' assets: one font, so it is the default. */
export const assets = { fonts: [Assets.font("Inter", inter)] }

/**
 * The title at a frame: the last edit made by then, edits at one frame in the order they were made,
 * or the title it started with.
 */
export const titleAt = (
  title: string,
  edits: ReadonlyArray<{ readonly frame: number; readonly title: string }>,
): ((frame: number) => string) => {
  // A stable sort keeps the order edits at one frame were made in.
  const ordered = [...edits].sort((a, b) => a.frame - b.frame)
  return (frame) => ordered.filter((edit) => edit.frame <= frame).at(-1)?.title ?? title
}
