import type { Video } from "corte-video"
import {
  art,
  blue,
  bold,
  dim,
  heavy,
  ink,
  line,
  many,
  medium,
  easeOutCubic,
  linearStep,
  paper,
  pen,
  seededRandom,
  smoothStep,
  typeOn,
} from "./art.ts"

const ideas = [
  "Make a music studio",
  "Build me a photo editor",
  "Let me run my store",
  "Make a dashboard for my data",
  "Build a hotel website",
  "Create a tiny farming game",
  "Build an event planner",
  "Show me our usage",
  "Make a playlist app",
  "Design a fitness tracker",
  "Build a travel journal",
  "Track monthly revenue",
]
const orange = "#eb7350"

export function apps(h: Video.H, t: number) {
  const { group, panel, text, path, box, photo, dot, cursor, send } = pen(h)
  const a = smoothStep(t, 36.27, 36.8),
    reveal = smoothStep(t, 38.48, 39.14),
    pan = smoothStep(t, 39.67, 40.53),
    push = smoothStep(t, 40.19, 41.64)
  const exit = smoothStep(t, 42.03, 42.56),
    zoom = 0.76 + 0.26 * reveal - 0.21 * pan + 0.29 * push
  const beat = (str: string, t0: number, t1: number) =>
    h.label
      .geometry({ at: { x: 640, y: 360 }, anchor: "center" })
      .style({ fontSize: 71, letterSpacing: -3.6, fill: ink, font: medium })
      .children(typeOn(str, t, t0, t1), t < t1 + 0.18 && h.span.style({ fill: blue, fontSize: 67 }).children("|"))
  if (t < 36.28) return group().children(beat("Turn your ideas into apps", 34.9, 35.94))
  if (t > 42.53) {
    const progress = smoothStep(t, 43.38, 44.23),
      pulse = smoothStep(t, 43.95, 44.34)
    const curve = many(280, (i) => {
      const x = i / 279,
        y = Array.from(
          { length: 7 },
          (_, j) => Math.exp(-(((x - 0.08 - j * 0.138) / 0.022) ** 2)) * (j === 2 ? 57 : 13 + 23 * seededRandom(j)),
        ).reduce((a, b) => a + b)
      return `${i ? "L" : "M"}${289 + i * 2.52} ${436 - progress * (y + Math.sin(x * 49) * 4)}`
    }).join("")
    return group().children(
      group()
        .style({ opacity: 1 - pulse, translate: { x: 0, y: -36 * progress } })
        .children(beat("Debug hard problems", 42.36, 43.33)),
      t > 43.34 &&
        path(curve, orange, 3).style({
          opacity: 1 - smoothStep(t, 44.19, 44.56),
          translate: { x: -296 * pulse, y: -271 * pulse },
          transform: { scale: 1 - 0.67 * pulse, origin: { x: 640, y: 436 } },
        }),
    )
  }
  const edit = () => {
    const cut = 365 - 347 * smoothStep(t, 38.67, 39.98)
    const cableCar = () =>
      group(0, 0, 468, 289).children(
        photo(art.fuji, 0, 0, 468, 289),
        path("M-8 169L478 -4 M-8 173L478 0", "#2a3030", 1.25),
        group(341, 20, 93, 151).children(
          path("M25 16L68 1 M42 9L56 57 M46 26L22 61", "#363635", 5),
          ...many(5, (i) =>
            dot(28 + 8 * i, 14 - i * 2.85, 4.8, "#494744").style({ stroke: { paint: "#181815", width: 1.2 } }),
          ),
          box(2, 56, 87, 77, line("#c23f22", "#640d07", 77), 12),
          box(4, 61, 83, 41, line("#1d323c", "#6d858d", 41), 5),
          box(4, 100, 83, 3, "#f2c780"),
          ...[10, 24, 45, 73].map((x) => box(x, 60, 2, 44, "#431612")),
          box(28, 63, 1.8, 36, "#e6ded1"),
          box(47, 64, 2, 32, "#a5c1c9"),
          box(5, 104, 19, 21, "#da4420", 3),
          box(26, 105, 58, 20, line("#b52417", "#7a190f", 20), 3),
          box(11, 131, 66, 4, "#262524", 2),
        ),
      )
    return group(0, 0, 650, 410)
      .style({ fill: "#191a1d" })
      .children(
        ...["#ff735c", "#efc65b", "#60c780"].map((color, i) => dot(14 + 10 * i, 24, 3.5, color)),
        text("Grain", 52, 24, 17, "#fff", bold),
        text("Hokusai    /    Roll 07                     Edit      Library", 188, 24, 11, "#ccc"),
        ...many(10, (i) => box(9, 57 + 29 * i, 13, 12, i === 5 ? "#d4e4ee" : "#515459", 3)),
        box(551, 12, 77, 23, "#50545a", 5),
        text("Export", 589, 23, 12, "white", medium, true),
        group(33, 53, 468, 289)
          .style({ clip: "box", radius: 3 })
          .children(
            cableCar(),
            group(0, 0, cut, 289)
              .style({ clip: "box", color: { saturate: 0.22, brightness: 0.93 } })
              .children(cableCar()),
            box(cut - 1, 0, 2, 289, "#fff"),
            dot(cut, 143, 8, "#fff"),
            cursor(cut, 144, 0.46),
          ),
        text("Adjustments", 520, 62, 13, "white", medium),
        ...["#ff715b", "#88d67c", "#699aff"].map((color, j) =>
          path(
            many(
              105,
              (i) =>
                `${i ? "L" : "M"}${523 + i} ${137 - (13 + 42 * seededRandom(i, j)) * Math.exp(-(((i - 44 - j * 13) / 29) ** 2))}`,
            ).join(" "),
            color,
            0.75,
          ),
        ),
        path("M523 136 Q552 134 574 112 T628 82", "#eef0fa", 1.5),
        many(6, (i) =>
          group(520, 163 + i * 32, 108, 25).children(
            text(["Contrast", "Brightness", "Exposure", "Shadows", "Intensity", "Warmth"][i] ?? "", 0, 0, 10, "#ddd"),
            box(0, 14, 108, 2, "#595d61"),
            dot(15 + 73 * seededRandom(i), 15, 4, "white"),
          ),
        ),
        many(8, (i) =>
          photo([art.quay, art.hotel, art.fuji][i % 3] ?? art.fuji, 35 + 59 * i, 358, 53, 35).style({
            color: { saturate: i * 0.3, brightness: 0.6 + i * 0.094 },
          }),
        ),
      )
  }
  const dashboard = () => {
    const pathData = many(
      88,
      (i) => `${i ? "L" : "M"}${33 + i * 4.88} ${348 - i * 1.69 + 8 * Math.sin(i * 0.25) + 12 * seededRandom(i)}`,
    ).join(" ")
    return group(0, 0, 650, 410)
      .style({ fill: "#fff" })
      .children(
        text("Meridian", 32, 32, 22, ink, bold),
        text("Overview          Revenue          Retention          Settings", 229, 32, 12, dim),
        dot(615, 32, 11, ink),
        box(0, 60, 650, 1, "#ddd"),
        text("Total revenue", 32, 99, 14, dim),
        text(`$${(37.1 + 11.5 * easeOutCubic(t, 40.46, 41.9)).toFixed(1)}M`, 31, 143, 51, ink, heavy),
        text("+ 28.2%", 242, 151, 20, "#15a676"),
        many(5, (i) => box(33, 199 + i * 38, 432, 1, "#e4e8ef")),
        group(0, 0, 465, 410)
          .style({ clip: "box" })
          .children(
            h.path.source(pathData + "L458 365H33Z").style({ fill: line("#678bff88", "#729dff00", 187) }),
            path(pathData, "#305fea", 2.3),
            group(156 + 147 * smoothStep(t, 40.38, 41.99), 204, 104, 29)
              .style({ radius: 6, fill: ink })
              .children(text("Dec   $36.8M", 52, 14, 12, "#fff", medium, true)),
          ),
        text("By region", 489, 111, 17, ink, heavy),
        h.path
          .source(
            "M485 145 L526 137 548 147 544 156 530 163 521 178 515 166 497 160Z M525 177 L544 185 532 215Z M550 157 L567 137 622 139 634 156 605 163 590 181 580 163 574 185 559 203 546 176 553 163Z M601 199 L624 189 631 205 613 208Z",
          )
          .style({ fill: line("#366be2", "#72ded3", 68) }),
        ["Europe", "North America", "Asia", "South America"].map((v, i) =>
          group(492, 248 + i * 31, 141, 25).children(
            text(v, 0, 0, 11),
            box(0, 12, 118 - 22 * i, 4, i % 2 ? "#72c3a4" : "#6896fa", 2),
          ),
        ),
        text(
          "Jan                 Mar                 May                 Jul                 Sep                 Nov",
          33,
          381,
          11,
          dim,
        ),
      )
  }
  const card = (i: number, x: number, y: number, w: number, angle: number) => {
    const seed = seededRandom(i),
      dark = i % 4 === 0
    const flip = smoothStep(t, 38.59 + 0.31 * seed, 38.94 + 0.22 * seed)
    const pitch = 1 - Math.sin(Math.PI * flip) * 0.86
    const appear = easeOutCubic(t, 36.19 + seed * 0.46, 36.94 + seed * 0.53)
    const hero = i === 1
    const turn = (angle + 1.3 * Math.sin(t * 1.4 + seed * 13)) * (1 - 0.58 * push)
    const angleAround = i * 2.4
    const orbitX = hero ? 693 : 693 + 760 * Math.cos(angleAround)
    const orbitY = hero ? 360 : 360 + 392 * Math.sin(angleAround)
    const moveX =
      orbitX + (x - orbitX) * reveal + (hero ? 0 : (x - 640) * 0.59 * (1 - appear)) + 28 * Math.sin(t * 1.66 + i)
    const moveY = orbitY + (y - orbitY) * reveal + (1 - appear) * (y - 360) + 19 * Math.sin(t * 1.16 + i)
    const scale = (w / 650) * (0.83 + 0.17 * flip) * (hero ? 1 + 0.23 * (1 - flip) : 1)
    const site =
      [art.music, art.quay, art.store, art.hotel, art.hotel, art.game, art.store, art.music][i % 8] ?? art.hotel
    return group(moveX - 325, moveY - 205, 650, 410)
      .style({
        transform: { rotation: turn, scaleX: scale, scaleY: scale * pitch },
        opacity: appear,
        blur: 6 * (1 - pitch),
      })
      .children(
        flip < 0.5
          ? panel(0, 133, 650, 144, 21, dark ? "#19191d" : "#fff").children(
              text(
                hero ? typeOn(ideas[1] ?? "", t, 36.66, 37.95) : (ideas[i % 12] ?? ""),
                25,
                169 - 133,
                24,
                dark ? "white" : ink,
                medium,
              ),
              text("+    Approve for me", 26, 108, 17, dark ? "#a5a7ae" : dim),
              text("GPT-6.3 Astra   Extra High", 343, 108, 17, dark ? "#eee" : ink),
              send(607, 100, true, hero ? ink : ["#5665eb", "#3b9380", "#814acc", "#2682c8"][i % 4]).style({
                transform: { scale: 0.7 },
              }),
            )
          : panel(0, 0, 650, 410, 16)
              .style({ clip: "box", shadow: { x: 4, y: 18, blur: 36, color: "#2b273c36" } })
              .children(
                hero
                  ? edit()
                  : i === 3
                    ? dashboard()
                    : group(0, 0, 650, 410).children(
                        box(0, 0, 650, 31, "#fafafa"),
                        [0, 1, 2].map((j) => dot(16 + 14 * j, 16, 4.2, ["#ff735c", "#efc65b", "#60c780"][j] ?? dim)),
                        box(149, 6, 355, 19, "#eaedf0", 5),
                        text(ideas[i % 12] ?? "", 326, 16, 10, dim, medium, true),
                        photo(site, 0, 31, 650, 379).style({
                          transform: { scale: 1 + 0.07 * smoothStep(t, 39.03, 41.98) },
                        }),
                      ),
              ),
      )
  }
  return group().children(
    a < 1 &&
      group()
        .style({ opacity: 1 - a, blur: 9 * a, transform: { scale: 1 + 0.31 * a } })
        .children(beat("Turn your ideas into apps", 34.9, 35.94)),
    group()
      .style({
        translate: { x: -50 + 150 * pan - 721 * push + 2106 * exit, y: -201 * pan - 353 * push - 116 * exit },
        opacity: 1 - smoothStep(t, 42.26, 42.48),
        transform: { scale: zoom, rotation: -4 * pan + 4 * push },
        blur: 11 * Math.sin(Math.PI * exit),
      })
      .children(
        card(6, -160, 0, 520, 4),
        card(7, 1266, -70, 654, 3),
        card(8, 618, -173, 613, -2),
        card(9, 1679, 43, 407, 3),
        card(10, 2078, 557, 508, 4),
        card(11, 39, 1231, 799, 7),
        card(12, 890, 1340, 662, -3),
        card(13, 1814, 1225, 748, -1),
        card(2, 235, 282, 450, -4),
        card(14, 806, 922, 489, 3),
        card(5, 1557, 480, 603, 4),
        card(0, 820, 449 + 40 * push, 557, -5),
        card(1, 677 - 335 * pan, 343 - 482 * pan, 765, 2),
        card(4, 336, 774, 593, 7),
        card(3, 1317, 878, 744, 3),
      ),
    exit > 0 &&
      group()
        .style({ opacity: exit })
        .children(beat("Debug hard problems", 42.36, 43.33)),
  )
}

