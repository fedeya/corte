//! The Metal experiment for corte#358. Run with `cargo test --release --lib metal_composite::verify
//! -- --ignored --nocapture`. Run each benchmark test in a fresh process to measure peak memory.

use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::mpsc::sync_channel;
use std::thread;
use std::time::Instant;

use bytemuck::Zeroable;
use napi::bindgen_prelude::Result;
use objc2_metal::{MTLHazardTrackingMode, MTLResource, MTLStorageMode};
use skia_safe::gpu::{self, Budgeted, DirectContext, Mipmapped, SurfaceOrigin, mtl};
use skia_safe::{
    AlphaType, Color, ColorFilter, ColorSpace, ColorType, Data, Image, ImageInfo, Paint, Rect,
    RuntimeEffect, Surface, surfaces,
};
use wgpu::hal::api::Metal;

use super::{Exposure, straight};
use crate::failure;
use crate::gpu::{Gpu, gpu};
use crate::layout::{CLEAR, Instance, Vertex};
use crate::store::Stage;
use crate::targets::Targets;
use crate::world::{Light, World};

const WIDTH: u32 = 1920;
const HEIGHT: u32 = 1080;
const SIZE: (i32, i32) = (WIDTH as i32, HEIGHT as i32);
const BYTES: usize = WIDTH as usize * HEIGHT as usize * 4;
const ORIGIN: SurfaceOrigin = SurfaceOrigin::TopLeft;

#[derive(Clone, Copy)]
enum Transfer {
    Readback,
    SharedTexture,
}

struct Compositor {
    surface: Surface,
    context: DirectContext,
}

impl Compositor {
    fn new(gpu: &Gpu) -> Self {
        // SAFETY: the two Metal pointers are borrowed from this wgpu device and queue, and
        // BackendContext retains both before the guards are dropped.
        let backend = unsafe {
            let device = gpu.device.as_hal::<Metal>().expect("wgpu Metal device");
            let queue = gpu.queue.as_hal::<Metal>().expect("wgpu Metal queue");
            mtl::BackendContext::new(
                objc2::rc::Retained::as_ptr(device.raw_device()).cast(),
                std::ptr::from_ref(queue.as_raw()).cast(),
            )
        };
        let mut options = gpu::ContextOptions::new();
        options.internal_multisample_count = 0;
        let mut context =
            gpu::direct_contexts::make_metal(&backend, &options).expect("Skia Metal context");
        let surface = gpu::surfaces::render_target(
            &mut context,
            Budgeted::Yes,
            &ImageInfo::new_n32_premul(SIZE, Some(ColorSpace::new_srgb())),
            None,
            ORIGIN,
            None,
            false,
            None,
        )
        .expect("Skia Metal surface");
        Self { context, surface }
    }

    fn frame(
        &mut self,
        stage: &Stage,
        number: usize,
        transfer: Transfer,
        effect: Option<&ColorFilter>,
    ) -> Result<Vec<u8>> {
        let mut pixels = vec![0; BYTES];
        let exposures = [exposure(number)];
        match transfer {
            Transfer::Readback => {
                let mut rgba = vec![0; BYTES];
                stage.render(WIDTH, HEIGHT, &exposures, &[], &mut rgba)?;
                // As in Skia's production raster import, premultiply into a CPU image for upload.
                let mut raster = surfaces::raster_n32_premul(SIZE).expect("raster image");
                assert!(raster.canvas().write_pixels(
                    &rgba_info(AlphaType::Unpremul),
                    &rgba,
                    WIDTH as usize * 4,
                    (0, 0)
                ));
                self.composite(&raster.image_snapshot(), effect, &mut pixels)?;
            }
            Transfer::SharedTexture => {
                stage.render_with(WIDTH, HEIGHT, &exposures, &[], |gpu, targets, scope| {
                    let encoder = gpu.passes.straight.encode(gpu, targets, &exposures);
                    straight::submit(gpu, encoder, scope)?;
                    // wgpu and Ganesh commit to the same Metal queue. Metal tracks hazards on the
                    // private texture, so Skia's sampling waits for the render pass that writes it.
                    self.shared(targets, effect, &mut pixels)
                })?
            }
        }
        Ok(pixels)
    }

    fn shared(
        &mut self,
        targets: &Targets,
        effect: Option<&ColorFilter>,
        pixels: &mut [u8],
    ) -> Result<()> {
        // SAFETY: `targets.out` is a single-sampled RGBA8 Metal texture from the context's device.
        // The HAL guard covers the retain. `render_with` keeps the targets out of the pool until
        // the final surface readback has waited for Ganesh to finish sampling the image.
        let backend = unsafe {
            let texture = targets.out.as_hal::<Metal>().expect("Metal texture");
            let raw = texture.raw_handle();
            assert_eq!(raw.storageMode(), MTLStorageMode::Private);
            assert_eq!(raw.hazardTrackingMode(), MTLHazardTrackingMode::Tracked);
            let info = mtl::TextureInfo::new(std::ptr::from_ref(raw).cast());
            gpu::backend_textures::make_mtl(SIZE, Mipmapped::No, &info, "Space output")
        };
        // Rgba8Unorm carries already encoded sRGB and straight alpha from Space's output shader.
        // Ganesh premultiplies on sampling, before blending into the premultiplied surface.
        let image = gpu::images::borrow_texture_from(
            &mut self.context,
            &backend,
            ORIGIN,
            ColorType::RGBA8888,
            AlphaType::Unpremul,
            ColorSpace::new_srgb(),
        )
        .expect("Skia image from the wgpu texture");
        assert!(image.is_texture_backed());
        self.composite(&image, effect, pixels)
    }

