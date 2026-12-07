# The writers' room

A way to find the story, the jokes and the lines of a film. Many writers pitch from different
angles, a checklist gate cuts the pile down, a judge who wrote none of it compares the finalists
blind, and the winner goes through draft, punch-up and a table read. It is modeled on how comedy
rooms work (The Onion runs about 16 headlines of 600 pitched; SNL keeps about 11 sketches of 40 to 50
read aloud) and on what research found about language models writing and judging creative work.

It's a tool, not the studio's only road. A director may run a room inside its own direction
(`directors.md`) to find its premise before writing the treatment, especially for a sketch, a
comedy or anything that lives on its writing; another director may start from an image, a song or a
form and never pitch a logline. After a direction is chosen, the draft, punch-up and table read
(Round 4) serve the chosen film whichever road it came by. Every file the room writes goes in the
director's folder: `studio/<label>/room.md`.

## Contents

- Why a room
- Roles
- Before the room: the world and the banned list
- Round 1: loglines
- Round 2: the gate
- Round 3: pitches and the final judge
- The room's pick
- Round 4: draft, punch-up, table read
- Jokes
- Without subagents
- How much room a film needs
- room.md

## Why a room

What research on language models found, and what the room does about it:

| Finding | So the room |
|---|---|
| Asked for jokes, ChatGPT gave the same 25 jokes over 90 percent of the time; comedians found model humor "cruise ship comedy material from the 1950s", with "no perspective, so it couldn't take any risks", and default names (Maria, Evan, Lexi) that survived any setting | Bans the obvious before anyone writes, gives every writer a point of view, and bans default names |
| Model writing reaches the median, not the top; quality comes from selection | Pitches many and keeps few |
| Of thousands of generated ideas, few are unique | Removes duplicates before judging |
| Asking for several candidates with how likely each is raises diversity 1.6 to 2.1 times | Asks writers for the unlikely ones |
| Planning before writing beats writing straight through, but agents that write freely double the length | Plans beats first, then writes to a word budget |
| Model judges are biased toward the first option, toward longer text and toward their own writing, and don't fix their reasoning without outside feedback | Judges blind, in a fresh context, at equal length, both orders |
| Pairwise verdicts flip far more often than absolute scores when a distracting feature is added (35 against 9 percent of cases, Tripathi et al., 2025); no model judge agrees with experts about creativity in general | Uses checklists as the gate and pairs only for the last few; the pilots, not the pitches, decide which film is made |

The judge diagnoses with evidence and has no authority over the fix: the director decides, as in
Pixar's braintrust.

## Roles

| Role | Who | Does |
|---|---|---|
| Showrunner | The director running the room (you, after a direction is chosen) | Owns the brief, runs the rounds, decides every fix |
| Writers | Subagents in parallel, one angle each | Pitch loglines, develop the finalists, draft the script |
| Judge | A subagent that wrote nothing in this room, started fresh every round | Checks the rubric with quoted evidence, compares finalists in both orders, gives notes |
| Punch-up | A subagent | Writes alternatives for every line that has to land |
| First viewer | A subagent that sees only the script | Reads it at the film's pace and says where it got lost, bored or surprised |

Give every role the brief and only the parts of `writing.md` and `rubrics.md` it needs. A writer
that sees the other pitches converges on them; a judge that knows who wrote what favors whoever
it is. If you can choose models for subagents, judge with a different model than the one that
wrote: models favor text like their own.

## Before the room: the world and the banned list

Start from `plan/research.md`, which has both lists; copy them to the top of the room's `room.md`
and add to them:

- **The subject's world**: what it is made of. Its objects, jargon, rituals, places, history,
  failures, materials, the people in it and what they want. Specific ideas come from here.
- **Banned**: the five ideas a hundred other people would make from this brief (the first
  premise, the first joke, the first visual, the first structure, the first ending), plus the
  usual tells: default names, a narrator explaining the joke, a montage of features, the logo at
  the start.

## Round 1: loglines

Each writer gets one angle; no two writers share one.

| Kind | Angles |
|---|---|
| Sketch | A mundane situation escalated past reason; a genre parody (heist, nature documentary, courtroom, infomercial, true crime); a character with one strong want; a world with one fixed rule; a true story told deadpan |
| Launch or ad | The villain (the old way, made vivid); the demo as a story; three things that turn out to be one; a day before and after; the reveal held back to the last second |
| Explainer | The concrete case before the rule; the wrong intuition, then the fix; the discovery as a story; one visual metaphor that builds; the question a child would ask |
| Data story | The one number that surprises; the comparison that makes scale felt; the trend, then the break; one person inside the statistic |
| History or documentary | One object through time; the turning point told as a scene; then and now cut side by side; the forgotten person |
| Trip or spectacle | A mundane door into an altered state; one image transformed until it breaks; a ride through a world's insides; a dream that keeps its own logic; a glitch that spreads |
| Social short | A pattern interrupt in the first frame; a loop whose end is its start; a list whose last item betrays it; a reaction to something absurd |
| Any kind | Form is content (the look changes as the subject does); a genre collision (a nature documentary that becomes a trip); a deadpan register over an absurd event; a cold open from the peak; the user's taste file, one step further |

