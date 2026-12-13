import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"

export const sameFile = (a: string | URL, b: string | URL) => typeof a === typeof b && String(a) === String(b)

// A string path can itself look like a URL. Keep the distinction when a shot
// encodes its props as JSON, so the view opens the same file as the timeline.
export const FileSource = Schema.Union([
  Schema.String,
  Schema.Struct({ url: Schema.URLFromString }).pipe(
    Schema.decodeTo(
      Schema.URL,
      SchemaTransformation.transform({ decode: ({ url }) => url, encode: (url) => ({ url }) }),
    ),
  ),
])
