// What the Features page says (pages/FeaturesPage.ts), as data: the page draws it, the build reads
// it for the page's card (og/cards.ts) and for `llms.txt` and `features.md` (crawlers.ts), and
// `content.ts` reads and highlights the films it shows. Text in backticks is code.
//
// Every picture is corte's own output, which features/stills.sh renders into public/features: the
// films in features/, each of which compiles with the site, and frames of the example films.

import { packageName } from "@corte/core/internal/package-name"
import { featuresTitle } from "./pageTitles.ts"

/** A picture corte made, in public/, and what it shows. */
export interface Picture {
  readonly _tag: "Picture"
  readonly still: string
  readonly alt: string
}

/** One of the cartoon's cast, in public/features/cast, at the side of a heading. */
export interface Cameo {
  readonly pose:
    | "clac-show"
    | "clac-sign"
    | "mega-wind"
    | "clac-scheme"
    | "clac-looks"
    | "clac-hears"
    | "clac-hop"
    | "clac-photos"
    | "clac-stopwatch"
    | "mega-script"
    | "mega-teach"
  readonly side: "left" | "right"
}

/** What a command printed, as it printed it. */
export interface Terminal {
  readonly _tag: "Terminal"
  readonly text: string
}

/** A picture in public/, and what it shows. */
export const picture = (still: string, alt: string): Picture => ({ _tag: "Picture", still, alt })
/** What a command printed, a line each. */
export const terminal = (...lines: ReadonlyArray<string>): Terminal => ({ _tag: "Terminal", text: lines.join("\n") })

export const page = {
  title: featuresTitle,
  headline: "Everything a film needs, in one TypeScript file.",
  summary:
    "Picture, 3D, voices, music and captions, edited as an Effect program, and commands that tell you, or your agent, what every frame shows and how the mix sounds. Every picture on this page is corte's own output.",
} as const

/** The film the page opens on, in features/: its code beside it, playing. */
export const hero = {
  file: "Hello.ts",
  video: "/features/hello.mp4",
  poster: "/features/hello.jpg",
  made: "corte render Hello.ts --output hello.mp4",
} as const

/** A card in the grid of what corte does: a picture of it, or what a command printed about it. */
export interface Card {
  readonly title: string
  readonly text: string
  /** The slug of the guide that covers it. */
  readonly guide: string
  readonly show: Picture | Terminal
  /** Two columns wide. */
  readonly wide?: boolean
}

const card = (still: string) => `/features/cards/${still}.jpg`

