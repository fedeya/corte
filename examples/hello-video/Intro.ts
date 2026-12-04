import { UiSchema } from "effect/ui"
import { Effect, Schema } from "effect"
import { Replay, Scene, Video } from "corte"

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
  /** The Model it starts from: the title as of the frame, once the recorded edits are replayed. */
  initialModel: IntroModel,
})
type IntroProps = typeof IntroProps.Type

export const IntroMessage = UiSchema.TaggedEnum({ UpdatedTitle: { title: Title } })
type IntroMessage = typeof IntroMessage.Type

const background = { x: 0, y: 0, width: video.width, height: video.height, radius: 0 } satisfies Scene.RectGeometry
const night = { fill: "#111525" } satisfies Scene.ShapeStyle
const mint = { fill: "#95F1C5" } satisfies Scene.ShapeStyle

const inset = { x: 72, y: 0 } satisfies Scene.Translation

/** Where the bar and the title are at `frame`, and how the title looks as it fades in. */
const motionAt = (frame: IntroFrame) => {
  const progress = frame / (video.durationInFrames - 1)
  const eased = 1 - (1 - progress) ** 3
  return {
    bar: { x: 0, y: 321, width: 44 + 198 * eased, height: 6, radius: 3 } satisfies Scene.RectGeometry,
    title: { x: 0, y: 272 + 31 * (1 - eased) } satisfies Scene.TextGeometry,
    titleStyle: { fontSize: 68, opacity: 0.38 + 0.62 * eased, fill: "#EAF6F5" } satisfies Scene.TextStyle,
  }
}

const IntroTitleProps = Schema.Struct({ title: Title, geometry: Scene.TextGeometry, style: Scene.TextStyle })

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
        .translateBy(inset)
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
  const modelAt = Replay.prepare({
    component: Intro,
    initialProps,
    events: titleEdits.map(({ frame, title }) => ({ frame, message: IntroMessage.UpdatedTitle({ title }) })),
  })
  const propsAt = (frame: IntroFrame) =>
    modelAt(frame).pipe(Effect.map((model): IntroProps => ({ frame, initialModel: model })))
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
          translate: inset,
          children: [
            Scene.Rect({ ...motion.bar, ...mint }),
            Scene.Text({ ...motion.title, ...motion.titleStyle, text: model.title }),
          ],
        }),
      ],
    }),
  })
}
