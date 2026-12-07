//! Depth of field: how far each tile's blur reaches, spread to its neighbours, then the blur.

use super::CLEARED;
use super::post::{Kit, Post};
use crate::gpu::{COLOR, SINGLE};

pub(super) struct Focus {
    tiles: wgpu::RenderPipeline,
    dilate: wgpu::RenderPipeline,
    focus: wgpu::RenderPipeline,
}

impl Focus {
    pub(super) fn new(kit: &Kit) -> Self {
        Focus {
            tiles: kit.pass("tiles", include_str!("tiles.wgsl"), "fs_tiles", 2, SINGLE),
            dilate: kit.pass("dilate", include_str!("dilate.wgsl"), "fs_dilate", 1, SINGLE),
            focus: kit.pass("focus", include_str!("focus.wgsl"), "fs_focus", 4, COLOR),
        }
    }

    pub(super) fn run(&self, post: &Post, encoder: &mut wgpu::CommandEncoder, current: &mut usize) {
        let targets = post.targets;
        post.run(encoder, "tiles", &self.tiles, &targets.tiles, &[&targets.depth_view, &targets.normal], CLEARED);
        post.run(encoder, "dilate", &self.dilate, &targets.reach, &[&targets.tiles], CLEARED);
        post.flip(encoder, "focus", &self.focus, current, &[&targets.depth_view, &targets.normal, &targets.reach]);
    }
}
