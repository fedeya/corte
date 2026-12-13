---
"corte-video": patch
---

`corte frame --region 560x420+0+340` crops a region of the frame, written as width x height + x + y: 560 pixels wide and 420 high, from x 0 and y 340. It reaches what no view holds, such as a part of a shader, a Space world or a character drawn by a function. `corte strip` takes `--focus` and `--region` too: `--focus` crops round a view wherever each frame has it, and `--region` crops one region across frames, from a film or a rendered video. `--json` reports the crop as a region you can pass back. `corte find --region` now takes a region the same way. Rewrite `--region 0,0,470,1040` (left, top, right, bottom) as `--region 470x1040+0+0`.
