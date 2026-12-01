import * as Schema from "effect/Schema"
import * as HttpApi from "effect/http-api/HttpApi"
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint"
import * as HttpApiGroup from "effect/http-api/HttpApiGroup"
import * as HttpApiSchema from "effect/http-api/HttpApiSchema"

// The part of each provider's HTTP API that corte calls, as schemas: the generators call them
// through a client derived from these definitions, and the tests serve the same definitions.
// From the providers' docs as of December 2026.

/** What OpenAI and Google both answer when they refuse a request. */
export const Refusal = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) })
export type Refusal = typeof Refusal.Type
export const isRefusal = Schema.is(Refusal)

const refusals = [400, 401, 403, 404, 408, 409, 413, 422, 429, 500, 502, 503, 504].map((code) =>
  Refusal.pipe(HttpApiSchema.status(code)),
)

// OpenAI's Images API: `generations` from a prompt, `edits` from a prompt and up to 16 images.

const Background = Schema.Literals(["opaque", "transparent", "auto"])

export const Generation = Schema.Struct({
  model: Schema.String,
  prompt: Schema.String,
  size: Schema.String,
  background: Background,
  output_format: Schema.Literal("png"),
  n: Schema.Int,
})

export const Edit = Schema.Struct({
  ...Generation.fields,
  /** HTTPS URLs or `data:` URLs. */
  images: Schema.NonEmptyArray(Schema.Struct({ image_url: Schema.String })),
})

/** GPT image models always answer with base64. */
export const Images = Schema.Struct({ data: Schema.NonEmptyArray(Schema.Struct({ b64_json: Schema.String })) })

export class OpenAIImages extends HttpApi.make("openai-images").add(
  HttpApiGroup.make("images", { topLevel: true }).add(
    HttpApiEndpoint.post("generate", "/images/generations", { payload: Generation, success: Images, error: refusals }),
    HttpApiEndpoint.post("edit", "/images/edits", { payload: Edit, success: Images, error: refusals }),
  ),
) {}

// Google's Gemini API, through its Interactions endpoint: text and images in, an image out.

export const Part = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
  Schema.Struct({ type: Schema.Literal("image"), mime_type: Schema.String, data: Schema.String }),
])

export const Interaction = Schema.Struct({
  model: Schema.String,
  input: Schema.Array(Part),
  response_format: Schema.Struct({
    type: Schema.Literal("image"),
    aspect_ratio: Schema.String,
    image_size: Schema.Literals(["512px", "1K", "2K", "4K"]),
    mime_type: Schema.Literals(["image/png", "image/jpeg"]),
  }),
})

export const GeminiImage = Schema.Struct({ type: Schema.Literal("image"), data: Schema.String })
export const isGeminiImage = Schema.is(GeminiImage)

/** The image comes back in a `model_output` step; the SDKs also read it from `output_image`. */
export const InteractionReply = Schema.Struct({
  output_image: Schema.optionalKey(Schema.Struct({ data: Schema.String })),
  steps: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        type: Schema.optionalKey(Schema.String),
        content: Schema.optionalKey(Schema.Array(Schema.Unknown)),
      }),
    ),
  ),
})

export class GeminiInteractions extends HttpApi.make("gemini-interactions").add(
  HttpApiGroup.make("interactions", { topLevel: true }).add(
    HttpApiEndpoint.post("create", "/interactions", {
      payload: Interaction,
      success: InteractionReply,
      error: refusals,
    }),
  ),
) {}

// The images endpoints of the backend Codex itself calls for a ChatGPT plan. It is not a public
// API: it takes the shape of OpenAI's Images API, makes about 1.57 megapixels whatever size is
// asked, and reads the shape from the prompt.

export const CodexGeneration = Schema.Struct({
  prompt: Schema.String,
  model: Schema.String,
  quality: Schema.Literal("auto"),
  size: Schema.Literal("auto"),
  background: Background,
})

export const CodexEdit = Schema.Struct({
  ...CodexGeneration.fields,
  images: Schema.NonEmptyArray(Schema.Struct({ image_url: Schema.String })),
})

export class CodexImages extends HttpApi.make("codex-images").add(
  HttpApiGroup.make("images", { topLevel: true }).add(
    HttpApiEndpoint.post("generate", "/images/generations", {
      payload: CodexGeneration,
      success: Images,
      error: refusals,
    }),
    HttpApiEndpoint.post("edit", "/images/edits", { payload: CodexEdit, success: Images, error: refusals }),
  ),
) {}
