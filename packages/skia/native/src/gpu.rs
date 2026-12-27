//! The GPU frames are drawn on where the machine has one: Skia's Ganesh on Metal on macOS, on
//! Vulkan on Linux and Windows. The process opens one device and one queue, and makes Skia contexts
//! on them, each used by one thread at a time, as Skia asks.

use std::cell::RefCell;
use std::mem::ManuallyDrop;
use std::rc::Rc;
use std::sync::{Arc, MutexGuard};

use anyhow::{Context as _, Result, ensure};
#[cfg(target_os = "macos")]
use objc2::{rc::Retained, runtime::ProtocolObject};
#[cfg(target_os = "macos")]
use objc2_metal::{MTLCommandQueue, MTLTexture};
use skia_safe::gpu::{self, DirectContext};
use skia_safe::{AlphaType, Color, ColorType, ImageInfo, Surface};

/// A GPU, opened once a process, that each thread drawing makes its Skia context on.
pub struct Gpu {
    backend: Backend,
    name: String,
    software: bool,
}

impl Gpu {
    /// The machine's GPU, a hardware one before one emulated on the CPU (Mesa's lavapipe,
    /// SwiftShader), once Skia has drawn on it and read its pixels back.
    pub fn open() -> Result<(Arc<Self>, i32)> {
        Backend::open()
    }

    #[cfg(target_os = "macos")]
    pub fn from_metal_queue(
        queue: &Retained<ProtocolObject<dyn MTLCommandQueue>>,
    ) -> Result<Arc<Self>> {
        Backend::shared(queue.clone())
    }

    #[cfg(target_os = "macos")]
    pub fn shares_metal_queue(&self, queue: &ProtocolObject<dyn MTLCommandQueue>) -> bool {
        self.backend.shares_queue(queue)
    }

    fn checked(backend: Backend, name: String, software: bool) -> Result<(Arc<Self>, i32)> {
        let gpu = Arc::new(Self {
            backend,
            name,
            software,
        });
        let max_size = gpu
            .check()
            .with_context(|| format!("Skia could not draw on {} with {}", gpu.name, API))?;
        Ok((gpu, max_size))
    }

    /// The device's name, as its driver gives it: `Apple M3 Max`.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// The API Skia draws on the device with: `Metal` or `Vulkan`.
    pub fn api(&self) -> &'static str {
        API
    }

    pub fn driver_key(&self) -> String {
        self.backend.driver_key()
    }

    /// Whether the device is the CPU behind a GPU's API, which draws slower than Skia on the CPU.
    pub fn is_software(&self) -> bool {
        self.software
    }

    /// Held while a context reaches the queue: Vulkan's takes one thread at a time, Metal's any.
    pub(crate) fn queue(&self) -> Option<MutexGuard<'_, ()>> {
        self.backend.queue()
    }

    /// A new Skia context on this GPU.
    pub fn context(self: &Arc<Self>) -> Result<Context> {
        let direct = {
            let _queue = self.queue();
            pooled(|| self.backend.context()).context("Skia could not make a context on the GPU")?
        };
        Ok(Context(Rc::new(Held {
            direct: ManuallyDrop::new(RefCell::new(direct)),
            gpu: Arc::clone(self),
        })))
    }

    // Draws two pixels and reads them back.
    fn check(self: &Arc<Self>) -> Result<i32> {
        let context = self.context()?;
        let max_size = context.0.direct.borrow().max_render_target_size();
        let mut surface = context.surface(2, 1)?;
        let _queue = self.queue();
        let mut pixels = [0u8; 8];
        let read = pooled(|| {
            let canvas = surface.canvas();
            canvas.clear(Color::from_rgb(255, 0, 0));
            canvas.draw_rect(
                skia_safe::Rect::from_xywh(1.0, 0.0, 1.0, 1.0),
                &skia_safe::Paint::new(skia_safe::Color4f::new(0.0, 0.0, 1.0, 1.0), None),
            );
            let info = ImageInfo::new((2, 1), ColorType::RGBA8888, AlphaType::Premul, None);
            let read = surface.read_pixels(&info, &mut pixels, 8, (0, 0));
            drop(surface);
            read
        });
        ensure!(read, "its pixels could not be read back");
        ensure!(
            pixels == [255, 0, 0, 255, 0, 0, 255, 255],
            "it drew {pixels:?}, not red then blue"
        );
        Ok(max_size)
    }
}

