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
import { caption, captionBox, inset, orbitFrame } from "./hybrid.ts"

const scene = new Scene()
const captionNode = document.querySelector("#caption")
const canvas = document.querySelector("#picture")
const hybrid = captionNode !== null
if (!hybrid) scene.background = new Color(sky)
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
const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: hybrid })
renderer.setSize(hybrid ? inset.width : orbit.width, hybrid ? inset.height : orbit.height)
if (captionNode !== null) {
  canvas.style.left = `${inset.x}px`
  canvas.style.top = `${inset.y}px`
  captionNode.style.left = `${captionBox.x}px`
  captionNode.style.top = `${captionBox.y}px`
  captionNode.style.width = `${captionBox.width}px`
  captionNode.style.height = `${captionBox.height}px`
}

const draw = (time) => {
  const frame = Math.round(time * orbit.fps)
  if (captionNode !== null) {
    canvas.hidden = frame < 30 || frame >= 150
    const text = caption(frame - 30)
    captionNode.hidden = text === undefined
    captionNode.textContent = text ?? ""
    if (canvas.hidden) return
  }
  const position = pose(hybrid ? orbitFrame(frame - 30) : Math.min(orbit.frames - 1, frame))
  camera.position.set(...position.eye)
  camera.lookAt(0, 0, 0)
  slider.position.set(position.slider, 0, 1.1)
  renderer.render(scene, camera)
}
window.addEventListener("hf-seek", (event) => draw(event.detail.time))
draw(0)
