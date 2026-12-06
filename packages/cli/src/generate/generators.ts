import * as Config from "effect/Config"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Digest from "effect/crypto/Digest"
import * as Base64 from "effect/encoding/Base64"
import * as Base64Url from "effect/encoding/Base64Url"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpApiClient from "effect/http-api/HttpApiClient"
import { type Aspect, type Credit, GenerateError, Generator, type Request } from "./pictures.ts"
import * as ImageApis from "./image-apis.ts"
import * as Machine from "./machine.ts"

// The generators corte knows: OpenAI's and Google's image APIs, each on the user's own key, and any
// program of the user's that speaks corte's protocol. Model names change every few months: these
// defaults follow the providers' docs as of December 2026, and --model picks another.

const failed = (message: string) => (cause: unknown) => new GenerateError({ message, cause })

const mimeOf = (file: string) => {
  const extension = file.toLowerCase().split(".").pop()
  return extension === "png"
    ? "image/png"
    : extension === "jpg" || extension === "jpeg"
      ? "image/jpeg"
      : extension === "webp"
        ? "image/webp"
        : undefined
}

const mimes = (request: Request) =>
  Effect.forEach(request.references, (reference) => {
    const mime = mimeOf(reference.path)
    return mime === undefined
      ? Effect.fail(new GenerateError({ message: `References must be PNG, JPEG or WebP: ${reference.path}` }))
      : Effect.succeed({ mime, data: Base64.encode(reference.bytes) })
  })

const decodeBase64 = (data: string, provider: string) =>
  Effect.mapError(Effect.fromResult(Base64.decode(data)), failed(`${provider} sent an image corte can't decode`))

/** The provider's own words when it refused, else what went wrong on the way. */
const refused = (provider: string) => (cause: unknown) =>
  new GenerateError({
    message: ImageApis.isRefusal(cause)
      ? `${provider} refused: ${cause.error.message}`
      : `Cannot get an image from ${provider}`,
    cause,
  })

const key = (name: string, provider: string) =>
  Config.Redacted(name).pipe(
    Effect.mapError(
      (cause) => new GenerateError({ message: `${provider} needs an API key`, next: `export ${name}=…`, cause }),
    ),
  )

const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

// OpenAI's GPT image models: gpt-image-2 and later take any size in multiples of 16, from 1:3 to 3:1.
const openaiSizes: Record<Aspect, string> = {
  "1:1": "1536x1536",
  "3:2": "1824x1216",
  "2:3": "1216x1824",
  "4:3": "1664x1248",
  "3:4": "1248x1664",
  "16:9": "2048x1152",
  "9:16": "1152x2048",
}
// Earlier models take three sizes only.
const openaiLegacySizes: Record<Aspect, string> = {
  "1:1": "1024x1024",
  "3:2": "1536x1024",
  "2:3": "1024x1536",
  "4:3": "1536x1024",
  "3:4": "1024x1536",
  "16:9": "1536x1024",
  "9:16": "1024x1536",
}

export interface ProviderOptions {
  readonly apiKey: Redacted.Redacted
  readonly model?: string | undefined
  readonly baseUrl?: string | undefined
}

/**
 * OpenAI's Images API: `generations` from a prompt, `edits` when there are references, sent as
 * data URLs. Every input image is read at high fidelity by gpt-image-2 and later.
 */
export const openai = Effect.fnUntraced(function* (options: ProviderOptions) {
  const model = options.model ?? "gpt-image-2.6-sunburst"
  const baseUrl = options.baseUrl ?? "https://api.openai.com/v1"
  const client = yield* HttpApiClient.make(ImageApis.OpenAIImages, {
    baseUrl,
    transformClient: HttpClient.mapRequest(HttpClientRequest.bearerToken(options.apiKey)),
  })
  return Generator.of({
    id: `openai/${model}`,
    recipient: `OpenAI (${hostOf(baseUrl)}), on the account of OPENAI_API_KEY`,
    generate: Effect.fnUntraced(function* (request, output) {
      const fs = yield* FileSystem.FileSystem
      const flexible = /^gpt-image-[2-9]/.test(model) || model === "chatgpt-image-latest"
      const references = yield* mimes(request)
      const common = {
        model,
        prompt: request.prompt,
        size: (flexible ? openaiSizes : openaiLegacySizes)[request.aspect],
        background: request.background,
        output_format: "png",
        n: 1,
      } as const
      const [first, ...rest] = references.map(({ mime, data }) => ({ image_url: `data:${mime};base64,${data}` }))
      const answer = yield* (
        first === undefined
          ? client.generate({ payload: common })
          : client.edit({ payload: { ...common, images: [first, ...rest] } })
      ).pipe(Effect.mapError(refused("OpenAI")))
      yield* fs
        .writeFile(output, yield* decodeBase64(answer.data[0].b64_json, "OpenAI"))
        .pipe(Effect.mapError(failed(`Cannot write ${output}`)))
      const credit: Credit = {
        credit: `OpenAI's ${model} (Images API)`,
        license: "Machine-generated; OpenAI's terms apply",
      }
      return credit
    }),
  })
})

