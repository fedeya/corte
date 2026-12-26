//! Light the fog scatters: each lamp's and the sun's, marched through the fog in front of each
//! block of four pixels, where their shadow maps say nothing blocks it, then spread over the
//! pixels and added to the image. It reads the lamps, the shadow maps and the nearest depths as
//! the clear things' shaders do, through the same frame group.

use napi::bindgen_prelude::Result;

use super::CLEARED;
use super::post::{Kit, Post};
use super::scene::{Scene, scene_source};
use crate::failure;
use crate::gpu::{COLOR, MSAA};

/// Adds the light to the image; where nothing covers, covers it as the light says.
const ADD: wgpu::BlendState = wgpu::BlendState {
    color: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::One, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
    alpha: wgpu::BlendComponent { src_factor: wgpu::BlendFactor::OneMinusDstAlpha, dst_factor: wgpu::BlendFactor::One, operation: wgpu::BlendOperation::Add },
};

type Made = [std::sync::OnceLock<wgpu::RenderPipeline>; 2];

pub(super) struct Scatter {
    /// Marches the fog, and slices it by depth: each without rays, then with them, which are made
    /// the first time a panel's shadow is traced through a fog.
    march: Made,
    refracted: Made,
    volume: Made,
    device: wgpu::Device,
    module: wgpu::ShaderModule,
    layout: wgpu::PipelineLayout,
    /// Added a pixel at a time, then to each sample of a pixel.
    add: [wgpu::RenderPipeline; 2],
}

impl Scatter {
    pub(super) fn new(kit: &Kit) -> Self {
        let source = format!("{}\n{}\n{}", scene_source(), include_str!("../post/post.wgsl"), include_str!("scatter.wgsl"));
        let device = kit.device;
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("scatter"), source: wgpu::ShaderSource::Wgsl(super::visibility::shader(device, source).into()) });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("scatter"),
            bind_group_layouts: &[Some(&kit.layouts.transmission)],
            immediate_size: 0,
        });
        let add = include_str!("add.wgsl");
        let textures = &kit.layouts.post[3];
        Scatter {
            refracted: Default::default(),
            march: Default::default(),
            volume: Default::default(),
            device: device.clone(),
            module,
            layout,
            add: [1, MSAA].map(|samples| kit.pipeline("scatter add", add, "fs_scatter_add", textures, [COLOR], Some(ADD), samples, false)),
        }
    }

    pub(super) fn refracted(&self, scene: &Scene) -> &wgpu::RenderPipeline {
        self.pipeline(&self.refracted, "fs_refracted", scene, wgpu::TextureFormat::Rgba32Float)
    }

    /// The one of `made` that draws `scene`, which runs `entry`, made now if none has yet.
    fn pipeline<'a>(&self, made: &'a Made, entry: &str, scene: &Scene, format: wgpu::TextureFormat) -> &'a wgpu::RenderPipeline {
        made[usize::from(scene.traces)].get_or_init(|| self.device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("scatter"),
            layout: Some(&self.layout),
            vertex: wgpu::VertexState { module: &self.module, entry_point: Some("vs_full"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &self.module,
                entry_point: Some(entry),
                compilation_options: wgpu::PipelineCompilationOptions { constants: &[super::area::rays(scene.traces)], ..Default::default() },
                targets: &[Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        }))
    }

    /// The foreground light up to each depth, shared by every transparent
    /// fragment of this view. Rebuild it for each camera and shutter sample.
    pub(super) fn volume<'a>(&self, scene: &Scene, view: &super::scene::View, targets: &'a crate::targets::Targets, encoder: &mut wgpu::CommandEncoder) -> &'a wgpu::TextureView {
        let atlas = targets.volume.get_or_init(|| {
            let size = targets.size;
            scene.gpu.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("fog depths"),
                size: wgpu::Extent3d { width: size.width.next_multiple_of(8), height: size.height.next_multiple_of(8), depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: COLOR,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
            }).create_view(&Default::default())
        });
        let group = scene.frame_group(&view.frame, targets, Some((&targets.images[0], &targets.normal)), None);
        super::timing::within("fog volume");
        {
            let mut pass = super::pass(encoder, "fog volume", atlas, CLEARED);
            pass.set_pipeline(self.pipeline(&self.volume, "fs_volume", scene, COLOR));
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        super::timing::within("clear things");
        atlas
    }

    /// Marches the fog of `scene` seen as `post.frame` says, and adds its light to `into`, or to the
    /// image `current` when there are no samples to add it to.
    pub(super) fn run(&self, scene: &Scene, post: &Post, encoder: &mut wgpu::CommandEncoder, into: Option<&wgpu::TextureView>, current: usize) -> Result<()> {
        let targets = post.targets;
        let scattered = targets.scattered.as_ref().ok_or_else(|| failure("fog drawn on targets made without scattered light"))?;
        // Bound as the clear things' frame, the image it's added to after, not read.
        let group = scene.frame_group(post.frame, targets, Some((&targets.images[1 - current], &targets.normal)), None);
        {
            let mut pass = super::pass(encoder, "scatter", scattered, CLEARED);
            pass.set_pipeline(self.pipeline(&self.march, "fs_scatter", scene, COLOR));
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        let (pipeline, target) = match into {
            Some(samples) => (&self.add[1], samples),
            None => (&self.add[0], &targets.images[current]),
        };
        post.run(encoder, "scatter add", pipeline, target, &[scattered, &targets.depth_view, &targets.normal], wgpu::LoadOp::Load);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use wgpu::naga;

    use super::scene_source;
    use crate::gpu::common;

    fn valid(source: &str) {
        let module = naga::front::wgsl::parse_str(source).unwrap_or_else(|error| panic!("{}", error.emit_to_string(source)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .unwrap_or_else(|error| panic!("{}", error.emit_to_string(source)));
    }

    #[test]
    fn the_march_reads_the_frame_group_the_clear_things_read() {
        valid(&format!("{}\n{}\n{}", scene_source(), include_str!("../post/post.wgsl"), include_str!("scatter.wgsl")));
    }

    #[test]
    fn the_light_is_added_as_a_pass_over_the_picture() {
        valid(&format!("{}\n{}\n{}", common(1, 0), include_str!("../post/post.wgsl"), include_str!("add.wgsl")));
    }
}
