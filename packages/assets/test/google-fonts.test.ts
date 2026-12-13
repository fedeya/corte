import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { Assets, GoogleFonts } from "corte-video"
import { inter } from "../../../examples/hello-video/settings.ts"
import { google, mono, services, withCache } from "../../../tests/support.ts"

it("preserves the face through a shot's JSON props", () => {
  const face = GoogleFonts.Lora({ weight: 500, style: "italic", name: "Title" })
  const encoded = Schema.encodeSync(Schema.toCodecJson(Assets.FontFile))(face)
  expect(encoded).toEqual({
    "~corte/Assets/FontFile": "~corte/Assets/FontFile",
    name: "Title",
    origin: { _tag: "Google", family: "Lora", weight: 500, style: "italic" },
  })
  expect(Schema.decodeSync(Schema.toCodecJson(Assets.FontFile))(encoded)).toEqual(face)
  expect(Assets.isFontFile(face)).toBe(true)
  expect(Assets.FontFile.fields["~corte/Assets/FontFile"].literal).toBe("~corte/Assets/FontFile")
})

it("checks the available weights and styles of each family", () => {
  // @ts-expect-error a weight Inter doesn't have
  GoogleFonts.Inter({ weight: 950 })
  // @ts-expect-error Press Start 2P has no italic
  GoogleFonts.Press_Start_2P({ style: "italic" })
  // @ts-expect-error Buda has no 400, so it needs its weight
  GoogleFonts.Buda()
})

it.effect("sets text in Google's Inter when a film declares no font, downloaded once into corte's cache", () =>
  withCache(
    Effect.gen(function* () {
      // The first load downloads it; the second reads it from the cache, offline.
      const first = yield* Assets.fonts({}).pipe(Effect.provide(google({ "Inter 400": inter })))
      expect(first.fonts.defaultFamily).toBe("Inter")
      expect(first.files.map(({ name, face }) => [name, face])).toEqual([
        ["Inter", { family: "Inter", weight: 600, style: "normal" }],
      ])
      expect(first.files[0]?.path).toMatch(/fonts\/google\/Inter\/400\.ttf$/)
      const again = yield* Assets.fonts({})
      expect(again.files.map(({ path }) => path)).toEqual(first.files.map(({ path }) => path))
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("reports a corrupt default face even though an unavailable download is optional", () =>
  withCache(
    Effect.gen(function* () {
      const corrupt = google({ "Inter 400": new URL("../package.json", import.meta.url) })
      const error = yield* Effect.flip(Assets.fonts({}).pipe(Effect.provide(corrupt)))
      expect(error.reason).toMatchObject({ _tag: "NotAFontError", asset: "Inter", problem: "Malformed" })
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("gives up on a Google that never answers, and loads a film that declares no font without one", () =>
  withCache(
    Effect.gen(function* () {
      const silent = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.never),
      )
      // The load reads the cache on the real file system before it asks Google, so the test clock
      // moves on, a second at a time, until it ends.
      const ticking = Effect.forever(
        TestClock.adjust("1 second").pipe(Effect.andThen(TestClock.withLive(Effect.sleep("1 millis")))),
      )
      const { fonts } = yield* Effect.raceFirst(Assets.fonts({}).pipe(Effect.provide(silent)), ticking)
      expect(fonts.families).toEqual({})
      expect(fonts.unavailable).toContain("no answer in 15 seconds")
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("makes Google faces by family, names them by weight and slant, and says when one won't download", () =>
  withCache(
    Effect.gen(function* () {
      const bold = new URL("../../../examples/cuadro/assets/fonts/Inter-Bold.otf", import.meta.url)
      const Google = google({ "Inter 600": inter, "Inter 700": bold, "JetBrains Mono 500 italic": mono.path })
      expect([
        GoogleFonts.Inter().name,
        GoogleFonts.Inter({ weight: 700 }).name,
        GoogleFonts.Inter({ weight: 700, style: "italic" }).name,
        GoogleFonts.Arimo({ weight: 700, name: "Arial" }).name,
      ]).toEqual(["Inter", "Inter 700", "Inter 700 italic", "Arial"])
      const Body = GoogleFonts.Inter({ weight: 600 })
      const Bold = GoogleFonts.Inter({ weight: 700 })
      const Slanted = GoogleFonts.JetBrains_Mono({ weight: 500, style: "italic" })
      // The same face declared twice is one; the order says which is the default.
      const { fonts, files } = yield* Assets.fonts({
        fonts: [Body, Bold, Slanted, GoogleFonts.Inter({ weight: 600 })],
      }).pipe(Effect.provide(Google))
      expect(fonts.defaultFamily).toBe("Inter 600")
      expect(files.map(({ name, face }) => [name, face.weight])).toEqual([
        ["Inter 600", 600],
        ["Inter 700", 700],
        ["JetBrains Mono 500 italic", 500],
      ])
      // Another file under a name a face holds is a mistake.
      const taken = yield* Effect.flip(Assets.fonts({ fonts: [Body, Assets.font("Inter 600", mono.path)] }))
      expect(taken.reason).toMatchObject({
        _tag: "AssetNameTakenError",
        key: "Inter 600",
        first: "font",
        second: "font",
      })
      // A face neither cached nor downloadable fails the load, naming it.
      const offline = yield* Effect.flip(Assets.fonts({ fonts: [GoogleFonts.Lora({ weight: 500, style: "italic" })] }))
      expect(offline.reason).toMatchObject({
        _tag: "FontDownloadError",
        asset: "Lora 500 italic",
        family: "Lora",
        weight: 500,
        style: "italic",
        url: "https://fonts.googleapis.com/css2?family=Lora:ital,wght@1,500",
      })
      expect(offline.message).toBe(
        `Cannot download the Google font "Lora 500 italic" (Lora 500 italic) from https://fonts.googleapis.com/css2?family=Lora:ital,wght@1,500: connect once to keep it in corte's cache, or declare a file with Assets.font`,
      )
      // A weight Google doesn't serve fails as plainly.
      const unserved = yield* Effect.flip(
        Assets.fonts({ fonts: [GoogleFonts.Inter({ weight: 300 })] }).pipe(Effect.provide(Google)),
      )
      expect(unserved.reason).toBeInstanceOf(Assets.FontDownloadError)
      const codec = Schema.toCodecJson(Assets.AssetError)
      const decoded = yield* Schema.decodeEffect(codec)(yield* Schema.encodeEffect(codec)(unserved))
      expect(decoded.reason).toBeInstanceOf(Assets.FontDownloadError)
      expect(decoded.message).toBe(unserved.message)
      expect(unserved.reason).toMatchObject({ _tag: "FontDownloadError", asset: "Inter 300", status: 400 })
      expect(unserved.message).toBe(
        `Google doesn't serve the font "Inter 300" (Inter 300): https://fonts.googleapis.com/css2?family=Inter:wght@300 answered 400. Pick a weight and style its family has, or declare a file with Assets.font`,
      )
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)
