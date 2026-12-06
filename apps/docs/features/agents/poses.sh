#!/bin/sh
# The poses of the cast made for the For agents page's headings: their prompts, in the framing of
# examples/rollo/scripts/poses.sh, and, with `make`, the commands that generated them
# (features/assets/CREDITS.md). Each was then traced to SVG by examples/rollo/scripts/trace.py,
# into features/assets, and drawn 440 pixels wide into public/features/cast. agents.sh reads the
# prompts for its dry run.
#
#   sh apps/docs/features/agents/poses.sh make

frame='Draw exactly the same character as in Image 1, the same design, proportions and details, in one new pose: alone, full body, centered, large in the frame, on a plain flat medium grey background (#808080). Same brush-inked 1928-1930 black-and-white rubber hose cartoon style as Image 1: solid black ink lines of varying thickness, black, white and one soft grey, rubber hose limbs without elbows or knees, white four-finger gloves. Anatomically clear: every hand shows the side it would show in that pose, legs go into the shoes'"'"' openings. No ground shadow, no motion lines, no text, no color.'
clac='Image 1 is the model sheet of Clac, a clapperboard character.'
mega='Image 1 is the model sheet of the Megáfono, a film director whose mouth is a megaphone, with a beret, scarf, jodhpurs and riding boots.'

looks="$clac New pose: facing left, leaning in to peer through a big round magnifying glass held up in one gloved hand, one eye hugely magnified behind the lens, the other hand on its hip, clap stick shut in a curious, knowing smile. $frame"
hears="$clac New pose: facing right, wearing big old-fashioned headphones over the top of its slate, one gloved hand pressing an earcup, eyes closed in rapt attention, the other hand lifted conducting with one finger, clap stick open in a little smile, one foot tapping. $frame"
photos="$clac New pose: facing front, holding up two small square photographs side by side, one in each gloved hand, looking from one to the other with one eye squinted and the other wide, clap stick pursed shut, as if spotting the difference. $frame"
stopwatch="$clac New pose: facing left, holding up a big round pocket stopwatch on a chain in one gloved hand, the other hand pointing at its dial with one finger, eyes on the dial, clap stick open as if counting out loud, one foot tapping impatiently. $frame"
script="$mega New pose: standing, three-quarter view facing right, holding a thick script open in one gloved hand and striking out a line in it with a big pencil in the other, his megaphone mouth turned down in a scowl, eyebrows furrowed. $frame"
teach="$mega New pose: standing beside a small blackboard on an easel, three-quarter view facing left, tapping the blank blackboard with a long wooden pointer in one gloved hand, the other hand raised with one finger up, lecturing, the megaphone pointed at the board. The blackboard is blank. $frame"

if [ "${1:-}" = make ]; then
  set -eu
  root=$(cd "$(dirname "$0")/../../../.." && pwd)
  cd "$root/apps/docs/features"
  corte() { bun "$root/packages/cli/src/cli.ts" "$@"; }
  pose() { corte generate image "$2" --ref "../../../examples/rollo/assets/ref/$3.png" --output "assets/$1.png" --json; }
  pose clac-looks "$looks" clac
  pose clac-hears "$hears" clac
  pose clac-photos "$photos" clac
  pose clac-stopwatch "$stopwatch" clac
  pose mega-script "$script" megafono
  pose mega-teach "$teach" megafono
fi
