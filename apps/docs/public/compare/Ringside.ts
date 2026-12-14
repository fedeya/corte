// Install the local announcer with `corte install speech kokoro`.
// Render or export captions with --input '{"opponent":"hyperframes"}' for the second bill.
import { Film, GoogleFonts, Scene, Sound, Speech, Video } from "corte-video"
import { Foley, Futz } from "corte-video/kit"
import { Effect, Schema } from "effect"

const h = Video.tags
const ink = "#14121c"
const ivory = "#fff1cf"
const gold = "#ffcf68"
const red = { mid: "#ef422f", dark: "#a31d2d", shine: "#ff9564" }
const blue = { mid: "#348bea", dark: "#2044a1", shine: "#9fe4ff" }
const green = { mid: "#29b79b", dark: "#126568", shine: "#acffcb" }
const pen = (width: number, paint = ink) => ({ paint, width, cap: "round", join: "round" }) as const
const shape = (d: string, fill: string, width = 0, color = ink) =>
  h.path.source(d).style({ fill, stroke: width ? pen(width, color) : undefined })
const line = (d: string, width: number, color = ink) => h.path.source(d).style({ stroke: pen(width, color) })
const oval = (x: number, y: number, rx: number, ry: number, fill: string, width = 0) =>
  h.ellipse
    .geometry({ at: { x: x - rx, y: y - ry }, width: rx * 2, height: ry * 2 })
    .style({ fill, stroke: width ? pen(width) : undefined })
const place = (x: number, y: number, rotation = 0, scaleX = 1, scaleY = scaleX) =>
  h.group.geometry({ at: { x, y } }).style({ transform: { origin: { x: 0, y: 0 }, rotation, scaleX, scaleY } })
const repeat = (n: number, draw: (i: number) => ReturnType<typeof place>) =>
  Array.from({ length: n }, (_, i) => draw(i))
const star = shape("M0 -24 Q3 -4 17 0 Q3 4 0 24 Q-3 4 -17 0 Q-3 -4 0 -24Z", ivory)
const gradient = (top: string, bottom: string) =>
  Scene.Paint.Linear({
    from: { x: 0, y: 0 },
    to: { x: 0, y: "100%" },
    stops: [
      { color: top, offset: 0 },
      { color: bottom, offset: 1 },
    ],
  })

// The two banks of lights and the seats below them reflect across the ring.
const stands = h.group(
  shape("M-50 100 L722 230 V415 H-50Z", "#182631"),
  ...repeat(3, (row) =>
    place(0, row * 58).children(
      line("M-30 155 L730 255", 7, "#31414a"),
      ...repeat(22, (i) =>
        place(34 * i, 138 + i * 4.55 + (i % 3) * 4).children(
          oval(0, 0, 14, 17, ink),
          oval(0, 22, 23, 14, ink),
          line("M-10 -8 q8 -12 19 -3", 2, "#af8053"),
        ),
      ),
    ),
  ),
  shape("M125 16 L315 59 L1090 500 L292 500Z", "#ffda8b20"),
  shape("M163 14 L212 21 L712 455 L435 455Z", "#ffe5ae11"),
  place(90, 24, 13).children(
    shape("M-35 -29 H232 V29 H-35Z", ink, 5),
    ...repeat(6, (i) =>
      place(40 * i, 0).children(oval(0, 0, 17, 17, gold), oval(0, 0, 14, 14, ivory), oval(0, 0, 26, 26, "#ffce6940")),
    ),
  ),
  ...repeat(3, (i) =>
    place(0, 86 * i).children(
      line("M0 130 L155 205 Q440 245 732 239", 17),
      line("M0 130 L155 205 Q440 245 732 239", 10, ["#c23b32", ivory, "#3767a0"][i]),
      line("M0 126 L155 201 Q440 241 732 235", 2, "#ffffff80"),
    ),
  ),
  shape("M135 154 Q150 146 175 158 V420 H135Z", "#212438", 7),
  line("M144 164 V392", 6, "#5f6572"),
)
const ring = h.group
  .geometry({ width: 1440, height: 560 })
  .style({ clip: "box" })
  .children(
    h.rect.geometry({ width: 1440, height: 560 }).style({ fill: gradient("#081926", "#846552") }),
    ...[1, -1].map((side) => place(720 - side * 720, 0, 0, side, 1).children(stands)),
    shape("M0 415 L160 391 H1280 L1440 415 V560 H0Z", "#846255", 7),
    oval(720, 468, 680, 75, "#bb8962"),
    oval(720, 460, 540, 60, "#e7ae71"),
    ...repeat(5, (i) => place(0, i * 21).children(line("M170 411 H1270", 2, "#fce1ac36"))),
    ...[1, -1].map((side) =>
      place(720 - side * 720, 0, 0, side, 1).children(
        ...repeat(3, (i) =>
          place(159, 194 + 86 * i, 6).children(
            shape("M-31 -20 Q-34 -32 -10 -33 H22 Q41 -33 39 -12 V26 H-33Z", side === 1 ? red.dark : blue.dark, 6),
            line("M-22 -18 H23", 5, "#fff1cf77"),
          ),
        ),
      ),
    ),
  )