    fn composite(
        &mut self,
        image: &Image,
        effect: Option<&ColorFilter>,
        pixels: &mut [u8],
    ) -> Result<()> {
        let canvas = self.surface.canvas();
        canvas.clear(Color::from_rgb(23, 35, 51));
        let mut paint = Paint::default();
        paint.set_color(Color::from_rgb(38, 71, 100));
        canvas.draw_rect(Rect::from_xywh(110.0, 120.0, 1280.0, 740.0), &paint);
        let mut layer = Paint::default();
        layer.set_color_filter(effect.cloned());
        canvas.draw_image(image, (0, 0), Some(&layer));
        paint.set_color(Color::from_argb(170, 255, 216, 70));
        canvas.draw_rect(Rect::from_xywh(100.0, 590.0, 1450.0, 90.0), &paint);
        if !self.surface.read_pixels(
            &rgba_info(AlphaType::Opaque),
            pixels,
            WIDTH as usize * 4,
            (0, 0),
        ) {
            return Err(failure("Skia could not read the completed composite"));
        }
        Ok(())
    }
}

fn rgba_info(alpha: AlphaType) -> ImageInfo {
    ImageInfo::new(SIZE, ColorType::RGBA8888, alpha, ColorSpace::new_srgb())
}

fn scene() -> Stage {
    let stage = Stage::new();
    let vertices = [
        ([-0.65, -0.64, -0.28], [0.9, 0.12, 0.05]),
        ([0.59, -0.43, -0.18], [0.06, 0.7, 0.14]),
        ([0.08, 0.78, -0.09], [0.06, 0.15, 0.9]),
        ([0.13, 0.12, 0.51], [0.85, 0.6, 0.16]),
    ]
    .map(|(position, color)| Vertex {
        position,
        color,
        normal: [0.0, 0.0, 1.0],
        ..Vertex::zeroed()
    });
    stage
        .add_mesh(
            bytemuck::cast_slice(&vertices),
            &[0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
            true,
            -1,
            false,
        )
        .expect("tetrahedron");
    stage
}

fn exposure(number: usize) -> Exposure {
    let identity = [
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
    ];
    let (sin, cos) = (number as f32 * 0.04).sin_cos();
    let instance = |x, z, opacity, flags| Instance {
        texture: -1.,
        normal_map: -1.,
        skin: -1.,
        flags,
        model_x: [cos * 0.6, 0., sin * 0.6, x],
        model_y: [0., 0.8, 0., 0.],
        model_z: [-sin * 0.3, 0., cos * 0.3, z],
        normal_x: [cos, 0., sin],
        normal_y: [0., 1., 0.],
        normal_z: [-sin, 0., cos],
        color: [1.; 3],
        opacity,
        unlit: 1.,
        ..Instance::zeroed()
    };
    Exposure {
        world: World {
            antialias: true,
            view_proj: identity,
            view: identity,
            eye: [0., 0., -2.],
            right: [1., 0., 0.],
            up: [0., 1., 0.],
            forward: [0., 0., 1.],
            projection: [1., 1., 0.],
            light: Light {
                toward: [0., 0., 1.],
                ambient: 0.,
                sun: [0.; 3],
                sky: [0.; 3],
                ground: [0.; 3],
            },
            shadow: None,
            lights: vec![],
            sky: None,
            picture: None,
            fog: None,
            occlusion: None,
            focus: None,
            background: None,
            bloom: None,
            outline: None,
            rays: None,
            tone: 0.,
            exposure: 0.,
        },
        instances: vec![
            instance(-0.25, 0.55, 1., 0.),
            instance(0.34, 0.23, 0.62, CLEAR as f32),
        ],
        palette: vec![],
    }
}

fn grayscale() -> ColorFilter {
    RuntimeEffect::make_for_color_filter(
        r"
        half4 main(half4 color) {
            half y = dot(color.rgb, half3(0.2126, 0.7152, 0.0722));
            return half4(y, y, y, color.a);
        }
    ",
        None,
    )
    .expect("SkSL grayscale")
    .make_color_filter(Data::new_empty(), None)
    .expect("grayscale filter")
}

fn max_delta(first: &[u8], second: &[u8]) -> u8 {
    first
        .iter()
        .zip(second)
        .map(|(a, b)| a.abs_diff(*b))
        .max()
        .unwrap()
}

#[test]
#[ignore = "requires a Metal GPU"]
fn verify() {
    objc2::rc::autoreleasepool(|_| {
        let gpu = gpu().unwrap();
        let stage = scene();
        let mut compositor = Compositor::new(gpu);
        let effect = grayscale();
        let mut source = vec![0; BYTES];
        stage
            .render(WIDTH, HEIGHT, &[exposure(0)], &[], &mut source)
            .unwrap();
        let alphas = source.chunks_exact(4).map(|pixel| pixel[3]);
        assert!(
            alphas.clone().any(|alpha| alpha == 0),
            "transparent background"
        );
        assert!(alphas.clone().any(|alpha| alpha == 255), "opaque mesh");
        // A double-sided tetrahedron often blends both faces. Count partial coverage well away
        // from the alpha endpoints and enough pixels to exclude a thin antialiased outline.
        let translucent = alphas.filter(|alpha| (32..240).contains(alpha)).count();
        assert!(
            translucent > 10_000,
            "only {translucent} translucent pixels"
        );
        let mut unfiltered: Option<Vec<u8>> = None;
        for filter in [None, Some(&effect)] {
            let baseline = compositor
                .frame(&stage, 0, Transfer::Readback, filter)
                .unwrap();
            let next_expected = compositor
                .frame(&stage, 30, Transfer::Readback, filter)
                .unwrap();
            let mut shared = vec![0; BYTES];
            let exposures = [exposure(0)];
            stage
                .render_with(WIDTH, HEIGHT, &exposures, &[], |gpu, targets, scope| {
                    straight::submit(
                        gpu,
                        gpu.passes.straight.encode(gpu, targets, &exposures),
                        scope,
                    )?;
                    // Submit and composite a different frame while the first texture is still leased.
                    let next = compositor.frame(&stage, 30, Transfer::SharedTexture, filter)?;
                    assert!(
                        max_delta(&baseline, &next) > 20,
                        "fixture must change between frames"
                    );
                    assert!(
                        max_delta(&next_expected, &next) <= 2,
                        "second frame differs from readback"
                    );
                    compositor.shared(targets, filter, &mut shared)
                })
                .unwrap();
            let delta = max_delta(&baseline, &shared);
            println!(
                "maximum channel delta with grayscale={}: {delta}",
                filter.is_some()
            );
            assert!(delta <= 2, "GPU import changed a channel by {delta}/255");
            assert_eq!(&shared[..4], &[23, 35, 51, 255], "transparent corner");
            match &unfiltered {
                Some(color) => assert!(
                    max_delta(color, &shared) > 20,
                    "SkSL must change the mesh colors"
                ),
                None => unfiltered = Some(shared),
            }
        }
    });
}

fn benchmark(transfer: Transfer) {
    const FRAMES: usize = 240;
    const WORKERS: usize = 2;
    let gpu = gpu().unwrap();
    let stage = &scene();
    let mut ffmpeg = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pixel_format",
            "rgba",
            "-video_size",
            "1920x1080",
            "-framerate",
            "30",
            "-i",
            "pipe:0",
            "-c:v",
            "h264_videotoolbox",
            "-b:v",
            "8M",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "frag_keyframe+empty_moov",
            "-f",
            "mp4",
            "pipe:1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .expect("ffmpeg with VideoToolbox");
    let mut input = ffmpeg.stdin.take().unwrap();
    let start = Instant::now();
    let mean_frame_ms = thread::scope(|scope| {
        let readers: Vec<_> = (0..WORKERS)
            .map(|worker| {
                let (send, receive) = sync_channel(1);
                scope.spawn(move || {
                    objc2::rc::autoreleasepool(|_| {
                        let mut compositor = Compositor::new(gpu);
                        for frame in (worker..FRAMES).step_by(WORKERS) {
                            let start = Instant::now();
                            let pixels = objc2::rc::autoreleasepool(|_| {
                                compositor.frame(stage, frame, transfer, None)
                            })
                            .unwrap();
                            if send.send((pixels, start.elapsed())).is_err() {
                                break;
                            }
                        }
                    })
                });
                receive
            })
            .collect();
        let mut seconds = 0.;
        for frame in 0..FRAMES {
            let (pixels, elapsed) = readers[frame % WORKERS].recv().unwrap();
            seconds += elapsed.as_secs_f64();
            input.write_all(&pixels).unwrap();
        }
        seconds * 1000. / FRAMES as f64
    });
    drop(input);
    assert!(ffmpeg.wait().unwrap().success());
    println!(
        "{FRAMES} frames with {WORKERS} workers on {}; {:.2} ms/frame, {:.3}s through MP4 encoding",
        gpu.adapter,
        mean_frame_ms,
        start.elapsed().as_secs_f64()
    );
}

#[test]
#[ignore = "requires Metal and FFmpeg with VideoToolbox"]
fn benchmark_readback() {
    benchmark(Transfer::Readback);
}

#[test]
#[ignore = "requires Metal and FFmpeg with VideoToolbox"]
fn benchmark_shared_texture() {
    benchmark(Transfer::SharedTexture);
}
