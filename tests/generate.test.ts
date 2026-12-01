import { BunCrypto, BunHttpServer, BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path, Redacted, Ref } from "effect"
import { Base64, Base64Url } from "effect/encoding"
import { FetchHttpClient, HttpRouter, HttpServer, type HttpServerRequest } from "effect/http"
import { NetAddress } from "effect/net"
import { HttpApiBuilder } from "effect/http-api"
import * as Credits from "../packages/cli/src/credits.ts"
import { Cutout, CutoutFailed } from "../packages/cli/src/cutout.ts"
import { Faces, FacesFailed } from "../packages/cli/src/faces.ts"
import * as Generate from "../packages/cli/src/generate.ts"
import * as Generators from "../packages/cli/src/generators.ts"
import * as ImageApis from "../packages/cli/src/image-apis.ts"
import { encode } from "../packages/core/src/internal/png.ts"

/** A red disc of radius 60 centered at (128, 140) on light grey, 256 pixels square. */
const disc = () => {
  const width = 256
  const height = 256
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = (x - 128) ** 2 + (y - 140) ** 2 < 60 ** 2
      rgba.set(inside ? [220, 40, 30, 255] : [235, 235, 235, 255], (y * width + x) * 4)
    }
  }
  return encode({ width, height, rgba })
}

describe("credits", () => {
  const fox = {
    asset: "img/fox.png",
    source: "Generated | with a pipe\nand a line",
    license: "Machine-generated",
    changes: "None",
  }

  it("starts a credits table when there is none", () => {
    expect(Credits.upsert(undefined, fox)).toBe(
      "# Credits\n\n| Asset | Source | License | Changes |\n|---|---|---|---|\n" +
        "| `img/fox.png` | Generated \\| with a pipe and a line | Machine-generated | None |\n",
    )
  })

  it("adds a row at the end of the table, before what follows it, and replaces its own row", () => {
    const document =
      "# Credits\n\n| Asset | Source | License | Changes |\n|---|---|---|---|\n| `font.ttf` | Google | OFL | None |\n\nEverything else is made in code.\n"
    const added = Credits.upsert(document, fox)
    expect(added.split("\n").slice(4, 7)).toEqual(["| `font.ttf` | Google | OFL | None |", Credits.row(fox), ""])
    expect(added).toContain("Everything else is made in code.")
    const replaced = Credits.upsert(added, { ...fox, changes: "Cut out" })
    expect(replaced.match(/img\/fox\.png/g)).toHaveLength(1)
    expect(replaced).toContain("| Machine-generated | Cut out |")
  })

  it.effect("belongs to the nearest assets folder above the file", () =>
    Effect.gen(function* () {
      const found = yield* Credits.locate("/films/cumple/assets/img/monster/fox.png")
      expect(found).toEqual({
        credits: "/films/cumple/assets/CREDITS.md",
        asset: "img/monster/fox.png",
        directory: "/films/cumple/assets",
      })
      expect((yield* Credits.locate("/tmp/loose/fox.png")).credits).toBe("/tmp/loose/CREDITS.md")
    }).pipe(Effect.provide(BunServices.layer)),
  )
})

