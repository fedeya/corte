import { Animation, Film, GoogleFonts, Pixels, Video } from "corte-video"
import { Effect, Schema } from "effect"

// The look of a 1928 sound cartoon: characters inked and painted flat in black, white and two
// greys, over backgrounds painted in grey washes, animated on twos, and printed on a silver
// nitrate print that boils, weaves, flickers, glows at its whites and gathers dust.

export const fps = 24

/**
 * The frame a film is drawn for: the cinema's, wide, for a desktop; or a phone's, tall, held
 * upright. Each film is staged for both from the same code, in the same time, so one reel of
 * sounds plays under either picture.
 */
export interface Format {
  readonly name: "wide" | "tall"
  readonly width: number
  readonly height: number
  /** Where the boards meet the wall: where everyone stands, upstage. */
  readonly floor: number
  /**
   * Where someone stands downstage, nearer the audience: lower on the picture, and drawn bigger. The
   * tall stage is deep, and two of a scene stand one behind the other there, not side by side; the
   * wide stage is shallow, and its front is its floor.
   */
  readonly front: number
}
export const wide: Format = { name: "wide", width: 1440, height: 1050, floor: 900, front: 900 }
export const tall: Format = { name: "tall", width: 1080, height: 1920, floor: 1400, front: 1720 }

const props = Schema.Struct({ vertical: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))) })
const stageOf = ({ vertical }: typeof props.Type) => (vertical ? tall : wide)

/** Each reel entry plays wide by default. The same input sets the canvas and the staging. */
export const reel = <E, R>(story: (stage: Format) => Effect.Effect<void, E, R>) =>
  Film.make({
    props,
    video: (input) => {
      const { width, height } = stageOf(input)
      return { width, height, fps }
    },
    defaultFont: font.sign,
    timeline: (input) => story(stageOf(input)),
  })

/** The value for `f`'s format: where a film stages a thing one way wide and another tall. */
export const per = <A>(f: Format, values: { readonly wide: A; readonly tall: A }): A => values[f.name]

export const color = {
  /** The ink and the black masses. */
  ink: "#141311",
  /** The white of a face, a glove, a cabin. */
  paper: "#F1EEE6",
  light: "#C9C4B8",
  mid: "#8D877C",
  dark: "#3B3833",
} as const

/** One pen for every line, a little heavier on the characters than on the props. */
export const pen = { figure: 3.4, prop: 2.8, detail: 2 } as const

export const font = {
  /** Lettering on a hull or a sign, as a 1928 sign painter would. */
  sign: GoogleFonts.Alfa_Slab_One({ weight: 400 }),
} as const

/**
 * Down to the 12 drawings a second the cartoons were drawn on, each held for two frames: the moment
 * the drawing on screen began, whose `age` is the seconds a shot times its business by.
 */
export const onTwos = (now: Video.Now) => Video.posterize(now, { frames: 2 })

/** Which drawing of its shot is on screen, counted from 0: what changes with each, the dust or a shake, reads it. */
export const drawingOf = (now: Video.Now) => Video.frame(onTwos(now)) / 2

const Unit = Schema.Finite

/**
 * The print: a shader over the whole frame. The ink boils (each drawing traced again a little
 * differently, three times over), the gate weaves, whites bloom into the ink around them, the
 * exposure flickers, grain moves, the corners darken and the aperture's rounded edges frame it.
 */
