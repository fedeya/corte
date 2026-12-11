#!/bin/sh
# Renders what the Features page (src/features.ts) shows into public/features, all of it corte's own
# output: Hello.ts playing for the hero, what each tab's film in examples/ makes (Clac and Mega, the
# home page's cartoon, star in them: cast.ts, and assets/ for their poses), frames of Cuadro
# and Turbina for the cards, and a contact sheet of Cuadro. Turbina and Space.ts are drawn in 3D on
# the GPU, which builds can't do, so the pictures are kept in git; run this again when a film they
# show changes.
#
#   sh apps/docs/features/stills.sh
set -eu

root=$(cd "$(dirname "$0")/../../.." && pwd)
features="$root/apps/docs/features"
out="$root/apps/docs/public/features"
corte() { bun "$root/packages/cli/src/cli.ts" "$@"; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out/tabs" "$out/cards"

# The hero: the film, and its last motion settled as the poster, for a reader who asked for less motion.
corte render "$features/Hello.ts" --output "$out/hello.mp4"
corte frame "$features/Hello.ts" --at 45 --output "$work/hello.png"
sips -s format jpeg -s formatOptions 82 "$work/hello.png" --out "$out/hello.jpg" >/dev/null

# Each tab's film, and what it makes.
# Mega's shot opening over Clac's, in the iris.
corte frame "$features/examples/Editing.ts" --at 63 --output "$out/tabs/editing.webp" --quality 80
corte frame "$features/examples/Picture.ts" --at 1s --output "$out/tabs/picture.webp" --quality 80
# The clap stick open, and the camera gone round.
corte frame "$features/examples/Space.ts" --at 35 --output "$out/tabs/space.webp" --quality 80
corte frame "$features/examples/Text.ts" --at 1s --output "$out/tabs/text.webp" --quality 80
corte motion "$features/examples/Animation.ts" --view Bounce,Elastic,Ease --output "$out/tabs/animation.webp"

# A contact sheet of Cuadro, for `corte strip`.
corte strip "$root/examples/cuadro/Cuadro.ts" --output "$out/strip.webp" --quality 78

# The cards: a frame each, at 800 pixels wide.
card() {
  corte frame "$root/examples/$2" --at "$3" --output "$work/$1.png"
  sips -Z 800 -s format jpeg -s formatOptions 78 "$work/$1.png" --out "$out/cards/$1.jpg" >/dev/null
}
card world turbina/Turbina.ts 3600
card transition cuadro/Cuadro.ts 600
card video cuadro/Cuadro.ts 120
card palette turbina/Turbina.ts 1650
card shader turbina/Turbina.ts 1950
card mask cuadro/Cuadro.ts 1050
card screen turbina/Turbina.ts 2550
card voice cuadro/Cuadro.ts 850
card caption turbina/Turbina.ts 27.77s
card pixels cuadro/Cuadro.ts 1250
card model turbina/Turbina.ts 600
card curve cuadro/Cuadro.ts 1650
card pixelated cuadro/Cuadro.ts 1470
card light turbina/Turbina.ts 200
card stock cuadro/Cuadro.ts 960
card badge cuadro/Cuadro.ts 2450
card toon turbina/Turbina.ts 2250
card teapot cuadro/Cuadro.ts 1860