const glove = (c: typeof red) =>
  h.group(
    shape("M-33 13 L25 21 L18 62 L-40 53Z", ivory, 7),
    line("M-34 41 L17 49", 5, c.dark),
    shape("M-29 28 Q-54 17 -45 -22 Q-38 -62 8 -55 Q55 -52 50 -7 Q49 25 23 36Z", c.mid, 8),
    shape("M-26 25 Q12 24 46 -9 Q44 20 22 32Z", c.dark),
    line("M-30 -26 Q-22 -43 1 -43", 8, c.shine),
    line("M14 -43 l5 2", 6, ivory),
    shape("M-34 11 Q-54 2 -52 -13 Q-48 -25 -35 -21 Q-16 -16 -14 2", c.mid, 6),
    line("M-42 -13 l5 1", 4, c.shine),
  )
const shoe = h.group(
  shape("M-32 -50 L7 -50 L11 -31 Q52 -52 68 -25 Q80 4 45 5 H-37 Q-43 -16 -32 -50Z", ivory, 7),
  line("M-35 -7 Q12 -3 65 -9", 4),
  line("M-26 -36 L7 -35 M8 -24 L16 -16 M17 -28 L25 -20", 4),
  shape("M-32 -59 H7 V-44 H-32Z", ink),
)
const face = (blink: boolean) =>
  h.group(
    ...[-25, 25].map((x) =>
      place(x, 0).children(
        blink
          ? line("M-14 6 Q0 -4 14 6", 6)
          : h.group(oval(0, 0, 23, 35, ivory, 5), oval(8, 3, 12, 24, ink), shape("M10 0 L24 -8 V7Z", ivory)),
      ),
    ),
    line("M-48 -39 L-6 -25 M5 -27 L43 -43", 8),
    oval(20, 32, 12, 7, ink),
    shape("M-21 41 Q0 56 42 38 Q15 83 -21 41Z", ivory, 5),
    line("M-24 46 l6 -10", 4),
  )
const stripes = h.group(...repeat(5, (i) => place(39 * i, 0).children(shape("M0 0 H21 L5 24 H-16Z", ivory))))
const slate = (lift: number, blink: boolean) =>
  h.group(
    shape("M-102 -83 H100 V76 Q100 91 85 91 H-84 Q-102 91 -102 73Z", "#252433", 8),
    line("M-94 75 V-45 M-86 81 H75", 4, "#696876"),
    line("M-85 51 H-33 M-85 66 H84 M58 51 H84", 3, ivory),
    place(-99, -85, -lift).children(shape("M0 -31 H202 V2 H0Z", ink, 5), place(25, -27).children(stripes)),
    place(-99, -82).children(shape("M0 0 H201 V33 H0Z", ink, 5), place(177, 4, 0, -1, 1).children(stripes)),
    oval(-90, -80, 14, 14, "#787070", 5),
    oval(-90, -80, 5, 5, ivory),
    place(20, 0).children(face(blink)),
  )
