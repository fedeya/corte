//! A writer for a silent H.264 piece. Only corte's own pieces opt in. A standalone
//! FFmpeg executable, a different ABI or a build without headers uses the command.
use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::ptr;
use std::sync::OnceLock;

use super::record::H264;
use super::{Size, yuv420_bytes};

unsafe extern "C" {
    fn corte_av_library() -> *const c_char;
    fn corte_av_load(path: *const c_char) -> c_int;
    fn corte_av_open(
        out: *mut *mut c_void,
        path: *const c_char,
        width: c_int,
        height: c_int,
        num: c_int,
        den: c_int,
        threads: c_int,
        preset: *const c_char,
        crf: *const c_char,
    ) -> c_int;
    fn corte_av_write(piece: *mut c_void, planes: *const u8) -> c_int;
    fn corte_av_free(piece: *mut c_void);
    fn corte_av_error(code: c_int, message: *mut c_char, size: usize);
}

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
    // SAFETY: the bridge returns a static, nul-terminated library name.
    let name = unsafe { CStr::from_ptr(corte_av_library()) }
        .to_str()
        .ok()?;
    let dirs = [
        "lib",
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        "lib/x86_64-linux-gnu",
        #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
        "lib/aarch64-linux-gnu",
        "lib64",
    ];
    dirs.into_iter()
        .map(|dir| prefix.join(dir).join(name))
        .find(|file| file.is_file())
}

fn available() -> bool {
    static LOADED: OnceLock<Option<PathBuf>> = OnceLock::new();
    let Some(path) = library() else { return false };
    LOADED
        .get_or_init(|| {
            let name = CString::new(path.as_os_str().as_bytes()).ok()?;
            // SAFETY: the function table is initialized once, before any encoder can
            // use it. The library stays open for the lifetime of the table.
            (unsafe { corte_av_load(name.as_ptr()) } != 0).then(|| path.clone())
        })
        .as_ref()
        == Some(&path)
}

pub(super) struct Encoder {
    piece: *mut c_void,
    bytes: usize,
}

fn check(code: c_int) -> Result<(), String> {
    if code >= 0 {
        return Ok(());
    }
    let mut buf = [0; 128];
    // SAFETY: the bridge writes at most buf.len() bytes. Leave a trailing nul.
    unsafe {
        corte_av_error(code, buf.as_mut_ptr(), buf.len() - 1);
        Err(format!(
            "FFmpeg libx264: {} ({code})",
            CStr::from_ptr(buf.as_ptr()).to_string_lossy()
        ))
    }
}

impl Encoder {
    pub(super) fn try_open(size: Size, spec: &H264) -> Option<Result<Self, String>> {
        available().then(|| Self::open(size, spec))
    }

    fn open((w, h): Size, spec: &H264) -> Result<Self, String> {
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
        let file = string(&spec.file)?;
        let preset = string(&spec.preset)?;
        let crf = string(&spec.crf)?;
        let mut encoder = Self {
            piece: ptr::null_mut(),
            bytes: yuv420_bytes(w as u32, h as u32),
        };
        // SAFETY: all strings live through the call. Even a partial open returns
        // ownership to this writer, whose Drop releases it exactly once.
        check(unsafe {
            corte_av_open(
                &mut encoder.piece,
                file.as_ptr(),
                w,
                h,
                spec.num,
                spec.den,
                spec.threads,
                preset.as_ptr(),
                crf.as_ptr(),
            )
        })?;
        Ok(encoder)
    }

    pub(super) fn write(&mut self, frame: &[u8]) -> Result<(), String> {
        if frame.len() != self.bytes {
            return Err("Wrong YUV frame size".into());
        }
        // SAFETY: open succeeded, the writer owns the piece, and FFmpeg copies
        // the packed image into an aligned AVFrame before the slice expires.
        check(unsafe { corte_av_write(self.piece, frame.as_ptr()) })
    }

    pub(super) fn finish(self) -> Result<(), String> {
        // SAFETY: a null frame drains this live encoder, consumed here.
        check(unsafe { corte_av_write(self.piece, ptr::null()) })
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        // SAFETY: the bridge accepts null and partially initialized pieces.
        unsafe { corte_av_free(self.piece) }
    }
}
