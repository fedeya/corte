import { createElement as h, useLayoutEffect } from "react"
import { useThree } from "@react-three/fiber"
import { ThreeCanvas } from "@remotion/three"
import { Composition, registerRoot, useCurrentFrame } from "remotion"
import { amber, body, orbit, pose, sky } from "./orbit.ts"

const Scene = () => {
  const frame = useCurrentFrame()
  const camera = useThree((state) => state.camera)
  const {
    eye: [x, y, z],
    slider,
  } = pose(frame)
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

registerRoot(() =>
  h(Composition, {
    id: "Orbit",
    component: Orbit,
    width: orbit.width,
    height: orbit.height,
    fps: orbit.fps,
    durationInFrames: orbit.frames,
  }),
)