const rival = (frames: boolean, blink: boolean) =>
  h.group(
    frames
      ? h.group(
          ...[2, 1, 0].map((i) =>
            place(-i * 14, -i * 14).children(
              shape(
                "M-80 -88 H88 Q99 -88 99 -74 V74 Q99 88 85 88 H-80 Q-95 88 -95 74 V-74 Q-95 -88 -80 -88Z",
                i === 0 ? green.mid : green.dark,
                7,
              ),
              line("M-80 70 V-72 H81", 5, green.shine),
            ),
          ),
        )
      : h.group(
          shape("M-117 -100 Q-117 -138 -79 -119 L109 -16 Q140 1 109 23 L-82 124 Q-117 139 -117 97Z", blue.dark, 8),
          shape("M-97 -98 Q-97 -117 -72 -106 L111 -8 Q128 3 108 14 L-72 108 Q-97 118 -97 93Z", blue.mid, 5),
          line("M-83 60 V-90 L-38 -66", 6, blue.shine),
        ),
    place(frames ? 12 : -12, 0).children(face(blink)),
  )

const ramp = (t: number, a: number, b: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}
const boxer = (f: number, side: number, frames: boolean, age: number, attacker: number) => {
  const c = side === 1 ? red : frames ? green : blue
  const phase = (f * Math.PI) / 8 + side
  const bounce = Math.cos(phase)
  const both = attacker === 0
  const strikes = both || attacker === side
  const wind = strikes ? ramp(age, -12, -5) - ramp(age, -5, 0) : 0
  const punch = strikes ? ramp(age, -5, 0) - ramp(age, 2, 10) : 0
  const recoil = strikes ? 0 : ramp(age, 0, 4) - ramp(age, 4, 14)
  const step = punch * (both ? 42 : 104)
  const shift = step - 38 * wind - 56 * recoil + 6 * Math.sin(phase)
  const y = 271 + 10 * bounce + 24 * wind - 19 * recoil - 15 * punch
  const fist = 163 + (both ? 37 : 65) * punch - 10 * wind
  const frontY = -4 + 10 * Math.sin(phase) - 17 * recoil
  const blink = recoil > 0.65 || (f + side * 8) % 63 === 0
  return place(720 - 295 * side, 0, 0, side, 1).children(
    oval(step * 0.4, 472, 175, 17, "#4c263b87"),
    ...[-1, 1].map((dir) => {
      const foot = dir * 95 + step * (dir > 0 ? 1 : 0.35) - 30 * recoil
      const up = dir > 0 ? 14 * 2 * punch * (1 - punch) : 12 * punch
      return h.group(
        line(`M${shift + dir * 46} ${y + 55} Q${foot + 30} 369 ${foot} ${430 - up}`, 27),
        place(foot, 469 - up, dir < 0 ? 10 * punch : 0, dir, 1).children(shoe),
      )
    }),
    place(shift, y).children(
      line(`M54 29 Q${109 + 105 * punch} ${138 - 136 * punch} ${fist - 23} ${frontY + 31}`, 28),
      punch > 0.25
        ? place(fist - 60, frontY, 0, punch, punch).children(
            line("M-24 -40 H-112 M-19 -28 H-73 M-17 38 H-88", 4, ivory),
            line("M-20 -20 H-56 M-45 44 H-106", 3, c.mid),
          )
        : null,
      place(fist, frontY, 20 + 67 * punch, 1 + punch * 0.09, 1).children(glove(c)),
      place(0, 0, -5 - 9 * wind + 16 * punch - 13 * recoil + 2 * bounce, 1 + wind * 0.08, 1 - wind * 0.11).children(
        side === 1 ? slate(9 + 3 * bounce + 11 * wind - 5 * punch, blink) : rival(frames, blink),
      ),
      line(`M-85 19 Q-172 136 ${-91 - 39 * punch} ${85 + 7 * bounce}`, 28),
      place(-81 - 39 * punch, 70 + 7 * bounce + 12 * punch, 26 + 21 * punch, 1.12).children(glove(c)),
    ),
  )
}
const flash = (age: number, side: number) => {
  const t = ramp(age, 0, 10)
  return place(720 + side * 107, 257).children(
    ...repeat(13, (i) =>
      place(0, 0, (i * 360) / 13 + 15 * t).children(
        place(0, -40 - t * 114, 0, (1 - t) * (1 + (i % 3) * 0.36)).children(
          shape("M-8 0 L3 -64 L8 0Z", i % 2 ? gold : ivory),
        ),
      ),
    ),
    place(0, 0, age * 5, 2.8 * (1 - t)).children(star),
  )
}
const bolt = shape("M11 -83 L-39 7 L-8 4 L-21 82 L39 -12 L6 -8 L35 -83Z", gold, 6)
const bell = Sound.synth("Ringside bell", {
  length: "900 millis",
  render: (t) =>
    Math.sin((Math.min(1, t * 600) * Math.PI) / 2) *
    Math.exp(-5 * t) *
    (0.4 * Math.sin(2 * Math.PI * 831 * t) +
      0.2 * Math.sin(2 * Math.PI * 1719 * t) +
      0.16 * Math.sin(2 * Math.PI * 2410 * t)),
})
const swish = Foley.whoosh({ length: "250 millis" })
const jab = Foley.impact({ rate: 1.6 })
const bump = Foley.impact({ rate: 0.9 })

