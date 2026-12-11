# Writing a short film

The craft that turns an idea into a script worth building: hooks, structures, comedy, the timing
of words, and endings. The rubrics a judge scores scripts with are in `rubrics.md`; how the room
runs is in `writers-room.md`. Times are given in seconds.

## Contents

- Start from the end
- The first three seconds
- Structures
- Comedy
- Words and time
- Muted or sound on
- Pace
- Films of one to three minutes
- Devices only code gives you
- Endings
- The script format

## Start from the end

Before any scene, write three lines at the top of `plan/script.md`:

1. **The point**, in one sentence: what the viewer knows, feels or does after the last frame
   that they didn't before.
2. **The logline, as ABT** (Randy Olson): "___ AND ___, BUT ___, THEREFORE ___". Agreement,
   contradiction, consequence. If it only works as "and, and, and", there is no story yet.
3. **The ending**: the last beat, written first (Pixar's seventh rule). A film you can't end is a
   film you don't understand yet.

Link every beat to the next with "but" or "therefore", never "and then" (Trey Parker and Matt
Stone). A beat that only follows the last one in time is a beat to cut or to turn.

## The first three seconds

These numbers come from feeds and ads, where a viewer decides in a second whether to stay. A
film someone chose to watch (a link, a channel, a screening) can open on a slow, beautiful setup,
as long as it is already specific and already promises something; the hook still has to be there,
it can just whisper.

People give a feed item about 1.7 seconds on a phone, and the share of an ad's value that lands in
the first three seconds is close to half (both from Meta's own research on its feeds, "Capturing
Attention in Feed": platform figures, true of feeds). So, in a feed:

- **Frame 0 shows something**, bright and moving: the result, the product, the character, the
  strange thing. It is also the thumbnail.
- Open on a person or a face if the film has one; speaking to the viewer works (a third of
  top-performing TikTok ads break the fourth wall).
- State the promise or ask the question the film answers, in words on screen as well as aloud.
- Get to the subject within five seconds, inside the story, not as a logo.
- More than two shots in the first five seconds (YouTube's ABCD): cut faster in the hook than
  anywhere else.

Avoid logo stings, greetings, "in this video", slow fades from black, and a title card before
anything happens. Surprise and suspense in the opening raise watch time; an explanation doesn't.

## Structures

Pick the one that fits the kind of video; `rubrics.md` has what each must get right.

| Structure | Shape | Fits |
|---|---|---|
| ABT | And (the world), but (the break), therefore (what follows) | Every logline; data stories: the trend and its context, but the break, therefore what it means |
| Story spine (Kenn Adams) | Once upon a time, every day, but one day, because of that ×3, until finally, ever since | Character pieces, histories, anything with a protagonist |
| Micro three-act | Hook (0–6 s), body, close | Social shorts and ads |
| Problem, solution, demo, call to action | The pain, the turn, the proof shown, the next step | Launches, product videos, tutorials with a pitch |
| PAS | Problem, agitate, solve | Ads with one pain |
| AIDA | Attention, interest, desire, action | Ads with one offer |
| The shift (Andy Raskin) | A change in the world, winners and losers, the promised land, features as steps, proof | Longer launches and manifestos |
| Game of the scene | Base reality, unusual thing, heightened three times, button | Sketches: see Comedy |

Patterns that land reveals:

- **Collapse three into one.** List three things, repeat them, then reveal they're one ("an
  iPod, a phone, and an internet communicator… these are not three separate devices").
- **One "holy smokes" moment** per film, and everything before it is setup for it.
- **A villain**: the problem, the old way, the thing everyone puts up with.
- **Show, don't tell.** A product shown working beats a product described. Cut any line the
  picture already says.
- **One idea per scene.** Interesting but irrelevant material makes the point harder to get
  (Mayer's coherence principle): cut it, however good it is.

## Comedy

**The game of the scene** (Upright Citizens Brigade):

1. Play a base reality straight: who, where, what, as if it were a drama.
2. Find the first unusual thing: the one detail that doesn't fit.
3. Make it the game: a pattern that can repeat.
4. Heighten it every beat: each repeat bigger, stranger or more costly than the last.
5. Explore it: "if this unusual thing is true, what else is true?"
6. One game per sketch. A second funny idea belongs in another sketch.

**Devices**

- Rule of three: setup, setup, payoff, with the funniest item last.
- Specificity: "a 2009 Nokia" is funnier than "an old phone". Real names, numbers, places.
- Misdirection and reversal: lead the viewer to expect one thing, then deliver another that was
  set up all along.
- Runners and callbacks: the game replayed in new contexts, escalated each time; a callback
  near the end pays off something from the first ten seconds.
- Fixed rules for the world (Chuck Jones and the Road Runner): the gags come from obeying the
  rules, never from breaking them. Gravity is the Coyote's greatest enemy, and he's humiliated
  more than hurt.
- **Buttons**: normality restored, a reversal, a false dawn, a new character, a variation on the
  main joke, going meta, or a callback. Cut on the laugh: within a beat of it.

**Timing.** The first five rows are Richard Williams's (*The Animator's Survival Kit*), which
counts them in frames at 24 a second, given here as time; the last two are working rules of thumb
to adjust by eye:

| Beat | How long |
|---|---|
| An accent needs to read | About a quarter of a second (6 frames at 24 fps) |
| The picture leads the sound | The visual hit about 70 milliseconds before its sound effect (2 frames at 30 fps); never the picture late |
| A sharp head or body accent | About 0.15 seconds ahead of the sound, with the lips on it |
| A hit that bounces | Contact, bounce, and the sound on the bounce, a frame after contact |
| A surprise | Anticipate, hold ("wait for it"), act, react |
| The hold before a reveal | A third to two thirds of a second of stillness, sound dropped out |
| A reaction after the punchline | Half a second to a second, held, before the next beat |

In corte the hit is a mark: the shot's script takes it, `const slam = yield* Film.now`, plays its
sound 70 milliseconds later, `Sound.play(Foley.impact(), { offset: "70 millis" })`, and returns it
for the picture to draw the impact from, in a window that opens on it,
`Animation.progress(now, { start: slam, length: "0.35 seconds" })`. Nothing counts frames: the
script's pauses are seconds, its waits in the music beats (`Tempo.next("beat")`), a moment the
picture and a sound share is a mark it returns, and the view's lengths are written in words too.

## Words and time

**Narration** runs 150 to 160 words a minute, about 2.5 words a second, and a read compresses
only 10 to 15 percent. Names and numbers take longer than their word count.

| Length | Words of narration (aim for the low end) |
|---|---|
| 15 s | 35 to 40 |
| 30 s | 70 to 80; 65 to 70 with two voices |
| 60 s | 140 to 160 |

Synthesized voices have their own pace: write to the budget, then run `corte timeline` for the
real lengths, and cut words rather than speeding the voice past `speed: 1.1`.

Write in the language the film is in, from the start: a translated joke loses its rhythm and its
wordplay, and each language has its own register (a Rioplatense "che" isn't a Madrid "tío").
corte's Supertonic voices speak Spanish and 30 other languages; Kokoro and Kitten speak only
English. Spell out numbers, symbols and acronyms the way the voice should say them, and give the
subtitle the written form: `Narrator.say("veinticuatro mil candidatas", { caption: "24.082 candidatas" })`.

**On-screen text** (motion graphics, not subtitles):

- Hold it half a second plus 0.3 seconds a word; the last line of the
  film at least 2 seconds.
- At most about six words a line in motion. Text at least 2.6 percent of the frame's short side
  (28 px at 1080), and bigger for anything that matters.
- Labels go on the thing they name, not in a legend (Mayer's spatial contiguity).

**Subtitles** (Netflix and BBC):

- At most 42 characters a line and two lines (three in vertical video), lines no wider than 68
  percent of a 16:9 frame or 90 percent of a 9:16 one. `Captions.box` wraps at 80 percent; for
  narrower lines draw captions with your own component and `maxWidth`.
- At most 17 to 20 characters a second; at least 5/6 of a second on screen, at most 7.
- In on the first frame of the voice, out about half a second after it ends (`linger:
  "0.4 seconds"` to `"0.5 seconds"` in corte), never into the next line, and changed on cuts.

## Muted or sound on

Most feed video autoplays muted, and publishers and platforms have long reported that much of it is
watched that way, with captions adding to view time; the exact share varies by survey and platform,
so treat it as "a large part of the audience", not a number. TikTok is the exception, watched with
sound on; TikTok's own marketing research reports that music above 120 BPM raises view-through
there (a platform figure).

- In a feed, the story must work muted. Watch the story reel with the sound off: if it doesn't
  make sense, the picture is relying on the narration.
- With sound on (YouTube, TikTok, a presentation), don't put the narration on screen word for
  word: verbatim captions over narrated graphics add almost nothing (Mayer). Show short, reworded
  keywords instead.
- For a feed that autoplays muted (X, LinkedIn, Instagram, Facebook), burn subtitles in. For
  YouTube, export them as a file (`corte captions`). Decide in the brief.
- A conversational narrator who says "you" teaches better than a formal one, and narration in
  sync with what it names beats narration that runs ahead or behind (Mayer). Marks make the sync
  exact.

## Pace

Pace belongs to the kind of film: a feed piece and a trip shouldn't breathe alike. These are
starting points, to be judged on the story reel, not rules.

- In feeds, something new every two to four seconds: a fact, a turn, a cut, a reveal.
- Average shot length in Hollywood films has fallen to about four seconds (James Cutting's
  measurements); social cuts faster, and a contemplative film far slower. Cut fastest in the hook,
  hold longest on text, reactions and the reveal.
- On the beat grid, shots are bars: at 120 BPM a bar is two seconds, so a punch is one bar, a
  line of narration two, and a scene that has to earn its time four or more.
- Watch for dead air: a stretch with no new information and no reason to wait. A deadpan hold,
  the calm before a drop or a setup the rest pays off is not dead air: it is earned stillness,
  and contrast makes what follows land harder.
- Build a story reel (boards and blocked shots with scratch voices and music, `development.md`)
  before animating anything. It is where pace gets fixed, at a minute a change instead of an hour.

## Films of one to three minutes

A minute and a half is long enough to need a shape and short enough to lose people in a flat
stretch. What holds it:

- **The feature-film curve, compressed.** Across 150 films (James Cutting), shots lengthen and
  motion drops through the setup, the picture darkens toward a lowest moment, the climax has the
  shortest shots and the most motion, and the epilogue is brighter and slower. Shot lengths come
  in runs, not at random.
- **Peaks built like a breakdown and drop**: strip down, build layer by layer, then bring
  everything back; the drop is where bodies respond most, and the last routine is the biggest.
  Plan two or three, the global peak in the final third.
- **Rests make the rest better**: interruptions make a pleasant experience more enjoyable, so a
  quiet section before the peak is a feature.
- **Peak and end decide the memory** (Fredrickson and Kahneman): write the last fifteen seconds
  as carefully as the peak, and spend less worry on length.
- **Sequences as small films** (the sequence approach): four to eight sequences of fifteen to
  thirty seconds, each with its own question, only partly answered, and a dangling cause into the
  next.
- **A train when there's no protagonist** (Sheila Curran Bernard): the question that pulls a
  montage or a history forward, set in the first ten seconds, felt at every era, answered at the
  end. A steady rate is a train too: *Powers of Ten* zooms out ten times every ten seconds.
- **Rhymes that change**: a motif that comes back three times or more, different each time, the
  last one paying it off (the ties and the savings jar in *Up*'s "Married Life").
- **Escalate along one stated dimension**: speed, color, scale, technology, intensity. Each
  section tops the last on it, and the last image is new or a transformed rhyme of the first.

Check the shape on the render with `corte rhythm` (the corte skill's `references/review.md`):
its intensity curve should have the troughs and the peak where the script put them.

## Devices only code gives you

- **Contrast narration**: a deadpan voice understating what the picture overstates ("Spot is now
  seeing in one bit."). It describes the picture, and that's the joke; it is not the narration
  that repeats what's shown.
- **A cold open from the peak**: the first seconds show a moment from the climax, then the film
  starts from the beginning. In corte it's the peak's part drawn at its own moment
  (the corte skill's `references/corte-api.md`, Frames of the film inside the film).
- **The film inside the film**: earlier scenes playing on a screen in a later one, a wall of every
  shot, a TV showing the shot it's in.
- **The world's own detail**: numbers, names and places that only this world has ("five thousand,
  eight hundred and fifty-six triangles").

## Endings

- **Land the payoff, then the call to action.** End on the button, the reveal, a callback or a
  final image that mirrors the opening; then the next step.
- A call to action uses a specific verb ("try it at", "sign up", "follow for part two"), said
  and shown, and is the natural next step for the viewer, not a slogan.
- **The end card holds** long enough to read twice, two seconds at least. YouTube end screens
  use the last 5 to 20 seconds of a video at least 25 seconds long.
- **Loops** for shorts: YouTube counts every replay of a Short as a view, and TikTok weighs
  finishing a video. Make the last frame lead into the first, and let the music loop.

## The script format

`plan/script.md` holds the point, the ABT logline and the ending at the top, then the beats,
then the script as a table, one row per shot:

```markdown
| # | Shot | Time | Picture | Voice | On screen | Sound |
|---|---|---|---|---|---|---|
| 1 | pampa | 0:00–0:12 (6 bars) | Telephoto over flat grassland at golden hour; nothing happens, beautifully. | NARRATOR (bm_george, 0.92): "The pampas of Argentina. Flat as a table, and about as exciting." | "THE PAMPAS · Buenos Aires Province" | Wind, a distant cowbell; no music yet |
| 2 | cube | 0:12–0:24 (6 bars) | A magenta-and-black checkerboard cube sits in the grass. The cow sniffs it. | NARRATOR: "But this morning, somebody forgot to load a texture." | — | A low hum from the cube; the first kick on the downbeat of bar 9 |
```

Every row is a shot in `timeline.ts`, every voice line a `say` in that shot's script in
`script.ts`, every sound a `Sound.play`. Keep the table and the code in step: the table is how the user
reads the film, and the code is how it's made.