/**
 * Google's Gemini API, through its Interactions endpoint: text and up to 14 references in, one
 * image out, at 2K. Gemini can't make a transparent background, and marks its images with SynthID.
 */
export const gemini = Effect.fnUntraced(function* (options: ProviderOptions) {
  const model = options.model ?? "gemini-nano-banana-2.1"
  const baseUrl = options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"
  const client = yield* HttpApiClient.make(ImageApis.GeminiInteractions, {
    baseUrl,
    transformClient: HttpClient.mapRequest(
      HttpClientRequest.setHeader("x-goog-api-key", Redacted.value(options.apiKey)),
    ),
  })
  return Generator.of({
    id: `gemini/${model}`,
    recipient: `Google (${hostOf(baseUrl)}), on the account of GEMINI_API_KEY`,
    generate: Effect.fnUntraced(function* (request, output) {
      const fs = yield* FileSystem.FileSystem
      if (request.background === "transparent") {
        return yield* new GenerateError({
          message: "Gemini can't make a transparent background: ask for a plain one, or use another generator",
        })
      }
      const references = yield* mimes(request)
      const answer = yield* client
        .create({
          payload: {
            model,
            input: [
              { type: "text", text: request.prompt },
              ...references.map(({ mime, data }) => ({ type: "image" as const, mime_type: mime, data })),
            ],
            response_format: { type: "image", aspect_ratio: request.aspect, image_size: "2K", mime_type: "image/png" },
          },
        })
        .pipe(Effect.mapError(refused("Gemini")))
      const image =
        answer.output_image?.data ??
        (answer.steps ?? []).flatMap((step) => step.content ?? []).filter(ImageApis.isGeminiImage)[0]?.data
      if (image === undefined) return yield* new GenerateError({ message: "Gemini answered without an image" })
      yield* fs
        .writeFile(output, yield* decodeBase64(image, "Gemini"))
        .pipe(Effect.mapError(failed(`Cannot write ${output}`)))
      const credit: Credit = {
        credit: `Google's ${model} (Gemini API)`,
        license: "Machine-generated, marked with SynthID; Google's terms apply",
      }
      return credit
    }),
  })
})

// A ChatGPT plan, through Codex: Codex owns the sign-in, and `codex app-server` hands over a fresh
// token, as it does for other tools; corte never reads Codex's files. The pictures come from the
// images endpoints Codex itself calls, which OpenAI doesn't document: they may change.

const AuthAnswer = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.Literal(2),
    result: Schema.Struct({ authMethod: Schema.NullOr(Schema.String), authToken: Schema.NullOr(Schema.String) }),
  }),
)
const decodeAuthAnswer = Schema.decodeUnknownOption(AuthAnswer)
const Claims = Schema.fromJsonString(
  Schema.Struct({ "https://api.openai.com/auth": Schema.Struct({ chatgpt_account_id: Schema.String }) }),
)

/** What Codex says of its sign-in, the token included when asked; none when Codex isn't there. */
const askCodex = Effect.fn("Generators.askCodex")(function* (codex: string, includeToken: boolean) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const requests = [
    {
      method: "initialize",
      id: 1,
      params: { clientInfo: { name: "corte", title: "corte", version: "0.0.0" }, capabilities: null },
    },
    { method: "initialized" },
    { method: "getAuthStatus", id: 2, params: { includeToken, refreshToken: includeToken } },
  ].map((request) => `${JSON.stringify(request)}\n`)
  // The server reads until its input ends, so the input stays open until the answer is in.
  const child = yield* spawner
    .spawn(
      ChildProcess.make(codex, ["app-server"], {
        stdin: Stream.concat(Stream.encodeText(Stream.fromIterable(requests)), Stream.never),
        stderr: "ignore",
      }),
    )
    .pipe(
      Effect.mapError(
        (cause) =>
          new GenerateError({
            message: "ChatGPT pictures come through Codex, which isn't installed",
            next: "brew install --cask codex && codex login",
            cause,
          }),
      ),
    )
  const answer = yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.map((line) => decodeAuthAnswer(line)),
    Stream.filter(Option.isSome),
    Stream.runHead,
    Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: () => Effect.succeedNone }),
    Effect.mapError(failed("Codex stopped before it answered")),
  )
  return Option.map(Option.flatten(answer), (found) => found.result)
}, Effect.scoped)

