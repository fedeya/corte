import { describe, expect, it } from "@effect/vitest"
import { gzipSync } from "node:zlib"
import { Effect, FileSystem, Path } from "effect"
import { Assets, Scene } from "corte-video"
import { inter } from "../../../examples/hello-video/settings.ts"
import { mono, services, skia, skiaOver, solidPng, withCache } from "../../../tests/support.ts"

// An SVG file is an image like any other: declared with Assets.image and drawn with h.image
// as reusable vector artwork at any size.

const logoFile = new URL("../../../tests/fixtures/logo.svg", import.meta.url)
const Logo = Assets.image("Logo", logoFile)
const declared = { fonts: [Assets.font("Inter", inter)], images: [Logo] }

/** The logo `width` wide in a frame its size, over black. */
const logoFrame = (width: number) =>
  Scene.Frame({
    width,
    height: width / 2,
    root: Scene.Group({
      children: [
        Scene.Rect({ at: { x: 0, y: 0 }, width, height: width / 2, fill: "#000000" }),
        Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("Logo"), width, height: width / 2 }),
      ],
    }),
  })

const pixel = (rgba: Uint8Array, width: number, x: number, y: number) => [
  ...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4),
]

describe("SVG images", () => {
  it.effect("draws a logo small and zoomed, as crisp vectors", () =>
    Effect.gen(function* () {
      const { canvas, loaded } = yield* skia(declared)
      const image = loaded.images.get(Scene.AssetId.make("Logo"))
      expect([image?.type, image?.width, image?.height]).toEqual(["image/svg+xml", 240, 120])
      if (!Assets.isVectorImage(image)) throw new Error("Expected VectorImage")
      expect(image.missingFonts).toEqual([])
      // Shallow copying a loaded VectorImage preserves its prepared vector handle.
      const aliased = yield* skiaOver({
        ...loaded,
        images: new Map([[Scene.AssetId.make("Alias"), { ...image, id: Scene.AssetId.make("Alias") }]]),
      })
      const aliasFrame = Scene.Frame({
        width: 120,
        height: 60,
        root: Scene.Group({
          children: [
            Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 60, fill: "#000000" }),
            Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("Alias"), width: 120, height: 60 }),
          ],
        }),
      })
      expect(yield* aliased.canvas.rgba(aliasFrame)).toEqual(yield* canvas.rgba(logoFrame(120)))
      for (const width of [120, 960]) {
        const drawn = yield* canvas.rgba(logoFrame(width))
        // ViewBox (-40, -20, 480, 240) mapped to (width, width / 2):
        const at = (vx: number, vy: number) =>
          pixel(drawn, width, Math.round(((vx + 40) * width) / 480), Math.round(((vy + 20) * width) / 480))
        // Background corner stays black.
        expect(at(-30, -10)).toEqual([0, 0, 0, 255])
        // Top petal has the warm orange-to-purple gradient.
        const [pr = 0, , pb = 0] = at(90, 55)
        expect(pr).toBeGreaterThan(150)
        expect(pb).toBeGreaterThan(40)
        // Translucent pill bar under "corte" (#F4F1EA at 0.35 over black ≈ 85).
        const [br = 0, bg = 0, bb = 0] = at(300, 160)
        expect(br).toBeGreaterThan(70)
        expect(bg).toBeGreaterThan(70)
        expect(bb).toBeGreaterThan(70)
        // Word "corte" puts bright pixels in its text band (x 200..360, y 75..125).
        let bright = 0
        const x0 = Math.round(((200 + 40) * width) / 480)
        const x1 = Math.round(((360 + 40) * width) / 480)
        const y0 = Math.round(((75 + 20) * width) / 480)
        const y1 = Math.round(((125 + 20) * width) / 480)
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            if ((drawn[(y * width + x) * 4] ?? 0) > 200) bright++
          }
        }
        expect(bright).toBeGreaterThan(0)
      }
      // At 960px wide, the pill's horizontal edge at vy = 150 (y = 340) transitions cleanly in one pixel row.
      const zoomed = yield* canvas.rgba(logoFrame(960))
      expect(pixel(zoomed, 960, 600, 339)[0]).toBe(0)
      expect(pixel(zoomed, 960, 600, 340)[0]).toBeGreaterThan(70)
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws a picture an SVG embeds, and keeps the paint of two SVGs whose ids would meet", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const png = solidPng(4, 4, [0, 255, 0, 255])
      const badge = path.join(directory, "badge.svg")
      yield* fs.writeFileString(
        badge,
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="10" height="10" fill="#0000FF"/>` +
          `<image x="10" width="10" height="10" href="data:image/png;base64,${Buffer.from(png).toString("base64")}"/></svg>`,
      )
      const Badge = Assets.image("Badge", badge)
      // Two SVGs whose ids, prefixed with their names, would meet: each keeps its own paint.
      const red = path.join(directory, "red.svg")
      const blue = path.join(directory, "blue.svg")
      const filled = (id: string, color: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="${id}">` +
        `<stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>` +
        `<rect width="10" height="10" fill="url(#${id})"/></svg>`
      yield* fs.writeFileString(red, filled("b-x", "#FF0000"))
      yield* fs.writeFileString(blue, filled("x", "#0000FF"))
      const { canvas, loaded } = yield* skia({
        ...declared,
        images: [Logo, Badge, Assets.image("a", red), Assets.image("a-b", blue)],
      })
      // The picture it embeds isn't an image of the film's: its names are the film's own.
      expect([...loaded.images.keys()]).toEqual(["Logo", "Badge", "a", "a-b"])
      const badgeFrame = Scene.Frame({
        width: 40,
        height: 20,
        root: Scene.Group({
          children: [Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("Badge"), width: 40, height: 20 })],
        }),
      })
      const at = (drawn: Uint8Array, x: number, y: number) => [
        ...drawn.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 3),
      ]
      const badgeDrawn = yield* canvas.rgba(badgeFrame)
      expect([at(badgeDrawn, 10, 10), at(badgeDrawn, 30, 10)]).toEqual([
        [0, 0, 255],
        [0, 255, 0],
      ])
      const pair = Scene.Frame({
        width: 40,
        height: 20,
        root: Scene.Group({
          children: [
            Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("a"), width: 20, height: 20 }),
            Scene.Image({ at: { x: 20, y: 0 }, asset: Scene.AssetId.make("a-b"), width: 20, height: 20 }),
          ],
        }),
      })
      const pairDrawn = yield* canvas.rgba(pair)
      expect([at(pairDrawn, 10, 10), at(pairDrawn, 30, 10)]).toEqual([
        [255, 0, 0],
        [0, 0, 255],
      ])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("blends an SVG's shapes within the group that isolates them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const multiply = `<rect width="10" height="10" fill="#FF0000" style="mix-blend-mode:multiply"/>`
      // Red multiplied over the transparency it's isolated on stays red; over blue it would be black.
      // The SVG's own viewport isolates the first; a filter that does nothing isolates the second
      // from the blue the SVG draws under it.
      const files = {
        Viewport: `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${multiply}</svg>`,
        Filtered:
          `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">` +
          `<filter id="f" filterUnits="userSpaceOnUse" x="0" y="0" width="10" height="10"><feOffset/></filter>` +
          `<rect width="10" height="10" fill="#0000FF"/><g filter="url(#f)">${multiply}</g></svg>`,
      }
      const images = []
      for (const [name, svg] of Object.entries(files)) {
        const file = path.join(directory, `${name}.svg`)
        yield* fs.writeFileString(file, svg)
        images.push(Assets.image(name, file))
      }
      const { canvas } = yield* skia({ fonts: [Assets.font("Inter", inter)], images })
      for (const name of Object.keys(files)) {
        const frame = Scene.Frame({
          width: 20,
          height: 20,
          root: Scene.Group({
            children: [
              Scene.Rect({ width: 20, height: 20, fill: "#0000FF" }),
              Scene.Image({ asset: Scene.AssetId.make(name), width: 20, height: 20 }),
            ],
          }),
        })
        const drawn = yield* canvas.rgba(frame)
        expect([...drawn.subarray((10 * 20 + 10) * 4, (10 * 20 + 10) * 4 + 3)], name).toEqual([255, 0, 0])
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("clips overlapping shapes and casts a shadow in an SVG", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const circled = (squares: number) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><clipPath id="c"><circle cx="5" cy="5" r="4.3"/></clipPath>` +
        `<g clip-path="url(#c)">${`<rect width="10" height="10" fill="#FFFFFF"/>`.repeat(squares)}</g></svg>`
      const files = {
        One: circled(1),
        Two: circled(2),
        // A grey shadow in the filter's default linearRGB: still the grey it names.
        Shadowed:
          `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><filter id="s" x="-1" y="-1" width="3" height="3">` +
          `<feDropShadow dx="2" dy="2" stdDeviation="0" flood-color="#808080"/></filter>` +
          `<rect x="2" y="2" width="4" height="4" fill="#FF0000" filter="url(#s)"/></svg>`,
      }
      const images = []
      for (const [name, svg] of Object.entries(files)) {
        const file = path.join(directory, `${name}.svg`)
        yield* fs.writeFileString(file, svg)
        images.push(Assets.image(name, file))
      }
      const { canvas } = yield* skia({ fonts: [Assets.font("Inter", inter)], images })
      const frame = (name: string) =>
        Scene.Frame({
          width: 40,
          height: 40,
          root: Scene.Group({
            children: [
              Scene.Rect({ width: 40, height: 40, fill: "#000000" }),
              Scene.Image({ asset: Scene.AssetId.make(name), width: 40, height: 40 }),
            ],
          }),
        })
      // Clipped as one, as SVG clips a group: two squares under the circle's soft edge are no
      // whiter there than one.
      expect([...(yield* canvas.rgba(frame("Two")))]).toEqual([...(yield* canvas.rgba(frame("One")))])
      const drawn = yield* canvas.rgba(frame("Shadowed"))
      const at = (pixels: Uint8Array, x: number, y: number) => [
        ...pixels.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 3),
      ]
      // The square, four times its size: 8 to 24 across and down, red over its shadow.
      expect(at(drawn, 12, 12)).toEqual([255, 0, 0])
      // Where only the shadow shows, 8 pixels down and right: the grey it names.
      expect(at(drawn, 30, 30)).toEqual([128, 128, 128])
      // And beyond it, nothing.
      expect(at(drawn, 36, 36)).toEqual([0, 0, 0])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("convolves an SVG with a bias and an off-centre target", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const convolved = (attributes: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><filter id="k" x="0" y="0" width="1" height="1">` +
        `<feConvolveMatrix ${attributes}/></filter>` +
        `<g filter="url(#k)"><rect width="10" height="10" fill="#000000"/><rect x="4" width="1" height="10" fill="#FFFFFF"/></g></svg>`
      const files = {
        // A bias of half a channel: black becomes half grey in linearRGB, 188 in sRGB; white stays white.
        Biased: [
          convolved(`order="3" kernelMatrix="0 0 0 0 1 0 0 0 0" bias="0.5" preserveAlpha="true"`),
          [188, 188, 188, 188, 255, 188, 188, 188, 188, 188],
        ],
        // The kernel's first entry weighs the pixel two to the right of its target, as SVG reads it:
        // the white column, at 4, moves to 2.
        Offset: [
          convolved(`order="3" kernelMatrix="1 0 0 0 0 0 0 0 0" targetX="0" targetY="0"`),
          [0, 0, 255, 0, 0, 0, 0, 0, 0, 0],
        ],
      } as const
      const images = []
      for (const [name, [svg]] of Object.entries(files)) {
        const file = path.join(directory, `${name}.svg`)
        yield* fs.writeFileString(file, svg)
        images.push(Assets.image(name, file))
      }
      const { canvas } = yield* skia({ fonts: [Assets.font("Inter", inter)], images })
      for (const [name, [, expected]] of Object.entries(files)) {
        const frame = Scene.Frame({
          width: 10,
          height: 10,
          root: Scene.Group({
            children: [
              Scene.Rect({ width: 10, height: 10, fill: "#000000" }),
              Scene.Image({ asset: Scene.AssetId.make(name), width: 10, height: 10 }),
            ],
          }),
        })
        const row = (pixels: Uint8Array) => Array.from({ length: 10 }, (_, x) => pixels[(5 * 10 + x) * 4] ?? 0)
        expect(row(yield* canvas.rgba(frame)), name).toEqual(expected)
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("places an SVG's feImage in its subregion", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const square = solidPng(10, 10, [0, 255, 0, 255])
      const href = `data:image/png;base64,${Buffer.from(square).toString("base64")}`
      const filtered = (defs: string, feImage: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="40">${defs}` +
        `<filter id="i" filterUnits="userSpaceOnUse" x="0" y="0" width="40" height="40">${feImage}</filter>` +
        `<rect width="40" height="40" fill="#FF0000" filter="url(#i)"/></svg>`
      // Where green shows, by 5-pixel cell: a picture lands in its subregion; an element named by id
      // stays where it stands, cut to the subregion.
      const files = {
        Picture: [
          filtered("", `<feImage href="${href}" x="20" y="20" width="10" height="10"/>`),
          ["4,4", "4,5", "5,4", "5,5"],
        ],
        Sliced: [
          filtered(
            "",
            `<feImage href="${href}" x="20" y="20" width="10" height="5" preserveAspectRatio="xMidYMid slice"/>`,
          ),
          ["4,4", "5,4"],
        ],
        Element: [
          filtered(
            `<defs><rect id="g" x="30" width="10" height="10" fill="#00FF00"/></defs>`,
            `<feImage xlink:href="#g" x="20" y="0" width="20" height="20"/>`,
          ),
          ["6,0", "6,1", "7,0", "7,1"],
        ],
        Outside: [
          filtered(
            `<defs><rect id="g" width="10" height="10" fill="#00FF00"/></defs>`,
            `<feImage xlink:href="#g" x="20" y="20" width="10" height="10"/>`,
          ),
          [],
        ],
      } as const
      const images = []
      for (const [name, [svg]] of Object.entries(files)) {
        const file = path.join(directory, `${name}.svg`)
        yield* fs.writeFileString(file, svg)
        images.push(Assets.image(name, file))
      }
      const { canvas } = yield* skia({ fonts: [Assets.font("Inter", inter)], images })
      for (const [name, [, cells]] of Object.entries(files)) {
        const frame = Scene.Frame({
          width: 40,
          height: 40,
          root: Scene.Group({
            children: [
              Scene.Rect({ width: 40, height: 40, fill: "#000000" }),
              Scene.Image({ asset: Scene.AssetId.make(name), width: 40, height: 40 }),
            ],
          }),
        })
        // The cells whose centre is green, of the 8 by 8, as "x,y".
        const green = (pixels: Uint8Array) =>
          Array.from({ length: 64 }, (_, cell) => [cell % 8, Math.floor(cell / 8)] as const)
            .filter(([x, y]) => (pixels[((y * 5 + 2) * 40 + x * 5 + 2) * 4 + 1] ?? 0) > 128)
            .map(([x, y]) => `${x},${y}`)
            .sort()
        expect(green(yield* canvas.rgba(frame)), name).toEqual(cells)
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("bounds an SVG's group by a filter in whole pixels", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      // A filter that only bounds its group: a region with fractional
      // edges over two white squares, and one turned with its group.
      const bounded = (region: string, group: string, squares: number) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">` +
        `<filter id="b" filterUnits="userSpaceOnUse" ${region} color-interpolation-filters="sRGB"><feOffset/></filter>` +
        `<g ${group} filter="url(#b)">${`<rect x="-40" y="-40" width="120" height="120" fill="#FFFFFF"/>`.repeat(squares)}</g></svg>`
      const files = {
        One: bounded(`x="10.3" y="10.6" width="17.2" height="12.5"`, "", 1),
        Two: bounded(`x="10.3" y="10.6" width="17.2" height="12.5"`, "", 2),
        Turned: bounded(`x="10" y="10" width="20" height="20"`, `transform="rotate(30 20 20)"`, 1),
      }
      const images = []
      for (const [name, svg] of Object.entries(files)) {
        const file = path.join(directory, `${name}.svg`)
        yield* fs.writeFileString(file, svg)
        images.push(Assets.image(name, file))
      }
      const { canvas } = yield* skia({ fonts: [Assets.font("Inter", inter)], images })
      const draw = (name: string) =>
        canvas.rgba(
          Scene.Frame({
            width: 40,
            height: 40,
            root: Scene.Group({
              children: [
                Scene.Rect({ width: 40, height: 40, fill: "#000000" }),
                Scene.Image({ asset: Scene.AssetId.make(name), width: 40, height: 40 }),
              ],
            }),
          }),
        )
      const one = yield* draw("One")
      const two = yield* draw("Two")
      const turned = yield* draw("Turned")
      for (const [name, drawn] of [
        ["One", one],
        ["Two", two],
        ["Turned", turned],
      ] as const) {
        // The edges are hard: every pixel is black or white.
        expect(
          drawn.every((value) => value === 0 || value === 255),
          name,
        ).toBe(true)
      }
      // Two overlapping squares under the same filter region draw identically to one.
      expect([...two]).toEqual([...one])
      // Fractional region x=10.3, y=10.6, width=17.2, height=12.5 snaps to [floor(x), floor(y)]
      // with size [ceil(w), ceil(h)]: [10..28) × [10..23).
      let [left, top, right, bottom] = [40, 40, -1, -1]
      for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 40; x++) {
          if (one[(y * 40 + x) * 4] === 255) {
            left = Math.min(left, x)
            top = Math.min(top, y)
            right = Math.max(right, x + 1)
            bottom = Math.max(bottom, y + 1)
          }
        }
      }
      expect([left, top, right, bottom]).toEqual([10, 10, 28, 23])
      // Rotated 30° around (20, 20), the axis-aligned filter region bounding box expands symmetrically past [10..30).
      expect(turned[(20 * 40 + 20) * 4]).toBe(255)
      expect(turned[(8 * 40 + 20) * 4]).toBe(255)
      expect(turned[(2 * 40 + 2) * 4]).toBe(0)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("reads a gzipped SVG, and fits its viewBox in its size as the file does", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      // 240 by 120, its viewBox square: the file draws it letterboxed, and so does a frame stretching its box.
      const text =
        `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 480 480">` +
        `<rect width="480" height="480" fill="#FF0000"/></svg>`
      const zipped = path.join(directory, "square.svgz")
      yield* fs.writeFile(zipped, gzipSync(text))
      const { canvas, loaded } = yield* skia({
        fonts: [Assets.font("Inter", inter)],
        images: [Assets.image("Square", zipped)],
      })
      const square = loaded.images.get(Scene.AssetId.make("Square"))
      expect([square?.type, square?.width, square?.height]).toEqual(["image/svg+xml", 240, 120])
      const drawn = yield* canvas.rgba(
        Scene.Frame({
          width: 240,
          height: 120,
          root: Scene.Group({
            children: [
              Scene.Image({
                at: { x: 0, y: 0 },
                asset: Scene.AssetId.make("Square"),
                width: 240,
                height: 120,
                fit: "fill",
              }),
            ],
          }),
        }),
      )
      // Red in the centered 120×120 square [60..180), transparent outside it.
      for (let y = 0; y < 120; y++) {
        for (let x = 0; x < 240; x++) {
          const expected = x >= 60 && x < 180 ? [255, 0, 0, 255] : [0, 0, 0, 0]
          expect(pixel(drawn, 240, x, y), `${x},${y}`).toEqual(expected)
        }
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("reads an SVG whose elements carry a namespace's prefix, as Python's ElementTree writes them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const file = path.join(directory, "prefixed.svg")
      yield* fs.writeFileString(
        file,
        `<ns0:svg xmlns:ns0="http://www.w3.org/2000/svg" width="10" height="10">` +
          `<ns0:rect width="10" height="10" fill="#00FF00"/></ns0:svg>`,
      )
      const { canvas, loaded } = yield* skia({
        fonts: [Assets.font("Inter", inter)],
        images: [Assets.image("Prefixed", file)],
      })
      const read = loaded.images.get(Scene.AssetId.make("Prefixed"))
      expect([read?.type, read?.width, read?.height]).toEqual(["image/svg+xml", 10, 10])
      const drawn = yield* canvas.rgba(
        Scene.Frame({
          width: 10,
          height: 10,
          root: Scene.Group({
            children: [
              Scene.Image({ at: { x: 0, y: 0 }, asset: Scene.AssetId.make("Prefixed"), width: 10, height: 10 }),
            ],
          }),
        }),
      )
      expect([...drawn.subarray((5 * 10 + 5) * 4, (5 * 10 + 5) * 4 + 4)]).toEqual([0, 255, 0, 255])
      // Its HTML refused as an unprefixed one's is.
      const html = path.join(directory, "html.svg")
      yield* fs.writeFileString(
        html,
        `<ns0:svg xmlns:ns0="http://www.w3.org/2000/svg" width="10" height="10"><ns0:foreignObject/></ns0:svg>`,
      )
      const error = yield* Effect.flip(
        Assets.load(
          { fonts: [Assets.font("Inter", inter)], images: [Assets.image("Html", html)] },
          { fps: 30, width: 320 },
        ),
      )
      expect(error.reason._tag === "UnsupportedSvgError" ? error.reason.kind : error.reason._tag).toBe("unsupported")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("sets an SVG's text in the film's default font, whatever key names it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const file = path.join(directory, "words.svg")
      yield* fs.writeFileString(
        file,
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><text x="10" y="50" font-size="40">iiiiiiii</text>` +
          `<text x="10" y="100" font-size="40" font-family="sans-serif">iiiiiiii</text></svg>`,
      )
      const Words = Assets.image("Words", file)
      const wordsFrame = Scene.Frame({
        width: 320,
        height: 120,
        root: Scene.Group({ children: [Scene.Image({ asset: Scene.AssetId.make("Words"), width: 320, height: 120 })] }),
      })
      const rendered = Effect.fnUntraced(function* (options: Assets.Options) {
        const { canvas } = yield* skia(options)
        return yield* canvas.rgba(wordsFrame)
      })
      const inInter = yield* rendered({ fonts: [Assets.font("Inter", inter)], images: [Words] })
      // The default's key isn't its file's family, or is another file's: the text is still Inter.
      expect(
        yield* rendered({ fonts: [Assets.font("Body", inter), Assets.font("Heading", mono.path)], images: [Words] }),
      ).toEqual(inInter)
      expect(
        yield* rendered({ fonts: [Assets.font(mono.family, inter), Assets.font("Body", mono.path)], images: [Words] }),
      ).toEqual(inInter)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("sets the text of an SVG another embeds in the font its key names, and names those missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const words = (family: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="60"><text x="10" y="50" font-size="40" font-family="${family}">iiiiiiii</text></svg>`
      const embedding = (inner: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="60"><image width="320" height="60" href="data:image/svg+xml;base64,${Buffer.from(inner).toString("base64")}"/></svg>`
      const files = {
        Alone: words("Heading"),
        Embedded: embedding(words("Heading")),
        Lost: embedding(words("Nowhere")),
      }
      const images = []
      for (const [name, svg] of Object.entries(files)) {
        const file = path.join(directory, `${name}.svg`)
        yield* fs.writeFileString(file, svg)
        images.push(Assets.image(name, file))
      }
      const { canvas, loaded } = yield* skia({
        fonts: [Assets.font("Body", inter), Assets.font("Heading", mono.path)],
        images,
      })
      const draw = (name: string) =>
        canvas.rgba(
          Scene.Frame({
            width: 320,
            height: 60,
            root: Scene.Group({ children: [Scene.Image({ asset: Scene.AssetId.make(name), width: 320, height: 60 })] }),
          }),
        )
      const alonePixels = yield* draw("Alone")
      const embeddedPixels = yield* draw("Embedded")
      // Set in Heading's face, as the same text in a file of its own, not in Body's, the default.
      expect(embeddedPixels).toEqual(alonePixels)
      expect(embeddedPixels.some((value) => value > 0)).toBe(true)
      const lost = loaded.images.get(Scene.AssetId.make("Lost"))
      expect(lost?.type === "image/svg+xml" ? lost.missingFonts : undefined).toEqual(["Nowhere"])
      // Embedded SVGs referenced through a used <pattern> also resolve film font keys and missingFonts.
      const patternWith = (inner: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="60">` +
        `<defs><pattern id="p" width="320" height="60" patternUnits="userSpaceOnUse">` +
        `<image width="320" height="60" href="data:image/svg+xml;base64,${Buffer.from(inner).toString("base64")}"/>` +
        `</pattern></defs><rect width="320" height="60" fill="url(#p)"/></svg>`
      const patternFile = path.join(directory, "Pattern.svg")
      const patternLostFile = path.join(directory, "PatternLost.svg")
      yield* fs.writeFileString(patternFile, patternWith(words("Heading")))
      yield* fs.writeFileString(patternLostFile, patternWith(words("Nowhere")))
      const patterned = yield* skia({
        fonts: [Assets.font("Body", inter), Assets.font("Heading", mono.path)],
        images: [Assets.image("Pattern", patternFile), Assets.image("PatternLost", patternLostFile)],
      })
      const patternPixels = yield* patterned.canvas.rgba(
        Scene.Frame({
          width: 320,
          height: 60,
          root: Scene.Group({
            children: [Scene.Image({ asset: Scene.AssetId.make("Pattern"), width: 320, height: 60 })],
          }),
        }),
      )
      expect(patternPixels).toEqual(alonePixels)
      const patternLost = patterned.loaded.images.get(Scene.AssetId.make("PatternLost"))
      expect(patternLost?.type === "image/svg+xml" ? patternLost.missingFonts : undefined).toEqual(["Nowhere"])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("draws an SVG whose hidden pictures usvg leaves out, and refuses one it can't decode", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const png = solidPng(4, 4, [0, 255, 0, 255])
      const green = `data:image/png;base64,${Buffer.from(png).toString("base64")}`
      const load = Effect.fnUntraced(function* (name: string, inside: string) {
        const file = path.join(directory, `${name}.svg`)
        yield* fs.writeFileString(
          file,
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#FF0000"/>${inside}</svg>`,
        )
        return yield* skia({ fonts: [Assets.font("Inter", inter)], images: [Assets.image(name, file)] })
      })
      // A picture hidden, or defined and never used: usvg leaves it out, and the red square draws cleanly.
      const hidden = yield* load("Hidden", `<image display="none" width="10" height="10" href="${green}"/>`)
      const unused = yield* load("Unused", `<defs><image id="p" width="10" height="10" href="${green}"/></defs>`)
      for (const [{ canvas }, name] of [
        [hidden, "Hidden"],
        [unused, "Unused"],
      ] as const) {
        const drawn = yield* canvas.rgba(
          Scene.Frame({
            width: 10,
            height: 10,
            root: Scene.Group({ children: [Scene.Image({ asset: Scene.AssetId.make(name), width: 10, height: 10 })] }),
          }),
        )
        expect(pixel(drawn, 10, 5, 5)).toEqual([255, 0, 0, 255])
      }
      const damaged = yield* Effect.flip(
        Assets.load(
          {
            fonts: [Assets.font("Inter", inter)],
            images: [
              Assets.image(
                "Damaged",
                yield* Effect.tap(Effect.succeed(path.join(directory, "Damaged.svg")), (file) =>
                  fs.writeFileString(
                    file,
                    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#FF0000"/><image width="10" height="10" href="data:image/png;base64,AAAA"/></svg>`,
                  ),
                ),
              ),
            ],
          },
          { fps: 30, width: 320 },
        ),
      )
      expect(damaged.reason).toBeInstanceOf(Assets.UnsupportedSvgError)
      expect(damaged.reason).toMatchObject({ _tag: "UnsupportedSvgError", kind: "unreadable" })
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("draws an SVG whose comments and CDATA hold markup it would refuse", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      // Markup in a comment or a CDATA section is text, not an element: none of it draws.
      const unseen = [
        `<image width="10" height="10" href="old.png"/>`,
        `<image width="10" height="10" href="data:image/png;base64,AAAA"/>`,
        `<foreignObject width="10" height="10"><div>hi</div></foreignObject>`,
      ]
      const sources = [
        ...unseen.map((markup) => `<rect width="10" height="10" fill="#FF0000"/><!-- ${markup} -->`),
        ...unseen.map(
          (markup) => `<rect width="10" height="10" fill="#FF0000"/><style><![CDATA[ ${markup} ]]></style>`,
        ),
        `<!-- <rect width="10" height="10" fill="#FF0000"/> -->`,
      ]
      const types = yield* Effect.forEach(sources, (inside, index) =>
        Effect.gen(function* () {
          const name = `Unseen${index}`
          const file = path.join(directory, `${name}.svg`)
          yield* fs.writeFileString(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inside}</svg>`)
          const loaded = yield* Assets.load(
            { fonts: [Assets.font("Inter", inter)], images: [Assets.image(name, file)] },
            { fps: 30, width: 320 },
          )
          return loaded.images.get(Scene.AssetId.make(name))?.type
        }),
      )
      expect(types).toEqual(sources.map(() => "image/svg+xml"))
    }).pipe(Effect.scoped, Effect.provide(services)),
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
          Assets.load(
            { fonts: [Assets.font("Inter", inter)], images: [Assets.image(name, file)] },
            { fps: 30, width: 320 },
          ),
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
        `The SVG "Broken" can't be drawn: it can't be read as SVG`,
      )
      expect(yield* refused("Text", "not a picture")).toBe(
        `Image "Text" must be a PNG, JPEG, WebP, GIF or SVG, or an HDR or EXR panorama for a 3D sky: <file>`,
      )
      // What usvg would leave out without a word: HTML inside, a picture it can't decode.
      expect(
        yield* refused(
          "Html",
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><foreignObject width="10" height="10"><div>hi</div></foreignObject></svg>`,
        ),
      ).toContain(`it has a <foreignObject>, HTML inside the SVG, which a film doesn't draw`)
      // In an SVG it embeds too, beside a shape that draws.
      const html = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="5" height="5"/><foreignObject width="10" height="10"><div>hi</div></foreignObject></svg>`
      expect(
        yield* refused(
          "EmbeddedHtml",
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image width="10" height="10" href="data:image/svg+xml;base64,${Buffer.from(html).toString("base64")}"/></svg>`,
        ),
      ).toContain(`it has a <foreignObject>, HTML inside the SVG, which a film doesn't draw`)
      expect(
        yield* refused(
          "Damaged",
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image width="10" height="10" href="data:image/png;base64,AAAA"/></svg>`,
        ),
      ).toContain("picture")
      const kinds = yield* Effect.forEach(
        [
          [
            "Linked2",
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image width="10" height="10" href="a.png"/></svg>`,
          ],
          ["Html2", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><foreignObject/></svg>`],
        ],
        ([name = "", text = ""]) =>
          Effect.gen(function* () {
            const file = path.join(directory, `${name}.svg`)
            yield* fs.writeFileString(file, text)
            const error = yield* Effect.flip(
              Assets.load(
                { fonts: [Assets.font("Inter", inter)], images: [Assets.image(name, file)] },
                { fps: 30, width: 320 },
              ),
            )
            return error.reason._tag === "UnsupportedSvgError" ? error.reason.kind : error.reason._tag
          }),
      )
      expect(kinds).toEqual(["linked", "unsupported"])
      const missing = yield* Effect.flip(
        Assets.load(
          { fonts: [Assets.font("Inter", inter)], images: [Assets.image("Gone", path.join(directory, "gone.svg"))] },
          { fps: 30, width: 320 },
        ),
      )
      expect(missing.message).toContain(`Cannot read the image "Gone"`)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})

it.effect("keeps the default and aliases distinct when two SVG faces share a family", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    const heading = Assets.font(
      "Headline",
      new URL("../../../examples/cuadro/assets/fonts/Inter-Bold.otf", import.meta.url),
    )
    const body = Assets.font("Body", inter)
    const pair = [heading, body]
    const images = []
    for (const [name, family, fonts] of [
      ["Headline", "Headline", pair],
      ["Body", "Body", pair],
      ["Default", "", pair],
      ["OnlyBold", "", [heading]],
      ["OnlyBody", "", [body]],
    ] as const) {
      const path = `${directory}/${name}.svg`
      const attribute = family === "" ? "" : `font-family="${family}"`
      yield* fs.writeFileString(
        path,
        `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="60"><text x="5" y="48" font-size="40" ${attribute}>Corte</text></svg>`,
      )
      images.push(Assets.image(name, path, { fonts }))
    }
    const collision = Assets.image("Collision", `${directory}/Headline.svg`, {
      fonts: [heading, Assets.font("headline", inter)],
    })
    const failure = yield* Effect.flip(Assets.load({ fonts: [body], images: [collision] }, { fps: 10, width: 160 }))
    expect(failure.message).toContain("ignoring case")
    const { canvas } = yield* skia({ fonts: [body], images })
    const draw = (name: string) =>
      canvas.rgba(
        Scene.Frame({
          width: 160,
          height: 60,
          root: Scene.Group({ children: [Scene.Image({ asset: Scene.AssetId.make(name), width: 160, height: 60 })] }),
        }),
      )
    const bold = yield* draw("OnlyBold")
    const regular = yield* draw("OnlyBody")
    expect(bold).not.toEqual(regular)
    expect(yield* draw("Headline")).toEqual(bold)
    expect(yield* draw("Default")).toEqual(bold)
    expect(yield* draw("Body")).toEqual(regular)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("requires a font offline only for text the SVG draws, including embedded SVGs", () =>
  withCache(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const svg = (body: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20">${body}</svg>`
      yield* fs.writeFileString(`${directory}/dot.svg`, svg('<circle cx="10" cy="10" r="5" fill="#00FF00"/>'))
      yield* fs.writeFileString(`${directory}/sign.svg`, svg('<text x="0" y="15">Open</text>'))
      // Text commented out, or with nothing in it, sets nothing.
      yield* fs.writeFileString(
        `${directory}/quiet.svg`,
        svg('<!-- <text x="0" y="15">Open</text> --><text x="0" y="15"> </text><text/><circle cx="5" cy="5" r="2"/>'),
      )
      const format = { fps: 30, width: 320 }
      const loaded = yield* Assets.load(
        { images: [Assets.image("dot", `${directory}/dot.svg`), Assets.image("quiet", `${directory}/quiet.svg`)] },
        format,
      )
      expect(loaded.fonts).toMatchObject({ families: {} })
      expect(loaded.fonts.unavailable).toContain("tests run offline")
      const sign = yield* Effect.flip(Assets.load({ images: [Assets.image("sign", `${directory}/sign.svg`)] }, format))
      expect(sign.reason).toBeInstanceOf(Assets.NoFontsError)
      expect(sign.reason).toMatchObject({ _tag: "NoFontsError", asset: "sign", path: `${directory}/sign.svg` })
      expect(sign.message).toBe(
        `The SVG "sign" (${directory}/sign.svg) draws text, and there is no font to set it in. Give Assets.image a fonts list or export the text as paths`,
      )
      // Text in a CDATA section, what looks like a comment in one included, and text in an SVG
      // embedded in another beside a shape, need a font too.
      yield* fs.writeFileString(`${directory}/cdata.svg`, svg('<text x="0" y="15"><![CDATA[Open]]></text>'))
      yield* fs.writeFileString(
        `${directory}/remark.svg`,
        svg('<rect width="40" height="20"/><text x="0" y="15"><![CDATA[<!--Open-->]]></text>'),
      )
      const inner = Buffer.from(svg('<text x="0" y="15">Open</text>')).toString("base64")
      yield* fs.writeFileString(
        `${directory}/nested.svg`,
        svg(
          `<rect width="40" height="20" fill="#FF0000"/><image width="40" height="20" href="data:image/svg+xml;base64,${inner}"/>`,
        ),
      )
      // A `>` in a quoted attribute doesn't end the tag.
      yield* fs.writeFileString(
        `${directory}/quoted.svg`,
        svg('<rect width="40" height="20"/><text x="0" y="15" data-note="a>b">Open</text>'),
      )
      // Text defined once and drawn with a <use>, as an icon set draws its labels.
      yield* fs.writeFileString(
        `${directory}/used.svg`,
        svg('<defs><text id="label" x="0" y="15">Open</text></defs><rect width="40" height="20"/><use href="#label"/>'),
      )
      // A rule that hides every rect doesn't hide text.
      yield* fs.writeFileString(
        `${directory}/typed.svg`,
        svg('<style>rect { display: none }</style><text x="0" y="15">Open</text><circle cx="5" cy="5" r="2"/>'),
      )
      // A span painted where the text around it isn't.
      yield* fs.writeFileString(
        `${directory}/spanned.svg`,
        svg('<text x="0" y="15" fill="none"><tspan fill="#000000">Open</tspan></text><circle cx="5" cy="5" r="2"/>'),
      )
      // A rule for text that shows what a rule for its class hides.
      yield* fs.writeFileString(
        `${directory}/restored.svg`,
        svg(
          "<style>.label { display: none } text.label { display: inline }</style>" +
            '<text class="label" x="0" y="15">Open</text><circle cx="5" cy="5" r="2"/>',
        ),
      )
      for (const name of ["cdata", "remark", "nested", "quoted", "used", "typed", "spanned", "restored"]) {
        const error = yield* Effect.flip(
          Assets.load({ images: [Assets.image(name, `${directory}/${name}.svg`)] }, format),
        )
        expect(error.reason).toMatchObject({ _tag: "NoFontsError", asset: name })
      }
      // A CDATA section with nothing in it, or only markup-looking characters outside a <text>, sets nothing.
      yield* fs.writeFileString(
        `${directory}/blank.svg`,
        svg(
          '<style><![CDATA[ <text>rule</text> ]]></style><text x="0" y="15"><![CDATA[]]></text><text data-note="a>b"/><circle cx="5" cy="5" r="2"/>',
        ),
      )
      yield* Assets.load({ images: [Assets.image("blank", `${directory}/blank.svg`)] }, format)
      // Text the SVG never draws, defined and not used, or hidden by an attribute or by CSS, sets nothing.
      yield* fs.writeFileString(
        `${directory}/hidden.svg`,
        svg(
          '<style>.off { display: none }</style><defs><text id="unused">Unused</text></defs>' +
            '<text x="0" y="15" display="none">Hidden</text><g display="none"><text y="15">Hidden</text></g>' +
            '<text class="off" y="15">Hidden</text><text y="15" style="fill: red; display: none">Hidden</text>' +
            '<rect width="40" height="20"/>',
        ),
      )
      // Nor does text in an SVG it embeds and never draws, hidden or left in <defs>.
      yield* fs.writeFileString(
        `${directory}/unshown.svg`,
        svg(
          `<defs><image id="kept" width="40" height="20" href="data:image/svg+xml;base64,${inner}"/></defs>` +
            `<image display="none" width="40" height="20" href="data:image/svg+xml;base64,${inner}"/>` +
            '<rect width="40" height="20"/>',
        ),
      )
      yield* Assets.load({ images: [Assets.image("unshown", `${directory}/unshown.svg`)] }, format)
      yield* Assets.load({ images: [Assets.image("hidden", `${directory}/hidden.svg`)] }, format)
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)
