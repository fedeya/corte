---
"corte-video": patch
---

`Video.room(h, (room) => …)` draws with the room layout gives it: the grid cell, column or frame it lands in, `room.width` by `room.height`. A room takes all the room it's offered and what it draws can't make it bigger; the frame is laid out with each room empty, then drawn again with what each one got. Two rooms in one view take a `key` each: `Video.room(h, { key }, draw)`.