/** Whether Codex is there and signed in to a ChatGPT account. */
export const codexSignedIn = (codex: string) =>
  askCodex(codex, false).pipe(
    Effect.map((status) => Option.isSome(status) && status.value.authMethod === "chatgpt"),
    Effect.orElseSucceed(() => false),
  )

/** The token of the ChatGPT account Codex is signed in to, refreshed by Codex, and its account's id. */
export const codexSignIn = Effect.fn("Generators.codexSignIn")(function* (codex: string) {
  const status = yield* askCodex(codex, true)
  const token = Option.flatMap(status, (found) =>
    found.authMethod === "chatgpt" ? Option.fromNullishOr(found.authToken) : Option.none(),
  )
  if (Option.isNone(token)) {
    return yield* new GenerateError({ message: "Codex isn't signed in to a ChatGPT account", next: "codex login" })
  }
  const claims = yield* Effect.fromResult(Base64Url.decodeString(token.value.split(".")[1] ?? "")).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Claims)),
    Effect.mapError(failed("Codex's token doesn't name a ChatGPT account")),
  )
  return { token: Redacted.make(token.value), account: claims["https://api.openai.com/auth"].chatgpt_account_id }
})

// The backend makes about 1.57 megapixels and reads the shape from the prompt.
const codexSizes: Record<Aspect, string> = {
  "1:1": "1254x1254",
  "3:2": "1536x1024",
  "2:3": "1024x1536",
  "4:3": "1448x1086",
  "3:4": "1086x1448",
  "16:9": "1672x941",
  "9:16": "941x1672",
}

/**
 * OpenAI's gpt-image-2 on the user's ChatGPT plan, through the backend Codex calls, with a token
 * Codex gives: no API key. References go as data URLs to its `edits`.
 */
export const chatgpt = Effect.fnUntraced(function* (
  options: {
    readonly baseUrl?: string | undefined
    /** The Codex command, `codex` on the PATH unless told otherwise. */
    readonly codex?: string | undefined
  } = {},
) {
  const baseUrl = options.baseUrl ?? "https://chatgpt.com/backend-api/codex"
  const codex = options.codex ?? "codex"
  const http = yield* HttpClient.HttpClient
  return Generator.of({
    id: "chatgpt/gpt-image-2",
    recipient: "OpenAI, on the ChatGPT plan Codex is signed in to",
    generate: Effect.fnUntraced(function* (request, output) {
      const fs = yield* FileSystem.FileSystem
      const { token, account } = yield* codexSignIn(codex)
      const client = yield* HttpApiClient.makeWith(ImageApis.CodexImages, {
        baseUrl,
        httpClient: http.pipe(
          HttpClient.mapRequest((outgoing) =>
            outgoing.pipe(
              HttpClientRequest.bearerToken(token),
              HttpClientRequest.setHeader("ChatGPT-Account-Id", account),
              HttpClientRequest.setHeader("originator", "corte"),
            ),
          ),
        ),
      })
      const [width, height] = codexSizes[request.aspect].split("x")
      const common = {
        prompt: `${request.prompt} Make the picture ${width} pixels wide and ${height} pixels high (${request.aspect}).`,
        model: "gpt-image-2",
        quality: "auto",
        size: "auto",
        background: request.background,
      } as const
      const references = yield* mimes(request)
      const [first, ...rest] = references.map(({ mime, data }) => ({ image_url: `data:${mime};base64,${data}` }))
      const answer = yield* (
        first === undefined
          ? client.generate({ payload: common })
          : client.edit({ payload: { ...common, images: [first, ...rest] } })
      ).pipe(Effect.mapError(refused("ChatGPT")))
      yield* fs
        .writeFile(output, yield* decodeBase64(answer.data[0].b64_json, "ChatGPT"))
        .pipe(Effect.mapError(failed(`Cannot write ${output}`)))
      const credit: Credit = {
        credit: "OpenAI's gpt-image-2, on a ChatGPT plan through Codex",
        license: "Machine-generated; OpenAI's terms apply",
      }
      return credit
    }),
  })
})

