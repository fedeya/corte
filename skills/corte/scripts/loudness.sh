#!/bin/bash
# Measures a film's loudness, and with an output path, normalizes it in two passes: the picture is
# copied as it is, and the sound is brought to the target loudness, by one gain where its peaks
# allow and by FFmpeg's loudnorm limiting where they don't, its true peak kept under the ceiling.
#
#   loudness.sh film.mp4                    measure: integrated LUFS, true peak, loudness range
#   loudness.sh film.mp4 out.mp4 [-14] [-1.5]  normalize to -14 LUFS, true peak under -1.5 dBTP
#
# The ceiling sits half a decibel under the usual -1 because AAC encoding overshoots a little.
# Needs FFmpeg. Prints a few lines; FFmpeg's own log stays out of the way.
set -euo pipefail

if [ $# -lt 1 ] || [ "$1" = "--help" ] || [ "$1" = "-h" ]; then
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi

input=$1
output=${2:-}
target=${3:--14}
ceiling=${4:--1.5}
[ -f "$input" ] || { echo "No such file: $input" >&2; exit 1; }

# loudnorm prints its measurement as JSON at the end of FFmpeg's log.
measure() {
  ffmpeg -hide_banner -nostats -i "$1" -vn \
    -af "loudnorm=I=$target:TP=$ceiling:LRA=11:print_format=json" -f null - 2>&1 |
    sed -n '/^{/,/^}/p'
}
field() { sed -n "s/.*\"$1\" : \"\([^\"]*\)\".*/\1/p"; }

before=$(measure "$input")
i=$(echo "$before" | field input_i)
tp=$(echo "$before" | field input_tp)
lra=$(echo "$before" | field input_lra)
thresh=$(echo "$before" | field input_thresh)
offset=$(echo "$before" | field target_offset)
[ -n "$i" ] || { echo "Could not measure $input: does it have sound?" >&2; exit 1; }
echo "$input: $i LUFS integrated, $tp dBTP true peak, $lra LU range"

[ -n "$output" ] || exit 0

ffmpeg -hide_banner -loglevel error -y -i "$input" -map 0:v? -map 0:a -c:v copy \
  -af "loudnorm=I=$target:TP=$ceiling:LRA=11:measured_I=$i:measured_TP=$tp:measured_LRA=$lra:measured_thresh=$thresh:offset=$offset:linear=true" \
  -ar 48000 -c:a aac -b:a 192k -movflags +faststart "$output"

after=$(measure "$output")
echo "$output: $(echo "$after" | field input_i) LUFS integrated, $(echo "$after" | field input_tp) dBTP true peak"
