fn main() {
    napi_build::setup();
    println!("cargo:rustc-check-cfg=cfg(libav)");
    if !matches!(
        std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
        Ok("macos" | "linux")
    ) {
        return;
    }

    // Generate only the calls used by the MP4 writer and packet reader. Resolve them together at
    // runtime so that even an installation with just the executable can load corte.
    let mut builder = bindgen::Builder::default()
        .header_contents(
            "av.h",
            r#"
            #include <libavcodec/avcodec.h>
            #include <libavformat/avformat.h>
            #include <libavutil/imgutils.h>
            #include <libavutil/opt.h>
            static const int AGAIN = AVERROR(EAGAIN);
            static const int END_OF_FILE = AVERROR_EOF;
        "#,
        )
        .allowlist_var("LIBAV(FORMAT|CODEC|UTIL)_VERSION_MAJOR")
        .allowlist_var("AGAIN|END_OF_FILE|AV_LOG_INFO|AV_CODEC_FLAG_GLOBAL_HEADER|AVIO_FLAG_WRITE")
        .allowlist_function("av(format|codec|util)_version|av_strerror|av_dict_set|av_opt_set")
        .allowlist_function("avcodec_(find_encoder_by_name|alloc_context3|open2|free_context)")
        .allowlist_function("avcodec_(parameters_from_context|send_frame|receive_packet)")
        .allowlist_function("av_packet_(alloc|free|rescale_ts)|av_image_copy_plane")
        .allowlist_function("av_frame_(alloc|get_buffer|make_writable|free)")
        .allowlist_function("avformat_(alloc_output_context2|new_stream|free_context|write_header)")
        .allowlist_function("av_find_input_format|avformat_(open_input|close_input)")
        .allowlist_function("av_read_frame|av_packet_unref")
        .allowlist_function("avio_(open|closep)|av_interleaved_write_frame|av_write_trailer")
        .dynamic_library_name("Av")
        .dynamic_link_require_all(true)
        .wrap_unsafe_ops(true)
        .layout_tests(false)
        .generate_comments(false)
        .parse_callbacks(Box::new(bindgen::CargoCallbacks::new()));

    for (lib, version) in [
        ("libavformat", "59"),
        ("libavcodec", "59"),
        ("libavutil", "57"),
    ] {
        let Ok(found) = pkg_config::Config::new()
            .cargo_metadata(false)
            .atleast_version(version)
            .probe(lib)
        else {
            println!(
                "cargo:warning={lib} headers unavailable, MP4 pieces will use the FFmpeg executable"
            );
            return;
        };
        for path in found.include_paths {
            builder = builder.clang_arg(format!("-I{}", path.display()));
        }
    }
    // bindgen panics if its runtime loader cannot find libclang. Load it here
    // so that a machine with prebuilt Skia can still use the command.
    println!("cargo:rerun-if-env-changed=LIBCLANG_PATH");
    if clang_sys::load().is_err() {
        println!("cargo:warning=libclang unavailable, MP4 pieces will use the FFmpeg executable");
        return;
    }
    let Ok(bindings) = builder.generate() else {
        println!(
            "cargo:warning=Cannot read FFmpeg headers, MP4 pieces will use the FFmpeg executable"
        );
        return;
    };
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    bindings.write_to_file(out.join("av.rs")).unwrap();
    println!("cargo:rustc-cfg=libav");
}
