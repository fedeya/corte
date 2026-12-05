#!/bin/bash
# A wide logo exploration for corte around Clac: eight different ideas, two takes each, into
# out/logo/explore/<name>-takes.png. The character ones take Clac's model sheet as reference.
#   bash scripts/explore-logos.sh   (run from examples/rollo)
# With TAKES="seal:2", fetches those takes whole into out/logo/src/<name>.png instead.
cd "$(dirname "$0")/.."
ref=assets/ref/clac.png
look="Professional logo design, black and white only, crisp, bold, centered on a plain off-white background, lots of empty space around it."
gen() {
  local name=$1 prompt=$2 withref=$3
  local args=(generate image "$prompt $look" --size 1024x1024 --json)
    [ "$withref" = ref ] && args+=(--ref "$ref")
  [ "$withref" = seal ] && args+=(--ref out/logo/src/seal.png)
  if [ -n "${TAKES:-}" ]; then
    local take
    take=$(tr ' ' '\n' <<< "$TAKES" | grep "^$name:" | cut -d: -f2)
    [ -z "$take" ] && return
    mkdir -p out/logo/src
    timeout 900 bun ../../packages/cli/src/cli.ts "${args[@]}" --take "$take" --output "out/logo/src/$name.png" 2>&1 | grep -o '"generated":[a-z]*' | sed "s/^/$name /"
    return
  fi
  timeout 900 bun ../../packages/cli/src/cli.ts "${args[@]}" --takes 2 2>&1 | grep '"ok"' | python3 -c "import json,sys,shutil; d=json.loads(sys.stdin.read()); shutil.copy(d['sheet'], 'out/logo/explore/$name-takes.png'); print('$name ok')"
}
gen wordmark "A hand-lettered wordmark that reads exactly \"corte\" in lowercase, in the style of a 1930 cartoon short's title lettering, bouncy and inky, where the letter o is the face of Clac (the clapperboard character of Image 1): two big pie-cut eyes and a grin, and the crossbar of the t is a striped clap stick." ref &
gen monogram "A single-letter monogram logo: a bold lowercase c built from an open clapperboard seen from the side, its striped clap stick as the top of the c, and inside the c, in the dark, two big round cartoon eyes looking sideways. Geometric, modern, iconic, readable as a 16 pixel favicon." noref &
gen reel "A round emblem: a vintage film reel with its five holes, and in the middle hole the face of Clac (the clapperboard character of Image 1) peeking out grinning, wearing a black beret. Inked 1930s cartoon style, thick lines, iconic." ref &
gen twoface "A mascot logo of Clac (the clapperboard character of Image 1) seen from the front, its face split down the middle: the left half sweet and innocent with a big shiny eye and a happy smile, the right half sinister with a narrow eye and a sharp toothy grin. Black beret. Inked 1930s rubber hose cartoon style, bold and simple." ref &
gen grin "A minimal logo: in a solid black circle, only a sinister wide toothy grin and two narrow white eyes floating in the dark, and above them the striped clap stick of a clapperboard tilted like a hat, like a cartoon villain lurking. Nothing else. Very bold and simple, iconic at small sizes." noref &
gen seal "A circular studio seal: the words CORTE PICTURES around the top of the ring and the word EST. 2026 at the bottom, and in the centre Clac (the clapperboard character of Image 1), from the waist up, tipping a black beret. 1930s film studio title emblem, inked, bold." ref &
gen scissors "A clever minimal logo: a clapperboard whose open striped clap stick and the board below it form the two blades of a pair of scissors, cutting a strip of film. Flat, geometric, modern, iconic, readable at 16 pixels." noref &
gen modern "A modern flat app icon logo of a friendly clapperboard character: a rounded black square with a striped top bar slightly open like a mouth, two simple white dot eyes and a small smile, Swiss modern minimal style, no outlines, solid shapes only, like a tech startup's mascot icon." noref &
gen sealsmall "Image 1 is a studio seal logo. Redraw it as its small version, an icon that must read at 16 to 32 pixels: the same thick round black ring but with no lettering at all, and inside it only Clac's head, the clapperboard with the striped clap stick and the black beret, big and filling the circle, two big eyes and a wide grin, every line thick, far fewer details." seal &
wait