export const cards: ReadonlyArray<Card> = [
  {
    title: "3D worlds",
    text: "Lathes, solid text, and glTF models like this fox, lit by the sun and a sky, with soft shadows and fog.",
    guide: "pixels-and-3d",
    show: picture(card("world"), "A frame of Turbina: Spot the cow and a fox in a field at sunset, in 3D"),
    wide: true,
  },
  {
    title: "Transitions",
    text: "Fade, wipe, slide, iris, slice and zoom, centered on the cut.",
    guide: "compositions",
    show: picture(card("transition"), "A frame of Cuadro mid-transition: the Moon slicing in over 1896 Paris"),
  },
  {
    title: "Video",
    text: "A frame of any file at any time, alpha kept: the 1878 gallop, twelve times.",
    guide: "drawing",
    show: picture(card("video"), "A frame of Cuadro: Muybridge's galloping horse in a grid of frames"),
  },
  {
    title: "Layers and palettes",
    text: "A group drawn to its own pixels: a lower resolution, four colours, dithering.",
    guide: "drawing",
    show: picture(card("palette"), "A frame of Turbina: Spot dithered to the four colours of CGA"),
  },
  {
    title: "Shaders",
    text: "SkSL inside Skia, reading other parts of the frame as images.",
    guide: "pixels-and-3d",
    show: picture(card("shader"), "A frame of Turbina: rings of cows spiralling in a shader tunnel"),
    wide: true,
  },
  {
    title: "Masks and color",
    text: "Masks, blends, blurs and color adjustments on any group: 1939 opens in color.",
    guide: "drawing",
    show: picture(card("mask"), "A frame of Cuadro: a sepia valley with a circle of Technicolor opening in it"),
  },
  {
    title: "Screens in 3D",
    text: "A live part of the frame as a texture: the film, on a TV in the field.",
    guide: "pixels-and-3d",
    show: picture(card("screen"), "A frame of Turbina: Spot beside an old television showing the film"),
  },
  {
    title: "Voices",
    text: "Lines in English and thirty more languages, said by speech models on your machine.",
    guide: "audio-and-captions",
    show: picture(card("voice"), "A frame of Cuadro: a 1927 microphone under a spotlight between curtains"),
    wide: true,
  },
  {
    title: "Captions",
    text: "From the lines the voices say: burned in, drawn by a view of yours, or SRT and WebVTT.",
    guide: "audio-and-captions",
    show: picture(
      card("caption"),
      "A frame of Turbina: Spot the cow captioned “Every morning, Spot eats the same grass.”",
    ),
  },
  {
    title: "Pixels from code",
    text: "A function that fills a canvas: TV snow, a burn, a tunnel.",
    guide: "pixels-and-3d",
    show: picture(card("pixels"), "A frame of Cuadro: the 1969 Moon landing on a snowy television"),
  },
  {
    title: "Models",
    text: "OBJ and glTF, with their skeletons' animations: Spot is 5,847 triangles.",
    guide: "pixels-and-3d",
    show: picture(card("model"), "A frame of Turbina: Spot the cow as a wireframe of glowing triangles"),
  },
  {
    title: "Pixelated",
    text: "1984 drawn at an eighth of the size, scaled up pixelated and dithered in a Bayer pattern.",
    guide: "drawing",
    show: picture(card("pixelated"), "A frame of Cuadro: a horse and rider in Game Boy greens, big square pixels"),
  },
  {
    title: "Text along a curve",
    text: "Any path, and the text slides along it as its offset moves.",
    guide: "text-and-layout",
    show: picture(card("curve"), "A frame of Cuadro: words running along a wave over a colored tunnel"),
    wide: true,
  },
  {
    title: "Sounds in film time",
    text: "Placed from the timeline's moments; `Foley` synthesizes the whooshes and clicks.",
    guide: "audio-and-captions",
    show: terminal(
      "$ corte timeline Cuadro.ts",
      "[9, 17)      0.300–0.550 s  effects   corte/clack",
      "[64, 67)     2.133–2.213 s  effects   corte/click",
      "[100, 124)   3.333–4.133 s  effects   corte/whoosh",
      "[405, 447)   13.500–14.900 s  effects   grind",
      "[434, 470)   14.467–15.667 s  effects   corte/powerDown",
      "[574, 577)   19.133–19.233 s  effects   corte/snip",
      "[705, 723)   23.500–24.100 s  effects   corte/impact",
    ),
  },
  {
    title: "Light and sky",
    text: "The sun, lamps and a sky; soft shadows, fog and bloom.",
    guide: "pixels-and-3d",
    show: picture(card("light"), "A frame of Turbina: the pampas at sunset, a windmill against the sun"),
  },
  {
    title: "Film stock",
    text: "Sepia, grain, flicker and weave, from effects and noise that's the same on every render.",
    guide: "animation",
    show: picture(card("stock"), "A frame of Cuadro: a sepia valley, grainy, with a road to a city"),
  },
  {
    title: "Badges that fit",
    text: "Text measured from the fonts' own metrics, so every box fits its word.",
    guide: "text-and-layout",
    show: picture(card("badge"), "A frame of Cuadro: the corte logo over a row of colored badges"),
  },
  {
    title: "Toon and outlines",
    text: "Materials from a mirror to chalk, metal, glass and toon, with outlines.",
    guide: "pixels-and-3d",
    show: picture(card("toon"), "A frame of Turbina: Spot, toon-shaded, in a swirl of yellow and pink"),
  },
  {
    title: "A mix by role",
    text: "Music dips under dialogue on its own; `corte listen` says by how much.",
    guide: "audio-and-captions",
    show: terminal(
      "$ corte listen Pelota.ts",
      "-18.0 LUFS · true peak -1.6 dBTP · platforms play at about -14",
      "",
      "[0, 39)          +8.3 dB  ✓  A ball, on the beat.",
      "[192, 212)      +12.5 dB  ✓  BALL: ¡Llegué!",
    ),
  },
  {
    title: "Spheres to teapots",
    text: "Boxes, spheres and lathes, and any OBJ file: here, the Utah teapot.",
    guide: "pixels-and-3d",
    show: picture(card("teapot"), "A frame of Cuadro: a sphere, a star, a vase and the Utah teapot on a checkerboard"),
  },
]

