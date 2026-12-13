import { component, type DrawnInput, type SizedTexture } from "@corte/core/Video"
import { painterNames } from "@corte/core/internal/world"
import { inputNode, isContent, isSized, Shutter, ShutterOptions, TimeAt } from "@corte/core/internal/view"
import * as Schema from "effect/Schema"
import * as View from "effect/ui/View"

// A root holds the drawings its surfaces are painted with in a view of its own: Effect UI tells the
// children of one view apart by name and key, and what a drawing shares, its size, is a child's to
// share. A view has one root, so only two inline worlds in one view can meet at one path, and then
// the error names the fix: "give each PaintedSpace its own `key`".
const painter = (name: string) =>
  component({ name, props: Schema.Struct({}), model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: {},
    parts: () => ({}),
  })
const painters = { view: painter(painterNames.view), space: painter(painterNames.space) }

/** The element a root's drawings sit in, and the prop that lists them in the same order. */
export const texturesTag = "textures"
export const texturesProp = "corte/textures"

const PaintScope = component({
  name: "PaintScope",
  model: Schema.Null,
  message: Schema.Never,
  props: Schema.Struct({
    part: Schema.Literals(["view", "space"]),
    key: Schema.String,
    drawings: Schema.Array(Schema.declare(isSized)),
  }),
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { part, key, drawings } = h.props
    const held = View.withContent(
      new View.ElementBuilder<never>(texturesTag).prop(texturesProp, drawings),
      drawings.map((texture, index) => inputNode<never>("", texture, String(index))),
    )
    return painters[part]<never, unknown>(h, { key, props: {}, view: () => held })
  },
})

export const hold = (
  part: "view" | "space",
  key: string,
  drawings: ReadonlyArray<SizedTexture<DrawnInput<never, unknown>>>,
) => PaintScope.view(null, { part, key, drawings })

// A camera samples the world under the same bounded clock as a video shutter.
// The GPU combines those worlds before applying the exposure curve once.
export const WorldSamples = component({
  name: "WorldSamples",
  model: Schema.Null,
  message: Schema.Never,
  props: Schema.Struct({
    name: Schema.String,
    key: Schema.String,
    options: ShutterOptions,
    held: Schema.declare(isContent),
  }),
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { name, key, held, options } = h.props
    return Shutter<never, unknown>(h, {
      key: JSON.stringify([name, key]),
      props: options,
      view: ({ exposures }) =>
        View.withContent(
          new View.ElementBuilder<never>("space-samples"),
          exposures.map((now, index) =>
            TimeAt<unknown, unknown>(h, { key: String(index), props: { now }, view: () => held }),
          ),
        ),
    })
  },
})
