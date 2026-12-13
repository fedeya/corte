import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Schema } from "effect"
import { Assets, Scene } from "corte-video"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Inter, services, solidPng } from "../../../tests/support.ts"

const format = { fps: 30, width: 320 }

it.effect("checks the name before opening a file and preserves image errors across JSON", () =>
  Effect.gen(function* () {
    const load = (options: Assets.Options) => Effect.flip(Assets.load(options, format))
    const badId = yield* load({ fonts: [Inter], images: [Assets.image("wave art", "missing.png")] })
    expect(badId.reason).toMatchObject({ _tag: "InvalidAssetNameError", kind: "image", key: "wave art" })
    const notAnImage = yield* load({ fonts: [Inter], images: [Assets.image("wave", inter)] })
    expect(notAnImage.reason).toMatchObject({ _tag: "NotAnImageError", asset: "wave" })
    expect(notAnImage.message).toContain("must be a PNG, JPEG, WebP, GIF or SVG")
    Schema.asserts(Assets.AssetError, notAnImage)
    const codec = Schema.toCodecJson(Assets.AssetError)
    const decoded = yield* Schema.decodeEffect(codec)(yield* Schema.encodeEffect(codec)(notAnImage))
    expect(decoded.reason).toBeInstanceOf(Assets.NotAnImageError)
    expect(decoded.message).toBe(notAnImage.message)
  }).pipe(Effect.provide(services)),
)

it.effect("uses the file contents to pick the reader and resolves local fonts only for SVG", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const folder = yield* fs.makeTempDirectoryScoped()
    const file = `${folder}/test.svg`
    const missing = Assets.font("Missing", `${folder}/missing.ttf`)
    const image = Assets.image("Icon", file, { fonts: [missing] })
    const load = Assets.load({ fonts: [Inter], images: [image] }, format)
    yield* fs.writeFile(file, solidPng(6, 3, [0, 255, 0, 255]))
    const raster = (yield* load).images.get(Scene.AssetId.make("Icon"))
    expect(raster).toMatchObject({ type: "image/png", width: 6, height: 3 })
    expect(Assets.isVectorImage(raster)).toBe(false)
    yield* fs.writeFileString(
      file,
      '<svg xmlns="http://www.w3.org/2000/svg" width="6" height="3"><text y="2">A</text></svg>',
    )
    const error = yield* Effect.flip(load)
    expect(error.reason).toBeInstanceOf(Assets.AssetUnreadableError)
    expect(error.reason).toMatchObject({ kind: "font", asset: "Missing", path: `${folder}/missing.ttf` })
  }).pipe(Effect.scoped, Effect.provide(services)),
)