describe("generate image", () => {
  const request = (references: ReadonlyArray<Generate.Reference>): Generate.Request => ({
    prompt: "a fox",
    aspect: "1:1",
    background: "opaque",
    references,
  })
  const reference = (bytes: string): Generate.Reference => ({
    path: "/a.png",
    bytes: new TextEncoder().encode(bytes),
    sha256: bytes,
  })

  it.effect("keys a take by its generator, prompt, references by content, and take", () =>
    Effect.gen(function* () {
      const one = yield* Generate.key("g", request([reference("x")]), 1)
      expect(yield* Generate.key("g", request([{ ...reference("x"), path: "/elsewhere.png" }]), 1)).toBe(one)
      expect(yield* Generate.key("g", request([reference("y")]), 1)).not.toBe(one)
      expect(yield* Generate.key("g", request([reference("x")]), 2)).not.toBe(one)
      expect(yield* Generate.key("h", request([reference("x")]), 1)).not.toBe(one)
    }).pipe(Effect.provide(BunCrypto.layerDigest)),
  )

  it("reads a PNG's size from its header", () => {
    expect(Generate.pngSize(disc())).toEqual({ width: 256, height: 256 })
    expect(Generate.pngSize(new Uint8Array(32))).toBeUndefined()
  })

  // Draws the disc for any request, and counts the requests.
  const painter = (calls: Ref.Ref<ReadonlyArray<Generate.Request>>) =>
    Layer.effect(
      Generate.Generator,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        return Generate.Generator.of({
          id: "test/disc",
          recipient: "the test painter",
          generate: (request, output) =>
            Ref.update(calls, (all) => [...all, request]).pipe(
              Effect.andThen(fs.writeFile(output, disc())),
              Effect.as({ credit: "a test painter", license: "Test" }),
              Effect.orDie,
            ),
        })
      }),
    )

  /** Faces that sees what it's told to: a number of faces in every picture, or nothing it can look at. */
  const seeing = (faces: number | "can't look") =>
    Layer.succeed(
      Faces,
      Faces.of({
        find: () =>
          faces === "can't look"
            ? Effect.fail(new FacesFailed({ message: "Apple's Vision runs on macOS only" }))
            : Effect.succeed({
                width: 256,
                height: 256,
                faces: Array.from({ length: faces }, () => ({
                  box: { x: 0, y: 0, width: 10, height: 10 },
                  confidence: 1,
                  roll: 0,
                  yaw: 0,
                  pitch: 0,
                  landmarks: {},
                })),
              }),
      }),
    )

  const platform = Layer.mergeAll(
    BunServices.layer,
    BunCrypto.layerDigest,
    Cutout.layer.pipe(Layer.provide(BunServices.layer)),
  )

  /** One wish through every phase: look, consent, make, deliver. */
  const pipeline = Effect.fnUntraced(function* (wish: Generate.Wish, ask: (notice: string) => Effect.Effect<boolean>) {
    const looked = yield* Generate.look(wish)
    yield* Generate.consent([looked], ask)
    const made = yield* Generate.make(looked)
    const delivered = yield* Generate.deliver(looked, made)
    yield* Generate.credit(delivered)
    return { looked, delivered }
  })

  it.effect("makes a take once and keeps it in the film's out/takes, cuts it to the size asked, and credits it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const calls = yield* Ref.make<ReadonlyArray<Generate.Request>>([])
      const style = path.join(directory, "style.png")
      yield* fs.writeFile(style, disc())
      const film = path.join(directory, "film")
      const wish: Generate.Wish = {
        film,
        prompt: "Image 1 | as a fox",
        size: { width: 200, height: 100 },
        background: "opaque",
        references: [style],
        output: path.join(film, "assets", "img", "fox.png"),
        take: 1,
        cutout: false,
      }
      const asked = yield* Ref.make(0)
      const ask = () => Ref.update(asked, (count) => count + 1).pipe(Effect.as(true))
      const first = yield* pipeline(wish, ask).pipe(Effect.provide([painter(calls), seeing(0)]))
      expect(first.looked.cached).toBe(false)
      expect(first.looked.request.aspect).toBe("16:9")
      expect(first.looked.take).toBe(path.join(film, "out", "takes", `${first.looked.key}.png`))
      expect((yield* Ref.get(calls)).map(({ prompt }) => prompt)).toEqual(["Image 1 | as a fox"])
      expect(yield* Ref.get(asked)).toBe(0)
      expect(Generate.pngSize(yield* fs.readFile(wish.output))).toEqual({ width: 200, height: 100 })

      const second = yield* pipeline(wish, ask).pipe(Effect.provide([painter(calls), seeing(0)]))
      expect(second.looked.cached).toBe(true)
      expect(yield* Ref.get(calls)).toHaveLength(1)

      const credits = yield* fs.readFileString(path.join(film, "assets", "CREDITS.md"))
      expect(credits).toMatch(
        /\| `img\/fox\.png` \| Generated with a test painter on \d{4}-\d\d-\d\d\. Prompt: "Image 1 \\\| as a fox"\. References: `\.\.\/\.\.\/style\.png` \| Test \| Cut to 200×100 \|/,
      )
      expect(credits.match(/fox\.png/g)).toHaveLength(1)
    }).pipe(Effect.scoped, Effect.provide(platform)),
  )

  for (const [faces, says] of [
    [1, /shows a person's face/],
    ["can't look", /can't look for faces here/],
  ] as const) {
    it.effect(
      `sends nothing when a reference ${faces === 1 ? "shows a face" : "can't be looked at"} and nobody agreed`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const directory = yield* fs.makeTempDirectoryScoped()
          const calls = yield* Ref.make<ReadonlyArray<Generate.Request>>([])
          const notices = yield* Ref.make<ReadonlyArray<string>>([])
          yield* fs.writeFile(`${directory}/photo.png`, disc())
          const error = yield* Effect.flip(
            pipeline(
              {
                film: directory,
                prompt: "a fox",
                size: { width: 64, height: 64 },
                background: "opaque",
                references: [`${directory}/photo.png`],
                output: `${directory}/fox.png`,
                take: 1,
                cutout: false,
              },
              (notice) => Ref.update(notices, (all) => [...all, notice]).pipe(Effect.as(false)),
            ).pipe(Effect.provide([painter(calls), seeing(faces)])),
          )
          expect(error._tag).toBe("ConsentRequired")
          if (error._tag === "ConsentRequired") {
            expect(error.ask).toMatch(/^May corte send .*photo\.png to the test painter/)
          }
          const [notice] = yield* Ref.get(notices)
          expect(notice).toMatch(says)
          expect(notice).toMatch(/sends it to the test painter, outside this machine/)
          expect(yield* Ref.get(calls)).toHaveLength(0)
          expect(yield* fs.exists(`${directory}/fox.png`)).toBe(false)
        }).pipe(Effect.scoped, Effect.provide(platform)),
    )
  }

  it.effect("leaves the picture that was there when its cutout fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const output = `${directory}/assets/fox.png`
      yield* fs.makeDirectory(`${directory}/assets`)
      yield* fs.writeFileString(output, "the picture that was there")
      const calls = yield* Ref.make<ReadonlyArray<Generate.Request>>([])
      const refusing = Layer.succeed(
        Cutout,
        Cutout.of({ lift: () => Effect.fail(new CutoutFailed({ message: "Vision found no subject" })) }),
      )
      const wish: Generate.Wish = {
        film: directory,
        prompt: "a fox",
        size: { width: 64, height: 64 },
        background: "opaque",
        references: [],
        output,
        take: 1,
        cutout: true,
      }
      const error = yield* Effect.flip(
        Effect.gen(function* () {
          const looked = yield* Generate.look(wish)
          return yield* Generate.deliver(looked, yield* Generate.make(looked))
        }).pipe(Effect.provide([painter(calls), seeing(0), refusing])),
      )
      expect(error).toMatchObject({ _tag: "CutoutFailed" })
      expect(yield* fs.readFileString(output)).toBe("the picture that was there")
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(BunServices.layer, BunCrypto.layerDigest))),
  )

  it("asks for the shape nearest the size, and names a picture after its prompt", () => {
    expect(Generate.nearestAspect({ width: 1080, height: 1920 })).toBe("9:16")
    expect(Generate.nearestAspect({ width: 1920, height: 1080 })).toBe("16:9")
    expect(Generate.nearestAspect({ width: 800, height: 800 })).toBe("1:1")
    expect(Generate.nearestAspect({ width: 1000, height: 700 })).toBe("3:2")
    expect(Generate.slug("Un faro al atardecer, colores planos — sin texto")).toBe(
      "un-faro-al-atardecer-colores-planos",
    )
    expect(Generate.slug("¡¿!?")).toBe("picture")
  })
})

