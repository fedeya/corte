import * as Schema from "effect/Schema"
import * as Argument from "effect/cli/Argument"
import * as Flag from "effect/cli/Flag"
import * as GlobalFlag from "effect/cli/GlobalFlag"
import * as Movie from "@corte/core/Movie"
import * as Still from "@corte/core/internal/still"
import * as Position from "./reading/position.ts"

// The flags more than one command takes: the film and its input, when, where to, drawn how.

export const rasterDevices = ["auto", "cpu", "gpu"] as const
export const RasterDevice = GlobalFlag.Setting("raster-device")({
  flag: Flag.Literals("raster-device", rasterDevices).pipe(
    Flag.withDescription("Where Skia draws. Overrides CORTE_RASTER_DEVICE, which defaults to auto."),
    Flag.optional,
  ),
})

export const sourceArgs = {
  film: Argument.File("film", { mustExist: true }).pipe(
    Argument.withDescription("Local TypeScript module exporting a film as default, `export default Film.entry(film)`"),
  ),
  input: Flag.FileSchema("input", Schema.Json, { format: "json" }).pipe(
    Flag.withDescription("JSON for the film's props, which its `props` Schema decodes; without it, {}"),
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
    "Deliver the sound at this integrated loudness, in LUFS: -14 as video platforms play it, -16 for podcasts, -23 for broadcast; without it, as mixed",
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
