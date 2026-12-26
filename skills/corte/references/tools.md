# Tools and assets

What to use when corte's own primitives aren't enough: Blender for 3D, generators and open
libraries for pictures, footage, sound and music, transcription to time picture to a recorded
voice, fonts, palettes, and FFmpeg. Every file a film didn't make goes in `assets/CREDITS.md`
with its source, author and license.

## Contents

- Make it in corte first
- 3D: Blender and model libraries
- Pictures
- Footage
- Sound effects and music
- Voices and word timings
- Fonts
- Palettes
- FFmpeg recipes
- MCP servers

## Make it in corte first

Shapes, type, gradients, masks, layers with dither and grain, pixel sources, SkSL shaders
(`Pixels.source`), 3D meshes made in code (`Space.box`, `lathe`, `extrude`, `tube`, `sweep`, `loft`,
`thicken`, `combine`, `union`, `subtract`, `intersect`), synthesized sound effects
(`Foley.*`, `Sound.synth`), a synthesized score and local voices need no files and no licenses,
and render the same everywhere. A picture made from shapes also animates: its parts move,
draw on and recolor. Reach for files when the film needs something corte can't draw well: a
photograph, a real place, a character with a skeleton, a real sound.

Two limits shape every file you bring in:

- **3D** from glTF or GLB brings geometry, vertex colors, UVs, skins and animations, and each
  primitive as a surface of its own with its material: its base color and texture, its metallic
  and roughness factors and texture, its normal map, a clear coat, anisotropy, iridescence, sheen,
  transmission, thickness, volume attenuation and dispersion with their textures, or unlit; what it doesn't draw,
  `corte frame` lists under `unread`. Textures are PNG,
  JPEG or WebP, in the file or beside it. Draco and meshopt compression come through. Use
  `.nodes({ Face: { morphs: { Smile: 0.8 } } })` to override a glTF shape key during playback.
  Convert KTX2 textures before importing.
- **Sound** files are anything FFmpeg reads, decoded on first use, at their own rate,
  mono or stereo: pass `Assets.sound(name, file, { role, points })` directly to
  `Sound.play` or `Sound.loop`. Trim a file's silence first (below), so it lasts as long as it sounds.

## 3D: Blender and model libraries

**Blender headless** makes and converts models from a Python script:
`blender -b --factory-startup -P make.py -- out.glb`. The factory scene starts with a cube, a
camera and a light: delete them first or they land in the file. Its exports are Y-up and load
in `Assets.model` as they are. Tested with Blender 5.3:

```python
import sys, bpy
out = sys.argv[sys.argv.index("--") + 1]
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()

def material(name, rgba):
    m = bpy.data.materials.new(name)                    # comes with nodes in Blender 5
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = rgba
    return m

bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.5, depth=1.0, location=(0, 0, 0.5))
bpy.context.object.data.materials.append(material("glaze", (0.85, 0.32, 0.22, 1)))
bpy.ops.object.shade_smooth()
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_apply=True)
```

- 3D text: `bpy.ops.object.text_add()`, set `data.body`, `data.font = bpy.data.fonts.load(path)`
  and `data.extrude`, then `bpy.ops.object.convert(target="MESH")`. In corte use
  `h.text.geometry({ font, depth }).children(title)` in a spatial view.
- A rig: `bpy.ops.object.armature_add()`, then `parent_set(type="ARMATURE_AUTO")`; keyframed
  actions export as animation clips that a thing plays with `animation: { clip, time }`.
- Converting a downloaded model to something corte reads: import it (`import_scene.gltf`,
  `import_scene.fbx`, `wm.obj_import`), then export a GLB with
  `export_image_format="JPEG"`. Blender is GPL; what you make with it is yours.
