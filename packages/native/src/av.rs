//! Write silent H.264 pieces and weigh the frames of finished movies. A standalone
//! FFmpeg executable, a different ABI or a build without headers uses the command.
use libloading::os::unix::{Library, RTLD_LOCAL, RTLD_NOW};
use std::ffi::{CStr, CString};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::ptr::{null, null_mut};
use std::sync::OnceLock;

use super::record::H264;
use super::{Size, yuv420_bytes};

// The platform headers supply both the struct layout and the function signatures.
#[allow(
    non_camel_case_types,
    non_snake_case,
    non_upper_case_globals,
    dead_code
)]
mod ffi {
    include!(concat!(env!("OUT_DIR"), "/av.rs"));
}
use ffi::*;

// Follow the executable selected by PATH, including Homebrew's symlinks. Never
// search the current directory for shared libraries or mix FFmpeg installations.
fn library() -> Option<PathBuf> {
    let bin = std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join("ffmpeg"))
        .find(|file| {
            file.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })?
        .canonicalize()
        .ok()?;
    let prefix = bin.parent()?.parent()?;
    if !bin.ends_with("bin/ffmpeg") {
        return None;
    }
    let major = LIBAVFORMAT_VERSION_MAJOR;
    #[cfg(target_os = "macos")]
    let name = format!("libavformat.{major}.dylib");
    #[cfg(target_os = "linux")]
    let name = format!("libavformat.so.{major}");
    let dirs = [
        "lib",
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        "lib/x86_64-linux-gnu",
        #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
        "lib/aarch64-linux-gnu",
        "lib64",
    ];
    dirs.into_iter()
        .map(|dir| prefix.join(dir).join(&name))
        .find(|file| file.is_file())
}

fn available() -> Option<&'static Av> {
    static LOADED: OnceLock<Option<(PathBuf, Av)>> = OnceLock::new();
    let path = library()?;
    let (loaded, av) = LOADED
        .get_or_init(|| {
            // SAFETY: use the installation selected by PATH, resolve every symbol,
            // and check all three ABIs before accessing any structs. OnceLock keeps
            // the library loaded as long as any encoder could be using it.
            unsafe {
                let library = Library::open(Some(&path), RTLD_NOW | RTLD_LOCAL).ok()?;
                let av = Av::from_library(library).ok()?;
                if av.avformat_version() >> 16 != LIBAVFORMAT_VERSION_MAJOR
                    || av.avcodec_version() >> 16 != LIBAVCODEC_VERSION_MAJOR
                    || av.avutil_version() >> 16 != LIBAVUTIL_VERSION_MAJOR
                    || av
                        .avcodec_find_encoder_by_name(c"libx264".as_ptr())
                        .is_null()
                {
                    return None;
                }
                Some((path.clone(), av))
            }
        })
        .as_ref()?;
    (loaded == &path).then_some(av)
}

pub(super) struct Encoder {
    av: &'static Av,
    file: *mut AVFormatContext,
    codec: *mut AVCodecContext,
    stream: *mut AVStream,
    frame: *mut AVFrame,
    packet: *mut AVPacket,
    next: i64,
    size: Size,
}

impl Av {
    fn check(&self, code: i32) -> Result<(), String> {
        if code >= 0 {
            return Ok(());
        }
        let mut buf = [0; 128];
        // SAFETY: leave one trailing nul beyond the writable message buffer.
        unsafe {
            self.av_strerror(code, buf.as_mut_ptr(), buf.len() - 1);
            Err(format!(
                "FFmpeg libx264: {} ({code})",
                CStr::from_ptr(buf.as_ptr()).to_string_lossy()
            ))
        }
    }
}

impl Encoder {
    pub(super) fn try_open(size: Size, spec: &H264) -> Option<Result<Self, String>> {
        available().map(|av| Self::open(av, size, spec))
    }

