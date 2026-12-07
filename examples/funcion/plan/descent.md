# The descent: the home as a game that keeps changing

The user (2026-12-06): "quiero que sea loco… tiene que tener mucho easter egg pero que te lleve por
locura, tiene que tener interacciones", with Inscryption as the reference: dark, strange, and a
game that passes through different games.

What Inscryption does that we take: a normal-looking surface (a card game in a cabin) that hides
depth; a game master you only partly see (Leshy's hands, eyes and mask across the table); a cabin
you explore as an escape room between hands; one rule that stays while the form changes (the card
game is reinterpreted in each act: 3D cabin, 8-bit RPG, robot factory); layers of reality below
the game (found footage, files, the game deleting itself); secrets that lead to the next layer
rather than to a prize.

Translated to corte's home:

- The surface stays a landing anyone can use in ten seconds: what corte is, the cartoon, `bun add
  corte`. The madness is opt-in: only the curious fall in.
- Clac is the game master. The one rule that never changes: **what Clac cuts is gone**.
- Each layer is a different game and a different way a film is made, and each is a corte
  capability used, not named.

## The layers

### 0 · The matinee (scroll, the cartoon)

The home as it is: the hero, the lights go down, the cartoon scrolls by. Eggs planted here:

- **The moth.** In the projector beam over the theatre, among the dust, one mote is a moth. Click it:
  it flies into the lens, the film jams, the frame melts and burns through (a real film-burn: the
  image bubbles white from the middle, the projector slows and rattles to a stop). You fall into
  layer 1.
- **The dark frames carry a timecode.** The few frames where Clac's dark face shows have a timecode
  burned into the corner, `05:02`. Only someone who stops the scroll on them sees it. It opens the
  cabinet in layer 1.
- **The console.** Open devtools: a Clac drawn in characters, and "you can see me. I can't see you.
  yet."
- **The tab.** Leave the tab: its title becomes "come back". Return: "I cut the part where you
  left."

### 1 · The projection booth (point and click, an escape room)

You're behind the screen, first person, in a cramped 1930 booth drawn in the cartoon's ink. Three
walls; turn with the arrow keys or by clicking the edges, like Leshy's cabin. Through the port glass
you see the screen from behind, the cartoon running mirrored, and Clac's shadow on it, still,
looking back at the booth.

- **The projector.** Load a can and it screens it through the port: a short made with corte.
- **The shelf of cans.** Labelled DEPTH, VOICES, BAND, WORDS and one DO NOT SCREEN. Each plays a
  tiny film (the 3D turn, a voice, the band, a sing-along). DO NOT SCREEN shows the booth itself,
  from the screen's side: you, from behind, and Clac stepping into the booth behind you. A knock on
  the booth door.
- **The splicing bench.** A strip of four frames out of order. Cut and reorder them (drag); in the
  right order Clac waves, and the frames' edge numbers spell nothing until the order is right,
  then they read the hint for the cabinet: "WHERE HE SMILED WRONG".
- **The cabinet.** A four-wheel timecode lock. `0502` opens it. Inside, a deck of cards whose back is
  Clac's seal. Take it: the bulb dies.

### 2 · The cutting table (a card duel)

A candle. Across the table, only Clac's gloves and grin in the dark, as Leshy across his. He deals.
Cards are shots: PICTURE, SOUND, VOICE, DEPTH, WORDS, each costing frames, each a little drawing.
You lay them on a reel of four slots; the film plays as you lay it. Clac plays CUT cards that
remove a slot and what was on it (the card burns). Scripted to be won in three rounds; when you
win, Clac doesn't take it well: he claps, and the CUT goes through the table and through the page
itself — the site tears down the middle.

### 3 · Under the page (a text adventure, the agent's view)

Through the tear: black, a prompt. You can't see anything here; you look by typing, as an agent
does. `corte frame --at 5.02s` answers with what that frame shows, as JSON: Clac, "expression":
"sweet"… and a field that shouldn't be there. `corte listen` answers with the loudness and the words
heard: a voice from inside a can, "let me out". `help` lists the commands, all real corte commands.
`bun add corte` closes the tear.

### 4 · The site (meta)

You're back on the home, as if nothing happened, but: Clac in the hero wears the director's beret;
the nav's "Docs" link lies at the bottom of the page where it fell; the footer says "Projectionist:
you". The page remembers you (local storage): next visit the moth is already in the beam, the tab
says "you came back", and the 404 knows your name for the booth.

## First prototype

Route `/funcion` in apps/docs, the home duplicated: layer 0's moth, film burn, layer 1 whole, layer
2's opening and first round, then a tear and "to be continued". Layers 3 and 4 after the user plays
it.