/** A tab of the page's examples: a film in features/examples, beside what it makes. */
export interface Tab {
  readonly name: string
  readonly guide: string
  readonly lede: string
  readonly file: string
  readonly output: Picture | Terminal
  /** The command that made the output. */
  readonly made: string
}

export const tabs: ReadonlyArray<Tab> = [
  {
    name: "Editing",
    guide: "compositions",
    lede: 'The timeline is an Effect program in film time: `yield*` means "then", and a sleep waits in the film. Sounds are placed from the same moments as the shots, so a cut never leaves them behind.',
    file: "Editing.ts",
    output: picture(
      "/features/tabs/editing.webp",
      "Mega directing from his chair, his shot opening over Clac's in an iris",
    ),
    made: "corte frame Editing.ts --at 63",
  },
  {
    name: "Picture",
    guide: "drawing",
    lede: "A view draws one frame from the moment it reads. A layer draws part of the frame to pixels of its own: at a lower resolution, dithered, with grain.",
    file: "Picture.ts",
    output: picture(
      "/features/tabs/picture.webp",
      "Clac playing a handheld game, dithered to four Game Boy greens, over a sharp status bar",
    ),
    made: "corte frame Picture.ts --at 1s",
  },
  {
    name: "3D",
    guide: "pixels-and-3d",
    lede: "A world is described each frame as data and drawn on the GPU. It's a source of pixels like any other: in a layer, under text, or on a screen in another world.",
    file: "Space.ts",
    output: picture("/features/tabs/space.webp", "Clac in 3D, toon-shaded with an inked outline, his clap stick open"),
    made: "corte frame Space.ts --at 35",
  },
  {
    name: "Text",
    guide: "text-and-layout",
    lede: "corte reads each font's own metrics, so it knows how wide text is before anything is drawn: text wraps, boxes fit, and words follow a path.",
    file: "Text.ts",
    output: picture("/features/tabs/text.webp", "Mega shouting ¡Corten!, the word arching out of his megaphone"),
    made: "corte frame Text.ts --at 1s",
  },
  {
    name: "Animation",
    guide: "animation",
    lede: "No playhead and no state from frame to frame: a view reads its moment and returns that frame. `corte motion` draws the path each Clac took.",
    file: "Animation.ts",
    output: picture(
      "/features/tabs/animation.webp",
      "The paths of three Clacs: one bouncing lower each time, one springing up past his height and back, one easing out",
    ),
    made: "corte motion Animation.ts --view Bounce,Elastic,Ease",
  },
  {
    name: "Sound",
    guide: "audio-and-captions",
    lede: "Each line waits until it's said, so a shot lasts as long as its lines. Voices run on your machine, and `corte listen` transcribes what they said.",
    file: "Sound.ts",
    output: terminal(
      "-22.5 LUFS · true peak -9.4 dBTP · platforms play at about -14",
      "",
      "Voices, in dB over what plays under them, and what was heard",
      "[0, 43)         clear dB  ✓  MEGA: ¡Corten! ¿Qué es este quilombo?",
      "[51, 86)        clear dB  ✓  CLAC: That's a wrap.",
    ),
    made: "corte listen Sound.ts",
  },
]

/** A command that checks a film, and what it made. */
export interface Check {
  readonly command: string
  readonly text: string
  readonly output: Picture | Terminal
}

