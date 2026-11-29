import type { Spec } from "corte/Composition"

// Every cut lands on the score's 12-frame beat (150 BPM at 30 fps).
export const orbitCut = {
  durationInFrames: 156,
  lunarPass: 54,
  dodge: 84,
  departure: 120,
}

const space = 144
const undo = space + orbitCut.durationInFrames
const montage = undo + 108
const delivery = montage + 144
const release = delivery + 144
const stinger = release + 180

export const cut = {
  space, undo, montage, delivery, release, stinger,
  end: stinger + 114,
}

export const shot = {
  typing: 6,
  edit: 104,
  shake: 116,
  launch: 128,
  lunarPass: space + orbitCut.lunarPass,
  moonDodge: space + orbitCut.dodge,
  orbitDeparture: space + orbitCut.departure,
  command: undo + 6,
  rewind: undo + 24,
  headline: undo + 60,
  beats: [montage, montage + 36, montage + 72, montage + 108] as const,
  render: delivery + 36,
  renderDone: delivery + 108,
  slogan: release + 12,
  lockup: release + 60,
  scale: stinger + 36,
  pop: stinger + 60,
  logo: stinger + 72,
}

export const video = {
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: cut.end,
} satisfies Spec

export const output = "out/launch/final-final.mp4"
export const renderCommand = "corte render FinalFinal.ts"
export const frameCommand = "corte frame FinalFinal.ts --at 0"

interface Voice {
  readonly file: string
  readonly frame: number
  readonly gain: number
  readonly caption: string
}

// Each caption lasts as long as its take; the sequence reads the length from the FLAC.
const take = (file: string, frame: number, gain: number, caption: string): Voice =>
  ({ file: `final-final/${file}.flac`, frame, gain, caption })

export const voices: ReadonlyArray<Voice> = [
  take("brief", 10, 1.12, "We just need a title card."),
  take("space-note", 72, 1.12, "A little more space, please."),
  take("space", space + 4, 2.3, ""),
  take("margins", space + 98, 1.18, "I meant the margins."),
  take("undo", undo + 2, 1.16, "Can we undo that?"),
  take("export", delivery + 4, 1.14, "Great. Can you export that?"),
  take("pop", stinger + 12, 1.17, "Can you make it pop?"),
]

/** Camera punches, in global frames and in order, so the latest one wins. */
export const impacts: ReadonlyArray<{ readonly frame: number; readonly strength: number }> = [
  { frame: shot.launch, strength: 0.5 },
  { frame: cut.space, strength: 1 },
  { frame: shot.moonDodge, strength: 0.6 },
  { frame: cut.undo, strength: 0.5 },
  { frame: shot.headline, strength: 0.9 },
  ...shot.beats.map((frame) => ({ frame, strength: 1 })),
  { frame: cut.delivery, strength: 0.5 },
  { frame: shot.renderDone, strength: 0.6 },
  { frame: cut.release, strength: 0.8 },
  { frame: shot.slogan, strength: 1 },
  { frame: shot.lockup, strength: 0.6 },
  { frame: shot.pop, strength: 1.3 },
  { frame: shot.logo, strength: 0.6 },
]

/** Stretches of the cut that feature an on-screen typist, for the key clicks. */
export const typing: ReadonlyArray<{ readonly from: number; readonly to: number }> = [
  { from: shot.typing, to: 62 },
  { from: shot.edit, to: shot.edit + 8 },
  { from: shot.command, to: shot.command + 14 },
  { from: delivery + 10, to: delivery + 22 },
  { from: shot.scale, to: shot.scale + 12 },
]
