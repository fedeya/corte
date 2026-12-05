#!/bin/bash
# Generates the brand's logo directions from Clac's model sheet, two takes each, into out/logo.
#   bash scripts/logos.sh                     (run from examples/rollo)
# With TAKES="badge:1 face:1 leaning:2", fetches those takes instead, whole, and traces each into
# out/logo/traced/<name>.svg.
cd "$(dirname "$0")/.."
style="Brush-inked 1928-1930 black-and-white rubber hose cartoon style, exactly the same character design as Image 1: solid black ink lines of varying thickness, black, white and one soft grey. No text, no letters, no numbers, no color."
gen() {
  local name=$1 ref=$2 prompt=$3
  if [ -n "${TAKES:-}" ]; then
    local take
    take=$(tr ' ' '\n' <<< "$TAKES" | grep "^$name:" | cut -d: -f2)
    [ -z "$take" ] && return
    mkdir -p out/logo/src out/logo/traced
    timeout 600 bun ../../packages/cli/src/cli.ts generate image "$prompt $style" --ref "$ref" --size 1024x1024 --take "$take" --output "out/logo/src/$name.png" --json 2>&1 | grep -o '"generated":[a-z]*' | sed "s/^/$name /"
    "${PYTHON:-python3}" scripts/trace.py "out/logo/src/$name.png" out/logo/traced 1 1 "$name"
    return
  fi
  timeout 900 bun ../../packages/cli/src/cli.ts generate image "$prompt $style" --ref "$ref" --size 1024x1024 --takes 2 --json 2>&1 | grep '"ok"' | python3 -c "import json,sys,shutil; d=json.loads(sys.stdin.read()); shutil.copy(d['sheet'], 'out/logo/$name-takes.png'); print('$name ok')"
}
gen badge assets/ref/clac.png "A logo emblem: Clac, the clapperboard character of Image 1, from the waist up, facing us, the sweetest smile, a black beret tilted on the top of its clap stick, one white-gloved hand giving a thumbs up, inside a thick black circular border with an empty white ring around it for lettering, on a plain white background. Bold, simple, few lines, readable small, like a 1930s film studio's title emblem." &
gen face assets/ref/clac.png "A minimal logo mark: only Clac's head, the clapperboard of Image 1 seen straight from the front, the clap stick with its diagonal stripes slightly open like a grin, two big round eyes with pie-cut pupils and a wide smile on the slate, a black beret on top. Very bold and simple, thick even lines, flat black and white only, centered on a plain white background, it must read at 32 pixels like an app icon." &
gen leaning assets/ref/clac.png "A logo: Clac, the clapperboard character of Image 1, full body, leaning with one elbow on top of a long empty horizontal white plaque with a thick black border (where a name will go), legs crossed, the other hand on its hip, a sly sweet smile, a black beret tilted on its clap stick. Centered on a plain white background, the plaque wide and in the lower half. Bold and simple." &
gen eyes out/logo/src/icon.png "Image 1 is a logo mark. Redraw only part of it as a new, very simple icon on a solid black background: the striped clap stick with the black beret on top, slightly open, and under it, in the darkness of the board, only two big round white eyes with black pupils looking sideways, sly. Nothing else of the face, no mouth, no outline of the board: the board is the black background itself. Very bold, few shapes, it must read at 16 pixels." &
gen stick out/logo/src/icon.png "Image 1 is a logo mark. Redraw only its top as a new, minimal geometric icon: the clap stick, a thick bar with three bold diagonal stripes, hinged open at an angle on a round hinge, with the black beret sitting on it. No face, no board, no eyes. Flat black and white only, very bold and geometric, centered on a plain white background, it must read at 16 pixels." &
gen icon out/logo/src/face.png "Image 1 is a logo mark. Redraw it as its small version, an app icon that must read at 16 to 32 pixels: the same clapperboard head with the beret and the striped clap stick, but far fewer lines: no collar, no buttons, no lines on the slate, only two very big round eyes with big pupils and one wide simple smile, every line twice as thick, the stick with just three bold stripes, the beret a simple bold shape. Flat black and white only, centered on a plain white background." &
wait
