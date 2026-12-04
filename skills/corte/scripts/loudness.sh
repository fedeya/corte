#!/bin/bash
# Measures a film's loudness, and with an output path, normalizes it: the picture is copied as it
# is, and the sound is brought to the target loudness by one gain, then held under the true-peak
# ceiling by a limiter that looks between samples too. The file it writes is measured again, AAC
# and all, and made again with a lower limit while its true peak is still over the ceiling.
#
#   loudness.sh film.mp4                    measure: integrated LUFS, true peak, loudness range
#   loudness.sh film.mp4 out.mp4 [-14] [-1.5]  normalize to -14 LUFS, true peak under -1.5 dBTP
#
# A film whose peaks the limiter has to pull far down ends a little under the target: it says so.
# Needs FFmpeg. Prints a few lines; FFmpeg's own log stays out of the way.
set -euo pipefail

if [ $# -lt 1 ] || [ "$1" = "--help" ] || [ "$1" = "-h" ]; then
  sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'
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

# One gain to the target, then the limiter at four times the sample rate, so it holds the points
# between samples under the limit as well as the samples.
gain=$(awk -v t="$target" -v i="$i" 'BEGIN { printf "%.2f", t - i }')
# The limit starts a little under the ceiling, for what AAC adds back.
limit=$(awk -v c="$ceiling" 'BEGIN { printf "%.2f", c - 0.3 }')
for attempt in 1 2 3 4 5 6; do
  linear=$(awk -v l="$limit" 'BEGIN { printf "%.4f", 10 ^ (l / 20) }')
  ffmpeg -hide_banner -loglevel error -y -i "$input" -map 0:v? -map 0:a -c:v copy \
    -af "volume=${gain}dB,aresample=192000,alimiter=limit=$linear:attack=1:release=60:level=false,aresample=48000" \
    -ar 48000 -c:a aac -b:a 192k -movflags +faststart "$output"
  after=$(measure "$output")
  peak=$(echo "$after" | field input_tp)
  loud=$(echo "$after" | field input_i)
  # Encoding can still overshoot: lower the limit by as much, and a little more. And what the
  # limiter takes off the peaks it takes off the loudness too: give that back in the gain.
  over=$(awk -v p="$peak" -v c="$ceiling" 'BEGIN { print (p > c) ? 1 : 0 }')
  short=$(awk -v l="$loud" -v t="$target" 'BEGIN { print (t - l > 0.3) ? 1 : 0 }')
  [ "$over" = 0 ] && [ "$short" = 0 ] && break
  [ "$attempt" = 6 ] && break
  if [ "$over" = 1 ]; then
    limit=$(awk -v l="$limit" -v p="$peak" -v c="$ceiling" 'BEGIN { printf "%.2f", l - (p - c) - 0.2 }')
  else
    gain=$(awk -v g="$gain" -v l="$loud" -v t="$target" 'BEGIN { printf "%.2f", g + t - l }')
  fi
done

echo "$output: $loud LUFS integrated, $peak dBTP true peak"
if [ "$over" = 1 ]; then
  echo "Its true peak is still over $ceiling dBTP: turn the loudest sounds down in the mix, and run this again" >&2
  exit 1
fi
awk -v l="$loud" -v t="$target" 'BEGIN { exit (t - l > 0.5) ? 0 : 1 }' &&
  echo "It's $(awk -v l="$loud" -v t="$target" 'BEGIN { printf "%.1f", t - l }') LU under the target: the limiter pulled its peaks down that far. Turn the loudest sounds down in the mix for a louder film"
exit 0
