# Original pictures at slow speed

Run from the repository root. The dial carries a frame number in type and in seven bits, high bit first. It flashes and clicks at picture 62 (counting from zero). The first row plays all 120 pictures at quarter speed. The next rows share a silent file with uneven timestamps, at quarter speed and half speed. It holds picture 0 for three ticks of a 240 Hz clock, picture 1 for one tick and the next two for two ticks each, repeating. A short picture can fall between samples.

Generate both inputs once. Each render here uses one process and one frame at a time.

```sh
dir=benchmarks/footage
bun run corte render "$dir/Source.ts" --processes 1 --concurrency 1 --output "$dir/regular.mp4"
ffmpeg -threads 2 -i "$dir/regular.mp4" -an -vf "settb=1/240,setpts='2*N+eq(mod(N,4),1)'" \
  -fps_mode passthrough -enc_time_base:v 1/240 -c:v libx264 -bf 3 -threads 2 -crf 13 "$dir/variable.mp4"
```

Copy `Film.ts` and both inputs into the same directory of a checkout of `7976edb10`. Render that checkout's `Film.ts` there and copy the resulting `before.mp4` back beside `Compare.ts`.

```sh
bun run corte render benchmarks/footage/Film.ts --processes 1 --concurrency 1 --output benchmarks/footage/before.mp4
```

In the new checkout, render the exact same edit and put both outputs side by side. The comparison plays one copy of the sound.

```sh
bun run corte render benchmarks/footage/Film.ts --processes 1 --concurrency 1 --output benchmarks/footage/after.mp4
bun run corte render benchmarks/footage/Compare.ts --processes 1 --concurrency 1 --output benchmarks/footage/compare.mp4
```