export const checks: ReadonlyArray<Check> = [
  {
    command: "corte strip Cuadro.ts",
    text: "A labelled contact sheet of frames across the film.",
    output: picture(
      "/features/strip.webp",
      "Six frames of Cuadro as a contact sheet, each labelled with its shot and time",
    ),
  },
  {
    command: "corte motion Animation.ts",
    text: "A view's path over a run of frames: its speed, entrances, exits and jumps.",
    output: picture("/features/tabs/animation.webp", "The paths corte motion traced for three Clacs"),
  },
  {
    command: "corte timeline Cuadro.ts",
    text: "Every shot, sound and line, with the frames it spans and what looks wrong.",
    output: terminal(
      "2580 frames · 30 fps",
      "horse · [0, 300) · 300 frames · 0.000–10.000 s",
      "jam · [300, 600) · 300 frames · 10.000–20.000 s",
      "moon · [600, 780) · 180 frames · 20.000–26.000 s · slice over [593, 607)",
      "talkie · [780, 960) · 180 frames · 26.000–32.000 s · iris over [770, 790)",
      "color · [960, 1140) · 180 frames · 32.000–38.000 s · fade over [954, 966)",
      "tv · [1140, 1380) · 240 frames · 38.000–46.000 s",
      "pixels · [1380, 1560) · 180 frames · 46.000–52.000 s · wipe over [1374, 1386)",
    ),
  },
  {
    command: "corte listen Pelota.ts",
    text: "How loud the mix is, how far each voice stands over the music, and what a recognizer heard.",
    output: terminal(
      "-18.0 LUFS · true peak -1.6 dBTP · platforms play at about -14",
      "",
      "Voices, in dB over what plays under them, and what was heard",
      "[0, 39)          +8.3 dB  ✓  A ball, on the beat.",
      "[192, 212)      +12.5 dB  ✓  BALL: ¡Llegué!",
      "",
      "Warnings",
      "frame 0           0.0s  The mix is -18.0 LUFS; platforms play videos at about -14, so it will sound quiet next to others",
    ),
  },
]

/** One thing a department does: a title and a sentence or two. */
export interface Feature {
  readonly title: string
  readonly text: string
}

/** A department of the library, for the list of everything at the end of the page. */
export interface Department {
  readonly name: string
  /** The slug of the guide that covers it. */
  readonly guide: string
  /** A page of its own under the Features page, which its name links to over its guide. */
  readonly page?: string
  readonly modules: ReadonlyArray<string>
  readonly features: ReadonlyArray<Feature>
}