/// Runs `work`, which may reach the GPU, letting go when it ends of what Metal kept for later:
/// the threads frames draw on have no pool of their own to empty, so it would pile up.
pub(crate) fn pooled<R>(work: impl FnOnce() -> R) -> R {
    #[cfg(target_os = "macos")]
    return objc2::rc::autoreleasepool(|_| work());
    #[cfg(not(target_os = "macos"))]
    return work();
}

/// How every context draws. Skia would smooth a clip's edge, and a path's that isn't convex, in an
/// atlas sampled four times a pixel, which leaves it in quarters of coverage; without the atlas,
/// Skia draws those edges as it does on the CPU, at a millisecond's cost on a 1080p frame.
fn options() -> gpu::ContextOptions {
    let mut options = gpu::ContextOptions::new();
    options.internal_multisample_count = 0;
    options
}

/// A Skia context on the GPU, which its surfaces draw with. It and its clones are used by one thread
/// at a time: they may move to another thread only all together.
#[derive(Clone)]
pub struct Context(Rc<Held>);

struct Held {
    direct: ManuallyDrop<RefCell<DirectContext>>,
    gpu: Arc<Gpu>,
}

impl Drop for Held {
    // A context waits for its queue as it goes.
    fn drop(&mut self) {
        let _queue = self.gpu.queue();
        // SAFETY: dropped once, here, and never used after.
        pooled(|| unsafe { ManuallyDrop::drop(&mut self.direct) });
    }
}

impl Context {
    pub(crate) fn gpu(&self) -> &Gpu {
        &self.0.gpu
    }

    pub fn uses(&self, gpu: &Gpu) -> bool {
        std::ptr::eq(self.gpu(), gpu)
    }

    #[cfg(target_os = "macos")]
    pub fn borrow_metal_image(
        &self,
        image: &ProtocolObject<dyn MTLTexture>,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
        linear: bool,
    ) -> Result<skia_safe::Image> {
        use objc2_metal::{MTLCommandQueue, MTLResource};
        use skia_safe::gpu::{Mipmapped, SurfaceOrigin, mtl};

        ensure!(
            self.gpu().shares_metal_queue(queue),
            "the Space and Skia Metal queues differ"
        );
        ensure!(
            std::ptr::eq(&*image.device(), &*queue.device()),
            "the texture and queue use different Metal devices"
        );
        let size = (image.width() as i32, image.height() as i32);
        // SAFETY: the image keeps an immutable, private Metal texture on this context's device
        // and queue. Skia retains the texture when it wraps it.
        pooled(|| {
            let texture = unsafe {
                let info = mtl::TextureInfo::new(std::ptr::from_ref(image).cast());
                gpu::backend_textures::make_mtl(size, Mipmapped::No, &info, "Space")
            };
            gpu::images::borrow_texture_from(
                &mut self.0.direct.borrow_mut(),
                &texture,
                SurfaceOrigin::TopLeft,
                if linear { ColorType::RGBAF16 } else { ColorType::RGBA8888 },
                AlphaType::Premul,
                linear.then(skia_safe::ColorSpace::new_srgb_linear),
            )
            .context("Skia could not sample the Space texture")
        })
    }

    #[cfg(target_os = "macos")]
    pub fn wrap_metal_surface(
        &self,
        image: &ProtocolObject<dyn MTLTexture>,
        queue: &ProtocolObject<dyn MTLCommandQueue>,
    ) -> Result<Surface> {
        use objc2_metal::{MTLCommandQueue, MTLResource};
        use skia_safe::gpu::{Mipmapped, SurfaceOrigin, mtl};

        ensure!(
            self.gpu().shares_metal_queue(queue),
            "the Space and Skia Metal queues differ"
        );
        ensure!(
            std::ptr::eq(&*image.device(), &*queue.device()),
            "the texture and queue use different Metal devices"
        );
        let size = (image.width() as i32, image.height() as i32);
        let mut direct = self.0.direct.borrow_mut();
        // SAFETY: the texture is a private, hazard-tracked RGBA8Unorm Metal texture on this
        // context's device and queue with render target and shader read usage.
        pooled(|| {
            let texture = unsafe {
                let info = mtl::TextureInfo::new(std::ptr::from_ref(image).cast());
                gpu::backend_textures::make_mtl(size, Mipmapped::No, &info, "Space input")
            };
            gpu::surfaces::wrap_backend_texture(
                &mut direct,
                &texture,
                SurfaceOrigin::TopLeft,
                None,
                ColorType::RGBA8888,
                None,
                None,
            )
            .context("Skia could not wrap the Space input texture")
        })
    }

