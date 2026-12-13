//! corte's 3D renderer through wgpu.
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
//! - `sky`, `text` and `tangents`: skies from pictures, solid text, and tangents made as
//!   MikkTSpace makes them.

use napi::bindgen_prelude::Error;

mod api;
mod attributes;
mod frame;
mod gpu;
mod layout;
mod placement;
mod sky;
mod store;
mod tangents;
mod targets;
mod text;
#[cfg(test)]
mod typescript;
mod world;

pub use api::Renderer;
pub use frame::{NativeTexture, PreparedFrame, prepare_frames};
#[cfg(target_os = "macos")]
pub use frame::metal::{MetalImage, MetalInput, create_metal_input, metal_queue};
pub(crate) use gpu::gpu;
pub use store::Stage;

pub(crate) fn failure(message: impl std::fmt::Display) -> Error {
    Error::from_reason(message.to_string())
}