export const departments: ReadonlyArray<Department> = [
  {
    name: "Editing",
    guide: "compositions",
    modules: ["Film", "Composition", "Cut", "Tempo", "Moment"],
    features: [
      {
        title: "Shots that keep their length",
        text: "A shot lasts as long as its program, or a fixed `length` that fails if the program runs past it.",
      },
      {
        title: "Transitions",
        text: "Fade, wipe, slide, iris, slice and zoom, centered on the cut so neither shot gets shorter.",
      },
      { title: "Overlays", text: "A logo, a watermark or a name over one shot or the whole film." },
      {
        title: "The beat",
        text: "`Tempo` waits for the next bar, plays something on every beat, and changes tempo without drifting.",
      },
      { title: "Reading the cut", text: "A view can show another part of the film, as a cold open does." },
      {
        title: "Nests",
        text: "A timeline of its own, played as footage: a split screen, a replay, a picture in a picture.",
      },
      { title: "Props and services", text: "Props decoded from JSON with a Schema; what a film needs is in its type." },
    ],
  },
  {
    name: "Picture",
    guide: "drawing",
    modules: ["Video", "Scene", "Assets", "Footage", "Look"],
    features: [
      { title: "Shapes", text: "Rectangles, ellipses and SVG paths, with fills, gradients and strokes." },
      { title: "Images", text: "PNG, JPEG, WebP, GIF, and SVG drawn as vectors." },
      { title: "Video", text: "A frame of any file at any time; `Footage` places picture and sound together." },
      { title: "Effects on a group", text: "Opacity, blur, shadows, blend modes, clips, masks and color." },
      {
        title: "Layers",
        text: "A group drawn to its own pixels: pixelated, dithered, grainy, wavering or worn; `Look` chains make chalk, a line that boils, sepia.",
      },
      { title: "The scene IR", text: "Every frame is plain data that `corte inspect` prints." },
    ],
  },
  {
    name: "Pixels and 3D",
    guide: "pixels-and-3d",
    modules: ["Pixels", "Space"],
    features: [
      { title: "Pixels from code", text: "A pure function that fills a canvas." },
      { title: "Shaders", text: "SkSL inside Skia, with named image inputs." },
      { title: "3D worlds", text: "Boxes, spheres, lathes, extrusions, solid text, OBJ and glTF with skeletons." },
      {
        title: "Materials and light",
        text: "Mirror to chalk, metal, glass and toon; the sun, lamps, a sky, shadows, fog and bloom.",
      },
      { title: "A camera", text: "Perspective or orthographic, with depth of field and motion blur." },
      { title: "Screens in 3D", text: "A live part of the frame as a texture in a world." },
    ],
  },
  {
    name: "Text and layout",
    guide: "text-and-layout",
    modules: ["Video", "GoogleFonts"],
    features: [
      { title: "Text from the fonts' own metrics", text: "Anchored, wrapped, styled in spans, shrunk to fit a box." },
      {
        title: "Fonts as values",
        text: "Every Google Fonts family as a function, or your own files; never system fonts.",
      },
      { title: "Boxes and badges", text: "Fitted around every line, in every font." },
      { title: "Text along a curve", text: "Any path, and the text slides along it." },
      { title: "Stacks", text: "Rows, columns and grids that lay out like flexbox." },
    ],
  },
  {
    name: "Animation",
    guide: "animation",
    modules: ["Animation", "Easing", "Moment"],
    features: [
      { title: "Easing and interpolation", text: "Through points, with a curve between each pair." },
      { title: "Overshoot", text: "A pop that runs past its end and back, as long at 24, 30 or 60 fps." },
      { title: "Typing", text: "A character at a time, emoji and accents whole." },
      { title: "Randomness and noise", text: "The same on every render, for a hand-held drift or a shake." },
    ],
  },
  {
    name: "Sound",
    guide: "audio-and-captions",
    modules: ["Sound", "Foley", "Speech", "Mix", "Futz", "Captions"],
    features: [
      { title: "Sounds in film time", text: "Played from the timeline's moment, or lined up by a point they name." },
      { title: "Foley", text: "Whooshes, risers, impacts, clicks, chimes and zaps, synthesized." },
      { title: "Voices", text: "English and thirty more languages; each take cached until the line changes." },
      { title: "A mix by role", text: "Music dips under dialogue; `Futz` chains make a telephone, a hall, a monster." },
      { title: "Sounds made in TypeScript", text: "Synthesized sample by sample, or any file FFmpeg reads." },
      { title: "Captions", text: "Burned in, drawn by a view of yours, or exported as SRT and WebVTT." },
    ],
  },
  {
    name: "Checking",
    guide: "rendering",
    modules: [],
    features: [
      { title: "corte frame", text: "One frame as a picture; `--focus` scales up a view wherever it moved." },
      { title: "corte strip", text: "A labelled contact sheet of frames across the film." },
      { title: "corte motion", text: "A view's path over a run of frames." },
      { title: "corte timeline", text: "Every shot, sound and line, and what looks wrong." },
      { title: "corte check", text: "Every frame laid out without drawing: missing assets, text that doesn't fit." },
      { title: "corte inspect", text: "The scene a frame is made of, as data." },
      { title: "corte snapshot", text: "Approved frames, and which ones an edit changed." },
      { title: "corte listen", text: "Loudness, each voice over the music, and a transcription." },
      { title: "corte rhythm", text: "A render's pacing: cuts on the beat, motion, loudness and intensity over time." },
      { title: "--json", text: "On every command: what it made, or an error's `code` and the `next` command." },
    ],
  },
  {
    name: "Rendering",
    guide: "rendering",
    modules: ["Movie", "Rasterizer", "Skia"],
    features: [
      { title: "A live preview", text: "The picture, a scrubber, the shots and the sound, redrawn when you save." },
      { title: "Formats", text: "MP4, MOV and WebM, the last two with transparency, and GIF." },
      { title: "Speed", text: "Frames drawn several at once, across processes when views are the bottleneck." },
      { title: "Skia", text: "Every frame drawn by Skia, with images and video frames decoded once." },
      { title: "From your own program", text: "The rasterizer, the encoder and the assets are Effect services." },
    ],
  },
  {
    name: "For coding agents",
    guide: "getting-started",
    page: "/features/agents",
    modules: [],
    features: [
      { title: "Skills", text: "`corte` builds and checks a film; `corte-director` takes an idea to one." },
      { title: "Types that say what's wrong", text: "Failures, services and voices are in a film's types." },
      { title: "corte doctor", text: "What this machine can do with corte, and how to install what's missing." },
      { title: "corte generate image", text: "A picture from an image generator, cut to size and credited." },
    ],
  },
]

/** The one command the page highlights that isn't a film: how to install corte. */
export const install = `bun add ${packageName} effect @effect/platform-bun`
