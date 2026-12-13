import { expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Schema } from "effect"
import { fileURLToPath } from "node:url"
import { Assets } from "corte-video"
import { compress } from "wawoff2"
import { inter } from "../../../examples/hello-video/settings.ts"
import { fontLine, mono, services, skia, withCache } from "../../../tests/support.ts"

// A font's tables, by the directory of its sfnt at `at`: tag, checksum and bytes.
const tablesOf = (bytes: Uint8Array, at = 0) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    flavor: view.getUint32(at),
    tables: Array.from({ length: view.getUint16(at + 4) }, (_, index) => {
      const record = at + 12 + index * 16
      const offset = view.getUint32(record + 8)
      return {
        tag: view.getUint32(record),
        checksum: view.getUint32(record + 4),
        data: bytes.slice(offset, offset + view.getUint32(record + 12)),
      }
    }),
  }
}

const padded = (length: number) => (length + 3) & ~3

const deflate = (data: Uint8Array) =>
  Effect.promise(
    async () =>
      new Uint8Array(
        await new Response(
          new Blob([Uint8Array.from(data)]).stream().pipeThrough(new CompressionStream("deflate")),
        ).arrayBuffer(),
      ),
  )

// A WOFF of a TrueType file, as the WOFF 1.0 specification lays one out: each table compressed
// where that makes it smaller, stored as it is where not.
const woffOf = Effect.fnUntraced(function* (ttf: Uint8Array) {
  const { flavor, tables } = tablesOf(ttf)
  const stored = yield* Effect.forEach(tables, (table) =>
    Effect.map(deflate(table.data), (packed) => ({
      ...table,
      stored: packed.length < table.data.length ? packed : table.data,
    })),
  )
  const header = 44 + 20 * stored.length
  const out = new Uint8Array(header + stored.reduce((total, { stored }) => total + padded(stored.length), 0))
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x77_4f_46_46)
  view.setUint32(4, flavor)
  view.setUint32(8, out.length)
  view.setUint16(12, stored.length)
  view.setUint32(16, 12 + 16 * tables.length + tables.reduce((total, { data }) => total + padded(data.length), 0))
  let at = header
  stored.forEach(({ tag, checksum, data, stored }, index) => {
    const record = 44 + index * 20
    view.setUint32(record, tag)
    view.setUint32(record + 4, at)
    view.setUint32(record + 8, stored.length)
    view.setUint32(record + 12, data.length)
    view.setUint32(record + 16, checksum)
    out.set(stored, at)
    at += padded(stored.length)
  })
  return out
})

// A collection of fonts, as a TTC lays one out: a header, then each face's table directory
// pointing into the tables that follow.
const collectionOf = (fonts: ReadonlyArray<Uint8Array>) => {
  const read = fonts.map((bytes) => tablesOf(bytes))
  const directories = read.map(({ tables }) => 12 + 16 * tables.length)
  const header = 12 + 4 * fonts.length
  let at = header + directories.reduce((total, size) => total + size, 0)
  const placed = read.map(({ tables }) =>
    tables.map((table) => {
      const offset = at
      at += padded(table.data.length)
      return { ...table, offset }
    }),
  )
  const out = new Uint8Array(at)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x74_74_63_66)
  view.setUint32(4, 0x00_01_00_00)
  view.setUint32(8, fonts.length)
  let directory = header
  read.forEach(({ flavor }, face) => {
    view.setUint32(12 + face * 4, directory)
    view.setUint32(directory, flavor)
    view.setUint16(directory + 4, placed[face]?.length ?? 0)
    placed[face]?.forEach(({ tag, checksum, data, offset }, index) => {
      const record = directory + 12 + index * 16
      view.setUint32(record, tag)
      view.setUint32(record + 4, checksum)
      view.setUint32(record + 8, offset)
      view.setUint32(record + 12, data.length)
      out.set(data, offset)
    })
    directory += directories[face] ?? 0
  })
  return out
}

