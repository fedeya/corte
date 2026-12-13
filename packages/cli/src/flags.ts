import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Stdio from "effect/Stdio"
import * as Stream from "effect/Stream"
import * as Argument from "effect/cli/Argument"
import * as CliError from "effect/cli/CliError"
import * as Flag from "effect/cli/Flag"
import * as GlobalFlag from "effect/cli/GlobalFlag"
import * as Primitive from "effect/cli/Primitive"
import * as Movie from "@corte/core/Movie"
import * as Still from "@corte/core/internal/still"
import * as Region from "./reading/region.ts"
import * as Position from "./reading/position.ts"

// The flags more than one command takes: the film and its input, when, where to, drawn how.

export const rasterDevices = ["auto", "cpu", "gpu"] as const
export const RasterDevice = GlobalFlag.Setting("raster-device")({
  flag: Flag.Literals("raster-device", rasterDevices).pipe(
    Flag.withDescription("Where Skia draws. Overrides CORTE_RASTER_DEVICE, which defaults to auto."),
    Flag.optional,
  ),
})

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Json))

// A valid JSON value wins over a file of the same name. Prefix the path with ./ to
// disambiguate. Keep syntax errors for broken objects, arrays and quoted strings.
const readInput = Effect.fnUntraced(function* (value: string) {
  const invalid = (expected: string) => new CliError.InvalidValue({ kind: "flag", option: "input", value, expected })
  const parse = (source: string, text: string) =>
    decodeJson(text).pipe(Effect.mapError((error) => invalid(`valid JSON in ${source}. ${error.message}`)))

  if (value === "-") {
    const text = yield* Stdio.Stdio.use(({ stdin }) => stdin.pipe(Stream.decodeText(), Stream.mkString)).pipe(
      Effect.mapError((error) => invalid(`readable stdin. ${error.message}`)),
    )
    return yield* parse("stdin", text)
  }
  return yield* parse("--input", value).pipe(
    Effect.catch((error) => {
      return Primitive.FileText.parse(value).pipe(
        Effect.mapError((message) =>
          /^\s*[[{"]/.test(value) ? error : invalid(`JSON, a JSON file or - for stdin. ${message}`),
        ),
        Effect.flatMap((text) => parse(value, text)),
      )
    }),
  )
})

export const sourceArgs = {
  film: Argument.File("film", { mustExist: true }).pipe(
    Argument.withDescription("Local TypeScript module exporting a film as default, `export default Film.entry(film)`"),
  ),
  input: Flag.String("input").pipe(
    Flag.withMetavar("json|file|-"),
    Flag.withDescription("Film props as inline JSON, a JSON file path or - for stdin. Defaults to {}."),
    Flag.mapEffect(readInput),
    Flag.optional,
  ),
  nest: Flag.String("nest").pipe(
    Flag.withDescription(
      "Work on one nest the film lays out, by the name Film.nest gave it: at its size, in its own time, with its own shots",
    ),
    Flag.optional,
  ),
}

export const at = Flag.String("at").pipe(
  Flag.withSchema(Position.PositionText),
  Flag.withDescription("Where: a zero-based frame (48), seconds (1.6s) or a timecode (00:00:01:18)"),
)
export const namedShot = Flag.String("shot").pipe(
  Flag.withDescription(
    "Only one shot, by its key, which is its view's name unless Film.shot gave it one; frames then count from its start",
  ),
  Flag.optional,
)
export const stillPath = Flag.File("output").pipe(
  Flag.withSchema(
    Schema.String.check(
      Schema.isPattern(Still.pattern, { message: "The picture's name must end in .png, .jpg, .jpeg or .webp" }),
    ),
  ),
  Flag.withDescription(
    "Path for the picture: .png (keeps transparency), .jpg or .jpeg (smallest; transparency shows black, as in an MP4), or .webp (small, keeps transparency)",
  ),
)
export const quality = Flag.Int("quality").pipe(
  Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  Flag.withDescription(
    `How a .jpg or .webp trades size for detail, from 1 to 100 (default ${Still.defaultQuality}); a PNG is lossless`,
  ),
  Flag.optional,
)
export const loudness = Flag.Finite("loudness").pipe(
  Flag.withSchema(Movie.Loudness),
  Flag.withDescription(
    "Target integrated loudness for the whole mix in LUFS (-14 for video, -16 for podcasts, -23 for broadcast). The render reports the final levels after peak protection.",
  ),
  Flag.optional,
)

export const range = Flag.String("range").pipe(
  Flag.withSchema(Position.RangeText),
  Flag.withDescription(
    "Only start up to end, not counting it (local to --shot): frames, seconds or timecodes, 120:480, 1s:3.5s",
  ),
  Flag.optional,
)

export const focus = Flag.String("focus").pipe(
  Flag.map((text): ReadonlyArray<string> => text.split(",").map((name) => name.trim())),
  Flag.withDescription(
    "Crop round the views named, comma separated (Hand,Hose), wherever they are on each frame, scaled up when small",
  ),
  Flag.optional,
)
export const region = Flag.String("region").pipe(
  Flag.withSchema(Region.RegionText),
  Flag.withDescription(
    "Crop to a region of the frame, width x height + x + y in its pixels (560x420+0+340, 560 wide and 420 high from x 0 and y 340), for a part no view holds; scaled up when small",
  ),
  Flag.optional,
)
