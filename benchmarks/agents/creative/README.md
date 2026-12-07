# Blind creative evaluation

An export can satisfy the frame-level checker and still be a poor film. Measure these separately.
Use the six conditions and identical resource budgets in [issue #61](https://github.com/fedeya/corte/issues/61):
free-choice without corte; Remotion; fframes; HyperFrames; corte with API docs; and corte with its
production skill. The Bash/FFmpeg-only objective arm is not a substitute for free-choice.

## Session contract

Use the same release of the model, same time and token budget, same tool access and common assets
across arms. Record any externally generated images, audio, or other assets and all paid calls.
Start each revision in a new session. Keep all attempts and their editable sources, including
timeouts, missing exports and failures. Assess the initial and revised briefs separately.

Use at least three distinct briefs in a pilot (a product spot, an explanation and a rhythmic piece),
two independent starts per arm per brief. Fix the rubric before collecting ratings. Use the pilot
to identify technical and judging problems before scaling up. Do not pool it with the deterministic
dialogue, beat, or footage cohorts.

## Rating packet

1. Decode each complete MP4, keep sound, and remove identifying container metadata without
   changing frames, audio, or timing. Check that no slate, watermark or file name reveals the tool.
   Keep failures in the experiment log, outside the set of clips a rater can play.
2. Replace tool and run names with random IDs. Assign clips in balanced groups and use a different
   order per rater. Keep the ID key separate from the rating packet.
3. Provide the brief and full sound-on clips. Ask for overall preference first. For revisions, show
   the before/after pair and the change request without exposing the tool.
4. Record anonymous rater ID, brief, clip ID, pair preference or tie, and whether the result is
   publishable without changes. Capture brief adherence, legibility, motion/pacing, intelligibility
   and finish on 1–5 scales: 1 = needs rework, 3 = usable with changes, 5 = ready to publish.
5. Report number of raters, agreement, rated and unrated attempts, and preferences between pairs
   within each brief. Do not count individual frames, or two ratings of the same clip, as independent
   attempts.

No creative preference result is available without independent human ratings.

[`packet.py`](packet.py) can prepare the blind files from audited video deliveries. Pass a JSON
array of `{ "brief": "...", "tool": "...", "attempt": 1, "initial": "/path/to/film.mp4",
"revision": "/path/to/revised.mp4" }` records; a phase can be omitted when no eligible MP4 exists.
The script copies the encoded picture and sound, verifies the blind MP4 decodes, and writes the ID
key outside the packet. Give raters only the packet, the briefs and their assigned comparisons.