export function debug(h: Video.H, t: number) {
  const { group, box, text, path, panel, dot, cursor, toolbar, controls } = pen(h)
  const enter = easeOutCubic(t, 44.35, 44.84),
    sent = smoothStep(t, 47.32, 47.92),
    player = smoothStep(t, 48.22, 48.78),
    zoom = smoothStep(t, 49.59, 50.56),
    move = smoothStep(t, 50.55, 51.77)
  const title = easeOutCubic(t, 52.34, 53.13)
  const files = (x: number, y: number, scale: number) =>
    group(x, y, 0, 0)
      .style({ transform: { scale } })
      .children(
        [0, 1].map((i) =>
          group(i * 308, 0, 286, 288)
            .style({
              fill: "#f6f6f6",
              stroke: { paint: "#e9ebee", width: 2 },
              radius: 33,
              opacity: i ? smoothStep(t, 44.64, 44.92) : 1,
              transform: {
                scale: 1 + (i ? 0.29 : 0.47) * (1 - smoothStep(t, 44.5 + i * 0.19, 44.94 + i * 0.15)),
                rotation: (i ? -4 : 4) * (1 - smoothStep(t, 44.5, 45.04)),
              },
              translate: {
                x: (i ? 61 : 225) * (1 - smoothStep(t, 44.52, 44.99)),
                y: 109 * (1 - smoothStep(t, 44.52, 44.99)),
              },
            })
            .children(
              i === 0
                ? group(11, 10, 264, 218)
                    .style({ fill: "white", radius: 22, clip: "box" })
                    .children(
                      text("CPU profile", 29, 29, 16, ink, medium),
                      [0, 1].map((j) =>
                        path(
                          many(
                            120,
                            (n) =>
                              `${n ? "L" : "M"}${20 + n * 1.9} ${86 + 8 * Math.cos(n * 0.27 + j) + seededRandom(n, j) * 6 - 40 * Math.pow(Math.max(0, Math.sin(n * 0.216 + j)), 7)}`,
                          ).join(" "),
                          j ? "#d5b47c" : "#ce7153",
                          1.5,
                        ),
                      ),
                      many(7, (j) =>
                        many(8, (i) =>
                          box(
                            23 + i * 27,
                            127 + j * 10,
                            25,
                            9,
                            seededRandom(j, i) > 0.68 ? "#e37653" : "#ffd485",
                          ).style({ opacity: seededRandom(i) * 6 + 1 > j ? 1 : 0 }),
                        ),
                      ).flat(),
                    )
                : path("M124 86 H148 L162 100 V129 H124Z M148 86 V101 H162", "#27292c", 2.5),
              path("M21 247 V235 H36 L42 241 V252 M36 235 V241 H42", i ? dim : "#dd695b", 2),
              text(i ? "pod-events.log" : "cpu-profile.pdf", 55, 250, 26, ink, medium),
            ),
        ),
      )
  const lines = [
    "In staging, sign-ins block the Node.js event loop.",
    "Health checks time out and pods restart.",
    "Find the cause and load-test the fix.",
  ]
  const progress = (linearStep(t, 44.83, 45.21) * 0.61 + 0.39 * linearStep(t, 45.21, 46.18)) * lines.join("").length
  const message = (full: boolean) =>
    lines.map((l, i) => {
      const n = Math.max(0, Math.floor(progress) - lines.slice(0, i).join("").length)
      return text(full ? l : l.slice(0, n) + (n > 0 && n < l.length ? "|" : ""), 0, i * 47, 32, ink, medium)
    })
  const screen = () =>
    group()
      .style({ fill: "#fff" })
      .children(
        sent < 1 &&
          panel(94, 65 + 65 * (1 - enter) - 86 * sent, 1092, 589, 42)
            .style({
              opacity: enter * (1 - sent),
              transform: { scale: 0.95 + 0.05 * enter - 0.18 * sent },
              blur: 8 * (1 - enter),
            })
            .children(files(32, 30, 1), group(32, 368).children(message(false)), toolbar(1092, 535)),
        sent > 0 &&
          group(0, 119 * (1 - sent))
            .style({ opacity: sent })
            .children(
              files(778, 49, 0.624),
              panel(440, 249, 661, 151, 31, "#f2f3f3")
                .style({ shadow: undefined })
                .children(
                  group(22, 34, 0, 0)
                    .style({ transform: { scale: 0.79 } })
                    .children(message(true)),
                ),
              dot(162, 494, 10, ink),
              text("Reproducing the sign-in stall under load", 194, 494, 27, dim),
            ),
        player > 0 &&
          group()
            .style({ opacity: player })
            .children(controls(1280, 720, 0.61, move > 0.44)),
        move > 0.33 &&
          group()
            .style({ opacity: smoothStep(t, 51, 51.35) })
            .children(
              dot(640, 360, 51, "#12141adb"),
              h.path.source("M625 339 L664 360 L625 381Z").style({ fill: "white" }),
            ),
      )
  const z = 1 - 0.293 * zoom
  return group()
    .style({ fill: "#fff" })
    .children(
      group(189, -213 + 254 * move, 953, 193)
        .style({ opacity: zoom })
        .children(
          text("The GPT-6.3 Astra launch film is ready for review.", 0, 0, 23, ink, medium),
          text("I cut from the race to the piano and synced the app reveals to the beat.", 0, 55, 22),
          text("I checked the 1080p export for dropped frames and audio drift.", 0, 109, 22),
        ),
      group(192, 655 + 220 * move, 926, 190)
        .style({ opacity: zoom })
        .children(text("Ask a follow-up", 0, 0, 23, dim), toolbar(926, 83, true)),
      panel(640 - 640 * z, 34 * zoom + 221 * move - 155 * title, 1280 * z, 720 * z, 21 * zoom)
        .style({
          clip: "box",
          transform: { scale: 1 + 0.45 * title },
          shadow: zoom > 0 ? { x: 0, y: 9, blur: 24, color: "#21344114" } : undefined,
        })
        .children(
          group(640 * z - 640, 360 * z - 360)
            .style({ transform: { scale: z } })
            .children(screen()),
          title > 0 &&
            group(0, 0, 1280 * z, 720 * z)
              .style({ opacity: title, fill: paper })
              .children(
                text(
                  typeOn("Try your most ambitious tasks", t, 52.86, 53.99) + "|",
                  640 * z,
                  360 * z,
                  47,
                  ink,
                  heavy,
                  true,
                ),
              ),
        ),
      t > 46.87 &&
        cursor(
          1309 -
            173 * easeOutCubic(t, 46.87, 47.43) -
            1081 * smoothStep(t, 48.13, 48.86) +
            1208 * smoothStep(t, 48.89, 49.63) -
            121 * zoom -
            469 * move,
          712 - 117 * easeOutCubic(t, 46.87, 47.43) + 58 * player - 293 * zoom + 116 * move,
          1.24,
        ).style({ opacity: 1 - title }),
    )
}