    #[cfg(target_os = "macos")]
    pub fn flush_and_submit_surface(&self, surface: &mut Surface) -> Result<()> {
        let mut direct = self.0.direct.borrow_mut();
        pooled(|| direct.flush_and_submit_surface(surface, gpu::SyncCpu::No))
            .context("Skia could not send the Space input to the GPU")?;
        Ok(())
    }

    /// Read only the planes the encoder needs. SyncCpu completes the work on this
    /// context before we return its worker (and release any borrowed Metal textures).
    pub(crate) fn read_yuv420(&self, surface: &mut Surface, planes: &mut [u8]) -> Result<()> {
        use skia_safe::surface::{RescaleGamma, RescaleMode};
        use skia_safe::{IRect, YUVColorSpace};

        let (w, h) = (surface.width(), surface.height());
        let result = Rc::new(RefCell::new(None));
        let ready = Rc::clone(&result);
        surface.async_rescale_and_read_pixels_yuv420(
            YUVColorSpace::Rec709_Limited,
            None,
            IRect::from_wh(w, h),
            (w, h),
            RescaleGamma::Src,
            RescaleMode::Nearest,
            move |read| *ready.borrow_mut() = read,
        );
        let mut direct = self.0.direct.borrow_mut();
        direct.flush_and_submit_surface(surface, gpu::SyncCpu::Yes)
            .context("Skia could not submit the YUV read")?;
        direct.check_async_work_completion();
        let read = result.borrow_mut().take().context("Skia could not convert the GPU frame to BT.709 YUV")?;
        ensure!(read.count() == 3, "Skia returned {} YUV planes", read.count());
        let (w, h) = (w as usize, h as usize);
        let mut rest = planes;
        for (plane, (width, height)) in [(w, h), (w / 2, h / 2), (w / 2, h / 2)].into_iter().enumerate() {
            let stride = read.row_bytes(plane);
            let data = read.data(plane).cast::<u8>();
            ensure!(!data.is_null() && stride >= width, "invalid GPU plane {plane}");
            let (packed, tail) = rest.split_at_mut(width * height);
            // SAFETY: the read owns these rows until it drops, with its context
            // still live. Only the visible bytes of each row are initialized.
            if stride == width {
                packed.copy_from_slice(unsafe { std::slice::from_raw_parts(data, packed.len()) });
            } else {
                for (y, row) in packed.chunks_exact_mut(width).enumerate() {
                    row.copy_from_slice(unsafe { std::slice::from_raw_parts(data.add(y * stride), width) });
                }
            }
            rest = tail;
        }
        Ok(())
    }

    /// A surface of this size to draw frames on, with no multisampling: Skia's GPU paths smooth
    /// their own edges, as its CPU ones do.
    pub(crate) fn surface(&self, width: i32, height: i32) -> Result<Surface> {
        let _queue = self.0.gpu.queue();
        let mut direct = self.0.direct.borrow_mut();
        pooled(|| {
            gpu::surfaces::render_target(
                &mut direct,
                gpu::Budgeted::Yes,
                &ImageInfo::new_n32_premul((width, height), None),
                None,
                gpu::SurfaceOrigin::TopLeft,
                None,
                false,
                None,
            )
        })
        .with_context(|| {
            format!(
                "Skia could not make a {width}×{height} surface on the GPU. Try drawing on the CPU"
            )
        })
    }
}

#[cfg(target_os = "macos")]
use metal::Backend;
#[cfg(not(target_os = "macos"))]
use vulkan::Backend;

#[cfg(target_os = "macos")]
const API: &str = "Metal";
#[cfg(not(target_os = "macos"))]
const API: &str = "Vulkan";

#[cfg(target_os = "macos")]
mod metal {
    use std::sync::{Arc, MutexGuard};

    use anyhow::{Context as _, Result};
    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2_metal::{MTLCommandQueue, MTLCreateSystemDefaultDevice, MTLDevice};
    use skia_safe::gpu::{self, DirectContext, mtl};

    pub(super) struct Backend {
        device: Retained<ProtocolObject<dyn MTLDevice>>,
        queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
    }

