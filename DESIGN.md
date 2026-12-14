# How corte is designed

These are the decisions corte's API rests on. Each was made on a real case and could have gone the
other way, so each one names the case, what it costs, and the choice it turned down. Read this
before designing or reviewing a public API, and say which of these a proposal leans on or breaks.

[`AGENTS.md`](AGENTS.md) says how to work in this repository, and the
[corte skill](skills/corte/SKILL.md) how to make a film look and sound good. Neither is repeated
here.

Something is a principle here only if a reasonable library chose the opposite. "Make easy things
easy" decides between no two designs, so it isn't one.

## 1. Right means an agent writes it correctly the first time and can check it alone

corte is written by coding agents. People write it too, and where the two pull apart the agent's
side wins. An agent has to be able to check a film without depending on what it can see or hear,
and it reads a type and an error before it reads a guide.

- Everything a film has can be read back as text: `corte frame` prints what a frame shows,
  `corte listen` how a mix sounds. A feature whose result can't be read back isn't finished. A
  frame to look at or a clip to hear adds to that reading; it doesn't stand in for it.
- A check says what it measured, not that the film is good. A render that finishes proves it ran.
  A check that passes proves the one thing it checked, on the frames it sampled. Neither says the
  film works on whoever watches it: the skill reads a flag as a reason to look, never as a
  verdict, and never changes a film only to clear one.
