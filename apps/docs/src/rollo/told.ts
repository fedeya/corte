// The cartoon told in words, for a reader who can't see it: what happens in each film of the reel,
// and its intertitles as they read. The picture is drawn on a canvas that says nothing to a screen
// reader; this is what the page gives it instead, in the order the scroll plays it.

/** One beat of the cartoon: something that happens, or a card, word for word. */
export type Beat = { readonly happens: string } | { readonly card: string }

export const told: ReadonlyArray<Beat> = [
  { happens: "A film leader counts down from 8. At 3, a white glove reaches in and steals the number." },
  { card: "CORTE PICTURES presents" },
  { card: "a CLAC cartoon" },
  {
    happens:
      "On a stage, a director with a megaphone shouts “¡Corten!” Clac, a clapperboard in gloves, jumps and claps; the picture slips in the gate, a splice goes by, and the director is gone. Only his beret falls to the floor.",
  },
  { happens: "Clac smiles sweetly at the camera; for four frames, the smile is something else." },
  { card: "Clac is corte's friendly mascot." },
  {
    happens:
      "A white glove reaches into the card and takes “friendly” away, then comes back for “'s” and “mascot”. The card goes dark.",
  },
  { card: "Clac is corte." },
  { happens: "Clac picks up the beret, puts it on, hops, and rubs its gloves together." },
  { card: "Meet your new director." },
  { happens: "A typewriter rolls onto the stage and types." },
  { card: "It doesn't shout. It doesn't eat. It writes one TypeScript file." },
  { happens: "Clac waves at the typewriter. It doesn't look up." },
  { card: "It can't see a thing." },
  { happens: "Clac, close, without the sweet smile." },
  { card: "I like that in a boss." },
  {
    happens:
      "Clac shows the typewriter a picture: the empty stage, the beret on the floor. The typewriter types “corte frame 2.6s: a clapperboard. a beret. no director.” Clac leaps and claps the sheet to scraps, and rubs its gloves.",
  },
  { card: "corte tells your agent what every frame shows and how every mix sounds." },
  { card: "Sometimes a little too well." },
  {
    happens:
      "The typewriter types “clac, but in 3D”, and the camera goes round Clac, solid now; Clac sees its own back and screams. Asked for a voice, it opens its mouth and a soprano comes out.",
  },
  { card: "Picture. 3D. Voices. Music. Captions. One TypeScript file." },
  { card: "No humans were harmed." },
  { card: "(Mostly.)" },
  { happens: "Clac, close, laughing, doesn't bother to look sweet any more." },
  { card: "Your turn! Hand it to your agent." },
  { happens: "Clac holds up a chalkboard: “bun add corte”." },
  { card: "And if anything in your film isn't needed…" },
  { happens: "The iris closes on Clac's other face, and it lunges at the camera. Snap." },
  { card: "THAT'S A CUT." },
]
