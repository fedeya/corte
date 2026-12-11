# Analyzing a reference

When the user supplies a reference clip, stills, or brand system, inspect it quickly and
systematically before writing code so you capture its grammar without wasting turns on pixel
forensics or falling back to generic defaults.

## 1. Extract minimal, high-signal evidence (keep it lean)

For a short reference video, **three commands are usually enough** — do not write pixel-scraping
scripts or run dozens of `ffmpeg` passes:

```sh
# 1. Exact format, frame rate, duration, and streams
ffprobe -v error -show_entries format=duration:stream=codec_type,codec_name,width,height,r_frame_rate -of json ref.mp4

# 2. Whole-clip overview sheet, each frame labeled with its timecode
corte strip ref.mp4 --samples 18 --output out/ref-overview.png

# 3. Consecutive frames around the main cut or fastest move (e.g., frames 84-99)
ffmpeg -v error -i ref.mp4 -vf "select='between(n,84,99)',scale=360:-2,tile=4x4" -frames:v 1 out/ref-cut.png
```

If the reference has audio, listen to it: its loudness, true peak and, with `corte install
hearing`, its words phrase by phrase at their timecodes. For its silences, one probe:

```sh
corte listen ref.mp4
ffmpeg -hide_banner -nostats -i ref.mp4 -af "silencedetect=noise=-35dB:d=0.15" -f null - 2>&1 | grep silence_
```

Read `out/ref-overview.png` and `out/ref-cut.png` before designing.

## 2. Identify the governing grammar

Note only what actually defines the piece (a concise 6–8 bullet mental checklist):

- **Edit & transitions**: shot count, shot lengths, and whether transitions are hard cuts or visual
  transitions. **Map observed cuts and transitions back to corte's multi-shot timeline**
  (`Film.shot(..., { transition: Transition.slice(over) | Transition.fade(over) | Transition.slide(over) | Transition.wipe(over) | Transition.zoom(over) | Transition.iris(over) })`)
  rather than simulating a scene cut inside a single shot.
- **Framing & grid**: aspect ratio, negative space, subject scale, symmetry vs. asymmetry, rules or
  margin structure.
- **Camera vs. object motion**: from consecutive frames in `out/ref-cut.png`, separate whole-frame
  camera motion (steady linear push/pan/drift) from individual element motion, and check whether
  motion is smooth, snapped, or stepped (e.g., on twos: `Video.posterize(now, { frames: 2 })`).
- **Typography & density**: typeface character, scale jumps, weight contrast, alignment, case.
- **Color, light, and surface**: ground/ink/accent polarity (including light↔dark shot inversions),
  textures, blur/grain/dither.
- **Sound & silence**: whether sound is continuous music, sparse accents (e.g., one click at a
  cut), ambient bed, or silent.
- **Salient moments**: the 2–3 signature beats that make the reference recognizable.

## 3. Separate deliberate style from defects

Do not copy compression artifacts, platform UI overlays, watermarks, letterbox bars, dropped
frames, or illegible phone crops. Preserve deliberate choices (wide margins, stepped frame rates,
asymmetry, dark/light inversions, sparse sound, linear camera pushes).

## 4. Adapt cleanly rather than copying blindly

- Transfer the **structural grammar** (proportions, rhythm, motion physics, color roles, sound
  restraint) onto the new brief's subject and copy.
- **Adapt copy cleanly to the layout** — re-wrap and re-punctuate for the new text (never leave
  dangling punctuation like `"ISSUE 09 /"` from splitting a reference's header mechanically).
- Re-proportion layouts natively if the target aspect ratio or length differs.

## 5. Verify against the reference

Compare one `corte strip` of your opening/mid/ending frames against `out/ref-overview.png`, and one
short `corte strip` across your signature cut or fastest move against `out/ref-cut.png`. Verify
scale, alignment, motion steps, and transition timing; expect `corte rhythm` to reflect the
reference's own sparseness or stillness rather than forcing generic activity.