const ProgramCredit = Schema.fromJsonString(Schema.Struct({ credit: Schema.String, license: Schema.String }))

/**
 * Any program of the user's: corte runs it with the path of a JSON request,
 * `{ version: 1, prompt, aspect, background, references: [paths], output }`, and it writes a PNG at
 * `output`. On its last line of output it may say how to credit the picture: `{ "credit", "license" }`.
 */
export const program = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const executable = path.resolve(file)
  const digest = yield* Digest.Digest
  const contents = yield* fs.readFile(executable).pipe(Effect.mapError(failed(`Cannot read the generator ${file}`)))
  const version = (yield* digest.digestHex(Digest.sha256, contents)).slice(0, 12)
  return Generator.of({
    id: `program/${path.basename(executable)}/${version}`,
    recipient: `the program ${file}, and whatever service it sends them to`,
    generate: Effect.fnUntraced(function* (request, output) {
      const folder = yield* fs
        .makeTempDirectoryScoped({ prefix: "corte-generate-" })
        .pipe(Effect.mapError(failed("Cannot make a folder for the request")))
      const asked = path.join(folder, "request.json")
      yield* fs
        .writeFileString(
          asked,
          JSON.stringify(
            {
              version: 1,
              prompt: request.prompt,
              aspect: request.aspect,
              background: request.background,
              references: request.references.map((reference) => reference.path),
              output,
            },
            null,
            2,
          ),
        )
        .pipe(Effect.mapError(failed("Cannot write the request")))
      const ran = yield* Machine.run(executable, [asked]).pipe(
        Effect.mapError(failed(`Cannot run ${file}: is it executable?`)),
      )
      if (ran.code !== 0) {
        return yield* new GenerateError({
          message: `${file} failed (exit code ${ran.code}):\n${Machine.tail(`${ran.stdout}\n${ran.stderr}`)}`,
        })
      }
      const last = ran.stdout.trim().split("\n").pop() ?? ""
      const said = Schema.decodeOption(ProgramCredit)(last)
      const credit: Credit = Option.getOrElse(said, () => ({
        credit: `the program ${path.basename(executable)}`,
        license: "Machine-generated; check the terms of the service behind it",
      }))
      return credit
    }, Effect.scoped),
  })
})

/** What `--with` can name besides a program's path. */
export const providers = ["auto", "openai", "gemini", "chatgpt"] as const

/**
 * The generator `--with` names: a provider, or a program's path. `auto` takes the first that's
 * ready: an OpenAI key, a Gemini key, then a ChatGPT plan through a signed-in Codex.
 */
export const choose = (choice: string, model: string | undefined) =>
  Layer.effect(
    Generator,
    Effect.gen(function* () {
      if (choice === "openai") {
        return yield* openai({ apiKey: yield* key("OPENAI_API_KEY", "OpenAI"), model, baseUrl: yield* baseUrl })
      }
      if (choice === "gemini") return yield* gemini({ apiKey: yield* key("GEMINI_API_KEY", "Gemini"), model })
      if (choice === "chatgpt") return yield* chatgpt()
      if (choice !== "auto") return yield* program(choice)
      const openaiKey = yield* Config.option(Config.Redacted("OPENAI_API_KEY")).pipe(
        Effect.orElseSucceed(() => Option.none()),
      )
      if (Option.isSome(openaiKey)) return yield* openai({ apiKey: openaiKey.value, model, baseUrl: yield* baseUrl })
      const geminiKey = yield* Config.option(Config.Redacted("GEMINI_API_KEY")).pipe(
        Effect.orElseSucceed(() => Option.none()),
      )
      if (Option.isSome(geminiKey)) return yield* gemini({ apiKey: geminiKey.value, model })
      if (yield* codexSignedIn("codex")) return yield* chatgpt()
      return yield* new GenerateError({
        message: "No image generator is ready: no OPENAI_API_KEY, no GEMINI_API_KEY, and no Codex signed in to ChatGPT",
        next: "codex login (a ChatGPT plan), or export OPENAI_API_KEY=… or GEMINI_API_KEY=…, or pass --with <program>",
      })
    }),
  )

// OpenAI's SDKs read OPENAI_BASE_URL too: a proxy, or a service that speaks the same API.
const baseUrl = Config.option(Config.String("OPENAI_BASE_URL")).pipe(
  Effect.map(Option.getOrUndefined),
  Effect.orElseSucceed(() => undefined),
)
