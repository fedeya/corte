# Directors and pilots

How the studio explores: several directors, each proposing a whole film on their own, each proving
it with a short playable pilot, compared on what the pilots look and sound like. It replaces
choosing between written pitches and then, separately, between style frames.

## Contents

- Why whole films, in parallel
- Directors
- The treatment
- The divergence check
- Pilots
- Fidelity: studies, auditions, proofs
- Budgets
- Without subagents
- Choosing
- studio/ideas.md
- Autonomous mode

## Why whole films, in parallel

| What's known | So the studio |
|---|---|
| In a controlled study (Dow et al., ACM TOCHI 2010), 33 people, mostly not designers, each made five web banner ads with the same time and feedback: those who made three at once and got feedback on all of them made ads that got more clicks in a real campaign, were rated higher by experts who didn't know the condition, and differed more from each other; their confidence rose, the serial group's didn't. It was banner ads, not film: here it's a hypothesis the director benchmark tests | Runs directions in parallel and judges them together |
| A pitch "favors the first idea", not the best one (Jay Grandin, Giant Ant, on School of Motion's podcast) | Asks for a pilot, not only a pitch |
| Pixar's editors cut the storyboards into reels with scratch dialogue, temp effects and temp music, and screen the film that way eight or ten times over its years of development, sometimes starting over between screenings (Axel Geddes, Art of the Cut, 2020) | Chooses and develops on playable reels, not descriptions |
| A writers' room explores stories and a look room explores pictures, but a film is how story, picture, motion, editing and sound work together; choosing them one at a time can pick a strong story whose best look belongs to another idea | Gives each director the whole film |
| Model judges favor the first option, longer answers and their own work (Zheng et al., 2023); labelling a work as one's own shifts its score, and blind judging removes that (Chae et al., 2026); vision-language judges often follow the more convincing text over what the image shows (Zou et al., 2026) | Screens pilots blind before anyone reads a treatment |

## Directors

A director is a subagent (or, without subagents, a separate pass, below) that owns one film. Each
gets the brief, `plan/research.md`, the taste file, the corte skill, its own folder `studio/<label>/`,
and an **angle**: a different way into the subject, so the three don't start from the same place.

| Angle | Asks |
|---|---|
| The subject's own world | What is this world made of, and what story could only happen in it? |
| A point of view | Whose eyes do we see it through, and how does that change what it looks like? |
| A form | Which form could carry it: a game, a song, a documentary, a trip, a ritual, an instruction manual? |
| A medium or an era | Which medium could this film have been made in, and what does that medium do that others can't? |
| Only corte | What can a film made of code do here that a camera can't: the film inside itself, a world drawn as data, one image transformed for a minute? |
| The taste file, one step further | What has this person loved, pushed past where they've been? |

Pick three angles that pull apart for this brief. The kind of video in the brief is where to start,
not a fence: a director may propose a hybrid.

Director prompt:

```text
You are one of three directors proposing a short film. You can't see the others' work, and they
can't see yours. Make a film you would want to watch, that only you would make from this brief.

Brief: <plan/brief.md>. Research: <plan/research.md>. Taste of the person it's for: <taste.md, or
"unknown">. Lessons from earlier films: <lessons.md, or "none">. Your angle: <angle>.
Banned, because anyone would make them: <list from research.md>.
Your folder: studio/<label>/. Use only it. The corte skill says how to build in corte; read it.

1. Write studio/<label>/treatment.md in the form below, under 400 words.
2. Build the pilot it describes in studio/<label>/, from the corte skill's templates/film/:
   <seconds> seconds, rendered with sound to studio/<label>/out/pilot-v1.mp4. Fidelity: audition
   (see below). It is done when it shows the film's most important moment, a transition, its
   motion language and its sound; after three render-and-fix passes on the same problem, stop and
   hand in what you have. Look at a contact sheet of every shot and of the transition
   before rendering, and fix what's wrong.
3. Return: the treatment's title and one line, the pilot's path, what it proves and what it
   doesn't yet, what failed or what corte couldn't do, and how many render passes it took.
```

## The treatment

One page, the same headings for every director, so length can't sway anyone:

```text
TITLE:
KIND (or two):
LENGTH (seconds):
PREMISE, in a sentence:
POINT OF VIEW: whose film it is, and what it thinks about its subject
ORGANIZING PRINCIPLE: what holds it together and pulls it forward (a story's want, a game's rule,
  a train, a song's form, a journey's stages)
THE MOMENT: the sequence it builds to, as it looks and sounds
WORLD AND MISE-EN-SCÈNE: what is in front of the camera, and where
VISUAL LANGUAGE: color, light, type, texture, framing; how it changes through the film
MOVEMENT: how things and the camera move, and how bodies act
EDITING: how shots join, how long they hold, where the cuts land
SOUND: the score's idea, the voices, the sounds only this world makes, silence
THE RISK: what it tries that might not work, and why it's worth it
THE PILOT: which moment and which transition it shows, and why they're the film's truth
```

## The divergence check

Once every treatment is written (before pilots, so no effort is spent on twins), a fresh judge
reads them side by side, labeled, and answers for each pair:

- Do they share a premise, an organizing principle or a peak?
- Would one still be recognizable with the other's palette and music?
- Is either a safer version of the other?

Two directions that collide go back: the one that's further from its angle rewrites, told what it
overlaps with, not what the other says. A director whose treatment has no real risk goes back too.

## Pilots

A pilot is a representative miniature of the film: the scene or passage that shows what the film
truly is, not necessarily its opening. It must show:

- **the most important moment**, or the closest thing to it a few seconds can show;
- **at least one transition**: how this film gets from one shot to the next is part of what it is;
- **the motion language**: how things enter, move, hit and act, at final timing;
- **the sound**, where the film has any: the music's idea, a voice, the sounds of the world, at
  their real level.

It is not a polished still, a title sequence, a trailer of the film, or the full production.
Placeholders are fine where they don't decide the choice (a rough background behind a finished
character), and the pilot says what's placeholder.

