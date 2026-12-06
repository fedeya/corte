import { createElement as h, useLayoutEffect } from "react"
import { useThree } from "@react-three/fiber"
import { ThreeCanvas } from "@remotion/three"
import { AbsoluteFill, Composition, OffthreadVideo, registerRoot, Series, staticFile, useCurrentFrame } from "remotion"
import { amber, body, orbit, pose, sky } from "./orbit.ts"
import { caption, captionBox, inset, orbitFrame } from "./hybrid.ts"

const Scene = ({ hybrid }) => {
  const frame = useCurrentFrame()
  const camera = useThree((state) => state.camera)
  const {
    eye: [x, y, z],
    slider,
  } = pose(hybrid ? orbitFrame(frame) : frame)
  useLayoutEffect(() => {
    camera.position.set(x, y, z)
    camera.lookAt(0, 0, 0)
  }, [camera, x, y, z])
  return [
    h("ambientLight", { key: "ambient", intensity: 0.25 }),
    h("directionalLight", { key: "light", position: [3, 4, 5], intensity: 1 }),
    h(
      "mesh",
      { key: "body" },
      h("boxGeometry", { args: [1.7, 1, 0.9] }),
      h("meshStandardMaterial", { color: body, roughness: 1, toneMapped: false }),
    ),
    h(
      "mesh",
      { key: "slider", position: [slider, 0, 1.1] },
      h("boxGeometry", { args: [0.32, 0.92, 0.24] }),
      h("meshBasicMaterial", { color: amber, toneMapped: false }),
    ),
  ]
}

const Orbit = () =>
  h(
    ThreeCanvas,
    { width: orbit.width, height: orbit.height, camera: { fov: orbit.fov }, style: { background: sky }, dpr: 1 },
    h(Scene),
  )

const HybridShot = () => {
  const text = caption(useCurrentFrame())
  return [
    h(OffthreadVideo, {
      key: "footage",
      src: staticFile("demo.mp4"),
      trimBefore: 60,
      style: { width: "100%", height: "100%", objectFit: "cover" },
    }),
    h(
      ThreeCanvas,
      {
        key: "orbit",
        width: inset.width,
        height: inset.height,
        dpr: 1,
        camera: { fov: orbit.fov },
        style: { position: "absolute", left: inset.x, top: inset.y },
      },
      h(Scene, { hybrid: true }),
    ),
    text === undefined
      ? null
      : h(
          "div",
          {
            key: "caption",
            style: {
              position: "absolute",
              left: captionBox.x,
              top: captionBox.y,
              width: captionBox.width,
              height: captionBox.height,
              background: "#151922",
              color: "#FFFFFF",
              textAlign: "center",
              font: "20px/32px BenchMono",
            },
          },
          text,
        ),
  ]
}

const Hybrid = () => [
  h(
    "style",
    { key: "fonts" },
    `@font-face { font-family: BenchMono; src: url('${staticFile("JetBrainsMono-Medium.ttf")}'); }`,
  ),
  h(
    Series,
    { key: "picture" },
    h(Series.Sequence, { durationInFrames: 30 }, h(AbsoluteFill, { style: { backgroundColor: "#FF0000" } })),
    h(Series.Sequence, { durationInFrames: 120 }, h(HybridShot)),
    h(Series.Sequence, { durationInFrames: 30 }, h(AbsoluteFill, { style: { backgroundColor: "#0000FF" } })),
  ),
]

registerRoot(() => [
  h(Composition, {
    key: "orbit",
    id: "Orbit",
    component: Orbit,
    width: orbit.width,
    height: orbit.height,
    fps: orbit.fps,
    durationInFrames: orbit.frames,
  }),
  h(Composition, {
    key: "hybrid",
    id: "Hybrid",
    component: Hybrid,
    width: 640,
    height: 360,
    fps: 30,
    durationInFrames: 180,
  }),
])