    impl Backend {
        pub(super) fn open() -> Result<(Arc<super::Gpu>, i32)> {
            let device = MTLCreateSystemDefaultDevice().context("this Mac has no Metal device")?;
            let queue = device
                .newCommandQueue()
                .context("Metal could not make a command queue")?;
            let name = device.name().to_string();
            super::Gpu::checked(Self { device, queue }, name, false)
        }

        pub(super) fn shared(
            queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
        ) -> Result<Arc<super::Gpu>> {
            super::pooled(|| {
                let device = queue.device();
                let name = device.name().to_string();
                super::Gpu::checked(Self { device, queue }, name, false).map(|(gpu, _)| gpu)
            })
        }

        pub(super) fn shares_queue(&self, queue: &ProtocolObject<dyn MTLCommandQueue>) -> bool {
            std::ptr::eq(&*self.queue, queue)
        }

        // Metal's queue takes command buffers from any thread.
        pub(super) fn queue(&self) -> Option<MutexGuard<'_, ()>> {
            None
        }

        pub(super) fn driver_key(&self) -> String {
            self.device.registryID().to_string()
        }

        pub(super) fn context(&self) -> Option<DirectContext> {
            // SAFETY: the device and the queue live as long as the process's GPU, and Skia takes
            // its own reference on each for its context.
            let backend = unsafe {
                mtl::BackendContext::new(
                    Retained::as_ptr(&self.device).cast(),
                    Retained::as_ptr(&self.queue).cast(),
                )
            };
            gpu::direct_contexts::make_metal(&backend, &super::options())
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod vulkan {
    use std::ffi::CStr;
    use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

    use anyhow::{Context as _, Result, anyhow};
    use ash::vk::{self, Handle};
    use skia_safe::gpu::{self, DirectContext, vk as skia_vk};

    // The Vulkan the instance is made for, which Skia is told: otherwise it takes the loader's
    // newest, and looks for functions the instance doesn't have.
    const API_VERSION: u32 = vk::API_VERSION_1_1;

    struct Instance {
        entry: ash::Entry,
        instance: ash::Instance,
    }

    impl Drop for Instance {
        fn drop(&mut self) {
            // SAFETY: each device holds the instance until its own destruction.
            unsafe { self.instance.destroy_instance(None) };
        }
    }

    struct Adapter {
        physical: vk::PhysicalDevice,
        family: u32,
        properties: vk::PhysicalDeviceProperties,
    }

    impl Adapter {
        fn rank(&self) -> u8 {
            match self.properties.device_type {
                vk::PhysicalDeviceType::DISCRETE_GPU => 0,
                vk::PhysicalDeviceType::INTEGRATED_GPU => 1,
                vk::PhysicalDeviceType::VIRTUAL_GPU => 2,
                vk::PhysicalDeviceType::CPU => 4,
                _ => 3,
            }
        }
    }

    pub(super) struct Backend {
        instance: Arc<Instance>,
        physical: vk::PhysicalDevice,
        device: ash::Device,
        queue: vk::Queue,
        family: u32,
        driver_key: String,
        // A Vulkan queue is reached by one thread at a time; the contexts of every thread share it.
        lock: Mutex<()>,
    }

    impl Drop for Backend {
        fn drop(&mut self) {
            // SAFETY: no Skia context survives its device. If startup failed after submitting
            // work, wait before freeing the device.
            unsafe {
                let _ = self.device.device_wait_idle();
                self.device.destroy_device(None);
            }
        }
    }

    impl Backend {
        pub(super) fn open() -> Result<(Arc<super::Gpu>, i32)> {
            // SAFETY: the loader is opened once, and lives as long as the process's GPU.
            let entry = unsafe { ash::Entry::load() }.context("no Vulkan loader")?;
            let application = vk::ApplicationInfo::default().api_version(API_VERSION);
            // SAFETY: a plain instance, with no layer or extension.
            let instance = unsafe {
                entry.create_instance(
                    &vk::InstanceCreateInfo::default().application_info(&application),
                    None,
                )
            }
            .context("Vulkan could not make an instance")?;
            let instance = Arc::new(Instance { entry, instance });
            let mut error = anyhow!("Vulkan has no device that draws");
            for adapter in Self::adapters(&instance.instance)? {
                match Self::device(&instance, adapter) {
                    Ok(gpu) => return Ok(gpu),
                    Err(cause) => error = cause,
                };
            }
            Err(error)
        }

        // The device Skia draws on: a discrete GPU first, then an integrated one, then any other,
        // and the CPU behind Vulkan's API last; each with a queue that draws.
        fn adapters(instance: &ash::Instance) -> Result<Vec<Adapter>> {
            // SAFETY: the instance is alive.
            let physicals = unsafe { instance.enumerate_physical_devices() }
                .context("Vulkan could not list its devices")?;
            let mut found: Vec<_> = physicals
                .into_iter()
                .filter_map(|physical| {
                    // SAFETY: each device was listed by this instance.
                    let properties = unsafe { instance.get_physical_device_properties(physical) };
                    if properties.api_version < API_VERSION {
                        return None;
                    }
                    // SAFETY: as above.
                    let families =
                        unsafe { instance.get_physical_device_queue_family_properties(physical) };
                    let family = families
                        .iter()
                        .position(|family| family.queue_flags.contains(vk::QueueFlags::GRAPHICS))?;
                    Some(Adapter {
                        physical,
                        family: family as u32,
                        properties,
                    })
                })
                .collect();
            found.sort_by_key(|adapter| {
                (
                    adapter.rank(),
                    adapter.properties.vendor_id,
                    adapter.properties.device_id,
                    adapter.properties.driver_version,
                )
            });
            Ok(found)
        }

        fn device(instance: &Arc<Instance>, adapter: Adapter) -> Result<(Arc<super::Gpu>, i32)> {
            let Adapter {
                physical,
                family,
                properties,
            } = adapter;
            let name = properties
                .device_name_as_c_str()
                .map(CStr::to_string_lossy)
                .unwrap_or_default()
                .into_owned();
            let priorities = [1.0];
            let queues = [vk::DeviceQueueCreateInfo::default()
                .queue_family_index(family)
                .queue_priorities(&priorities)];
            // SAFETY: the family was listed for this device.
            let device = unsafe {
                instance.instance.create_device(
                    physical,
                    &vk::DeviceCreateInfo::default().queue_create_infos(&queues),
                    None,
                )
            }
            .with_context(|| format!("Vulkan could not open {name}"))?;
            // SAFETY: the device was created with a queue of this family.
            let queue = unsafe { device.get_device_queue(family, 0) };
            let backend = Self {
                instance: Arc::clone(instance),
                physical,
                device,
                queue,
                family,
                driver_key: format!(
                    "{}:{}:{}:{:02x?}",
                    properties.vendor_id,
                    properties.device_id,
                    properties.driver_version,
                    properties.pipeline_cache_uuid,
                ),
                lock: Mutex::new(()),
            };
            super::Gpu::checked(
                backend,
                name,
                properties.device_type == vk::PhysicalDeviceType::CPU,
            )
        }

        pub(super) fn queue(&self) -> Option<MutexGuard<'_, ()>> {
            Some(self.lock.lock().unwrap_or_else(PoisonError::into_inner))
        }

        pub(super) fn driver_key(&self) -> String {
            self.driver_key.clone()
        }

        pub(super) fn context(&self) -> Option<DirectContext> {
            let get_proc = |of: skia_vk::GetProcOf| -> skia_vk::GetProcResult {
                // SAFETY: Skia asks for functions of the instance and the device given below.
                let function = unsafe {
                    match of {
                        skia_vk::GetProcOf::Instance(instance, name) => {
                            (self.instance.entry.static_fn().get_instance_proc_addr)(
                                vk::Instance::from_raw(instance as u64),
                                name,
                            )
                        }
                        skia_vk::GetProcOf::Device(device, name) => {
                            (self.instance.instance.fp_v1_0().get_device_proc_addr)(
                                vk::Device::from_raw(device as u64),
                                name,
                            )
                        }
                    }
                };
                function.map_or(std::ptr::null(), |function| function as _)
            };
            // SAFETY: the instance, the device and its queue live as long as the process's GPU.
            let backend = unsafe {
                skia_vk::BackendContext::new_builder(
                    self.instance.instance.handle().as_raw() as _,
                    self.physical.as_raw() as _,
                    self.device.handle().as_raw() as _,
                    (self.queue.as_raw() as _, self.family as usize),
                    &get_proc,
                    Some(skia_vk::Version::from(API_VERSION)),
                )
                .build()
            };
            gpu::direct_contexts::make_vulkan(&backend, &super::options())
        }
    }
}
