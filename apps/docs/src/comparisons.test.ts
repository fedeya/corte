import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { comparison, cut } from "./comparisons.ts"
import { Competitor, SiteRoute } from "./routes.ts"

const unindent = (code: string) => code.replaceAll(/^ +/gm, "")

it.effect("keeps comparison excerpts and downloads in step with the films", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* path.fromFileUrl(new URL("../public/compare/", import.meta.url))
    const files = yield* fs.readDirectory(directory)
    const source = (file: string) => fs.readFileString(path.join(directory, file))
    expect(unindent(yield* source("Cut.ts"))).toContain(cut.code)
    for (const engine of Competitor.literals) {
      const page = comparison(engine)
      expect(SiteRoute.parse(page.path)).toMatchObject({ value: { _tag: "Compare", params: { engine } } })
      for (const asset of [page.ringside.movie, page.ringside.poster, page.ringside.source, page.ringside.captions]) {
        expect(files).toContain(path.basename(asset))
      }
      const captions = yield* source(path.basename(page.ringside.captions))
      expect(captions).toMatch(/^WEBVTT/)
      expect(captions).toContain(page.name)
      expect(captions).toContain("corte")
      for (const demo of page.demos) {
        expect(unindent(yield* source(path.basename(demo.source)))).toContain(demo.code)
        expect(files).toContain(`${demo.id}.mp4`)
        expect(files).toContain(`${demo.id}.jpg`)
        expect(demo.commands).toContain(demo.id === "corte" ? "git checkout" : `@${demo.version}`)
      }
    }
  }).pipe(Effect.provide(BunServices.layer)),
)
