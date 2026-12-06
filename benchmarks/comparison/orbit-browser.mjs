import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from "three"
import { amber, body, orbit, pose, sky } from "./orbit.ts"

const scene = new Scene()
scene.background = new Color(sky)
scene.add(new AmbientLight(0xff_ff_ff, 0.25))
const light = new DirectionalLight(0xff_ff_ff, 1)
light.position.set(3, 4, 5)
scene.add(light)
scene.add(
  new Mesh(new BoxGeometry(1.7, 1, 0.9), new MeshStandardMaterial({ color: body, roughness: 1, toneMapped: false })),
)
const slider = new Mesh(new BoxGeometry(0.32, 0.92, 0.24), new MeshBasicMaterial({ color: amber }))
scene.add(slider)

const camera = new PerspectiveCamera(orbit.fov, orbit.width / orbit.height, 0.1, 50)
const renderer = new WebGLRenderer({ canvas: document.querySelector("#picture"), antialias: true })
renderer.setSize(orbit.width, orbit.height)

const draw = (time) => {
  const position = pose(Math.min(orbit.frames - 1, Math.round(time * orbit.fps)))
  camera.position.set(...position.eye)
  camera.lookAt(0, 0, 0)
  slider.position.set(position.slider, 0, 1.1)
  renderer.render(scene, camera)
}
window.addEventListener("hf-seek", (event) => draw(event.detail.time))
draw(0)