- Blender MCP servers (`ahujasid/mcp-for-blender`, Blender Lab's `blender_mcp`) let an agent drive
  a running Blender and look at its viewport. They help for modeling by eye; the script above is
  enough for most films.

**Model libraries**

| Source | License | Notes |
|---|---|---|
| Poly Haven (polyhaven.com) | CC0 | API: `curl -A "<your app>/1.0" https://api.polyhaven.com/files/<asset>`; a unique User-Agent is required; credit is asked. Pack its glTF to one GLB. Its HDRIs, as `.hdr` or `.exr`, go in a Space source's `panoramas` and light the world |
| Kenney (kenney.nl/assets) | CC0 | Low-poly kits, game-ready |
| Quaternius (quaternius.com) | CC0 | Characters, many rigged and animated |
| Khronos glTF-Sample-Assets (GitHub) | Per model, in `metadata.json` | The Fox is CC0 with a CC BY rig: credit it |
| Sketchfab | Per model | Filter `downloadable=true&license=cc0` (or `by`); avoid NC and ND; credit BY models' authors. Downloads need an API token |
| Smithsonian 3D (3d.si.edu/cc0) | CC0 | Scanned objects from the collections |
| NASA 3D Resources (GitHub) | Usually not copyrighted | Don't imply endorsement or use NASA logos |
| Mixamo | Free to use in a film, not to redistribute | Characters and animations; needs an Adobe login, no API, FBX: convert through Blender |

**Generated models** (Meshy, Tripo, Hunyuan3D, TRELLIS, through their APIs or fal): useful for a
prop the film needs once. Check the plan's terms: free tiers of some services keep the rights or
require credit. Clean their output into one GLB: `npx @gltf-transform/cli copy in.gltf out.glb`
packs loose files, and `npx @gltf-transform/cli png in.glb out.glb` converts WebP textures.

## Pictures

**Generate with corte.** `corte generate image` asks a generator for a picture, cuts it to the
exact size you'll use, keeps every take in the film's `out/takes` (asking again sends nothing),
writes its row in `assets/CREDITS.md`, and a sheet to look at in `out/sheets`. `--with auto` takes
the first generator ready: `OPENAI_API_KEY`, `GEMINI_API_KEY`, then the user's ChatGPT plan through
Codex signed in with `codex login` (`corte doctor` says which). Any other route, such as another
agent's image tool, is a program of the user's: `--with ./program`, which gets the path of a JSON
request and writes the PNG.

| You want | Run |
|---|---|
| What can make pictures here | `corte doctor --json` (`generators`) |
| One picture | `corte generate image "<prompt>" --size 1080x1920 --json` |
| A character or prop to place | `… "<prompt>" --transparent --size 800x800` |
| To choose among a few | `… --takes 3 --json`, read the sheet, then run its `next` with the take's number |
| A picture from a reference | `… "Image 1 as …" --ref ref.png` (name references Image 1, 2… in order) |
| Every picture of a film | a plan, `assets/images.json`, then `corte generate images assets/images.json --json` |
| To see what would be sent | `… --dry-run --json` |

`--takes` writes nothing to `assets/` or `CREDITS.md`: the takes go to `out/takes` and the sheet
labels them; the `next` the answer gives is the same command, every flag kept, with `--take <n>`,
and it costs nothing, since the take is kept. `"generated": false` in an answer means the picture
came from a kept take (`from` says which): nothing was sent.

A plan lists the pictures once, and running it again makes only what changed. Its paths start
from the film's folder, the one that holds `assets/`, wherever the plan is:

```json
{ "size": "1080x1920", "images": [
  { "prompt": "a lighthouse at dusk, palette #1B2A41 #F2C14E, flat, no text", "output": "assets/img/lighthouse.png" },
  { "prompt": "Image 1 as a clay figure, plain grey background", "refs": ["assets/ref/hero.png"],
    "size": "800x800", "transparent": true, "output": "assets/img/hero.png", "takes": 3 }
] }
```

An image with `"takes"` and no `"take"` makes its takes for the sheet and nothing in `assets/`.
The answer's `next` is the command that chooses, `corte generate images assets/images.json
--choose 2=<n>`: it writes `"take"` into the plan (keep `"takes"` beside it) and delivers the
pick from the kept take. The plan's `"with"` is its generator; `--with` overrides it. A plan in
`assets/` gets no credits row of its own.

Read `warnings` in every answer: a picture enlarged more than 1.5 times to fill its size may
look soft (ask for a smaller size, or use it smaller), and takes that came out the same mean the
generator ignores the take.

- Prompt with the film's tokens and style: its palette as hex, its era, its materials, lighting,
  framing, and "no text" unless the text is the point.
- For a subject to place on a shot, `--transparent`; or a plain flat background, cut out after
  (below).
- Look at the sheet before a picture goes in a shot: one read shows every take, and one with
  transparency on light and on dark, where a halo shows.
- **A reference leaves the machine.** A picture corte generated (a take in `out/takes`, or an
  asset its `CREDITS.md` says was generated) goes without asking; any other may show a person, so
  corte asks first. With `--json` it answers `ok: false`, `code: "consent_required"`, and an `ask`:
  put that question to the user and wait; only if they agree, run the `retry`. Never add
  `--share-references` yourself.
- Generated pictures can carry invisible watermarks (Gemini's SynthID), and some plans keep rights.

**Tools**

- Cut out a subject: `uvx --from "rembg[cpu,cli]" rembg i -m birefnet-general in.png out.png`
  (pass `-m birefnet-general`, MIT: the default model is non-commercial).
- Crop to fill a frame: `magick in.jpg -resize 1920x1080^ -gravity center -extent 1920x1080 out.jpg`,
  or with FFmpeg, which corte needs anyway: `ffmpeg -i in.jpg -vf "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080" out.png`.
  `sips -g pixelWidth -g pixelHeight in.png` reads a size on macOS.
- Trace to vectors, to animate as paths: `vtracer --input in.png --output out.svg --preset poster`
  (`cargo install vtracer-cli`), or `potrace` for one color. The SVG file draws whole as an image,
  in vectors (`Assets.image`); to move its parts apart, take each path's `d` (after
  `npx svgo --multipass` has baked its transforms in) and draw it with `h.path`.

**Open collections**

| Source | License | How |
|---|---|---|
| Wikimedia Commons | Per file: prefer public domain, CC0 or CC BY | API with `prop=imageinfo&iiprop=url|extmetadata`; `extmetadata` gives the license and artist |
| NASA images (images.nasa.gov) | Usually not copyrighted | `https://images-api.nasa.gov/search?q=<query>&media_type=image` |
| Smithsonian Open Access | CC0 | API key from api.data.gov; search with `media_usage:CC0` |
| The Met | CC0 where `isPublicDomain` is true | `collectionapi.metmuseum.org/public/collection/v1/search?q=<query>&hasImages=true` |
| Rijksmuseum | CC0 | `data.rijksmuseum.nl` search; images through IIIF |
| Library of Congress | Per item: prefer "Free to Use" sets | Add `?fo=json` to a search URL |
| Unsplash, Pexels | Free, no credit required; no reselling unaltered copies | Pexels has an API with a key |

## Footage

- **Stock**: Pexels (`api.pexels.com/v1/videos/search`, key), Pixabay (`pixabay.com/api/videos/`,
  key; download, don't hotlink), the Internet Archive and its Prelinger collection
  (`uvx --from internetarchive ia download <id> --glob="*.mp4"`; each item states its license),
  NASA (the images API with `media_type=video`).
- **Generated video** (Google's Veo and Gemini video models, Kling, Runway, and others on fal or
  Replicate): 3 to 30 second clips, fixed aspect ratios, per-second pricing, faces and text that
  drift, invisible watermarks. Good for a background or a texture on a screen, risky as the hero.
  Check the provider's current docs; these change fast.
- **yt-dlp** downloads from video sites, which usually breaches their terms and grants no rights.
  Use it only for footage the user owns, public-domain footage, or footage with a license that
  allows it (check `license` in `--write-info-json`).
- In corte a recording is `Assets.video(name, file)`, loaded on first use. A clip of it,
  picture and sound together, is `Footage.play(Demo, { from, to, rate })` in the timeline, drawn
  by the shot's view with `h.video.clip(clip, h.reads.time)`: one mapping, so they stay in
  sync through every recut. `h.video.source(Demo).time(seconds)` draws a frame without its sound.
  `Footage.loop(Demo, { from, to })` goes round that part until its shot ends, sound included.
- **Lottie** (LottieFiles, After Effects through Bodymovin 5+): a `.json` or `.lottie` is a video
  too, `Assets.video(name, file)`, drawn as vectors with the same `Footage.play` and `h.video`.
  What corte doesn't draw yet (text layers, expressions, most effects) fails with
  `UnsupportedLottieError`, naming each feature and layer; Bodymovin 4 files fail as unreadable.
  `corte frame` lists the layers each Lottie shows.

## Sound effects and music

**Effects**

| Source | License | Notes |
|---|---|---|
| corte's `Foley.*` | Yours | Synthesized; start here |
| Freesound | Per sound: filter `license:"Creative Commons 0"` | API with a key; previews are free to fetch, originals need OAuth; credit CC BY sounds |
| Kenney audio | CC0 | Interface and game sounds |
| Sonniss GDC bundles | Royalty-free, no credit, no redistribution | Gigabytes of WAV; download by hand |
| BBC Sound Effects | Personal, educational or research use only | Not for anything published commercially |

**Music**

| Source | License | Notes |
|---|---|---|
| A synthesized score | Yours | `templates/film/score.ts`, on the film's own grid |
| Incompetech (Kevin MacLeod) | CC BY 4.0 | Credit: "Title" Kevin MacLeod (incompetech.com), Licensed under Creative Commons: By Attribution 4.0 |
| Free Music Archive | Per track; many are NC or ND | Check each one |
| Pixabay music | Pixabay Content License | No API; download by hand |
| YouTube Audio Library | For YouTube | Skip it for films that go elsewhere |
| Stable Audio, ElevenLabs Music | Commercial use on their terms (paid plans) | Generated from a prompt, through their APIs |
| Suno | Commercial use only on paid plans | No official API |
| ACE-Step (local) | MIT weights | Runs on Apple silicon |
| MusicGen | Non-commercial weights | Avoid for published films |

A track you didn't make needs its BPM and first downbeat on the grid (`sound.md`).

**Editing**: `sox in.wav out.wav silence 1 0.1 1% reverse silence 1 0.1 1% reverse` trims
silence from both ends; `uvx demucs --two-stems=vocals song.mp3` splits a song into vocals and the
rest (the music's license doesn't change).

## Voices and word timings

- corte's local voices (`Speech.model`: Supertonic, Kokoro, Kitten, Chatterbox for lines that
  act, and Qwen3-TTS for characters designed from a description and lines directed in words) come
  first: free, offline, cached, and each line lasts as long as its take.
- ElevenLabs has its own cast, `ElevenLabs.voice("voice-id", { model, language })`, which acts an
  intensity, and with `eleven_v3` or `eleven_v4` a line's `direction`, and keeps its takes; it needs the user's `ELEVENLABS_API_KEY`, so ask before using it.
- Other cloud voices (OpenAI's speech models and the like) cast a voice as a model does, with an engine
  of your own: `Narrator.toLayer({ language: "en", speak: (lines) => … })`, an Effect that gives
  one WAV for each line, in order, calling the service with `HttpClient`. Wrap it in
  `Speech.cached("service/model/voice", engine)` so each line is paid for once, not every render. Their lines are still
  lines: timed, captioned, in the dialogue's mix. Their terms require saying the voice is AI and,
  for commercial use, a paid plan. Piper is local but GPL, with per-voice rights.
- **A voice the user recorded**: cut into one WAV per line, it casts a voice as an engine of your
  own does, `Witness.toLayer({ language: "es", trim: false, speak })` with `speak` returning each
  line's take: its lines are timed and captioned as any line's, and `trim: false` plays each take
  whole, its breaths and pauses included. As one long recording, it's played in the film as
  dialogue (footage's own sound, or `role: "dialogue"`), and `corte listen` measures it against what plays under it and, with
  `corte install hearing`, writes down what it hears of it, without word times. Its captions are
  yours to write: `captions:` and `corte captions` cover lines said with `say`. For the picture to
  hit its words, convert it (`ffmpeg -i take.m4a -ar 16000 -ac 1 -c:a pcm_s16le take.wav`),
  transcribe it with word timestamps, and turn the words the picture must hit into
  marks: the moment it started playing plus each word's seconds,
  `Moment.add(playing.start, Duration.seconds(word.start))`:
  - `whisper-cli -m ggml-large-v3-turbo.bin -f take.wav -ml 1 -sow -oj` (whisper.cpp,
    `brew install whisper-cpp`; one word per segment, in JSON);
  - `mlx_whisper take.wav --model mlx-community/whisper-large-v3-turbo --word-timestamps True -f json`
    on Apple silicon;
  - `uvx whisperx take.wav --compute_type int8 --output_format json` for the tightest alignment.
  Put the recording itself in the film at its full quality (`Assets.sound`, `role: "dialogue"`),
  not the 16 kHz copy.
- **Words in a clip's sound** (archival radio, an interview, a video's own sound), to find where
  they fall without those tools: `Speech.transcriber`, the Whisper model `corte install hearing`
  fetched, writes down what each sound says, without word times. Hand it overlapping pieces at
  once, so the model loads once, and read where each word first appears:

  ```ts
  // ffmpeg -i clip.mp4 -vn -ac 1 -ar 16000 -f f32le clip.f32 && bun find-words.ts clip.f32
  import { BunRuntime, BunServices } from "@effect/platform-bun"
  import { Speech } from "corte-video"
  import { Console, Effect, FileSystem, Layer } from "effect"

  const rate = 16_000
  BunRuntime.runMain(
    Effect.gen(function* () {
      const bytes = yield* (yield* FileSystem.FileSystem).readFile(process.argv[2] ?? "clip.f32")
      const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
      const starts = Array.from({ length: Math.ceil(samples.length / rate / 4) }, (_, piece) => piece * 4)
      const sounds = starts.map((at) => ({ samples: samples.slice(at * rate, (at + 8) * rate), sampleRate: rate, language: "en" }))
      const texts = yield* (yield* Speech.Transcriber).transcribe(sounds)
      for (const [index, text] of texts.entries()) yield* Console.log(`${starts[index]}s\t${text}`)
    }).pipe(Effect.provide(Speech.transcriber.pipe(Layer.provideMerge(BunServices.layer)))),
  )
  ```

  Eight-second pieces every four seconds place a word within a few seconds; narrow the pieces
  around it to place it closer.

## Fonts

A Google Fonts family needs no file: `GoogleFonts.Inter({ weight: 700 })` downloads a static
instance of that face once, into corte's cache, and the Open Font License travels with Google's
own copy. A face that isn't on Google Fonts is a file, `Assets.font(name, url)`: a TTF, OTF, WOFF or WOFF2,
a **static** one, since a variable font's measurements don't match what's drawn.

1. Download from the google/fonts repository, which keeps each family under `ofl/<family>/`
   (`apache/` and `ufl/` for a few) with its license:
   `curl -L -o Font.ttf "https://raw.githubusercontent.com/google/fonts/main/ofl/<family>/<File>.ttf"`.
   Most families there are variable (`Family[wght].ttf`); a few still ship `static/` files.
2. Make a static instance of each weight you need:
   `uvx --from fonttools fonttools varLib.instancer Font.ttf wght=800 --static -o Font-ExtraBold.ttf`.
   Axes you don't name are pinned to their defaults; name the others (`opsz=144 SOFT=0`) when the
   design depends on them.
3. Keep the `OFL.txt` beside the files. The Open Font License allows any use in a video and asks
   no credit on screen; its obligations travel with the font files.

Fontsource's npm packages ship WOFF and WOFF2, which corte reads as they are. A collection of
faces (`.ttc`, `.otc`, as Noto's CJK fonts ship) takes the face you want by its full or PostScript
name: `Assets.font("Kanji", url, { face: "Noto Sans CJK JP Bold" })`; a wrong or missing `face`
fails listing the faces the file holds. For pairing, Google
Fonts' guide (fonts.google.com/knowledge, "pairing typefaces") is a good start; for a film,
one family is often enough.

## Palettes

- **Lospec** palettes, for dithered and pixel looks: `curl https://lospec.com/palette-list/<slug>.json`
  gives `{"colors": ["0f380f", …]}`, which become a dither filter's palette:
  `Filters.Dither.with({ palette: colors.map((hex) => `#${hex}`) })`. Credit the palette's author.
- Ramps between two colors: `Scene.colorInterpolator("oklab")(a, b, share)` mixes as a
  gradient does (`"oklch"` for vivid steps), or oklch.com to pick by eye.

## FFmpeg recipes

```sh
# What a file is
ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate:format=duration -of json in.mp4
# A piece of a clip, re-encoded so the cut is exact
ffmpeg -ss 1.5 -i in.mp4 -t 2 -c:v libx264 -crf 18 -c:a aac out.mp4
# Conform a clip to the film: size, aspect, frame rate
ffmpeg -i in.mp4 -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30" -pix_fmt yuv420p out.mp4
# One frame, or two a second
ffmpeg -ss 3 -i in.mp4 -frames:v 1 f.png
ffmpeg -i in.mp4 -vf fps=2 frames/%05d.png
# A contact sheet of a finished file, each frame labeled with its timecode: corte strip reads any video
corte strip film.mp4 --samples 24 --output sheet.png
# Loudness of a file corte didn't make (corte listen in.mp4 measures it), brought to -14 LUFS, the picture copied
ffmpeg -i in.mp4 -c:v copy -af loudnorm=I=-14:TP=-1.5:LRA=11 -ar 48000 -c:a aac -b:a 192k out.mp4
# Smaller, for X or web: prefer encoding once during render with --crf and --max-bitrate
corte render Film.ts --output film-x.mp4 --crf 20 --max-bitrate 12M
# Or re-encode an existing file with a bitrate cap and keyframes every 2 s
ffmpeg -i film.mp4 -c:v libx264 -profile:v high -crf 20 -maxrate 12M -bufsize 24M -pix_fmt yuv420p -g 60 -c:a copy -movflags +faststart film-x.mp4
```

## MCP servers

If the environment has them, these give an agent tools directly: Blender (`mcp-for-blender`, or
Blender Lab's `blender_mcp`), fal and Replicate (images, video, 3D, music through many models),
ElevenLabs (voices, effects, music), Ideogram, Meshy, Hugging Face Spaces. Each needs the user's
account and key; ask before using a paid one, and say what it will cost when you can.
