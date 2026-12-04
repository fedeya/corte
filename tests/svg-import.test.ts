import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Resvg } from "@resvg/resvg-js"
import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Effect, FileSystem, Path } from "effect"
import { Assets, Rasterizer, Scene, Skia } from "corte"
import { inter } from "../examples/hello-video/settings.ts"
import { resvg } from "./support.ts"

// An SVG file is an image like any other: declared with Assets.image and drawn with h.image, inline,
// as vectors at any size, on resvg and Skia, as resvg draws the file itself.

const skiaBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

const logoFile = new URL("./fixtures/logo.svg", import.meta.url)
const Logo = Assets.image("Logo", logoFile)
const declared = { fonts: { Inter: inter }, images: [Logo] }

/** resvg's own picture of the file, `width` wide, over black: what a frame drawing it must look like. */
const reference = (width: number) =>
  new Resvg(readFileSync(logoFile), {
    fitTo: { mode: "width", value: width },
    background: "#000000",
    font: { loadSystemFonts: false, fontFiles: [fileURLToPath(inter)], defaultFontFamily: "Inter" },
  }).render().pixels

/** The logo `width` wide in a frame its size, over black. */
const logoFrame = (width: number) =>
  Scene.frame(
    { width, height: width / 2 },
    Scene.group([
      Scene.rect({ x: 0, y: 0, width, height: width / 2, fill: "#000000" }),
      Scene.image({ asset: Scene.AssetId.make("Logo"), x: 0, y: 0, width, height: width / 2 }),
    ]),
  )

const meanDifference = (a: Uint8Array, b: Uint8Array) => {
  let total = 0
  let count = 0
  for (let i = 0; i < a.length; i += 4) {
    for (const channel of [0, 1, 2]) total += Math.abs((a[i + channel] ?? 0) - (b[i + channel] ?? 0))
    count += 3
  }
  return a.length === b.length ? total / count : Number.POSITIVE_INFINITY
}

describe("SVG images", () => {
  it.effect("draws a logo as resvg draws the file, small and zoomed, as vectors", () =>
    Effect.gen(function* () {
      const { canvas, loaded, look } = yield* resvg(declared)
      const image = loaded.images.get(Scene.AssetId.make("Logo"))
      expect([image?.type, image?.width, image?.height]).toEqual(["image/svg+xml", 240, 120])
      for (const width of [120, 960]) {
        const drawn = yield* canvas.rgba(logoFrame(width))
        expect(meanDifference(drawn, reference(width))).toBeLessThan(1)
      }
      // Drawn inline, its ids its own: no picture of it, and nothing it says runs.
      const { svg } = yield* look(logoFrame(120))
      expect(svg).toContain('viewBox="-40 -20 480 240"')
      expect(svg).toContain('id="Logo-sweep"')
      expect(svg).not.toContain("data:image/svg+xml")
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect.skipIf(!skiaBuild)("draws it on Skia as on resvg, with a picture it embeds", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      // A green square embedded as a PNG: Skia doesn't draw a picture given as data, so it's lifted out.
      const png = new Resvg(
        `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#00FF00"/></svg>`,
      )
        .render()
        .asPng()
      const badge = path.join(directory, "badge.svg")
      yield* fs.writeFileString(
        badge,
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="10" height="10" fill="#0000FF"/>` +
          `<image x="10" width="10" height="10" href="data:image/png;base64,${Buffer.from(png).toString("base64")}"/></svg>`,
      )
      const Badge = Assets.image("Badge", badge)
      const { canvas: resvgCanvas, loaded } = yield* resvg({ ...declared, images: [Logo, Badge] })
      const skia = yield* (yield* Rasterizer.Rasterizer.pipe(Effect.provide(Skia.layer))).prepare(loaded)
      for (const width of [120, 960]) {
        const frame = logoFrame(width)
        expect(meanDifference(yield* skia.rgba(frame), yield* resvgCanvas.rgba(frame))).toBeLessThan(3)
      }
      const badgeFrame = Scene.frame(
        { width: 40, height: 20 },
        Scene.group([Scene.image({ asset: Scene.AssetId.make("Badge"), x: 0, y: 0, width: 40, height: 20 })]),
      )
      for (const drawn of [yield* skia.rgba(badgeFrame), yield* resvgCanvas.rgba(badgeFrame)]) {
        const at = (x: number, y: number) => [...drawn.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 3)]
        expect([at(10, 10), at(30, 10)]).toEqual([
          [0, 0, 255],
          [0, 255, 0],
        ])
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("refuses an SVG it can't draw, saying what to change", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const refused = Effect.fnUntraced(function* (name: string, text: string) {
        const file = path.join(directory, `${name}.svg`)
        yield* fs.writeFileString(file, text)
        const error = yield* Effect.flip(
          Assets.load({ fonts: { Inter: inter }, images: [Assets.image(name, file)] }, { fps: 30, width: 320 }),
        )
        return error.message.replace(file, "<file>")
      })
      expect(
        yield* refused(
          "Linked",
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image width="10" height="10" href="https://example.com/a.png"/></svg>`,
        ),
      ).toBe(
        `The SVG "Linked" can't be drawn: it links to "https://example.com/a.png", which a film doesn't fetch: embed the picture in the SVG as data, or leave it out: <file>`,
      )
      expect(yield* refused("Broken", `<svg xmlns="http://www.w3.org/2000/svg"><g></svg>`)).toContain(
        `The SVG "Broken" can't be drawn: resvg can't read it`,
      )
      expect(yield* refused("Text", "not a picture")).toBe(`Image "Text" must be a PNG, JPEG, WebP, GIF or SVG: <file>`)
      const missing = yield* Effect.flip(
        Assets.load(
          { fonts: { Inter: inter }, images: [Assets.image("Gone", path.join(directory, "gone.svg"))] },
          { fps: 30, width: 320 },
        ),
      )
      expect(missing.message).toContain(`Cannot read the image "Gone"`)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )
})