A pilot is real corte: its own `Film.ts`, its own `look.ts`, in its own folder, so the chosen one
keeps growing. Render with `corte render studio/<label>/Film.ts --output studio/<label>/out/pilot-v1.mp4`.

## Fidelity: studies, auditions, proofs

| Tier | What it is | Comparable? | When |
|---|---|---|---|
| **Study** | A rough test of one question: does this character read, does this transition work, is this sound right? A few shapes and one render, not a film | No: a study answers one question | Any time, inside one direction |
| **Audition** | A pilot at a fidelity every direction can reach in the same budget | Yes: every pilot in a screening is an audition at the same tier | Step 3, and any later round of pilots |
| **Proof** | One sequence at final quality, to show the hardest thing can be done | No | After a direction is chosen, for its riskiest shot (step 5) |

Don't polish an audition: a pilot wins on the film it promises, and polish
spent on a direction that isn't chosen is lost. Don't screen a study next to an audition: the
rougher one loses for the wrong reason.

## Budgets

Every director gets the same: the same pilot length range, the same tools and machine, the same
fidelity tier, and the same list of what the pilot has to show (the moment, a transition, the
motion language, the sound). Never a time: an agent can't judge how long it has worked, and one
told to fit a clock cuts the film to fit it. A director is done when its pilot shows the list at
audition fidelity; one that is stuck after three render-and-fix passes on the same problem hands in
what it has, labeled with what's missing. Record what each ran in `studio/screening.json`.

If a pilot fails (a render error, a missing capability, an interrupted agent), the director's folder
keeps what was made and `studio/decisions.md` says what failed and what would fix it. The other
directions go on; a failed direction can be rerun alone.

## Without subagents

Run the directors yourself, one after another, each in a fresh pass that reads the brief, the
research and its own folder only: write a treatment and close it before starting the next, and
don't reread the others while building a pilot. Then judge divergence in a separate pass that
reads only the treatments. It is less independent than parallel directors, so say so in
`studio/decisions.md`, ban the obvious more strictly, and lean harder on the blind screening.

Where the agent can isolate subagents in their own worktrees or folders, use it; where it can choose
models, give directors different models when you can, since a model's ideas cluster round its own.

## Choosing

Choosing happens in the screening room (`screening.md`), on the pilots, blind first. Weigh:

- what the first viewers understood, remembered and felt, from their notes;
- which film the person, or the taste file, would rather watch, and how sure that is;
- how much each pilot proves: a pilot that shows its moment beats one that promises it;
- whether corte can build the rest of the film at this quality: what the pilot had to fake or
  leave out, and why.

The options are to pick one, reject all, run another round, or make a synthesis. A synthesis is a
new direction ("B's world, A's editing, C's sound") with its own treatment and its own pilot,
screened against its parents: two strengths don't always survive being joined.

## studio/ideas.md

The strongest ideas of every direction not chosen, each with where it came from and a frame or a
timecode: an image, a transition, a sound, a line. The chosen film may borrow them in development;
the next film may start from them.

## Autonomous mode

Run the same steps. Screen the pilots blind with a fresh first viewer (`braintrust.md`), then with
the taste file's predicted pick, then informed. Choose, and write in `studio/decisions.md` which
pilot won, what each first viewer said, what the taste file predicted, and why you chose as you did.
Never skip to one direction to save work: the least exploration is Quick mode, with two.
