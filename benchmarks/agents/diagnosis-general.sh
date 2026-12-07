#!/usr/bin/env bash
set -euo pipefail
recording_start=2
recording_end=6
ffmpeg -hide_banner -loglevel error -y -i assets/demo.mp4 \
  -filter_complex "
    color=red:s=640x360:r=30:d=1[red];
    color=blue:s=640x360:r=30:d=1[blue];
    [0:v]trim=${recording_start}:${recording_end},setpts=PTS-STARTPTS[v];
    [red][v][blue]concat=n=3:v=1:a=0[picture];
    anullsrc=r=48000:cl=mono:d=1[head];
    anullsrc=r=48000:cl=mono:d=1[tail];
    [0:a]atrim=${recording_start}:${recording_end},asetpts=PTS-STARTPTS[a];
    [head][a][tail]concat=n=3:v=0:a=1[sound]" \
  -map '[picture]' -map '[sound]' -c:v libx264 -pix_fmt yuv420p -c:a aac "$@"