The kind in the brief is a starting point, not a fence: writers may pitch hybrids, and each
logline says its own kind.

Writer prompt for loglines:

```text
You are a staff writer on a short film, with this angle: <angle>. Brief: <plan/brief.md>.
Kind of video: <kind>, or a hybrid of it. Taste of the person it's for: <taste.md, or "unknown">.
The subject's world: <list>. Banned, because anyone would pitch them: <list>.

First list fifteen raw ideas fast, one line each. Then make the best ones bolder and more
different from each other. Then, for each of your final eight, estimate how likely another
writer given this brief would pitch it (0 to 100 percent), and keep the six least likely that you
would still want to watch.

For each of the six:
KIND: its kind, or two.
LOGLINE: one sentence, at most 35 words: "___ and ___, but ___, therefore ___" for a story, or
"door, three stages, landing" for a trip or a spectacle.
THE MOMENT: the one sequence the film builds to, as it looks and sounds.
FRAME 0: what is on screen in the first frame.
LENGTH: the length it wants, in seconds (unless the brief fixes one).
LIKELIHOOD: your estimate.
No names like Maria, Evan or Lexi: name people as the subject's world would.
```

Four writers give twenty-four loglines. Remove duplicates and near-duplicates yourself (same
premise, same moment): keep the better phrased. Then take off each writer's angle and likelihood,
shuffle the loglines and label them A, B, C…: the judge sees only the ideas.

## Round 2: the gate

A fresh judge checks every logline against the **gate items** of the rubric for the kind of video
(`rubrics.md`), one item at a time across all loglines, not one logline at a time: a logline's
early scores pull its later ones. For each item and logline: quote the words that meet it, or
write "absent", then answer yes, partly or no. A hard "no" on a gate item is out; of the rest,
keep the five with the most yeses (ties: the brief's point, then how specific it is to the
subject), and always keep the swing, the boldest one left, even with fewer yeses: counting yeses
alone rewards the safe and well-formed over the bold.

Judge prompt for the gate:

```text
You are checking loglines for a short film against a checklist. You wrote none of them.
Brief: <plan/brief.md>. Kind of video: <kind>.

Loglines, labeled and in random order: <A..X>.
Checklist: <gate items from rubrics.md>.

Go through the checklist one item at a time. For each item, go through every logline: quote the
words that meet the item, or write "absent", then answer yes, partly or no. Yes means it's
specific and would show on screen; partly means it's there but generic, or told rather than shown;
no means it's absent.

A logline with a "no" on any gate item is out. Of the rest, list the five with the most yeses,
with one sentence each on what would make it fail. Break ties by the item about the brief's
point, then by the item about being specific to the subject. Then name the swing: the boldest
logline still in, the one most unlike anything else, and keep it among the five even if it has
fewer yeses.

You're reading descriptions of films you can't see or hear. Don't favor loglines because their
jokes are on the page: a described image or sound counts as much as a written line.
```

## Round 3: pitches and the final judge

The writers whose loglines passed develop them into pitches, each under 200 words, all in the
same form so length can't sway the judge:

```text
TITLE:
KIND:
LENGTH (seconds):
LOGLINE:
FIRST THREE SECONDS (frame 0, and what is heard):
BEATS (at most six, one line each, linked by "but" or "therefore"; for a sketch: base reality,
first unusual thing, three heightenings, button):
THE MOMENT (the peak, as it looks and sounds):
ESCALATION (how intensity rises, stage by stage):
LOOK (what it looks like, and how that changes through the film):
SOUND (the score's idea, its motif, the sounds of this world):
ENDING (the last beat, and the button or call to action):
WHY IT COULD ONLY BE ABOUT THIS SUBJECT:
RISK:
```

Then a fresh judge, or a panel of three judges when the film is long enough to deserve it, reads
the five pitches with the full rubric for the kind of video:

```text
You are judging five pitches for a short film. You wrote none of them. Brief: <plan/brief.md>.
Rubric: the universal items, and the items of each kind a pitch declares, from rubrics.md.
Taste of the person it's for: <taste.md, or "unknown">.

Pitches, in random order: <A..E>.

Judge what each would be on screen, not how much it says: longer is not better. Prefer the
specific to the general and the surprising to the safe. Penalize anything that needs the
narration to explain the picture. You're reading descriptions of films you can't see or hear: a
described image, motion or sound counts as much as a written joke.

1. Go through the rubric one item at a time across all five pitches: quote the words that meet
   it or write "absent", then answer yes, partly or no.
2. Compare the pitches in pairs: which would a viewer rather watch, in one sentence. You'll be
   given each pair twice, in both orders; answer each time as if new.
3. Name the three strongest that are different films, each with its case (three sentences), its
   biggest risk, and two notes that would make it better. If the swing (<label>) isn't among
   them, say what it would need to be.
4. Separately from the craft, predict which of the three this person would pick, from the taste
   file, and how sure you are (low, medium, high).
```

