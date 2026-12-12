// A video-only MP4 piece. All access to FFmpeg structs goes through the installed
// headers. Resolve the entry points from a single installation, check its ABI
// before touching any structs and keep it loaded while the addon is live.
#include <dlfcn.h>
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/opt.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define API(X) \
    X(avformat_version) X(avcodec_version) X(avutil_version) \
    X(avcodec_find_encoder_by_name) X(avcodec_alloc_context3) X(avcodec_open2) \
    X(avcodec_parameters_from_context) X(avcodec_send_frame) X(avcodec_receive_packet) \
    X(avcodec_free_context) X(av_packet_alloc) X(av_packet_free) X(av_packet_rescale_ts) \
    X(av_frame_alloc) X(av_frame_get_buffer) X(av_frame_make_writable) X(av_frame_free) \
    X(avformat_alloc_output_context2) X(avformat_new_stream) X(avformat_free_context) \
    X(avio_open) X(avio_closep) X(avformat_write_header) X(av_interleaved_write_frame) \
    X(av_write_trailer) X(av_opt_set) X(av_strerror) X(av_dict_set)

#define ENTRY(name) static __typeof__(&name) call_##name;
API(ENTRY)

#define STRINGIFY_(x) #x
#define STRINGIFY(x) STRINGIFY_(x)
#ifdef __APPLE__
const char *corte_av_library(void) { return "libavformat." STRINGIFY(LIBAVFORMAT_VERSION_MAJOR) ".dylib"; }
#else
const char *corte_av_library(void) { return "libavformat.so." STRINGIFY(LIBAVFORMAT_VERSION_MAJOR); }
#endif

// Serialized by Rust's OnceLock. Failure leaves the command-line encoder available.
int corte_av_load(const char *path) {
    void *lib = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!lib) return 0;
#define LOAD(name) if (!(call_##name = dlsym(lib, #name))) goto unavailable;
    API(LOAD)
    if (AV_VERSION_MAJOR(call_avformat_version()) != LIBAVFORMAT_VERSION_MAJOR ||
        AV_VERSION_MAJOR(call_avcodec_version()) != LIBAVCODEC_VERSION_MAJOR ||
        AV_VERSION_MAJOR(call_avutil_version()) != LIBAVUTIL_VERSION_MAJOR ||
        !call_avcodec_find_encoder_by_name("libx264")) goto unavailable;
    return 1;
unavailable:
    dlclose(lib);
    return 0;
}

typedef struct {
    AVFormatContext *file;
    AVCodecContext *codec;
    AVStream *stream;
    AVFrame *frame;
    AVPacket *packet;
    int64_t next;
} Piece;

void corte_av_free(Piece *p) {
    if (!p) return;
    call_av_packet_free(&p->packet);
    call_av_frame_free(&p->frame);
    call_avcodec_free_context(&p->codec);
    if (p->file) {
        if (p->file->pb) call_avio_closep(&p->file->pb);
        call_avformat_free_context(p->file);
    }
    free(p);
}

#define CHECK(expr) do { int rc = (expr); if (rc < 0) return rc; } while (0)

int corte_av_open(Piece **out, const char *path, int width, int height, int num,
                  int den, int threads, const char *preset, const char *crf) {
    Piece *p = *out = calloc(1, sizeof(Piece));
    if (!p) return AVERROR(ENOMEM);
    CHECK(call_avformat_alloc_output_context2(&p->file, NULL, "mp4", path));
    const AVCodec *encoder = call_avcodec_find_encoder_by_name("libx264");
    AVCodecContext *c = p->codec = call_avcodec_alloc_context3(encoder);
    p->stream = call_avformat_new_stream(p->file, NULL);
    p->packet = call_av_packet_alloc();
    AVFrame *frame = p->frame = call_av_frame_alloc();
    if (!c || !frame || !p->stream || !p->packet) return AVERROR(ENOMEM);

    c->log_level_offset = AV_LOG_INFO; // Keep x264's per-piece statistics out of the CLI.
    c->width = frame->width = width;
    c->height = frame->height = height;
    c->pix_fmt = frame->format = AV_PIX_FMT_YUV420P;
    c->color_primaries = frame->color_primaries = AVCOL_PRI_BT709;
    c->color_trc = frame->color_trc = AVCOL_TRC_IEC61966_2_1;
    c->colorspace = frame->colorspace = AVCOL_SPC_BT709;
    c->color_range = frame->color_range = AVCOL_RANGE_MPEG;
    c->framerate = p->stream->avg_frame_rate = (AVRational){num, den};
    c->time_base = p->stream->time_base = (AVRational){den, num};
    c->thread_count = threads;
    c->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    CHECK(call_av_opt_set(c->priv_data, "preset", preset, 0));
    CHECK(call_av_opt_set(c->priv_data, "crf", crf, 0));
    CHECK(call_avcodec_open2(c, encoder, NULL));
    CHECK(call_avcodec_parameters_from_context(p->stream->codecpar, c));
    unsigned version = call_avcodec_version();
    char label[64];
    snprintf(label, sizeof(label), "Lavc%u.%u.%u libx264", AV_VERSION_MAJOR(version),
             AV_VERSION_MINOR(version), AV_VERSION_MICRO(version));
    CHECK(call_av_dict_set(&p->stream->metadata, "encoder", label, 0));
    CHECK(call_av_frame_get_buffer(frame, 0));
    CHECK(call_avio_open(&p->file->pb, path, AVIO_FLAG_WRITE));
    return call_avformat_write_header(p->file, NULL);
}

// A null input flushes x264's delayed pictures, including reordered B frames.
int corte_av_write(Piece *p, const uint8_t *input) {
    AVFrame *frame = p->frame;
    if (input) {
        CHECK(call_av_frame_make_writable(frame));
        for (int i = 0; i < 3; ++i) {
            int w = frame->width >> (i != 0), h = frame->height >> (i != 0);
            for (int y = 0; y < h; ++y, input += w)
                memcpy(frame->data[i] + (size_t)y * frame->linesize[i], input, w);
        }
        frame->pts = p->next++;
    }
    CHECK(call_avcodec_send_frame(p->codec, input ? frame : NULL));
    for (;;) {
        AVPacket *packet = p->packet;
        int rc = call_avcodec_receive_packet(p->codec, packet);
        if (rc == AVERROR(EAGAIN) && input) return 0;
        if (rc == AVERROR_EOF && !input) break;
        if (rc < 0) return rc;
        packet->duration = 1;
        call_av_packet_rescale_ts(packet, p->codec->time_base, p->stream->time_base);
        packet->stream_index = p->stream->index;
        CHECK(call_av_interleaved_write_frame(p->file, packet));
    }
    CHECK(call_av_write_trailer(p->file));
    return call_avio_closep(&p->file->pb);
}

void corte_av_error(int code, char *message, size_t size) {
    call_av_strerror(code, message, size);
}
