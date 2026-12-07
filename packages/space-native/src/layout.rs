//! The data the GPU reads: a vertex, an instance row, and the frame's uniform and lamps.

use crate::world::{Matrix, Vec3};

/// Floats a vertex: position, normal, texture coordinates, color, a pad, joints, weights, and its
/// tangent: the way its texture's `u` grows, and in `w` which side its `v` goes.
pub(crate) const VERTEX_FLOATS: usize = 24;
/// Floats an instance row: mesh, texture, flags, normal map, then what the GPU reads.
pub(crate) const INSTANCE_FLOATS: usize = 40;
pub(crate) const INSTANCE_HEADER: usize = 4;
pub(crate) const CASTS_SHADOW: u32 = 1;
pub(crate) const MIRRORED: u32 = 2;
pub(crate) const CLEAR: u32 = 4;

// The frame's uniform, as the shaders read it.

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct FrameUniform {
    pub(crate) view_proj: Matrix,
    pub(crate) view: Matrix,
    pub(crate) sun_view_proj: Matrix,
    pub(crate) eye: [f32; 4],
    pub(crate) right: [f32; 4],
    pub(crate) up: [f32; 4],
    pub(crate) forward: [f32; 4],
    pub(crate) size: [f32; 4],
    pub(crate) projection: [f32; 4],
    pub(crate) toward: [f32; 4],
    pub(crate) sun: [f32; 4],
    pub(crate) sky: [f32; 4],
    pub(crate) ground: [f32; 4],
    pub(crate) shadow: [f32; 4],
    pub(crate) counts: [f32; 4],
    pub(crate) zenith: [f32; 4],
    pub(crate) horizon: [f32; 4],
    pub(crate) below: [f32; 4],
    pub(crate) background: [f32; 4],
    pub(crate) fog: [f32; 4],
    pub(crate) fog_range: [f32; 4],
    pub(crate) occlusion: [f32; 4],
    pub(crate) focus: [f32; 4],
    pub(crate) bloom: [f32; 4],
    pub(crate) outline: [f32; 4],
    pub(crate) outline_edges: [f32; 4],
    pub(crate) rays: [f32; 4],
    pub(crate) rays_on: [f32; 4],
    pub(crate) look: [f32; 4],
    pub(crate) picture: [f32; 4],
    pub(crate) picture_x: [f32; 4],
    pub(crate) picture_y: [f32; 4],
    pub(crate) picture_z: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct LampUniform {
    pub(crate) position: [f32; 4],
    pub(crate) direction: [f32; 4],
    pub(crate) color: [f32; 4],
    pub(crate) extra: [f32; 4],
}

pub(crate) fn four(v: Vec3, w: f32) -> [f32; 4] {
    [v[0], v[1], v[2], w]
}