    fn open(av: &'static Av, (w, h): Size, spec: &H264) -> Result<Self, String> {
        if w <= 0
            || h <= 0
            || w % 2 != 0
            || h % 2 != 0
            || spec.num <= 0
            || spec.den <= 0
            || spec.threads <= 0
            || !std::path::Path::new(&spec.file).is_absolute()
        {
            return Err("Invalid MP4 piece dimensions, rate, threads or output path".into());
        }
        let string = |s: &str| CString::new(s).map_err(|e| e.to_string());
        let path = string(&spec.file)?;
        let preset = string(&spec.preset)?;
        let crf = string(&spec.crf)?;
        let mut writer = Self {
            av,
            file: null_mut(),
            codec: null_mut(),
            stream: null_mut(),
            frame: null_mut(),
            packet: null_mut(),
            next: 0,
            size: (w, h),
        };
        // SAFETY: each successful allocation belongs to writer immediately, even
        // on an early return. The file owns the stream. All strings outlive the
        // calls that copy them. available() checked the encoder and struct ABIs.
        unsafe {
            av.check(av.avformat_alloc_output_context2(
                &mut writer.file,
                null(),
                c"mp4".as_ptr(),
                path.as_ptr(),
            ))?;
            let encoder = av.avcodec_find_encoder_by_name(c"libx264".as_ptr());
            writer.codec = av.avcodec_alloc_context3(encoder);
            writer.stream = av.avformat_new_stream(writer.file, null());
            writer.packet = av.av_packet_alloc();
            writer.frame = av.av_frame_alloc();
            let (codec, stream, frame) = (writer.codec, writer.stream, writer.frame);
            if codec.is_null() || stream.is_null() || writer.packet.is_null() || frame.is_null() {
                return Err("FFmpeg could not allocate the MP4 writer".into());
            }
            (*codec).log_level_offset = AV_LOG_INFO as i32;
            (*codec).width = w;
            (*codec).height = h;
            (*codec).pix_fmt = AVPixelFormat_AV_PIX_FMT_YUV420P;
            (*codec).color_primaries = AVColorPrimaries_AVCOL_PRI_BT709;
            (*codec).color_trc = AVColorTransferCharacteristic_AVCOL_TRC_IEC61966_2_1;
            (*codec).colorspace = AVColorSpace_AVCOL_SPC_BT709;
            (*codec).color_range = AVColorRange_AVCOL_RANGE_MPEG;
            (*codec).framerate = AVRational {
                num: spec.num,
                den: spec.den,
            };
            (*codec).time_base = AVRational {
                num: spec.den,
                den: spec.num,
            };
            (*codec).thread_count = spec.threads;
            (*codec).flags |= AV_CODEC_FLAG_GLOBAL_HEADER as i32;
            (*stream).avg_frame_rate = (*codec).framerate;
            (*stream).time_base = (*codec).time_base;
            (*frame).width = w;
            (*frame).height = h;
            (*frame).format = (*codec).pix_fmt as i32;
            (*frame).color_primaries = (*codec).color_primaries;
            (*frame).color_trc = (*codec).color_trc;
            (*frame).colorspace = (*codec).colorspace;
            (*frame).color_range = (*codec).color_range;
            av.check(av.av_opt_set((*codec).priv_data, c"preset".as_ptr(), preset.as_ptr(), 0))?;
            av.check(av.av_opt_set((*codec).priv_data, c"crf".as_ptr(), crf.as_ptr(), 0))?;
            av.check(av.avcodec_open2(codec, encoder, null_mut()))?;
            av.check(av.avcodec_parameters_from_context((*stream).codecpar, codec))?;
            let [_, major, minor, micro] = av.avcodec_version().to_be_bytes();
            let label = string(&format!("Lavc{major}.{minor}.{micro} libx264"))?;
            av.check(av.av_dict_set(
                &mut (*stream).metadata,
                c"encoder".as_ptr(),
                label.as_ptr(),
                0,
            ))?;
            av.check(av.av_frame_get_buffer(frame, 0))?;
            av.check(av.avio_open(
                &mut (*writer.file).pb,
                path.as_ptr(),
                AVIO_FLAG_WRITE as i32,
            ))?;
            av.check(av.avformat_write_header(writer.file, null_mut()))?;
        }
        Ok(writer)
    }

    pub(super) fn write(&mut self, mut input: &[u8]) -> Result<(), String> {
        let (w, h) = self.size;
        if input.len() != yuv420_bytes(w as u32, h as u32) {
            return Err("Wrong YUV frame size".into());
        }
        let av = self.av;
        let frame = self.frame;
        // SAFETY: frame has aligned YUV420P buffers for this even size. Take a
        // whole packed plane at a time and respect FFmpeg's destination stride.
        unsafe {
            av.check(av.av_frame_make_writable(frame))?;
            for (i, shift) in [0, 1, 1].into_iter().enumerate() {
                let (width, height) = (w >> shift, h >> shift);
                let (plane, rest) = input.split_at(width as usize * height as usize);
                av.av_image_copy_plane(
                    (*frame).data[i],
                    (*frame).linesize[i],
                    plane.as_ptr(),
                    width,
                    width,
                    height,
                );
                input = rest;
            }
            (*frame).pts = self.next;
            self.next += 1;
        }
        self.send(false)
    }

