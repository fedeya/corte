import * as Docs from "../packages/cli/src/docs.ts"

// Two agents each named a first and a second search for the same 30 shots without
// seeing the index. Keep repeated queries: the unit here is an agent attempting a shot.
const queries: ReadonlyArray<readonly [RegExp, string, string, string, string]> = [
  [/Space\.Ambient$|\.ambient$/, "bounce light", "color bleed", "color bleeding", "indirect light"],
  [/Space\.(simulation|transfer)$/, "fire", "flame simulation", "fire", "flames"],
  [/Space\.(simulation|transfer|density|particles)$/, "smoke", "particles", "smoke", "volume"],
  [
    /Physics\.(simulate|joint|Joint)$|Space\.H\.(joint|rigidBody)$|Space\.Hinge$/,
    "ragdoll",
    "physics fall",
    "ragdoll",
    "physics joints",
  ],
  [
    /(Environment|environment)\.rays|Fog\.scatter|fog\.scatter|Space\.Fog$/,
    "god rays",
    "volumetric light",
    "light shafts",
    "volumetric fog",
  ],
  [/\.occlusion$/, "ambient occlusion", "contact shadow", "ambient occlusion", "contact shadows"],
  [/RectAreaLight$|rectAreaLight$/, "area light", "softbox", "area light", "softbox"],
  [/Space\.(simulation|particles)$/, "particles", "physics bounce", "particles", "collision bounce"],
  [/Space\.(density|isosurface)$/, "metaballs", "blob", "metaballs", "smooth union"],
  [/Typewriter/, "typewriter", "text reveal", "typewriter", "text reveal"],
  [/Mix\.(Sidechain|compress|group)$|[sS]idechain/, "ducking", "sidechain", "ducking", "sidechain"],
  [/Captions\.|Typography\.Highlight$/, "karaoke", "word highlight", "karaoke captions", "word timing"],
  [/\.focus$/, "depth of field", "blur", "depth of field", "bokeh blur"],
  [/Video\.shutter$|Space\.Exposures$|\.shutter$/, "motion blur", "shutter", "motion blur", "shutter"],
  [/Futz\.(telephone|Speaker)/, "telephone effect", "band pass", "telephone filter", "futz"],
  [/\.coat$/, "clearcoat", "car paint", "clearcoat", "car paint"],
  [/\.sheen$/, "sheen", "fresnel", "sheen", "velvet"],
  [/\.(transmission|ior)$/, "refraction", "glass", "refraction", "glass transmission"],
  [/^Camera\./, "camera", "pan zoom", "camera pan zoom", "view transform"],
  [/^Transition\./, "transition", "wipe", "wipe transition", "transition"],
  [/^Foley\./, "sound effects", "sfx", "sound effects", "foley"],
  [/\.instances$|InstanceColumns$/, "instances", "instancing", "instancing", "copies"],
  [/Space\.subtract$/, "boolean", "subtract", "boolean subtract", "CSG difference"],
  [/^Kinematics\./, "inverse kinematics", "ik", "inverse kinematics", "IK reach"],
  [/Panorama$/, "environment", "hdri", "environment map", "HDRI panorama"],
  [/ParticleMorph/, "morph text", "particles", "particle morph", "text morph"],
  [
    /Space\.Texture$|Space\.H\.drawing|Video\.(texture|SizedTexture|sized)$|\.map$|\.texture$/,
    "screen",
    "texture",
    "screen texture",
    "video texture",
  ],
  [/[gG]rain|Look\.sepia/, "film grain", "film look", "film grain", "vintage look"],
  [/Easing\.(spring|backOut|elasticOut)$/, "spring", "easing", "spring", "overshoot easing"],
  [/^Physics\.|Space\.H\.rigidBody$/, "physics", "rigid body", "rigid body", "physics collision"],
]

/** Count a hit when a relevant public name is in the first five answers. */
export const measureSearch = (reference: Docs.Reference) => {
  const search = Docs.index(reference)
  const missed: Array<string> = []
  let firstPlace = 0
  let recovered = 0
  const attempt = (expected: RegExp, first: string, second: string) => {
    const rank = (text: string) =>
      search(text)
        .slice(0, 5)
        .findIndex(({ name }) => expected.test(name))
    const position = rank(first)
    if (position === 0) firstPlace++
    if (position >= 0) return
    missed.push(first)
    if (rank(second) >= 0) recovered++
  }
  for (const [expected, first, retry, other, again] of queries) {
    attempt(expected, first, retry)
    attempt(expected, other, again)
  }
  const total = queries.length * 2
  const hits = total - missed.length
  return { total, firstPlace, hits, withRetry: hits + recovered, missed }
}
