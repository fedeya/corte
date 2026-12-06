import { renderAsync } from "@resvg/resvg-js"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Base64 from "effect/encoding/Base64"
import type * as Screen from "./screen.ts"

// A PNG small enough to show in a terminal. resvg, which corte already draws with, decodes it and
// scales it down in one pass: the picture as an SVG image the size of what's shown.

// A PNG's signature, then its IHDR chunk: width and height, big-endian, from byte 16.
const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** A PNG's size in pixels, read from its header, or nothing if it isn't one. */
export const sizeOf = (png: Uint8Array): Option.Option<{ readonly width: number; readonly height: number }> => {
  if (png.length < 24 || signature.some((byte, index) => png[index] !== byte)) return Option.none()
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 ? Option.some({ width, height }) : Option.none()
}

// A PNG drawn again `width` pixels wide by resvg, its shape kept, on a dark ground where it's
// transparent: nothing if it can't be read.
const redrawn = (png: Uint8Array, width: number) => {
  const size = sizeOf(png)
  if (Option.isNone(size)) return Effect.succeedNone
  const across = Math.max(1, Math.round(width))
  const down = Math.max(1, Math.round((across * size.value.height) / size.value.width))
  const markup =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${across}" height="${down}" viewBox="0 0 ${across} ${down}">` +
    `<image width="${across}" height="${down}" preserveAspectRatio="none" href="data:image/png;base64,${Base64.encode(png)}"/></svg>`
  return Effect.tryPromise({
    try: (signal) => renderAsync(markup, { background: "#1c1f24" }, signal),
    catch: () => "unreadable" as const,
  }).pipe(Effect.option)
}

/**
 * A PNG as a picture `width` pixels wide, for half blocks to draw; nothing if it can't be read,
 * since a picture in the terminal is something to see, not the answer.
 */
export const fromPng = (png: Uint8Array, width: number): Effect.Effect<Option.Option<Screen.Picture>> =>
  redrawn(png, width).pipe(
    Effect.map(
      Option.map((image): Screen.Picture => ({
        width: image.width,
        height: image.height,
        rgba: new Uint8Array(image.pixels),
        transparent: false,
      })),
    ),
  )

/**
 * A PNG at most `width` pixels wide, for a terminal that draws pictures itself: as it is when it's
 * that narrow already, else drawn again smaller, so the terminal isn't sent more than it shows.
 */
export const atMost = (png: Uint8Array, width: number): Effect.Effect<Option.Option<Uint8Array>> => {
  const size = sizeOf(png)
  if (Option.isNone(size)) return Effect.succeedNone
  if (size.value.width <= width) return Effect.succeedSome(png)
  return redrawn(png, width).pipe(Effect.map(Option.map((image) => new Uint8Array(image.asPng()))))
}