export const Print = Pixels.filter("rollo/Print", {
  params: Schema.Struct({
    frame: Unit,
    /** How far the ink wanders, in pixels. */
    boil: Unit.pipe(Schema.withConstructorDefault(Effect.succeed(1.4))),
    weave: Unit.pipe(Schema.withConstructorDefault(Effect.succeed(1.2))),
    radius: Unit.pipe(Schema.withConstructorDefault(Effect.succeed(46))),
  }),
  reach: ({ boil, weave }) => Math.abs(boil) + Math.abs(weave) + 5,
  sksl: `
uniform shader layer;
uniform float2 layerSize;
uniform float frame;
uniform float boil;
uniform float weave;
uniform float radius;

float hash(float2 p) {
  return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}

float valueNoise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + float2(1.0, 0.0)), u.x), mix(hash(i + float2(0.0, 1.0)), hash(i + float2(1.0, 1.0)), u.x), u.y);
}

float3 samplePrint(float2 p, float2 size) {
  return float3(layer.eval(clamp(p, float2(0.5), size - 0.5)).rgb);
}

half4 main(float2 px) {
  float2 size = layerSize;
  float2 uv = px / size;
  // A drawing every two frames, and three tracings of it that take turns.
  float drawing = floor(frame / 2.0);
  float tracing = (drawing - floor(drawing / 3.0) * 3.0) * 37.0;
  float2 gate = (float2(hash(float2(drawing, 1.0)), hash(float2(drawing, 2.0))) - 0.5) * 2.0 * weave;
  float2 wander = float2(valueNoise(px * 0.028 + tracing), valueNoise(px * 0.028 + tracing + 71.0)) - 0.5;
  float2 at = px + wander * boil * 2.0 + gate;
  float3 picture = samplePrint(at, size);
  // Halation: the whites spill a little light over the ink beside them.
  float3 glow = float3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982;
    glow += samplePrint(at + float2(cos(a), sin(a)) * 5.0, size);
  }
  picture = max(picture, mix(picture, glow / 8.0, 0.3));
  float light = dot(picture, float3(0.299, 0.587, 0.114));
  light = smoothstep(0.02, 0.98, light);
  light = light * (1.0 + (hash(float2(frame, 9.0)) - 0.5) * 0.07);
  light = light + (hash(floor(px / 1.5) + frame * 13.1) - 0.5) * 0.085;
  float2 off = (uv - 0.5) * float2(1.0, 0.92);
  light = light * (1.0 - smoothstep(0.3, 0.78, length(off)) * 0.6);
  float3 print = mix(float3(0.075, 0.07, 0.064), float3(0.95, 0.935, 0.9), clamp(light, 0.0, 1.0));
  // The aperture: a rectangle with rounded corners, black outside.
  float2 q = abs(px - size * 0.5) - (size * 0.5 - float2(radius));
  float edge = length(max(q, float2(0.0))) - radius;
  print = mix(print, float3(0.02, 0.02, 0.018), smoothstep(-1.5, 1.5, edge));
  return half4(half3(print), 1.0);
}`,
})

/**
 * A whole picture: a group as big as the frame, what it holds over each other. A scene is one, so
 * its stage fills it however far its players stand, and so is what's laid over it, such as the dust.
 */
export const Picture = (h: Video.H) => h.group.geometry({ width: "fill", height: "fill" })

/** The film's frame printed: `scene` drawn through the print filter. */
export const Printed = (h: Video.H, f: Format, now: Video.Now, scene: Video.Content) =>
  h.layer
    .geometry({ width: f.width, height: f.height })
    .style({ filters: [Print.with({ frame: Video.frame(now) })] })
    .children(scene)

/** Dust on the print: a few specks a drawing, dark and light, and now and then a hair. */
export const Dust = (h: Video.H, f: Format, now: Video.Now) => {
  const { width, height } = f
  const drawing = drawingOf(now)
  const random = (...keys: ReadonlyArray<number>) => Animation.random(1928, drawing, ...keys)
  const specks = Array.from({ length: 6 }, (_, index) => {
    if (random(0, index) < 0.35) return undefined
    const size = 1.5 + random(1, index) ** 3 * 6
    return h.ellipse
      .geometry({
        at: { x: `${100 * random(2, index)}%`, y: `${100 * random(3, index)}%` },
        anchor: "center",
        width: 2 * size,
        height: 2 * (size * (0.5 + random(4, index) * 0.5)),
      })
      .style({ fill: random(5, index) > 0.3 ? color.ink : color.paper, opacity: 0.8 })
  }).filter((speck) => speck !== undefined)
  const hair =
    random(9) > 0.8
      ? [
          h.path
            .source(`M ${random(10) * width} ${random(11) * height * 0.6} q 24 50 -8 110 t 14 90`)
            .style({ stroke: { paint: color.ink, width: 1.6, cap: "round" }, opacity: 0.7 }),
        ]
      : []
  return Picture(h).children(...specks, ...hair)
}
