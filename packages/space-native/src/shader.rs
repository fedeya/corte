//! `Pixels.shader`: a fragment shader a composition writes in WGSL, drawn over a whole canvas.
//!
//! TypeScript writes the module: the composition's code first, so the GPU's errors point at its
//! own lines, then what corte gives it (its params, the canvas, two samplers, its inputs by name)
//! and the entry points. This compiles it once and draws it a frame at a time: the params as one
//! uniform buffer, the inputs as textures of straight RGBA, and the picture back as straight RGBA.

use std::sync::Mutex;

use napi::bindgen_prelude::{AsyncTask, Float32Array, Result, Uint8Array};
use napi::{Env, Task};
use napi_derive::napi;
use wgpu::util::DeviceExt;

use crate::{OUT, failure, gpu, pass};

/// Bindings: the params, the canvas, the smooth and the sharp sampler, then the inputs.
const FIRST_INPUT: u32 = 4;
/// The most inputs a shader reads, within every GPU's limit of sampled textures a stage.
const MOST_INPUTS: u32 = 12;

/// What draws a frame of one size, kept for the next frame of that size.
struct Targets {
    width: u32,
    height: u32,
    out: wgpu::Texture,
    view: wgpu::TextureView,
    readback: wgpu::Buffer,
    row: u32,
}

impl Targets {
    fn new(device: &wgpu::Device, width: u32, height: u32) -> Self {
        let out = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("shader out"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: OUT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let row = (width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("shader readback"),
            size: u64::from(row) * u64::from(height),
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self { width, height, view: out.create_view(&Default::default()), out, readback, row }
    }
}

struct Compiled {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    inputs: u32,
    smooth: wgpu::Sampler,
    sharp: wgpu::Sampler,
    /// One frame of this shader on the GPU at a time: its targets are shared.
    targets: Mutex<Option<Targets>>,
}

fn sampler(device: &wgpu::Device, filter: wgpu::FilterMode) -> wgpu::Sampler {
    device.create_sampler(&wgpu::SamplerDescriptor {
        label: Some("shader"),
        address_mode_u: wgpu::AddressMode::ClampToEdge,
        address_mode_v: wgpu::AddressMode::ClampToEdge,
        mag_filter: filter,
        min_filter: filter,
        ..Default::default()
    })
}

/// An input's straight RGBA as a texture of one level: shaders sample it as it was drawn.
fn input_texture(device: &wgpu::Device, queue: &wgpu::Queue, width: u32, height: u32, rgba: &[u8]) -> wgpu::TextureView {
    device
        .create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("shader input"),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            rgba,
        )
        .create_view(&Default::default())
}

impl Compiled {
    fn new(label: &str, source: &str, inputs: u32) -> Result<Self> {
        let gpu = gpu()?;
        let device = &gpu.device;
        if inputs > MOST_INPUTS {
            return Err(failure(format!("a shader reads at most {MOST_INPUTS} inputs; this one names {inputs}")));
        }
        let fragment = wgpu::ShaderStages::FRAGMENT;
        let uniform = |binding: u32| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: fragment,
            ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
            count: None,
        };
        let filtering = |binding: u32| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: fragment,
            ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
            count: None,
        };
        let mut entries = vec![uniform(0), uniform(1), filtering(2), filtering(3)];
        for index in 0..inputs {
            entries.push(wgpu::BindGroupLayoutEntry {
                binding: FIRST_INPUT + index,
                visibility: fragment,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            });
        }
        // The module and its pipeline, with their errors caught here rather than reported later.
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: &entries });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(source.into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some(label),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(label),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState { module: &module, entry_point: Some("corte_vertex"), compilation_options: Default::default(), buffers: &[] },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("corte_fragment"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: OUT, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(failure(error));
        }
        Ok(Self {
            pipeline,
            layout,
            inputs,
            smooth: sampler(device, wgpu::FilterMode::Linear),
            sharp: sampler(device, wgpu::FilterMode::Nearest),
            targets: Mutex::new(None),
        })
    }

    fn draw(&self, width: u32, height: u32, params: &[f32], inputs: &[ShaderInput], into: &mut [u8]) -> Result<()> {
        let gpu = gpu()?;
        let device = &gpu.device;
        if inputs.len() != self.inputs as usize {
            return Err(failure(format!("the shader reads {} inputs; it was given {}", self.inputs, inputs.len())));
        }
        if width > 8192 || height > 8192 {
            return Err(failure(format!("{width}×{height} is wider than the GPU draws")));
        }
        let mut held = self.targets.lock().map_err(|_| failure("the shader's targets are unusable after a panic"))?;
        if held.as_ref().is_none_or(|targets| targets.width != width || targets.height != height) {
            *held = Some(Targets::new(device, width, height));
        }
        let targets = held.as_ref().ok_or_else(|| failure("no targets"))?;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        // A struct with nothing in it still binds sixteen bytes.
        let mut bytes = bytemuck::cast_slice::<f32, u8>(params).to_vec();
        bytes.resize(bytes.len().max(16).next_multiple_of(16), 0);
        let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("shader params"), contents: &bytes, usage: wgpu::BufferUsages::UNIFORM });
        let canvas = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("shader canvas"),
            contents: bytemuck::cast_slice(&[width as f32, height as f32, 0.0, 0.0]),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let views: Vec<wgpu::TextureView> = inputs.iter().map(|input| input_texture(device, &gpu.queue, input.width, input.height, &input.rgba)).collect();
        let mut entries = vec![
            wgpu::BindGroupEntry { binding: 0, resource: params.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: canvas.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.smooth) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::Sampler(&self.sharp) },
        ];
        for (index, view) in views.iter().enumerate() {
            entries.push(wgpu::BindGroupEntry { binding: FIRST_INPUT + index as u32, resource: wgpu::BindingResource::TextureView(view) });
        }
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("shader"), layout: &self.layout, entries: &entries });
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("shader") });
        {
            let mut pass = pass(&mut encoder, "shader", &targets.view, wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT));
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo { texture: &targets.out, mip_level: 0, origin: wgpu::Origin3d::ZERO, aspect: wgpu::TextureAspect::All },
            wgpu::TexelCopyBufferInfo {
                buffer: &targets.readback,
                layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(targets.row), rows_per_image: Some(height) },
            },
            wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
        );
        gpu.queue.submit([encoder.finish()]);
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(failure(format!("The GPU refused the shader's frame: {error}")));
        }
        let slice = targets.readback.slice(..);
        let (sender, receiver) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |result| {
            let _ = sender.send(result);
        });
        device.poll(wgpu::PollType::wait_indefinitely()).map_err(failure)?;
        receiver.recv().map_err(failure)?.map_err(failure)?;
        {
            let mapped = slice.get_mapped_range().map_err(failure)?;
            let row = (width * 4) as usize;
            for y in 0..height as usize {
                let from = y * targets.row as usize;
                into[y * row..(y + 1) * row].copy_from_slice(&mapped[from..from + row]);
            }
        }
        targets.readback.unmap();
        Ok(())
    }
}