// The announcer sets the length of each round. The drawings use the same three beats in each
// film: pose the problem, demonstrate the edit and show where the other workflow fits.
const scripts = {
  remotion: [
    ["corte or Remotion? Watch the clock."],
    ["Two shots, sixty frames each.", "In corte, a twelve-frame fade keeps all 120."],
    ["Remotion’s Transition Series overlaps the shots.", "You get 108 frames. Need 120? Add twelve."],
    ["Building a React editor?", "Remotion Player previews each keystroke."],
    ["corte for fixed timing.", "Remotion for live previews."],
  ],
  hyperframes: [
    ["corte or HyperFrames? The voice-over changed."],
    ["One extra second of speech.", "In corte, the next cut can follow it automatically."],
    ["Want to shape the fade yourself?", "Drag the volume curve in HyperFrames Studio."],
    ["New take? Those points may need moving.", "In corte, my voice can turn the music down."],
    ["corte for voice-driven edits.", "HyperFrames for visual control."],
  ],
}
// A plucked bass and offbeat chords. The dialogue compressor ducks the actual accompaniment.
const band = Sound.synth("Ringside trio", {
  length: "4 seconds",
  role: "music",
  render: (age) => {
    const step = Math.floor(age * 4)
    const local = age - step / 4
    const notes = step % 2 === 0 ? [87, 131, 110, 147, 98, 146, 131, 98] : [349, 440, 523]
    const play = (hz: number) => Math.sin(2 * Math.PI * hz * local)
    const pulse = step % 2 === 0 ? play(notes[step / 2] ?? 87) : notes.reduce((sum, note) => sum + play(note), 0) * 0.24
    return pulse * Math.min(1, local * 150, (0.25 - local) * 70) * Math.exp(-local * 12)
  },
})
const props = Schema.Struct({ opponent: Schema.optional(Schema.Literals(["remotion", "hyperframes"])) })
class Announcer extends Speech.Voice<Announcer>()("Ringside/Announcer") {}
const display = GoogleFonts.Limelight()
const bold = GoogleFonts.Barlow_Condensed({ weight: 700 })
const label = (text: string, x: number, y: number, fontSize: number, fill = ivory, font = bold) =>
  h.label.geometry({ at: { x, y }, anchor: "center" }).style({ font, fontSize, fill }).children(text)
const block = (x: number, y: number, width: number, height: number, fill: string, radius = 8) =>
  h.rect.geometry({ at: { x, y }, width, height }).style({ fill, radius })

// Twelve of 120 frames are blended in both films. Only the overlapping sequences move the end.
const dissolve = (overlap: boolean, t: number) => {
  const shift = overlap ? 72 * t : 0
  const end = 1080 - shift
  const mid = overlap ? 720 - shift / 2 : 720
  return h.group(
    block(360, 219, 720, 92, "#393748"),
    block(360, 219, 360, 92, red.dark),
    block(720 - shift, 219, 360, 92, blue.dark),
    label("60", 526, 263, 60),
    label("60", end - 166, 263, 60),
    block(mid - 36, 219, 72, 92, gold).style({ opacity: t }),
    line(`M${mid} 205 v120`, 5, ivory),
    line(`M360 333 H${end} v-12`, 4, ivory),
    label(
      overlap
        ? t === 1
          ? "108 frames  ·  12 shorter"
          : `${Math.round(120 - shift / 6)} frames`
        : "Fixed cut  ·  120 frames",
      720,
      383,
      58,
      gold,
    ),
  )
}

