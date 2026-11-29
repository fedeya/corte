import { UiSchema } from "@effect/ui"
import { Effect, Schema } from "effect"
import { Replay, Scene, Video } from "corte"

export const video = { width: 960, height: 540, fps: 30, durationInFrames: 30 }

export const IntroFrame = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: video.durationInFrames - 1 }))
  .pipe(Schema.brand("IntroFrame"))
export type IntroFrame = typeof IntroFrame.Type

const Title = Scene.PlainText.check(Schema.isMinLength(1))
const IntroModel = Schema.Struct({
  frame: IntroFrame,
  title: Title,
})
type IntroModel = typeof IntroModel.Type

const IntroProps = Schema.Struct({ initialModel: IntroModel })
type IntroProps = typeof IntroProps.Type

export const IntroMessage = UiSchema.TaggedEnum({
  RequestedSeek: { frame: IntroFrame },
  UpdatedTitle: { title: Title },
})
type IntroMessage = typeof IntroMessage.Type

const background = {
  x: 0,
  y: 0,
  width: video.width,
  height: video.height,
  radius: 0,
  fill: "#111525",
} satisfies Scene.RectPaint

const inset = { x: 72, y: 0 } satisfies Scene.Translation

const paintAt = (frame: IntroFrame) => {
  const progress = frame / (video.durationInFrames - 1)
  const eased = 1 - (1 - progress) ** 3
  return {
    bar: { x: 0, y: 321, width: 44 + 198 * eased, height: 6, radius: 3, fill: "#95F1C5" },
    title: { x: 0, y: 272 + 31 * (1 - eased), fontSize: 68, opacity: 0.38 + 0.62 * eased, fill: "#EAF6F5" },
  }
}

const IntroTitleProps = Schema.Struct({ title: Title, paint: Scene.TextPaint })

const IntroTitle = Video.component({
  name: "IntroTitle",
  props: IntroTitleProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.label.paint(h.props.paint).children(h.props.title),
})

export const Intro = Video.component({
  name: "Intro",
  props: IntroProps,
  model: IntroModel,
  message: IntroMessage,
}).make({
  init: ({ props }) => props.initialModel,
  update: {
    RequestedSeek: ($, { frame }) => $.evolve({ frame }),
    UpdatedTitle: ($, { title }) => $.evolve({ title }),
  },
  view: (h, model) => {
    const paint = paintAt(model.frame)
    return h.group(
      h.rect.paint(background),
      h.group.translateBy(inset).children(
        h.rect.paint(paint.bar),
        IntroTitle(h, { props: { title: model.title, paint: paint.title } }),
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
  const initialProps = Object.freeze({
    initialModel: Object.freeze({ frame: IntroFrame.make(0), title }),
  })
  const modelAt = Replay.prepare({
    component: Intro,
    initialProps,
    events: titleEdits.map(({ frame, title }) => ({ frame, message: IntroMessage.UpdatedTitle({ title }) })),
    seek: (frame): IntroMessage => IntroMessage.RequestedSeek({ frame }),
  })
  const propsAt = (frame: IntroFrame) => modelAt(frame).pipe(Effect.map((model): IntroProps => ({ initialModel: model })))
  return { initialProps, propsAt }
})

export const direct = (model: IntroModel): Scene.Frame => {
  const paint = paintAt(model.frame)
  return Scene.frame(video, Scene.group([
    Scene.rect(background),
    Scene.group([
      Scene.rect(paint.bar),
      Scene.text(paint.title, model.title),
    ], inset),
  ]))
}