describe("generators", () => {
  interface Seen {
    readonly endpoint: string
    readonly headers: Readonly<Record<string, string>>
    readonly payload: unknown
  }

  const png = Base64.encode(disc())
  const remember = (
    seen: Ref.Ref<ReadonlyArray<Seen>>,
    endpoint: string,
    request: HttpServerRequest.HttpServerRequest,
    payload: unknown,
  ) => Ref.update(seen, (all) => [...all, { endpoint, headers: request.headers, payload }])

  /** Serves a provider's API, as corte declares it, on a free port. */
  const serve = <E, R>(routes: Layer.Layer<never, E, R>) =>
    HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true }).pipe(
      Layer.provideMerge(BunHttpServer.layerTest),
    )

  /** The served API's address, as a generator's base URL; the generator gets an ordinary client. */
  const withServer = <A, E, R>(make: (baseUrl: string) => Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const { address } = yield* HttpServer.HttpServer
      if (NetAddress.isUnixPathAddress(address)) return yield* Effect.die("The test server listens on a socket")
      const url = yield* Effect.fromResult(NetAddress.toUrl(address)).pipe(Effect.orDie)
      return yield* make(url.origin).pipe(Effect.provide(FetchHttpClient.layer))
    })

  const openaiAnswering = (seen: Ref.Ref<ReadonlyArray<Seen>>, refuse?: string) =>
    serve(
      HttpApiBuilder.layer(ImageApis.OpenAIImages).pipe(
        Layer.provide(
          HttpApiBuilder.group(ImageApis.OpenAIImages, "images", (handlers) =>
            Effect.succeed(
              handlers.handleAll({
                generate: ({ payload, request }) =>
                  remember(seen, "generate", request, payload).pipe(
                    Effect.andThen(
                      refuse === undefined
                        ? Effect.succeed({ data: [{ b64_json: png }] as const })
                        : Effect.fail({ error: { message: refuse } }),
                    ),
                  ),
                edit: ({ payload, request }) =>
                  remember(seen, "edit", request, payload).pipe(Effect.as({ data: [{ b64_json: png }] as const })),
              }),
            ),
          ),
        ),
      ),
    )

  const geminiAnswering = (seen: Ref.Ref<ReadonlyArray<Seen>>) =>
    serve(
      HttpApiBuilder.layer(ImageApis.GeminiInteractions).pipe(
        Layer.provide(
          HttpApiBuilder.group(ImageApis.GeminiInteractions, "interactions", (handlers) =>
            Effect.succeed(
              handlers.handleAll({
                create: ({ payload, request }) =>
                  remember(seen, "create", request, payload).pipe(
                    Effect.as({
                      steps: [
                        { type: "thought", content: [{ type: "text", text: "…" }] },
                        { type: "model_output", content: [{ type: "image", data: png }] },
                      ],
                    }),
                  ),
              }),
            ),
          ),
        ),
      ),
    )

  const ask = (
    references: ReadonlyArray<Generate.Reference>,
    background: Generate.Background = "opaque",
  ): Generate.Request => ({ prompt: "Image 1 as a fox", aspect: "16:9", background, references })
  const styled = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    const bytes = disc()
    yield* fs.writeFile(`${directory}/style.png`, bytes)
    return { directory, reference: { path: `${directory}/style.png`, bytes, sha256: "s" } satisfies Generate.Reference }
  })

  it.effect("asks OpenAI for an image, or an edit of the references, and keeps the PNG it sends back", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { directory, reference } = yield* styled
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([])
      yield* withServer((origin) =>
        Effect.gen(function* () {
          const generator = yield* Generators.openai({ apiKey: Redacted.make("sk-test"), baseUrl: origin })
          expect(generator.id).toBe("openai/gpt-image-2.6-sunburst")
          const credit = yield* generator.generate(ask([]), `${directory}/a.png`)
          expect(credit.credit).toBe("OpenAI's gpt-image-2.6-sunburst (Images API)")
          yield* generator.generate(ask([reference]), `${directory}/b.png`)
        }),
      ).pipe(Effect.provide(openaiAnswering(seen)))
      expect(Generate.pngSize(yield* fs.readFile(`${directory}/a.png`))).toEqual({ width: 256, height: 256 })

      const [plain, edit] = yield* Ref.get(seen)
      expect(plain?.endpoint).toBe("generate")
      expect(plain?.headers["authorization"]).toBe("Bearer sk-test")
      expect(plain?.payload).toEqual({
        model: "gpt-image-2.6-sunburst",
        prompt: "Image 1 as a fox",
        size: "2048x1152",
        background: "opaque",
        output_format: "png",
        n: 1,
      })
      expect(edit?.endpoint).toBe("edit")
      expect(edit?.payload).toMatchObject({ images: [{ image_url: `data:image/png;base64,${png}` }] })
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("says what OpenAI said when it refuses", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([])
      const error = yield* withServer((origin) =>
        Effect.gen(function* () {
          const generator = yield* Generators.openai({ apiKey: Redacted.make("sk-test"), baseUrl: origin })
          return yield* Effect.flip(generator.generate(ask([]), "/tmp/never.png"))
        }),
      ).pipe(Effect.provide(openaiAnswering(seen, "Your request was rejected by the safety system.")))
      expect(error.message).toBe("OpenAI refused: Your request was rejected by the safety system.")
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("asks Gemini through its Interactions endpoint and reads the image out of its steps", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { directory, reference } = yield* styled
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([])
      const transparent = yield* withServer((origin) =>
        Effect.gen(function* () {
          const generator = yield* Generators.gemini({ apiKey: Redacted.make("g-test"), baseUrl: origin })
          yield* generator.generate(ask([reference]), `${directory}/c.png`)
          return yield* Effect.flip(generator.generate(ask([], "transparent"), `${directory}/d.png`))
        }),
      ).pipe(Effect.provide(geminiAnswering(seen)))
      expect(Generate.pngSize(yield* fs.readFile(`${directory}/c.png`))).toEqual({ width: 256, height: 256 })
      expect(transparent.message).toMatch(/can't make a transparent background/)
      const all = yield* Ref.get(seen)
      expect(all).toHaveLength(1)
      expect(all[0]?.headers["x-goog-api-key"]).toBe("g-test")
      expect(all[0]?.payload).toEqual({
        model: "gemini-nano-banana-2.1",
        input: [
          { type: "text", text: "Image 1 as a fox" },
          { type: "image", mime_type: "image/png", data: png },
        ],
        response_format: { type: "image", aspect_ratio: "16:9", image_size: "2K", mime_type: "image/png" },
      })
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  const codexAnswering = (seen: Ref.Ref<ReadonlyArray<Seen>>) =>
    serve(
      HttpApiBuilder.layer(ImageApis.CodexImages).pipe(
        Layer.provide(
          HttpApiBuilder.group(ImageApis.CodexImages, "images", (handlers) =>
            Effect.succeed(
              handlers.handleAll({
                generate: ({ payload, request }) =>
                  remember(seen, "generate", request, payload).pipe(Effect.as({ data: [{ b64_json: png }] as const })),
                edit: ({ payload, request }) =>
                  remember(seen, "edit", request, payload).pipe(Effect.as({ data: [{ b64_json: png }] as const })),
              }),
            ),
          ),
        ),
      ),
    )

  /** A stand-in for `codex app-server`: answers the handshake, then the token of a ChatGPT account, or none. */
  const fakeCodex = Effect.fnUntraced(function* (directory: string, signedIn: boolean) {
    const fs = yield* FileSystem.FileSystem
    const claims = Base64Url.encode(
      JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "account-1" } }),
    )
    const token = `header.${claims}.signature`
    const script = `${directory}/codex`
    yield* fs.writeFileString(
      script,
      [
        "#!/usr/bin/env bun",
        "for await (const line of console) {",
        "  const { id, method } = JSON.parse(line)",
        "  if (method === 'initialize') console.log(JSON.stringify({ id, result: { userAgent: 'fake' } }))",
        `  if (method === 'getAuthStatus') console.log(JSON.stringify({ id, result: ${signedIn ? `{ authMethod: 'chatgpt', authToken: '${token}' }` : "{ authMethod: null, authToken: null }"} }))`,
        "}",
      ].join("\n"),
    )
    yield* fs.chmod(script, 0o755)
    return { script, token }
  })

  it.effect("draws on a ChatGPT plan with the token Codex hands over, and its account", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { directory, reference } = yield* styled
      const { script, token } = yield* fakeCodex(directory, true)
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([])
      const credit = yield* withServer((origin) =>
        Effect.gen(function* () {
          const generator = yield* Generators.chatgpt({ baseUrl: origin, codex: script })
          expect(generator.id).toBe("chatgpt/gpt-image-2")
          return yield* generator.generate(ask([reference]), `${directory}/f.png`)
        }),
      ).pipe(Effect.provide(codexAnswering(seen)))
      expect(credit.credit).toBe("OpenAI's gpt-image-2, on a ChatGPT plan through Codex")
      expect(Generate.pngSize(yield* fs.readFile(`${directory}/f.png`))).toEqual({ width: 256, height: 256 })
      const [edit] = yield* Ref.get(seen)
      expect(edit?.endpoint).toBe("edit")
      expect(edit?.headers["authorization"]).toBe(`Bearer ${token}`)
      expect(edit?.headers["chatgpt-account-id"]).toBe("account-1")
      expect(edit?.headers["originator"]).toBe("corte")
      expect(edit?.payload).toEqual({
        prompt: "Image 1 as a fox Make the picture 1672 pixels wide and 941 pixels high (16:9).",
        model: "gpt-image-2",
        quality: "auto",
        size: "auto",
        background: "opaque",
        images: [{ image_url: `data:image/png;base64,${png}` }],
      })
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("says to sign in when Codex has no ChatGPT account", () =>
    Effect.gen(function* () {
      const { directory } = yield* styled
      const { script } = yield* fakeCodex(directory, false)
      const error = yield* Effect.flip(Generators.codexSignIn(script))
      expect(error).toMatchObject({ message: "Codex isn't signed in to a ChatGPT account", next: "codex login" })
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("runs a program of the user's with a JSON request, and credits it as the program says", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { directory, reference } = yield* styled
      const script = `${directory}/painter`
      yield* fs.writeFileString(
        script,
        [
          "#!/usr/bin/env bun",
          "const request = await Bun.file(process.argv[2]).json()",
          `await Bun.write(request.output, Buffer.from("${png}", "base64"))`,
          "await Bun.write(request.output + '.json', JSON.stringify(request))",
          `console.log("working…")`,
          `console.log(JSON.stringify({ credit: "my painter", license: "Mine" }))`,
        ].join("\n"),
      )
      yield* fs.chmod(script, 0o755)
      const generator = yield* Generators.program(script).pipe(Effect.provide(BunCrypto.layerDigest))
      expect(generator.id).toMatch(/^program\/painter\/[0-9a-f]{12}$/)
      const credit = yield* generator.generate(ask([reference]), `${directory}/e.png`)
      expect(credit).toEqual({ credit: "my painter", license: "Mine" })
      expect(JSON.parse(yield* fs.readFileString(`${directory}/e.png.json`))).toEqual({
        version: 1,
        prompt: "Image 1 as a fox",
        aspect: "16:9",
        background: "opaque",
        references: [reference.path],
        output: `${directory}/e.png`,
      })
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )
})