pub struct Draw {
    compiled: std::sync::Arc<Compiled>,
    width: u32,
    height: u32,
    params: Vec<f32>,
    inputs: Vec<ShaderInput>,
    into: Uint8Array,
}

impl Task for Draw {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        // SAFETY: `into` is the canvas the frame is drawn for, which JavaScript leaves alone until
        // this task settles; the task holds a reference to it, so it lives that long.
        let into = unsafe { self.into.as_mut() };
        self.compiled.draw(self.width, self.height, &self.params, &self.inputs, into)
    }

    fn resolve(&mut self, _env: Env, _output: ()) -> Result<()> {
        Ok(())
    }
}

/// An input of a shader's frame: its size and its straight RGBA.
#[napi(object)]
pub struct ShaderInput {
    pub width: u32,
    pub height: u32,
    pub rgba: Uint8Array,
}

/// A fragment shader in WGSL, compiled for the process's GPU.
#[napi]
pub struct Shader {
    compiled: std::sync::Arc<Compiled>,
}

#[napi]
impl Shader {
    /// Compiles `source`, a whole WGSL module with `corte_vertex` and `corte_fragment`, which reads
    /// `inputs` textures. Fails with the compiler's own report when it doesn't compile.
    #[napi(constructor)]
    pub fn new(label: String, source: String, inputs: u32) -> Result<Self> {
        Ok(Self { compiled: std::sync::Arc::new(Compiled::new(&label, &source, inputs)?) })
    }

    /// Draws a frame `width` by `height` with `params`, the bytes of its uniform struct as floats,
    /// and its `inputs` in the order it names them, into straight RGBA in `into`, off the main thread.
    #[napi]
    pub fn render(&self, width: u32, height: u32, params: Float32Array, inputs: Vec<ShaderInput>, into: Uint8Array) -> Result<AsyncTask<Draw>> {
        if width == 0 || height == 0 {
            return Err(failure("an empty picture"));
        }
        if into.len() != (width * height * 4) as usize {
            return Err(failure(format!("a {width}×{height} picture can't be drawn into {} bytes", into.len())));
        }
        for input in &inputs {
            if input.width == 0 || input.height == 0 || input.rgba.len() != (input.width * input.height * 4) as usize {
                return Err(failure(format!("a {}×{} input with {} bytes", input.width, input.height, input.rgba.len())));
            }
        }
        Ok(AsyncTask::new(Draw {
            compiled: std::sync::Arc::clone(&self.compiled),
            width,
            height,
            params: params.to_vec(),
            inputs,
            into,
        }))
    }
}