const narration = (t: number) => {
  const cut = 735 + 180 * t
  return h.group(
    block(328, 212, cut - 328, 109, red.dark),
    block(cut, 212, 1112 - cut, 109, "#355c6a"),
    ...repeat(44, (i) =>
      place(350 + i * 8, 266).children(
        oval(0, 0, 2.5, 5 + 27 * Math.abs(Math.sin(i * 0.35) * Math.cos(i * 0.16)), ivory),
      ),
    ),
    ...repeat(22, (i) =>
      place(742 + i * 7.5, 266)
        .style({ opacity: ramp(t, i / 24, (i + 2) / 24) })
        .children(oval(0, 0, 2.5, 5 + 29 * Math.abs(Math.sin(i * 0.4)), gold)),
    ),
    label("Next shot", (cut + 1112) / 2, 264, 42),
    line(`M${cut} 197 v139`, 6, gold),
    label(`Next cut at ${(2 + t).toFixed(1)} seconds`, 720, 383, 57, gold),
  )
}
const pointer = shape("M0 0 L4 55 L18 42 L29 63 L43 55 L31 35 L51 34Z", ivory, 4)
const volume = (manual: boolean, t: number) => {
  const x = manual ? 750 + 125 * t : 750
  const y = manual ? 221 + 84 * t : 308
  return h.group(
    ...repeat(76, (i) =>
      place(346 + 10 * i, 267).children(oval(0, 0, 3, 9 + 46 * Math.abs(Math.cos(i) * Math.sin(i * 0.11)), "#425265")),
    ),
    line(
      manual
        ? `M344 216 H542 Q610 216 ${x} ${y} H1096`
        : "M344 214 H491 Q523 214 537 294 Q540 308 574 308 H874 Q906 308 932 220 L1096 214",
      7,
      gold,
    ),
    manual
      ? h.group(oval(542, 216, 11, 11, ivory, 3), oval(x, y, 13, 13, gold, 3), place(x, y).children(pointer))
      : h.group(
          block(526, 202, 397, 79, red.dark),
          label("Dialogue", 724, 238, 51),
          line(`M${344 + 752 * t} 193 v142`, 5, ivory),
        ),
    label(manual ? "Drag the volume curve" : "Speech lowers the music", 720, 382, 57, gold),
  )
}
const player = (t: number) => {
  const name = "Luna".slice(0, Math.floor(t * 4.99))
  return h.group(
    block(318, 221, 254, 88, ivory),
    label(name + "|", 445, 262, 56, ink),
    shape("M596 254 H638 V232 L675 265 L638 298 V276 H596Z", gold),
    block(702, 201, 419, 127, blue.dark),
    label(name ? `Hi, ${name}!` : "Hi!", 912, 262, 58, ivory, display),
    label("Live preview in React", 720, 382, 57, gold),
  )
}
const results = (frames: boolean) =>
  h.group(
    label("Choose your corner", 720, 116, 64, gold, display),
    line("M720 195 V372", 3, "#a29680"),
    label("corte", 505, 225, 59, red.shine, display),
    label(frames ? "Voice-driven" : "Fixed", 505, 307, 53),
    label(frames ? "edits" : "timing", 505, 364, 53),
    label(frames ? "HyperFrames" : "Remotion", 937, 227, 59, frames ? green.shine : blue.shine),
    label(frames ? "Visual" : "Live React", 937, 307, 53),
    label(frames ? "keyframes" : "previews", 937, 364, 53),
  )
