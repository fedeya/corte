//! The two addons exchange a retained Metal texture and its producer queue through Node-API.
//! The payload has a C layout and its version is part of the native type tag.

use std::{ffi::c_void, ptr};

use napi::bindgen_prelude::{FromNapiValue, Result, ToNapiValue, TypeName, ValidateNapiValue};
use napi::{Error, ValueType, check_status, sys};
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_metal::{MTLCommandQueue, MTLTexture};

const IMAGE_TAG: sys::napi_type_tag = sys::napi_type_tag {
    lower: 0x418b_4e62_bcd6_c44d,
    upper: 0xae82_b133_7082_4dc8,
};

/// Private RGBA8Unorm, premultiplied sRGB bytes with the origin at the top left. The producer
/// submits to this queue before exporting the image. Its consumer submits to the same queue.
#[repr(C)]
pub struct MetalImage {
    pub texture: Retained<ProtocolObject<dyn MTLTexture>>,
    pub queue: Retained<ProtocolObject<dyn MTLCommandQueue>>,
}

// SAFETY: Metal textures and command queues are thread-safe. The producer submits writes before
// publishing the texture and never writes it again. Each owner has an independent retain.
unsafe impl Send for MetalImage {}

#[repr(C)]
enum Slot {
    Empty,
    Image(MetalImage),
}

#[repr(C)]
struct Payload {
    slot: Slot,
    reported_bytes: i64,
}

fn release_accounting(env: sys::napi_env, payload: &mut Payload) {
    let bytes = std::mem::take(&mut payload.reported_bytes);
    if !env.is_null() && bytes != 0 {
        let mut total = 0;
        unsafe { sys::napi_adjust_external_memory(env, -bytes, &mut total) };
    }
}

unsafe extern "C" fn finalize(env: sys::napi_env, data: *mut c_void, _: *mut c_void) {
    // SAFETY: `to_napi_value` transfers this Box exactly once to the external's finalizer.
    let mut payload = unsafe { Box::from_raw(data.cast::<Payload>()) };
    release_accounting(env, &mut payload);
}

impl TypeName for MetalImage {
    fn type_name() -> &'static str {
        "corte Metal image"
    }

    fn value_type() -> ValueType {
        ValueType::External
    }
}

impl ValidateNapiValue for MetalImage {}

impl ToNapiValue for MetalImage {
    unsafe fn to_napi_value(env: sys::napi_env, image: Self) -> Result<sys::napi_value> {
        let bytes = (image.texture.width() * image.texture.height() * 4) as i64;
        let payload = Box::into_raw(Box::new(Payload {
            slot: Slot::Image(image),
            reported_bytes: 0,
        }));
        let mut value = ptr::null_mut();
        // SAFETY: the ABI and finalizer are paired here. On success Node-API owns `payload`.
        let created = unsafe {
            sys::napi_create_external(
                env,
                payload.cast(),
                Some(finalize),
                ptr::null_mut(),
                &mut value,
            )
        };
        if created != sys::Status::napi_ok {
            drop(unsafe { Box::from_raw(payload) });
            check_status!(created, "could not export the Metal image")?;
        }
        check_status!(
            unsafe { sys::napi_type_tag_object(env, value, &IMAGE_TAG) },
            "could not tag the Metal image"
        )?;
        let mut total = 0;
        if unsafe { sys::napi_adjust_external_memory(env, bytes, &mut total) }
            == sys::Status::napi_ok
        {
            unsafe { (*payload).reported_bytes = bytes };
        }
        Ok(value)
    }
}

impl FromNapiValue for MetalImage {
    unsafe fn from_napi_value(env: sys::napi_env, value: sys::napi_value) -> Result<Self> {
        let mut matches = false;
        check_status!(
            unsafe { sys::napi_check_object_type_tag(env, value, &IMAGE_TAG, &mut matches) },
            "could not check the Metal image"
        )?;
        if !matches {
            return Err(Error::from_reason(
                "expected a Metal image from corte's Space addon",
            ));
        }
        let mut data = ptr::null_mut();
        check_status!(
            unsafe { sys::napi_get_value_external(env, value, &mut data) },
            "could not open the Metal image"
        )?;
        // SAFETY: only the producer can set this type tag. The live local value keeps the payload
        // alive, and both argument conversions and finalization run on the JS environment's thread.
        let payload = unsafe { data.cast::<Payload>().as_mut() }
            .ok_or_else(|| Error::from_reason("empty Metal image"))?;
        match std::mem::replace(&mut payload.slot, Slot::Empty) {
            Slot::Image(image) => {
                release_accounting(env, payload);
                Ok(image)
            }
            Slot::Empty => Err(Error::from_reason(
                "the Metal image was already passed to Skia",
            )),
        }
    }
}
