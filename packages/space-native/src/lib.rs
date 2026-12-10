//! corte's GPU renderer, through wgpu: worlds of meshes for `Space`, and shaders for `Pixels.shader` (`shader.rs`).
//!
//! TypeScript builds the meshes and places the things; this draws them. Meshes and textures
//! are uploaded once, a stage at a time. Each frame comes as settings in JSON (the camera, the
//! sun and the lights, the sky, fog, occlusion, focus, bloom, outlines, rays), a flat list of
//! instances, one row of floats a thing, and the joints of the things that have skins. It goes
//! back as straight RGBA. Several worlds in one call are exposures, averaged. Textures that change
//! every frame, such as a screen showing a scene, come with the call.
//!
//! The modules, by job:
//! - `api`: what JavaScript calls, and nothing else;
//! - `gpu`: the device, the layouts the passes share, the samplers and the passes, made once a
//!   process;
//! - `store`: the meshes, textures and skies a stage holds;
//! - `world`: a frame's settings, as its JSON decodes;
//! - `layout`: the data the GPU reads, a vertex, an instance and the frame's uniform;
//! - `targets`: what a frame draws into, kept for the next frame of its size;
//! - `frame`: a frame's passes, each a folder with its shaders, that makes its pipelines and runs
//!   them, and the order they run in;
//! - `sky`, `text`, `tangents` and `shader`: skies from pictures, solid text, tangents made as
//!   MikkTSpace makes them, and `Pixels.shader`.

use napi::bindgen_prelude::Error;

mod api;
mod frame;
mod gpu;
mod layout;
mod shader;
mod sky;
mod store;
mod tangents;
mod targets;
mod text;
#[cfg(test)]
mod typescript;
mod world;

pub(crate) use frame::pass;
pub(crate) use gpu::{OUT, gpu};
#[cfg(target_os = "macos")]
pub use frame::metal::MetalImage;

pub(crate) fn failure(message: impl std::fmt::Display) -> Error {
    Error::from_reason(message.to_string())
}