const score = (frames: boolean, round: number, age: number, progress: number) => {
  const t = ramp(progress, 0.24, 0.65)
  const panel = (engine: string, title: string, demo: Video.Content) =>
    h.group(
      label(
        `0${round}    /    ${engine}`,
        720,
        88,
        47,
        engine === "corte" ? red.shine : frames ? green.shine : blue.shine,
      ),
      label(title, 720, 153, 59, ivory, display),
      demo,
    )
  const diagram = () => {
    if (round === 4) return results(frames)
    if (frames) {
      if (round === 1) return panel("corte", "A longer voice-over", narration(t))
      if (round === 2) return panel("HyperFrames Studio", "Shape a music fade", volume(true, t))
      return panel("corte", "Mix a whole series", volume(false, ramp(progress, 0.15, 0.9)))
    }
    if (round === 1) return panel("corte", "A 12-frame fade", dissolve(false, t))
    if (round === 2) {
      return panel("Remotion TransitionSeries", "12 frames overlap", dissolve(true, ramp(progress, 0.2, 0.47)))
    }
    return panel("Remotion Player", "Edit a title live", player(t))
  }
  return h
    .group(
      block(264, 30, 912, 424, ink, 24),
      block(274, 40, 892, 404, "#182434", 16).style({ stroke: pen(3, "#ebd6a2") }),
      diagram(),
    )
    .style({ transform: { origin: { x: 720, y: 240 }, scale: 0.95 + 0.05 * ramp(age, 0, 5) } })
}
const contact = 12
const Bout = Video.view({
  name: "Ringside",
  props: Schema.Struct({ frames: Schema.Boolean, round: Schema.Int }),
  reads: { time: Video.Time },
  view: ({ reads: { time }, props: { frames, round } }) => {
    const f = Math.round(time.age * 24)
    const age = f - contact
    const side = round === 0 || round === 4 ? 0 : round === 1 || (round === 3 && frames) ? 1 : -1
    const zoom = (1 - ramp(age, 2, 12)) * ramp(age, -6, 0) * 0.1
    const reveal = round === 0 ? 0 : ramp(age, 3, 10) * ramp(time.remaining, 0, 0.24)
    const progress = time.age / (time.age + time.remaining)
    return h.group(
      h.group
        .style({ transform: { origin: { x: 720, y: 265 }, scale: 1 + zoom } })
        .children(
          ring,
          ...repeat(8, (i) =>
            place(120 + i * 170, 107 + ((i * 23) % 71), 0, 0.28 + 0.26 * Math.cos((f * Math.PI) / 24 + i * 5)).children(
              star,
            ),
          ),
          ...[1, -1].map((corner) =>
            h.group
              .style({
                transform: { origin: { x: 720 - 295 * corner, y: 420 }, scale: 1 - 0.49 * reveal },
                translate: { x: -292 * corner * reveal, y: 0 },
              })
              .children(boxer(f, corner, frames, age, side)),
          ),
          age >= 0 && age < 10 ? flash(age, side) : null,
        ),
      round === 0
        ? h.group(
            age < 0 || age > 12 ? place(720, 255, 0, 1 - ramp(age, -6, 0) + ramp(age, 12, 18)).children(bolt) : null,
            label(frames ? "corte vs HyperFrames" : "corte vs Remotion", 720, 60, 53, ivory, display),
          )
        : reveal > 0
          ? score(frames, round, age - 3, progress).style({ opacity: reveal })
          : null,
    )
  },
})
export default Film.make({
  props,
  video: { width: 1440, height: 560, fps: 24 },
  timeline: ({ opponent = "remotion" }) =>
    Effect.gen(function* () {
      const frames = opponent === "hyperframes"
      yield* Sound.loop(band, { gain: 0.095 })
      for (const [round, lines] of scripts[opponent].entries()) {
        yield* Film.shot(
          Bout,
          Effect.gen(function* () {
            if (round === 0) yield* Sound.play(bell, { gain: 0.21 })
            yield* Sound.play(swish, { offset: `${(contact - 5) / 24} seconds`, gain: 0.13 })
            yield* Sound.play(round === 4 ? bump : jab, { offset: `${contact / 24} seconds`, gain: 0.27 })
            yield* Effect.sleep(round === 0 ? "250 millis" : "625 millis")
            for (const caption of lines) {
              const spoken = caption
                .replaceAll("corte", "Cortay")
                .replaceAll("HyperFrames", "Hyper Frames")
                .replaceAll("Remotion", "Re-motion")
              yield* Announcer.say(spoken, { caption })
            }
            if (round === 4) yield* Sound.play(bell, { gain: 0.2 })
            yield* Effect.sleep(round === 4 ? "1 second" : "300 millis")
            return { frames, round }
          }),
          { key: `Round${round}` },
        )
      }
    }).pipe(Futz.underDialogue({ threshold: -32, ratio: 5, release: "270 millis" })),
}).pipe(Film.provide(Announcer.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 1.16 }))), Film.entry)
