//! Extra cameras share the scene, its shadow maps and all scratch targets.
//! Only requested outputs survive the next view, as textures local to this exposure.
use super::post::{Kit, Post};
use super::{CLEARED, Scene, Step, run};
use crate::failure;
use crate::gpu::{COLOR, Gpu};
use crate::layout::{FrameUniform, Instance};
use crate::store::{Material, material};
use crate::targets::Targets;
use crate::world::{CameraPass, World};
use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

pub(super) struct Outputs {
    color: wgpu::RenderPipeline,
    depth: wgpu::RenderPipeline,
    normal: wgpu::RenderPipeline,
    mask: wgpu::RenderPipeline,
    linear: wgpu::Sampler,
    nearest: wgpu::Sampler,
}

impl Outputs {
    pub(super) fn new(kit: &Kit) -> Self {
        let build = |name| kit.pass(name, include_str!("output.wgsl"), name, 3, COLOR);
        let sampler = |filter| kit.device.create_sampler(&wgpu::SamplerDescriptor { mag_filter: filter, min_filter: filter, ..Default::default() });
        Self {
            color: build("read_color"),
            depth: build("read_depth"),
            normal: build("read_normal"),
            mask: build("read_mask"),
            linear: sampler(wgpu::FilterMode::Linear),
            nearest: sampler(wgpu::FilterMode::Nearest),
        }
    }

    pub(super) fn allocate(&self, gpu: &Gpu, world: &World, targets: &Targets) -> Result<Vec<Material>> {
        let mut outputs = Vec::new();
        let mut planned: Vec<_> = world.passes.iter().flat_map(|camera| camera.outputs.iter().map(move |output| (camera, output))).collect();
        planned.sort_unstable_by_key(|(_, output)| output.slot);
        for (camera, output) in planned {
            if output.slot as usize != outputs.len() {
                return Err(failure("camera output order doesn't match the shader bindings"));
            }
            let texture = gpu.device.create_texture(&wgpu::TextureDescriptor {
                label: Some(&camera.name),
                size: wgpu::Extent3d { width: targets.size.width, height: targets.size.height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: COLOR,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let sampler = if output.channel == "color" { &self.linear } else { &self.nearest };
            outputs.push(material(&gpu.device, &gpu.layouts.material, &texture.create_view(&Default::default()), sampler));
        }
        Ok(outputs)
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn draw(
        &self,
        scene: &Scene,
        targets: &Targets,
        encoder: &mut wgpu::CommandEncoder,
        camera: &CameraPass,
        instances: &[Instance],
        base: &FrameUniform,
        outputs: &[Material],
    ) -> Result<()> {
        let frame = FrameUniform {
            view_proj: camera.view_proj,
            view: camera.view,
            eye: camera.eye,
            right: camera.right,
            up: camera.up,
            forward: camera.forward,
            projection: camera.projection,
            clip: camera.clip,
            outline_width: 0.0,
            ..*base
        };
        let view = scene.camera(&frame, targets, camera, instances)?;
        let wants = |channel| camera.outputs.iter().any(|out| out.channel == channel);
        let color = wants("color");
        let ambient = color && scene.world.occlusion.is_some();
        let mut steps = vec![Step::Solid];
        if targets.size.samples > 1 && (ambient || wants("depth") || wants("normal") || wants("mask")) {
            steps.push(Step::Pick { depth: ambient || wants("depth") });
        }
        if ambient {
            steps.push(Step::Occlusion);
        }
        if color {
            let clear = !scene.clears.batches.is_empty();
            let samples = targets.clear.as_ref().filter(|_| clear);
            steps.push(samples.map_or(Step::Composite, Step::CompositeSamples));
            if clear {
                steps.push(Step::Clear(samples));
            }
        }
        run(scene, &view, targets, encoder, &steps)?;
        let textures = [&targets.images[0], &targets.normal, &targets.depth_view];
        for output in &camera.outputs {
            let mask;
            let (pipeline, buffer) = match output.channel.as_str() {
                "color" => (&self.color, &view.frame),
                "depth" => (&self.depth, &view.frame),
                "normal" => (&self.normal, &view.frame),
                "mask" => {
                    let selected = FrameUniform { mask_layer: output.layer as f32, ..frame };
                    mask = scene.gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("selection"),
                        contents: bytemuck::bytes_of(&selected),
                        usage: wgpu::BufferUsages::UNIFORM,
                    });
                    (&self.mask, &mask)
                }
                _ => return Err(failure("unknown camera output")),
            };
            let post = Post { gpu: scene.gpu, targets, frame: buffer, sky: &scene.sky.group };
            post.run(encoder, &camera.name, pipeline, &outputs[output.slot as usize].view, &textures, CLEARED);
        }
        Ok(())
    }
}
