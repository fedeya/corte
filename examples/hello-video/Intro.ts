import { UiSchema } from "effect/ui"
import { Effect, Schema } from "effect"
import { Scene, Video } from "corte"
import { titleAt } from "./settings.ts"

export const video = { width: 960, height: 540, fps: 30, durationInFrames: 30 }

export const IntroFrame = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: video.durationInFrames - 1 })).pipe(
  Schema.brand("IntroFrame"),
)
export type IntroFrame = typeof IntroFrame.Type

const Title = Scene.PlainText.check(Schema.isMinLength(1))
/** What edits change: the title. The frame isn't the intro's to keep, so it isn't here. */
const IntroModel = Schema.Struct({ title: Title })
type IntroModel = typeof IntroModel.Type

const IntroProps = Schema.Struct({
  /** The frame to draw, which whoever draws the intro decides. */
  frame: IntroFrame,
  /** The Model it starts from: the title as of the frame, the last edit made by then. */
  initialModel: IntroModel,
})
type IntroProps = typeof IntroProps.Type

export const IntroMessage = UiSchema.TaggedEnum({ UpdatedTitle: { title: Title } })
type IntroMessage = typeof IntroMessage.Type

const background = { width: video.width, height: video.height } satisfies Scene.Geometry
const night = { fill: "#111525" } satisfies Scene.ShapeStyle
const mint = { fill: "#95F1C5", radius: 3 } satisfies Pick<Scene.Rect, "fill" | "radius">

const inset = { x: 72, y: 0 } satisfies Scene.Position

/** Where the bar and the title are at `frame`, and how the title looks as it fades in. */
const motionAt = (frame: IntroFrame) => {
  const progress = frame / (video.durationInFrames - 1)
  const eased = 1 - (1 - progress) ** 3
  return {
    bar: { at: { x: 0, y: 321 }, width: 44 + 198 * eased, height: 6 } satisfies Scene.Geometry,
    title: { at: { x: 0, y: 272 + 31 * (1 - eased) }, anchor: { y: "baseline" } } satisfies TitleGeometry,
    titleStyle: { fontSize: 68, opacity: 0.38 + 0.62 * eased, fill: "#EAF6F5" } satisfies TitleStyle,
  }
}

/** Where the title goes: pinned at a point, by its first line's baseline. */
const TitleGeometry = Schema.Struct({ at: Scene.Position, anchor: Scene.Anchor })
type TitleGeometry = typeof TitleGeometry.Type
/** How the title looks, and how much of it shows. */
const TitleStyle = Schema.Struct({ ...Scene.TextStyle.fields, opacity: Scene.Effects.fields.opacity })
type TitleStyle = typeof TitleStyle.Encoded

const IntroTitleProps = Schema.Struct({ title: Title, geometry: TitleGeometry, style: TitleStyle })

const IntroTitle = Video.component({
  name: "IntroTitle",
  props: IntroTitleProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.label.geometry(h.props.geometry).style(h.props.style).children(h.props.title),
})

export const Intro = Video.component({
  name: "Intro",
  props: IntroProps,
  model: IntroModel,
  message: IntroMessage,
}).make({
  init: ({ props }) => props.initialModel,
  update: { UpdatedTitle: ($, { title }) => $.evolve({ title }) },
  view: (h, model) => {
    const motion = motionAt(h.props.frame)
    return h.group(
      h.rect.geometry(background).style(night),
      h.group
        .geometry({ at: inset })
        .children(
          h.rect.geometry(motion.bar).style(mint),
          IntroTitle(h, { props: { title: model.title, geometry: motion.title, style: motion.titleStyle } }),
        ),
    )
  },
})

const IntroInput = Schema.Struct({
  title: Title,
  titleEdits: Schema.Array(Schema.Struct({ frame: IntroFrame, title: Title })),
})

const decodeInput = Schema.decodeUnknownEffect(IntroInput, { onExcessProperty: "error" })

export const prepareIntro = Effect.fn("Intro.prepare")(function* (input: unknown) {
  const { title, titleEdits } = yield* decodeInput(input)
  const initialProps = Object.freeze({ frame: IntroFrame.make(0), initialModel: Object.freeze({ title }) })
  const at = titleAt(title, titleEdits)
  const propsAt = (frame: IntroFrame): IntroProps => ({ frame, initialModel: { title: at(frame) } })
  return { initialProps, propsAt }
})

export const direct = (frame: IntroFrame, model: IntroModel): Scene.Frame => {
  const motion = motionAt(frame)
  return Scene.Frame({
    width: video.width,
    height: video.height,
    root: Scene.Group({
      children: [
        Scene.Rect({ ...background, ...night }),
        Scene.Group({
          at: inset,
          children: [
            Scene.Rect({ ...motion.bar, ...mint }),
            Scene.Text({ ...motion.title, ...motion.titleStyle, text: model.title }),
          ],
        }),
      ],
    }),
  })
}