    fn send(&mut self, flush: bool) -> Result<(), String> {
        let av = self.av;
        // SAFETY: the codec, stream and reusable packet stay live until Drop.
        // Sending null drains delayed pictures. The muxer consumes each packet.
        unsafe {
            av.check(av.avcodec_send_frame(self.codec, if flush { null() } else { self.frame }))?;
            loop {
                let code = av.avcodec_receive_packet(self.codec, self.packet);
                if (code == AGAIN && !flush) || (code == END_OF_FILE && flush) {
                    return Ok(());
                }
                av.check(code)?;
                (*self.packet).duration = 1;
                av.av_packet_rescale_ts(
                    self.packet,
                    (*self.codec).time_base,
                    (*self.stream).time_base,
                );
                (*self.packet).stream_index = (*self.stream).index;
                av.check(av.av_interleaved_write_frame(self.file, self.packet))?;
            }
        }
    }

    pub(super) fn finish(mut self) -> Result<(), String> {
        self.send(true)?;
        // SAFETY: open wrote the header. Closing clears pb before Drop runs.
        unsafe {
            self.av.check(self.av.av_write_trailer(self.file))?;
            self.av.check(self.av.avio_closep(&mut (*self.file).pb))
        }
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        // SAFETY: the free functions accept null for a partially opened writer.
        // The file owns the stream, but the caller owns its IO handle.
        unsafe {
            self.av.av_packet_free(&mut self.packet);
            self.av.av_frame_free(&mut self.frame);
            self.av.avcodec_free_context(&mut self.codec);
            if !self.file.is_null() {
                if !(*self.file).pb.is_null() {
                    self.av.avio_closep(&mut (*self.file).pb);
                }
                self.av.avformat_free_context(self.file);
            }
        }
    }
}

// Read the finished container, not the pieces. Remuxing can change packet
// sizes, and B frames are stored in decode order rather than presentation order.
struct PicturePackets {
    av: &'static Av,
    file: *mut AVFormatContext,
    packet: *mut AVPacket,
}

impl Drop for PicturePackets {
    fn drop(&mut self) {
        // SAFETY: both functions accept null, including after a failed open.
        unsafe {
            self.av.av_packet_free(&mut self.packet);
            self.av.avformat_close_input(&mut self.file);
        }
    }
}

pub struct WeighMovie {
    path: String,
    frames: u32,
}

impl WeighMovie {
    fn sizes(&self) -> Option<Vec<u32>> {
        let path = std::path::Path::new(&self.path);
        if !path.is_absolute() || !path.is_file() {
            return None;
        }
        let av = available()?;
        let name = CString::new(self.path.as_str()).ok()?;
        // SAFETY: available checked the library ABIs. Only open a local movie
        // with the MOV demuxer. The context owns its streams throughout this
        // walk. PicturePackets owns both allocations on every return path.
        unsafe {
            let format = av.av_find_input_format(c"mov".as_ptr());
            if format.is_null() {
                return None;
            }
            let mut input = PicturePackets {
                av,
                file: null_mut(),
                packet: av.av_packet_alloc(),
            };
            if input.packet.is_null()
                || av.avformat_open_input(&mut input.file, name.as_ptr(), format, null_mut()) < 0
            {
                return None;
            }
            let file = input.file.as_ref()?;
            let video = (0..file.nb_streams as usize).find(|&index| {
                (*file.streams.add(index))
                    .as_ref()
                    .and_then(|stream| stream.codecpar.as_ref())
                    .is_some_and(|codec| codec.codec_type == AVMediaType_AVMEDIA_TYPE_VIDEO)
            })?;
            let mut packets = Vec::new();
            loop {
                let read = av.av_read_frame(input.file, input.packet);
                if read == END_OF_FILE {
                    break;
                }
                if read < 0 {
                    return None;
                }
                let packet = &*input.packet;
                if packet.stream_index == video as i32 {
                    if packets.len() >= self.frames as usize || packet.pts == i64::MIN {
                        return None;
                    }
                    packets.push((packet.pts, u32::try_from(packet.size).ok()?));
                }
                av.av_packet_unref(input.packet);
            }
            if packets.len() != self.frames as usize {
                return None;
            }
            packets.sort_by_key(|&(pts, _)| pts);
            Some(packets.into_iter().map(|(_, size)| size).collect())
        }
    }
}

impl napi::Task for WeighMovie {
    type Output = Option<Vec<u32>>;
    type JsValue = Option<napi::bindgen_prelude::Uint32Array>;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        Ok(self.sizes())
    }

    fn resolve(&mut self, _: napi::Env, sizes: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(sizes.map(Into::into))
    }
}

#[napi_derive::napi]
pub fn movie_frame_bytes(
    path: String,
    frames: u32,
) -> napi::bindgen_prelude::AsyncTask<WeighMovie> {
    napi::bindgen_prelude::AsyncTask::new(WeighMovie { path, frames })
}
