// The public face of the renderer: drawing a component on its own, `prerender`, keeping one mounted
// for a live preview, `mount`, and what they fail with. A film's captions are drawn by `Captions.view`.
export {
  CommandIssuedError,
  ComponentDeferredError,
  ComponentFailedError,
  InvalidSharedValueError,
  InvalidTreeError,
  type Mounted,
  mount,
  PreviewUnavailableError,
  prerender,
  SceneTreeError,
} from "./renderer.ts"