it.effect("unwraps a WOFF2 and a WOFF into corte's cache once, and sets each as the font it holds", () =>
  withCache(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const folder = yield* fs.makeTempDirectoryScoped()
      const ttf = yield* fs.readFile(fileURLToPath(mono.path))
      yield* fs.writeFile(`${folder}/Mono.woff`, yield* woffOf(ttf))
      const woff2 = new URL("../../../tests/fixtures/JetBrainsMono-Medium.woff2", import.meta.url)
      const options = { fonts: [Assets.font("Inter", inter), Assets.font("Web", woff2)] }
      const old = { fonts: [Assets.font("Inter", inter), Assets.font("Web", `${folder}/Mono.woff`)] }
      const first = yield* Assets.fonts(options)
      expect(first.files[1]?.face).toEqual({ family: "JetBrains Mono", weight: 500, style: "normal" })
      expect(first.files[1]?.path).toMatch(/fonts\/woff2\/[0-9a-f]{64}\.ttf$/)
      const woff = yield* Assets.fonts(old)
      expect(woff.files[1]?.face).toEqual({ family: "JetBrains Mono", weight: 500, style: "normal" })
      expect(woff.files[1]?.path).toMatch(/fonts\/woff\/[0-9a-f]{64}\.ttf$/)
      // A WOFF holds the tables of the file it was made from, byte for byte.
      const unwrapped = tablesOf(woff.files[1]?.bytes ?? new Uint8Array()).tables
      const made = [...tablesOf(ttf).tables].sort((a, b) => a.tag - b.tag)
      const same = (a: Uint8Array, b: Uint8Array | undefined) =>
        a.length === b?.length && a.every((byte, index) => byte === b[index])
      expect(unwrapped.length).toBe(made.length)
      expect(unwrapped.every(({ data }, index) => same(data, made[index]?.data))).toBe(true)
      // Read from the cache the second time: the same files.
      expect((yield* Assets.fonts(options)).files[1]?.path).toBe(first.files[1]?.path)
      expect((yield* Assets.fonts(old)).files[1]?.path).toBe(woff.files[1]?.path)
      // Nothing left beside them but the files themselves.
      const name = (path: string | undefined) => path?.split("/").at(-1)
      const kept = (path: string | undefined) => fs.readDirectory(path?.replace(/\/[^/]+$/, "") ?? "")
      expect(yield* kept(woff.files[1]?.path)).toEqual([name(woff.files[1]?.path)])
      expect(yield* kept(first.files[1]?.path)).toEqual([name(first.files[1]?.path)])
      // Set as the TrueType they were made from is.
      const ttfLine = yield* (yield* skia({
        fonts: [Assets.font("Inter", inter), Assets.font("Web", mono.path)],
      })).look(fontLine("Web"))
      expect((yield* (yield* skia(options)).look(fontLine("Web"))).inkColumns()).toEqual(ttfLine.inkColumns())
      expect((yield* (yield* skia(old)).look(fontLine("Web"))).inkColumns()).toEqual(ttfLine.inkColumns())

      // A cache corte can't write to is said to be one, and not taken for a font it can't read.
      yield* fs.writeFile(`${folder}/file`, new Uint8Array())
      const unwritable = yield* Effect.flip(
        Assets.fonts(old).pipe(
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromUnknown({ CORTE_CACHE: `${folder}/file/cache` }),
          ),
        ),
      )
      expect(unwritable.reason).toBeInstanceOf(Assets.CacheUnwritableError)
      expect(unwritable.reason).toMatchObject({ _tag: "CacheUnwritableError", asset: "Web" })
      expect(unwritable.message).toMatch(
        /^corte couldn't write the font "Web" into its cache \(.+\/woff\/[0-9a-f]{64}\.ttf\): set CORTE_CACHE to a folder it can write to$/,
      )
      yield* fs.writeFile(`${folder}/Broken.woff2`, new TextEncoder().encode("wOF2 and nothing a font holds"))
      const broken = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Broken", `${folder}/Broken.woff2`)] }))
      expect(broken.reason).toMatchObject({ _tag: "NotAFontError", problem: "Malformed" })
      yield* fs.writeFile(`${folder}/Broken.woff`, new TextEncoder().encode("wOFF\u0000\u0001\u0000\u0000"))
      const short = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Short", `${folder}/Broken.woff`)] }))
      expect(short.reason).toMatchObject({ _tag: "NotAFontError", problem: "Malformed" })
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("cuts the face `face` names out of a collection, under any name, and lists the faces when it's missing", () =>
  withCache(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const folder = yield* fs.makeTempDirectoryScoped()
      const ttc = `${folder}/Both.ttc`
      yield* fs.writeFile(
        ttc,
        collectionOf([yield* fs.readFile(fileURLToPath(inter)), yield* fs.readFile(fileURLToPath(mono.path))]),
      )
      // By its full name or its PostScript name, under a name of the film's own.
      const loaded = yield* Assets.fonts({
        fonts: [
          Assets.font("Code", ttc, { face: "JetBrains Mono Medium" }),
          Assets.font("Title", ttc, { face: "Inter-SemiBold" }),
        ],
      })
      expect(loaded.files.map(({ name, face }) => [name, face.family])).toEqual([
        ["Code", "JetBrains Mono"],
        ["Title", "Inter"],
      ])
      expect(loaded.files[0]?.path).toMatch(/fonts\/collection\/[0-9a-f]{64}-1\.ttf$/)
      expect(loaded.files[1]?.path).toMatch(/fonts\/collection\/[0-9a-f]{64}-0\.ttf$/)
      // Set as the file the face came from is.
      const cut = yield* skia({ fonts: [Assets.font("Code", ttc, { face: "JetBrains Mono Medium" })] })
      const whole = yield* skia({ fonts: [Assets.font("Code", mono.path)] })
      expect((yield* cut.look(fontLine("Code"))).inkColumns()).toEqual(
        (yield* whole.look(fontLine("Code"))).inkColumns(),
      )

      const faces = '"Inter SemiBold" (Inter-SemiBold), "JetBrains Mono Medium" (JetBrainsMono-Medium)'
      const missing = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Code", ttc)] }))
      expect(missing.reason).toBeInstanceOf(Assets.FaceNotFoundError)
      const codec = Schema.toCodecJson(Assets.AssetError)
      const decoded = yield* Schema.decodeEffect(codec)(yield* Schema.encodeEffect(codec)(missing))
      expect(decoded.reason).toBeInstanceOf(Assets.FaceNotFoundError)
      expect(decoded.message).toBe(missing.message)
      expect(missing.reason).toMatchObject({ _tag: "FaceNotFoundError", asset: "Code" })
      expect(missing.message).toBe(
        `"Code" is a collection of 2 faces, ${ttc}: say which with Assets.font("Code", file, { face: "Inter SemiBold" }), by its full or PostScript name. Its faces: ${faces}`,
      )
      const wrong = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Code", ttc, { face: "Helvetica" })] }))
      expect(wrong.message).toBe(
        `"Code" asks for the face "Helvetica", which ${ttc} doesn't hold. Its faces, by full and PostScript name: ${faces}`,
      )
      // The same face asked for in another case is the same font, declared once.
      const twice = yield* Assets.fonts({
        fonts: [
          Assets.font("Code", ttc, { face: "JetBrains Mono Medium" }),
          Assets.font("Code", ttc, { face: "jetbrains mono medium" }),
        ],
      })
      expect(twice.files).toHaveLength(1)
      // A face left to a value that may be missing reads as none.
      const maybe: string | undefined = undefined
      const none = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Code", ttc, { face: maybe })] }))
      expect(none.reason).toMatchObject({ _tag: "FaceNotFoundError" })
      // On a file of one face, `face` checks it.
      const single = yield* Effect.flip(
        Assets.fonts({ fonts: [Assets.font("Code", mono.path, { face: "JetBrains Mono Bold" })] }),
      )
      expect(single.reason).toMatchObject({ _tag: "FaceNotFoundError", face: "JetBrains Mono Bold" })
      const right = yield* Assets.fonts({ fonts: [Assets.font("Code", mono.path, { face: "JetBrainsMono-Medium" })] })
      expect(right.files[0]?.path).toBe(fileURLToPath(mono.path))
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("selects the same OpenType face from a collection and its WOFF2 wrapper", () =>
  withCache(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const folder = yield* fs.makeTempDirectoryScoped()
      const bold = new URL("../../../examples/cuadro/assets/fonts/Inter-Bold.otf", import.meta.url)
      const otc = collectionOf([yield* fs.readFile(fileURLToPath(inter)), yield* fs.readFile(fileURLToPath(bold))])
      yield* fs.writeFile(`${folder}/Both.otc`, otc)
      yield* fs.writeFile(`${folder}/Both.woff2`, yield* Effect.tryPromise(() => compress(otc)))
      const reference = yield* skia({ fonts: [Assets.font("Title", bold)] })
      const expected = (yield* reference.look(fontLine("Title"))).inkColumns()
      for (const suffix of ["otc", "woff2"]) {
        const font = Assets.font("Title", `${folder}/Both.${suffix}`, { face: "Inter-Bold" })
        const loaded = yield* Assets.fonts({ fonts: [font] })
        expect(loaded.files[0]?.face).toMatchObject({ family: "Inter", weight: 700 })
        expect(loaded.files[0]?.path).toMatch(/fonts\/collection\/[0-9a-f]{64}-1\.ttf$/)
        const canvas = yield* skia({ fonts: [font] })
        expect((yield* canvas.look(fontLine("Title"))).inkColumns()).toEqual(expected)
      }
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("reports invalid collection directories against the original file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const folder = yield* fs.makeTempDirectoryScoped()
    const path = `${folder}/Broken.ttc`
    for (const [count, offset] of [
      [0, 16],
      [1, 0],
      [1, 16],
      [2, 16],
    ] as const) {
      const bytes = new Uint8Array(16)
      const view = new DataView(bytes.buffer)
      view.setUint32(0, 0x74_74_63_66)
      view.setUint32(4, 0x00_01_00_00)
      view.setUint32(8, count)
      view.setUint32(12, offset)
      yield* fs.writeFile(path, bytes)
      const error = yield* Effect.flip(Assets.fonts({ fonts: [Assets.font("Broken", path)] }))
      expect(error.reason).toBeInstanceOf(Assets.NotAFontError)
      expect(error.reason).toMatchObject({ asset: "Broken", path, problem: "Malformed" })
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)