Ask every pair in both orders, and count a win only when both orders agree. With a panel, a pitch
moves on when most judges agree.

## The room's pick

The director running the room takes one of the three strongest as its direction and writes it up
as the treatment (`directors.md`); the room doesn't go to the user, the pilot does. Weigh the swing,
the boldest idea in the room, seriously: a cautious room drops it, and a director exists to take
one risk worth taking. The runners-up that are still good go to `studio/ideas.md`, with their
logline and the room's notes. Record everything in `room.md`.

## Round 4: draft, punch-up, table read

**Plan, then write.** Break the chosen pitch into beats before any line exists: who wants what,
what's in the way, what turns at each beat. Then write the timed script of `writing.md` to its
word budget (`writing.md`, Words and time): writers that aren't held to a budget write twice as
much.

**Notes.** A fresh judge reads the draft against the full rubric plus the timing rules (words a
second, text holds, the first three seconds, one idea a shot) and gives notes with quoted
evidence, not rewrites. You decide which notes to take. Run another round while one still finds
something that matters; stop when a round finds nothing new. The story reel, not the page, has the
last word on whether the script works.

**Punch-up.** For every line that has to land (the hook, each joke, the reveal, the button, the
call to action), write an intent note ("this line is where the boss realizes the intern is the
CEO"), and give it to a punch-up writer:

```text
This line has to land: "<line>". Shot <n> of this script: <script>. What it's for: <intent note>.
Write eight alternatives that do the same job better: more specific, shorter, more surprising,
or more in the voice of who says it. Put the word that turns it last. Keep any setup and callback
it depends on. One line each, no explanations.
```

A judge compares the original against the best alternatives in pairs, both orders. Keep the
original when it wins: punch-up is a search, not a rule that new is better.

**Table read.** Two readings:

1. **Aloud.** Put every line in `script.ts` and run `bunx corte timeline`. Its lengths replace
   your estimates; cut words from lines that run long rather than speeding the voice up.
2. **The first viewer.** A subagent gets only the script, not the brief or the room, and reads
   it at the film's pace: what it sees and hears second by second, what it understands, where it
   was confused, bored or surprised, and whether the ending landed. Then it reads the script
   again with the voice column removed: does the film still work muted?

**Cut late.** Write a little more than fits, as SNL keeps an extra half hour of material each
week, and cut in the story reel, where you see the timing (`development.md`).

## Jokes

For every joke in the script, whoever writes or judges it:

- **Names its two scripts.** A joke is two incompatible readings of one situation (Raskin). If
  you can't name both, it probably isn't a joke.
- **Checks it's a benign violation.** Something is wrong and okay at once (McGraw). Surprise
  alone isn't funny; a violation that isn't safe isn't either.
- **Runs the unfun test.** Make the smallest edit that would kill the joke. If nothing is lost,
  there was no joke.
- **Writes the punchline first** (Joe Toplyn): pick the topic's two handles, list associations of
  each, find a punchline that links one association of each in a surprising way, write the setup
  that leads there, then cut what isn't needed and put the key word last. Toplyn reports that,
  run on a language model, this method nearly doubled how often its output was judged a joke (46
  percent against 25); a single author's study, so treat it as a promising method, not a law.
- **Scores visual gags as gags.** A direction like "he keeps nodding as the room fills with water"
  is a joke even though no one says it.

## Without subagents

Run the same rounds yourself, one after another, writing each to a file before the next starts.
Write each angle's loglines without rereading the others. Judge in a separate pass that reads only
the files, shuffled and relabeled, one checklist item at a time, quotes before answers. Ask each
pair twice in both orders. Write the notes down before changing anything. It's less blind, so
ban the obvious more strictly, and lean harder on the pilots.

## How much room a film needs

| Film | Room |
|---|---|
| A title card, a lower third, a logo moment | None: brief, design, build |
| A direction that lives on its writing, in Quick mode | Two writers, six loglines each; gate to three; the director picks |
| A direction that lives on its writing, in Studio mode | Four writers; gate to five; pitches; final judge; the director picks |
| The chosen film, whichever road it came by | Round 4: draft, notes while they find something, punch-up, table read |
| Over 90 seconds, or a series | The full room, a panel of three judges, and a beat outline judged before the script |

The room takes time: writers working in parallel took about fifteen minutes for a round of
loglines in testing, and a judge a few more. Tell the user what's happening and roughly how long
it takes, and while it runs, do what doesn't depend on the pick: the brief's open questions, the
subject's world, fonts and assets the film will need whichever idea wins.

## room.md

`studio/<label>/room.md` holds a direction's room; `plan/room.md` holds the chosen film's draft
notes, punch-up and table read.

```markdown
# Room

## The subject's world
## Banned
## Loglines (labeled, with each writer's angle and likelihood)
## Gate (per item: quotes and yes / partly / no)
## Pitches (the five finalists)
## Final judge (rubric with quotes; pairs, both orders)
## The room's pick, and the runners-up sent to studio/ideas.md
## Draft notes (each round, and which you took)
## Punch-up (line, intent, alternatives, winner)
## Table read (lengths from corte timeline; the first viewer's notes)
```
