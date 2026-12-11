#!/bin/sh
# Renders the pictures the For agents page (src/agents.ts) shows into public/features/agents, and runs
# again each command whose output the page prints, so each can be set beside what src/agents.ts says
# it printed. Run it from anywhere; it prints every output under the command that made it.
#
# The page's loop is Marquee.ts without its `minFontSize`, then with it: this takes the line out for
# the first check and puts the file back. wrong/ holds films with a mistake each, which the site's
# own check leaves out.
#
#   sh apps/docs/features/agents/agents.sh
set -eu

root=$(cd "$(dirname "$0")/../../../.." && pwd)
agents="$root/apps/docs/features/agents"
examples="$root/apps/docs/features/examples"
out="$root/apps/docs/public/features/agents"
corte() { bun "$root/packages/cli/src/cli.ts" "$@"; }

# corte writes these next to the films, where the page's outputs name them, and this removes them
# when it ends: it stops before it starts if one is there already, so it only removes its own.
for made in snapshots out editing.mp4 sound.srt; do
  if [ -e "$examples/$made" ]; then
    echo "agents.sh writes and then removes $examples/$made, which is there already: move it away first" >&2
    exit 1
  fi
done

work=$(mktemp -d)
# The films this changes on the way, put back however it ends, and what corte writes next to them.
cp "$agents/Marquee.ts" "$examples/Editing.ts" "$work/"
trap 'cp "$work/Marquee.ts" "$agents/"; cp "$work/Editing.ts" "$examples/"; rm -rf "$examples/snapshots" "$examples/out" "$examples/editing.mp4" "$examples/sound.srt" "$work"' EXIT
mkdir -p "$out"
say() { printf '\n$ %s\n' "$*"; }
jpeg() { sips -s format jpeg -s formatOptions 82 "$1" --out "$2" >/dev/null; }

# The loop: the name doesn't fit, the check says so, one line fixes it.
grep -v 'minFontSize' "$work/Marquee.ts" |
  sed 's/^\(  *\)\.style({ font: Display, fontSize: 110, fill: paper })$/&\n\1.style({ textAlign: "center" })/' >"$agents/Marquee.ts"
cd "$agents"
say corte check Marquee.ts
corte check Marquee.ts || true
corte frame Marquee.ts --at 0 --output "$out/before.webp" --quality 82 >/dev/null
cp "$work/Marquee.ts" "$agents/Marquee.ts"
say corte check Marquee.ts
corte check Marquee.ts
corte frame Marquee.ts --at 0 --output "$out/after.webp" --quality 82 >/dev/null

# What the type checker says of each film in wrong/.
cd "$agents/wrong"
say tsc --noEmit
bun --bun tsc --noEmit --pretty false -p . || true

# A colour with alpha, which compiles, and the check that finds it.
say 'corte check Seethrough.ts --json | jq'
corte check Seethrough.ts --json | jq || true

# What a frame shows: where each node landed, and the frame itself.
cd "$root/apps/docs/features"
say "corte inspect Hello.ts --at 45 --json | jq '.layout[4]'"
corte inspect Hello.ts --at 45 --json | jq '.layout[4]'
corte frame Hello.ts --at 45 --output "$out/hello.webp" --quality 82 >/dev/null

# Where a word shows, read off the loop's two frames.
cd "$out"
say corte find before.webp --text Megaphone
corte find before.webp --text Megaphone
say corte find after.webp --text Megaphone
corte find after.webp --text Megaphone

# How it moves: the three Clacs' paths, and a contact sheet of the hero's film.
cd "$examples"
say corte motion Animation.ts --view Bounce,Elastic,Ease
corte motion Animation.ts --view Bounce,Elastic,Ease
cd "$root/apps/docs/features"
# It says where it wrote the sheet, which names this machine's folders: the page shows the sheet.
say corte strip Hello.ts --output strip.webp
corte strip Hello.ts --output "$out/strip.webp" >/dev/null

# After an edit: three frames approved, Mega's stage darkened, the check against them. The approved
# frames and the diffs go where corte puts them, next to the film and under out/, and are removed.
cd "$examples"
say corte snapshot save Editing.ts --frames 30,63,100
corte snapshot save Editing.ts --frames 30,63,100
sed -i '' 's/MegaDirects, "left", mid)/MegaDirects, "left", dark)/; s/{ ClacAction, MegaDirects, ink, light, mid }/{ ClacAction, MegaDirects, dark, ink, light }/' Editing.ts
grep -q 'MegaDirects, "left", dark)' Editing.ts
say corte snapshot check Editing.ts
corte snapshot check Editing.ts || true
jpeg out/snapshots/Editing/Mega@40.*.diff.png "$out/snapshot-diff.jpg"
cp "$work/Editing.ts" Editing.ts
rm -rf snapshots out

# What a render did, and what's in the file: where its time went, when its picture changes, where
# a word shows. The line saying where it wrote the file names this machine's folders: left out. Its
# times are this run's, so they won't be the page's to the millisecond.
say corte render Editing.ts --output editing.mp4
corte render Editing.ts --output editing.mp4 | grep -v '^Wrote \|^Drew '
mv editing.mp4 "$work/editing.mp4"
cd "$work"
say corte find editing.mp4 --changes
corte find editing.mp4 --changes
say corte find editing.mp4 --text Mega
corte find editing.mp4 --text Mega

# How the scene with voices sounds.
cd "$examples"
say corte timeline Sound.ts
corte timeline Sound.ts
say corte listen Sound.ts
corte listen Sound.ts
say corte captions Sound.ts --output sound.srt
corte captions Sound.ts --output sound.srt
say cat sound.srt
cat sound.srt
rm sound.srt

# How an agent learns corte: the skills, installed in a folder of their own.
mkdir "$work/project"
cd "$work/project"
say corte install skill -a claude-code -y
corte install skill -a claude-code -y

# What this machine has, and what generating the page's poses again would send: nothing, as they're
# kept (poses.sh made them).
say corte doctor
corte doctor
. "$agents/poses.sh"
cd "$root/apps/docs/features"
say 'corte generate image "$looks" --ref ../../../examples/rollo/assets/ref/clac.png --output assets/clac-looks.png --dry-run'
corte generate image "$looks" --ref ../../../examples/rollo/assets/ref/clac.png --output assets/clac-looks.png --dry-run