- A mistake is refused by the types, with a message that says what to write: a bare number where
  a length of time goes ([#431]), a voice nobody cast, named in the error ([#30]). A lookup by name
  fails with the names there are, where a map would answer `undefined` (`Film.nestOf`, [#419]).
- A command is one word to type: `corte frame`, never `corte inspect frame`. Commands stay flat,
  and `--help` shows them in groups.
- When agents keep getting something wrong, the API changes. The skill teaches corte; it doesn't
  make up for it.
- **Decided in** [#44]. Three briefs were each built by one agent with the old API and one with the
  new, then revised, and judged blind. Every old-API builder typed in numbers read off
  `corte timeline` and had to measure them again after the revision. None of the new ones did.
- **It costs** typing: `"0.6 seconds"` where `18` would do.
- **Turned down:** the shortest code for a person at a keyboard.
- **Ask:** from the types and the errors alone, what would an agent get wrong here, and what
  tells it so?

## 2. A film says what it means, and corte works out the numbers

A film states relationships: this shot starts when the line ends, this title sits in the middle of
what's left. A longer line, a new shot or another aspect ratio then moves everything that depended
on it.

- **Decided in** the film-time stack ([#30] to [#45]): a film's timeline is an Effect program, a line
  lasts as long as its take, and `Sequence` with its frame offsets was removed. And in [#183]: a
  group lays out its children, where every node used to need an `x` and a `y` of its own.
- **It costs** reading: the source doesn't say which frame a thing lands on, so you ask
  `corte timeline`. An exact time or coordinate is still there for when a number is what you mean.
- **Turned down:** a cue sheet, where each thing carries its own start and length.
- **Ask:** lengthen a line, insert a shot, change the aspect ratio. What has to be retyped?

## 3. Time is written as time, and a frame is where the picture samples it

- Film time is exact: whole flicks, so a frame at 24000/1001 and an audio sample are both whole
  numbers ([#74]). A moment is shown on the frame it falls in, by one rule everywhere ([#45]). Sound
  starts on the sample its moment falls on, not on a frame.
- A view computes with seconds. Write a duration with its unit or as a `Duration`. A bare number
  is ambiguous and refused ([#431]).
- A flash can last `"1 frame"`, a transition `"2 frames"`. Cuadro, Rollo and Turbina each divided
  by the rate by hand. At 29 fps consecutive frames can differ by a flick and a flash written
  that way could stay up for two frames. Count from the actual frame where it starts.
- A view counts its local clock's frames. A shot, transition, caption or placed clip counts the
  film's. A shot or clip owns the frame its start falls in. Its program has only the part of that
  first frame left to run. Source trims and audio stay in time ([#93]).
- Changing the rate preserves a motion written in seconds and the count of a motion written in frames.
- A window of time says how long a motion lasts, and an easing says its shape ([#431]).
- **It costs** a fresh layout to change the rate of an edit that counts frames.
- **Turned down:** [Remotion](https://www.remotion.dev/docs/the-fundamentals)'s starting point,
  "to give you a frame number and a blank canvas".
- **Ask:** does this number mean the same at 24 frames a second and at 60? If it shouldn't, as a
  flash that lasts one frame, is it written as a frame's?

## 4. One idea has one name and one implementation

- A redesign removes what it replaces, in the same stack: `Sequence` and cues ([#44]), `Audio`
  ([#51]), the second rasterizer ([#280]), `h.stack` ([#183]). corte is in alpha, so there are no
  deprecations and no shims: every example, guide and skill moves with the change.
- The same holds inside. A rule is written once, and a check reads what the render reads. [#419]
  lists what happens otherwise: a shot with five records, one rule written in three places, a mix
  that `render` took one way and `listen` another.
- This counts ideas, not exports and not ways of working. Two spellings of one thing are one too
  many. Two things an author means are two ideas, even when both come down to the same mechanism:
  a window's progress and keyframes both sample the clock, and both stay.
- What a film could derive still stays when deriving it by hand in every film costs errors or
  revisions. [#431] took the spring out, and four films now each carry a copy of the same curve.
  That is why a curve comes back.
- No use in this repository is a reason to look at an export, not to remove it: it goes only if
  what it says can still be said with what's left, without copying the engine or writing the same
  lines in every film ([#419], [#104]).
- **It costs** a breaking change and a migration at every redesign.
- **Turned down:** keeping the old path so nothing breaks.
- **Ask:** after this change, are there two ways to say it? Is the other one a second spelling, or
  a second thing to say? What can the old one still say that the new one can't?

## 5. Primitives go in the modules, and what's made with them in catalogs

- A module holds what a film couldn't write for itself, named for what it does (`Displace`,
  `Holes`), never for one kind of video. A kit for one genre was turned down.
- [Kit](packages/kit) holds the editable recipes in their own workspace package ([#339], [#340]).
  `Foley` makes sound effects, `Futz` chains audio filters and `Look` chains picture filters
  ([#117], [#290]). An entry uses only public primitives and takes arguments so a revision can
  change it. A film imports all recipe catalogs through `corte-video/kit`, for example
  `import { Look, Typography } from "corte-video/kit"`. The import shows which choices a film
  can copy and change, and loading the root leaves those recipes out. This costs a second
  import line when a film uses both. A single entry point keeps the catalogs together
  without a second install, a second version or a separate path for each recipe.
- corte's own built-ins go through the contract a film's do: its filters are `Pixels.filter`s
  ([#230]). When a catalog entry or a film needs something private, a primitive is missing.
- A technique that serves many recipes belongs to its discipline. For example, rigging
  solves for a pose, and Kit can use it for a walk. The [package map](PACKAGES.md)
  records what each discipline owns and where the code lives today ([#389]). Each package
  needs a public contract. Rigging reads cubic contours through
  `Path.cubicContours`, and Geometry tests whole batches of points with `Path.membership`.
- Dependence runs one way. What is built on corte reaches it through what it exports, and nothing
  underneath depends on what sits on top: no primitive imports a catalog, and drawing a film
  never needs the command, a skill or a Studio ([#419]).
- **It costs** time: a look that needs a new primitive waits for it.
- **Turned down:** a library of templates and effects, where the first video is fast and every
  video looks alike.
- **Ask:** could a film have written this with what corte exports? If so it's a catalog entry or
  an example. If not, which primitive is missing, and what else would be written with it?

## 6. A frame depends only on the film and the time

Any frame can be drawn alone, in any order, on any thread, twice, and comes out the same. That is
what lets corte draw several pieces at once ([#429]), keep the frames a revision didn't change
([#232]), and show one frame to check it.

- What isn't a function of the time is made ready once and handed over as data. A source loads
  once and every thread decodes the same data ([#411]); the version before it rebuilt the film's
  services on each thread, so a service that picks at random gave each thread its own answer. A
  voice's take is kept. Whatever is random has a seed.
- A recording is data like any other. `Replay` draws a log of the messages a component received,
  and a frame of it is the Model after its messages and nothing else.
- A simulation is a recording too ([#592]). It starts when the timeline runs it. A film can wait
  for a collision or for the last body to come to rest. Each render process must be able to make
  the same recording from the same inputs. `Physics.simulate` uses the deterministic build of Rapier.
  `Animation.simulate` and `Physics.simulate` keep every fixed step in memory. A frame reads just
  the steps on either side of its moment. Each preparation starts fresh, so an edit can't reuse
  stale records.
- A simulation on the GPU (`Space.simulation`, [#498]) keeps states instead of every step: the
  renderer steps a frame's moment from the nearest state it kept, bit for bit the state it would
  have reached from the start. It keeps each run once a process, named by its program and
  everything it was given, so no edit can meet a stale state, and frees it when the film's
  preparation ends. Its saved states fit a budget, and a seek back costs at most the steps
  between two of them.
- **It costs** state: nothing carries from one frame to the next, so a simulation has to be
  prepared or replayed. And a faster path that can't promise the same pixels isn't taken: with
  `--incremental`, "every doubt draws again" ([#232]).
- **Turned down:** a scene that plays forward and remembers.
- **Ask:** is frame 500 the same drawn first, alone, on another thread? Where does each thing it
  reads come from?

## 7. The field says what a film needs, and Effect how it's written

- Ideas and their names come from film and video: a shot, a take, a nest. Comparable tools show
  what's missing. They never give the shape of an API.
- The shape comes from Effect and Effect UI: a voice is a role a Layer casts ([#30]), what can fail
  is a tagged error in the type, what a film needs is in its requirements, and what crosses a
  boundary is a Schema. Each API is set beside its upstream twin, and a difference needs a reason:
  what the film means, or a mistake agents are shown to make with the upstream shape. This
  repository's own habits aren't one, and neither is supposing Effect is hard: where corte's style
  and Effect's differ, corte's changes, even when that runs through every type.
- **It costs** churn: corte moves when Effect does, and an API that worked still changes when it
  differs from its twin.
- **Turned down:** another tool's API copied over, and a private dialect that is easier today.
- **Ask:** what is this API's twin in Effect or Effect UI, where does it differ, and why?

## 8. Standards come from libraries, and corte writes what is its own

- A standard format or a solved problem gets a maintained library behind an Effect adapter: Skia
  draws, FFmpeg encodes, glTF Transform reads models ([#261]; corte's own parser failed on the files
  exporters usually write), one engine lays text out and draws it ([#415]).
- corte writes its own where no library passes: the licence fits, it runs under Bun with no
  browser, it gives the same result every time, it is fast. The 3D renderer is corte's, on wgpu.
  So is the mixer ([#163]): an FFmpeg filter graph can't move a setting over time or pan, and its
  filters are LGPL where corte is MIT, so it was written from the published standards.
- A library reads a standard. It doesn't make the standard a second way to write a film: an SVG
  file is a picture a film places, a view takes no SVG markup, and the looks SVG's filters would
  have given were built as corte's own ([#290]).
- Rendering a film never needs a browser, a DOM or CSS. A browser can still be somewhere a film is
  shown: `corte preview` shows one there, drawn by the same engine.
- **It costs** a native module for each platform, and dependencies to keep up with.
- **Turned down:** drawing frames in a headless browser, which brings all of CSS for free.
- **Ask:** is there a maintained library for this? What did it fail: licence, Bun, the same result
  twice, or speed?

## 9. A built-in works for whoever installs corte

corte is judged by every film anyone could write, not by the films in this repository;
[`AGENTS.md`](AGENTS.md#how-we-work) says what that asks of a fix. This is what it asks of a
built-in.

- A built-in uses what any user can get: a provider's API with their own key, a model corte
  downloads, what the system ships. What only one person has plugs in from outside, through a seam
  anyone could use: `corte generate image` takes OpenAI or Gemini with your key, or the path of a
  program of yours ([#22]).
- **It costs** the maintainer the shortcut of shipping their own setup.
- **Turned down:** a default that works on one machine.
- **Ask:** would someone who installed corte a minute ago have this?

## When two pull apart

Each of these was decided on a case. A clash that isn't here is the maintainer's to decide; add it
with its case.

| These met | This won | Where |
| --- | --- | --- |
| What a film means, and matching Effect's twin | What a film means | The API review: "a twin copied against the film's meaning is a finding" |
| What a film can express, and a smaller API | What a film can express | [#419]: "fewer concepts and fewer implementations of the same concept, not fewer exports at any cost" |
| What an agent gets right, and fewer keystrokes | What an agent gets right | [#431] refuses a bare number |
| What an agent gets right, and matching Effect's twin | What an agent gets right, when the mistake is shown and not supposed | [#431]: Effect's `Duration.Input` reads a bare number as milliseconds, and a length in corte refuses one. [#438] sets out to measure more of these |
| One way to say it, and films that keep working | One way, while corte is in alpha | [#44], [#51], [#183] |
| The same pixels, and speed | The same pixels | [#411], [#232] |
| Effect's idiom, and a smaller diff | Effect's idiom | Principle 7 |

## Not decided yet

Don't design as if these were settled. Each is its own decision, with its own API review.

- **Source frame numbers.** Whether to address the original frames of a variable-rate
  recording directly when trimming footage ([#93]).
- **Exact time and shown time.** Whether a film asks "when exactly" and "on which frame" with
  different words ([#70]).
- **Packaging creative libraries.** Effects, Geometry, Motion and Rigging have their own workspace
  packages. Which other disciplines need one, which integrations ship separately and the
  shape of a Studio remain open ([#389]).
- **What corte may decide for a film.** corte works out what follows from what a film said
  (principle 2). Whether it may also do, with no way to say otherwise, something an author could
  want different is being decided on a case: [#430] takes the silence off every take, which can
  take a pause or a breath with it. Proposed there: a default for the mechanics, and a way to keep
  what the author made.
- **A browser as more than a place to watch.** Whether corte ever draws in a browser, or a Studio
  lives in one, isn't decided. Principle 8 only says a render never needs one.
- **The everyday API and the advanced one.** What a film author is taught first, and what is there
  for a renderer or a Studio ([#96]).
- **What a film can assert about itself.** Checks a film declares (this shot starts on the
  downbeat, this title stays inside the frame) are proposed, not designed: what they compare, how
  much of the film they sample, and what they say when they can't tell ([#47], [#436]).
- **Simulations longer than memory.** A simulation on the CPU keeps every step (principle 6); one
  on the GPU keeps saved states and steps again from the nearest ([#498]). Whether the CPU ones do
  the same, and whether a run's states are cached on disk between preparations or handed from the
  parent to each render process, is open ([#387]).

## Changing this page

A pull request that decides against a principle says so in its notes and changes this page in the
same pull request. An exception made once is named there as a compromise, next to what the
principle would have asked for. A new principle comes with its case, its cost and what it turned
down, and one without a case isn't added. The pull request is the record: there is no separate log
of decisions.

A line earns its place here when someone who read only `AGENTS.md` would have designed it another
way. What follows from the rules there doesn't need saying twice.

A decision here changes on a new case or on a measurement: a trial like [#44]'s, the pilot of
[#61], the experiments of [#437] to [#439], a result against corte included. So far only
principles 1 and 2 rest on a trial; the rest rest on cases and on what the maintainer chose. A
study of another tool says what to test here, not what is true of corte. For any principle, keep
asking what result would make corte choose the other way.

[#22]: https://github.com/fedeya/corte/issues/22
[#30]: https://github.com/fedeya/corte/issues/30
[#44]: https://github.com/fedeya/corte/issues/44
[#45]: https://github.com/fedeya/corte/issues/45
[#47]: https://github.com/fedeya/corte/issues/47
[#51]: https://github.com/fedeya/corte/issues/51
[#61]: https://github.com/fedeya/corte/issues/61
[#70]: https://github.com/fedeya/corte/issues/70
[#74]: https://github.com/fedeya/corte/issues/74
[#93]: https://github.com/fedeya/corte/issues/93
[#96]: https://github.com/fedeya/corte/issues/96
[#104]: https://github.com/fedeya/corte/issues/104
[#117]: https://github.com/fedeya/corte/issues/117
[#163]: https://github.com/fedeya/corte/issues/163
[#183]: https://github.com/fedeya/corte/issues/183
[#230]: https://github.com/fedeya/corte/issues/230
[#232]: https://github.com/fedeya/corte/issues/232
[#261]: https://github.com/fedeya/corte/issues/261
[#280]: https://github.com/fedeya/corte/issues/280
[#290]: https://github.com/fedeya/corte/issues/290
[#339]: https://github.com/fedeya/corte/issues/339
[#340]: https://github.com/fedeya/corte/issues/340
[#387]: https://github.com/fedeya/corte/issues/387
[#389]: https://github.com/fedeya/corte/issues/389
[#411]: https://github.com/fedeya/corte/issues/411
[#415]: https://github.com/fedeya/corte/issues/415
[#419]: https://github.com/fedeya/corte/issues/419
[#423]: https://github.com/fedeya/corte/issues/423
[#429]: https://github.com/fedeya/corte/issues/429
[#430]: https://github.com/fedeya/corte/issues/430
[#431]: https://github.com/fedeya/corte/issues/431
[#436]: https://github.com/fedeya/corte/issues/436
[#437]: https://github.com/fedeya/corte/issues/437
[#438]: https://github.com/fedeya/corte/issues/438
[#439]: https://github.com/fedeya/corte/issues/439
[#498]: https://github.com/fedeya/corte/issues/498
[#592]: https://github.com/fedeya/corte/pull/592
