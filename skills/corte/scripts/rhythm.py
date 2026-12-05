# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy>=2", "librosa>=0.10", "matplotlib>=3.8"]
# ///
"""Rhythm report for a rendered film: what an agent that can't watch or listen needs to judge
pacing, motion and sound. Reads the MP4 with FFmpeg and writes, to OUTDIR (default
out/rhythm/<film>):

  rhythm.md    a summary, one digit a second for motion, cuts, loudness, onsets and intensity,
               flags (static stretches, silences, drops, clipping, long or flash shots,
               off-beat cuts), and one row a second
  rhythm.json  every value
  rhythm.png   thumbnails, a motiongram with the cuts, loudness with the beats, intensity

Usage:
  uv run --script rhythm.py FILM.mp4 [OUTDIR] [--timeline timeline.json]
                             [--bpm BPM [--beat0 SECONDS] | --beats beats.json] [--no-image]

  --timeline  the output of `corte timeline Film.ts --json`: shots by name, planned cuts
  --bpm       the film's tempo (and --beat0, the first downbeat in seconds): a beat grid you
              know beats one a tracker guesses, and films whose tempo changes need --beats
  --beats     a JSON array of beat times in seconds, from the film's own tempo map

Needs FFmpeg and uv. The first run installs numpy, librosa and matplotlib (about a minute).
"""
import argparse, json, math, re, subprocess
from pathlib import Path
import numpy as np


def sh(args):
    return subprocess.run(args, check=True, capture_output=True)


def probe(path):
    out = json.loads(sh(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path]).stdout)
    v = next(s for s in out["streams"] if s["codec_type"] == "video")
    num, den = map(int, v["avg_frame_rate"].split("/"))
    return dict(fps=num / den, dur=float(out["format"]["duration"]), w=v["width"], h=v["height"],
                audio=any(s["codec_type"] == "audio" for s in out["streams"]))


def parse_meta(text):
    """FFmpeg's metadata=mode=print output, as (time, {key: value}) rows."""
    rows, cur = [], None
    for line in text.splitlines():
        if line.startswith("frame:"):
            cur = {}
            rows.append((float(line.rsplit("pts_time:", 1)[1]), cur))
        elif "=" in line and cur is not None:
            k, v = line.split("=", 1)
            try:
                cur[k.rsplit(".", 1)[-1] if ("signalstats" in k or "scd" in k) else k] = float(v)
            except ValueError:
                pass
    return rows


def video_pass(path, out):
    meta = out / "video.meta"
    log = sh(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-an", "-vf",
              "scale=256:144,signalstats,scdet=threshold=10,freezedetect=n=-50dB:d=1.5,"
              f"blackdetect=d=0.25:pix_th=0.10,metadata=mode=print:file={meta}", "-f", "null", "-"]).stderr.decode()
    rows = parse_meta(meta.read_text())
    t = np.array([r[0] for r in rows])
    col = lambda k: np.array([r[1].get(k, np.nan) for r in rows])
    freezes = [(float(a), float(b)) for a, b in re.findall(r"freeze_start: ([\d.]+).*?freeze_end: ([\d.]+)", log, re.S)]
    blacks = [(float(a), float(b)) for a, b in re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", log)]
    raw = sh(["ffmpeg", "-v", "error", "-i", path, "-an", "-vf", "scale=160:90,format=gray", "-f", "rawvideo", "-"]).stdout
    fr = np.frombuffer(raw, np.uint8).reshape(-1, 90, 160).astype(np.float32)
    n = min(len(fr), len(t))
    fr, t = fr[:n], t[:n]
    flat = fr.reshape(n, -1)
    flat = flat - flat.mean(1, keepdims=True)
    num = (flat[1:] * flat[:-1]).sum(1)
    den = np.sqrt((flat[1:] ** 2).sum(1) * (flat[:-1] ** 2).sum(1)) + 1e-9
    vai = np.concatenate([[0.0], 1 - num / den])  # Cutting's visual activity: 1 - r between frames
    motiongram = np.abs(np.diff(fr, axis=0, prepend=fr[:1])).mean(2).T
    return dict(t=t, ydif=col("YDIF")[:n], score=col("score")[:n], yavg=col("YAVG")[:n], vai=vai,
                motiongram=motiongram, freezes=freezes, blacks=blacks)


def audio_pass(path, out):
    meta = out / "audio.meta"
    log = sh(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-vn", "-af",
              f"ebur128=metadata=1:peak=true,ametadata=mode=print:file={meta}", "-f", "null", "-"]).stderr.decode()
    rows = parse_meta(meta.read_text())
    peak = re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", log)
    summ = dict(I=float(re.search(r"I:\s+(-?[\d.]+) LUFS", log)[1]), LRA=float(re.search(r"LRA:\s+([\d.]+) LU", log)[1]),
                TP=float(peak[1]) if peak and peak[1] != "-inf" else float("-inf"))
    lt = np.array([r[0] for r in rows])
    M = np.array([r[1]["lavfi.r128.M"] for r in rows])
    S = np.array([r[1]["lavfi.r128.S"] for r in rows])
    pcm = np.frombuffer(sh(["ffmpeg", "-v", "error", "-i", path, "-vn", "-ac", "2", "-ar", "48000", "-f", "f32le", "-"]).stdout,
                        np.float32).reshape(-1, 2)
    win = 4800
    pk = np.abs(pcm[: len(pcm) // win * win]).reshape(-1, win * 2).max(1)
    import librosa
    y = librosa.resample(pcm.mean(1), orig_sr=48000, target_sr=22050)
    sr, hop = 22050, 256
    oenv = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    tempo, beats = librosa.beat.beat_track(onset_envelope=oenv, sr=sr, hop_length=hop, units="time")
    onsets = librosa.onset.onset_detect(onset_envelope=oenv, sr=sr, hop_length=hop, units="time")
    ot = librosa.times_like(oenv, sr=sr, hop_length=hop)
    return dict(lt=lt, M=M, S=S, summ=summ, peak_db=20 * np.log10(pk + 1e-9), ot=ot, oenv=oenv,
                tempo=float(np.atleast_1d(tempo)[0]), beats=np.asarray(beats), onsets=np.asarray(onsets), tracked=True)


def nearest(events, grid):
    if len(events) == 0 or len(grid) == 0:
        return np.array([])
    i = np.clip(np.searchsorted(grid, events), 1, len(grid) - 1)
    lo, hi = grid[i - 1], grid[i]
    return np.where(np.abs(events - lo) <= np.abs(events - hi), events - lo, events - hi)


def align(events, beats, fps):
    d = nearest(np.asarray(events), beats)
    if len(d) == 0 or len(beats) < 2:
        return None
    ibi = float(np.median(np.diff(beats)))
    f = d * fps
    chance = lambda k: min(1.0, (2 * k + 1) / fps / ibi)
    return dict(n=len(d), hit1=float(np.mean(np.abs(f) <= 1)), chance1=chance(1), hit2=float(np.mean(np.abs(f) <= 2)),
                chance2=chance(2), sync_window=float(np.mean((d >= -0.125) & (d <= 0.045))),
                median_offset_frames=float(np.median(f)), offsets_frames=[round(float(x), 1) for x in f])


def digits(x, lo=None, hi=None):
    x = np.asarray(x, float)
    lo = np.nanmin(x) if lo is None else lo
    hi = np.nanmax(x) if hi is None else hi
    q = np.clip((x - lo) / (hi - lo + 1e-9), 0, 1) * 9
    return "".join("." if np.isnan(v) else str(int(round(v))) for v in q)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("film")
    ap.add_argument("outdir", nargs="?")
    ap.add_argument("--timeline")
    ap.add_argument("--bpm", type=float)
    ap.add_argument("--beat0", type=float, default=0.0)
    ap.add_argument("--beats")
    ap.add_argument("--no-image", action="store_true")
    a = ap.parse_args()
    film = a.film
    out = Path(a.outdir or f"out/rhythm/{Path(film).stem}")
    out.mkdir(parents=True, exist_ok=True)
    p = probe(film)
    fps, dur = p["fps"], p["dur"]
    V = video_pass(film, out)
    A = audio_pass(film, out) if p["audio"] else None
    if A is not None and a.beats:
        A["beats"] = np.array(sorted(json.loads(Path(a.beats).read_text())), float)
        A["tracked"] = False
        A["tempo"] = 60 / float(np.median(np.diff(A["beats"]))) if len(A["beats"]) > 1 else float("nan")
    elif A is not None and a.bpm:
        A["beats"] = np.arange(a.beat0, dur, 60 / a.bpm)
        A["tracked"] = False
        A["tempo"] = a.bpm
    shots_named = []
    if a.timeline:
        tl = json.loads(Path(a.timeline).read_text())
        shots_named = [(s["startFrame"] / fps, s["name"]) for s in tl.get("scenes", [])]
    t = V["t"]
    cand = t[np.nan_to_num(V["score"]) >= 10]
    cuts = [float(c) for i, c in enumerate(cand) if i == 0 or c - cand[i - 1] > 3 / fps]
    bounds = np.array([0.0, *cuts, dur])
    shots = np.diff(bounds)
    ar1 = float(np.corrcoef(shots[:-1], shots[1:])[0, 1]) if len(shots) > 3 else float("nan")
    import librosa
    yd = np.nan_to_num(V["ydif"])
    ydn = yd / (np.percentile(yd, 99) + 1e-9)
    pk = librosa.util.peak_pick(ydn, pre_max=3, post_max=3, pre_avg=15, post_avg=15, delta=0.15, wait=max(1, int(fps / 6)))
    hits = np.array([t[i] for i in pk if all(abs(t[i] - c) > 2 / fps for c in cuts)])
    secs = np.arange(int(math.ceil(dur)))
    per = lambda times, vals, f: np.array([f(vals[(times >= s) & (times < s + 1)]) if np.any((times >= s) & (times < s + 1)) else np.nan for s in secs])
    vis = per(t, np.minimum(yd, np.percentile(yd, 98)), np.mean)
    cut_n = np.array([sum(s <= c < s + 1 for c in cuts) for s in secs])
    shot_at = lambda s: next((name for start, name in reversed(shots_named) if start <= s + 0.5), "")
    rep = dict(file=film, fps=fps, duration=round(dur, 2), size=f'{p["w"]}x{p["h"]}',
               shots=dict(count=len(shots), asl=round(float(shots.mean()), 2), median=round(float(np.median(shots)), 2),
                          cv=round(float(shots.std() / shots.mean()), 2), ar1=round(ar1, 2),
                          shortest=round(float(shots.min()), 2), longest=round(float(shots.max()), 2)),
               cuts=[round(c, 3) for c in cuts], visual_hits=[round(float(h), 3) for h in hits],
               visual_activity_median=round(float(np.median(V["vai"][1:])), 4), freezes=V["freezes"], blacks=V["blacks"])
    flags = []
    if shots_named:
        planned = [start for start, _ in shots_named[1:]]
        rep["planned_cuts"] = [round(x, 3) for x in planned]
        # A cut the timeline plans is there; one the picture hardly changes at is a soft one, as
        # between two framings of one set. A transition blends it on purpose.
        blended = {sc["name"] for sc in tl.get("scenes", []) if "transition" in sc}
        for start, name in shots_named[1:]:
            if name not in blended and not any(abs(c - start) <= 2 / fps for c in cuts):
                flags.append((start, f"SOFT CUT into {name} at {start:.2f}: the frames either side differ little, as two framings of one set do. Look at them if it should hit harder"))
    if A is not None:
        loud = per(A["lt"], A["M"], np.mean)
        ons = np.array([np.sum((A["onsets"] >= s) & (A["onsets"] < s + 1)) for s in secs])
        bts = np.array([np.sum((A["beats"] >= s) & (A["beats"] < s + 1)) for s in secs])
        rep["audio"] = dict(integrated_lufs=A["summ"]["I"], lra=A["summ"]["LRA"], true_peak_dbtp=A["summ"]["TP"],
                            tempo_bpm=round(A["tempo"], 1), beats=len(A["beats"]),
                            beats_from="a tracker (unreliable when the tempo changes)" if A["tracked"] else "the film's grid",
                            onsets=len(A["onsets"]))
        rep["cuts_on_beats"] = align(cuts, A["beats"], fps)
        rep["hits_on_beats"] = align(hits, A["beats"], fps)
        av = np.interp(t, A["ot"], A["oenv"])
        v = np.minimum(yd, np.percentile(yd, 98))
        z = lambda x: (x - x.mean()) / (x.std() + 1e-9)
        lags = list(range(-int(fps / 2), int(fps / 2) + 1))
        xc = [float(np.mean(z(av)[max(0, -L):len(av) - max(0, L)] * z(v)[max(0, L):len(v) - max(0, -L)])) for L in lags]
        best = int(np.argmax(xc))
        ok = ~np.isnan(loud) & ~np.isnan(vis)
        rep["av_coupling"] = dict(r_at_0=round(xc[len(xc) // 2], 3), best_r=round(xc[best], 3), best_lag_frames=lags[best],
                                  loudness_vs_activity_r=round(float(np.corrcoef(loud[ok], vis[ok])[0, 1]), 3) if ok.sum() > 2 else None)
        zs = lambda x: (np.nan_to_num(x, nan=np.nanmin(x)) - np.nanmean(x)) / (np.nanstd(x) + 1e-9)
        inten = (zs(vis) + zs(np.maximum(loud, -60)) + zs(ons) + zs(cut_n)) / 4
        quiet = A["M"] < -50
        edges = np.flatnonzero(np.diff(np.r_[0, quiet.astype(int), 0]))
        for s0, s1 in zip(edges[::2], edges[1::2]):
            t0, t1 = A["lt"][s0], A["lt"][min(s1, len(A["lt"]) - 1)]
            if t1 - t0 >= 0.7 and t0 > 0.5:
                flags.append((t0, f"SILENCE {t1 - t0:.1f}s at {t0:.1f}"))
        Sx = A["S"]
        for i in range(10, len(Sx)):
            if Sx[i - 10] > -30 and Sx[i - 10] - Sx[i] >= 12 and (i == 10 or Sx[i - 11] - Sx[i - 1] < 12):
                flags.append((A["lt"][i], f"DROP loudness fell {Sx[i - 10] - Sx[i]:.0f} LU in 1s at {A['lt'][i]:.1f}"))
        clip = np.flatnonzero(A["peak_db"] >= -0.1)
        if len(clip):
            flags.append((clip[0] / 10, f"CLIP sample peak at full scale in {len(clip)} windows, first at {clip[0] / 10:.1f}s"))
        if A["summ"]["TP"] > -1:
            flags.append((0, f"TRUE PEAK {A['summ']['TP']} dBTP, over -1"))
        ca = rep["cuts_on_beats"]
        if ca and ca["hit2"] > 2 * ca["chance2"]:
            for c, o in zip(cuts, ca["offsets_frames"]):
                if abs(o) > 2:
                    flags.append((c, f"OFF-BEAT CUT at {c:.2f} ({o:+.1f} frames) in a film cut on the beat"))
    else:
        inten = vis
        loud = ons = bts = np.full(len(secs), np.nan)
    inten_s = np.convolve(np.pad(inten, 1, mode="edge"), np.ones(3) / 3, "valid")
    rep["intensity_peak_s"] = int(np.argmax(inten_s))
    rep["intensity_curve"] = digits(inten_s)
    for a0, a1 in V["freezes"]:
        flags.append((a0, f"STATIC {a1 - a0:.1f}s with no visible change, {a0:.1f}-{a1:.1f}"))
    for a0, a1 in V["blacks"]:
        if a0 > 0.1 and a1 < dur - 0.1:
            flags.append((a0, f"BLACK {a1 - a0:.2f}s at {a0:.2f}"))
    for i, length in enumerate(shots):
        if length > max(4.0, 2.5 * np.median(shots)):
            flags.append((bounds[i], f"LONG SHOT {length:.1f}s from {bounds[i]:.1f} (median {np.median(shots):.1f}s)"))
        if length < 4 / fps:
            flags.append((bounds[i], f"FLASH SHOT {length * fps:.0f} frames at {bounds[i]:.2f}"))
    jumps = t[1:][np.abs(np.diff(np.nan_to_num(V["yavg"]))) > 80]
    for s in secs:
        if np.sum((jumps >= s) & (jumps < s + 1)) > 3:
            flags.append((s, f"FLASHING more than 3 big brightness jumps in second {s} (WCAG 2.3.1)"))
    flags.sort(key=lambda f: f[0])
    rep["flags"] = [f for _, f in flags]

    L = []
    L.append(f"# Rhythm: {Path(film).name}")
    L.append(f"{dur:.1f}s, {p['w']}x{p['h']} at {fps:g} fps (a frame is {1000 / fps:.0f} ms)")
    s = rep["shots"]
    L.append(f"SHOTS {s['count']}  average {s['asl']}s  median {s['median']}s  variation {s['cv']}  lag-1 r {s['ar1']}  range {s['shortest']}-{s['longest']}s")
    L.append(f"MOTION median visual activity {rep['visual_activity_median']} (films run 0.01 still to 0.12 busy)  visual hits {len(hits)}")
    if A is not None:
        au = rep["audio"]
        L.append(f"AUDIO {au['integrated_lufs']} LUFS  range {au['lra']} LU  true peak {au['true_peak_dbtp']} dBTP  tempo {au['tempo_bpm']} BPM from {au['beats_from']}  onsets {au['onsets']}")
        for name in ("cuts_on_beats", "hits_on_beats"):
            c = rep[name]
            if c:
                L.append(f"{name.upper().replace('_', ' ')} n={c['n']}  within 1 frame {c['hit1']:.0%} (chance {c['chance1']:.0%})  within 2 {c['hit2']:.0%} (chance {c['chance2']:.0%})  median offset {c['median_offset_frames']:+.1f}f")
        av_ = rep["av_coupling"]
        L.append(f"PICTURE AND SOUND onsets vs motion r {av_['r_at_0']} (best {av_['best_r']} at {av_['best_lag_frames']:+d} frames; positive: picture after sound)  loudness vs activity r {av_['loudness_vs_activity_r']}")
    L.append(f"INTENSITY peaks at {rep['intensity_peak_s']}s of {dur:.0f}s")
    L.append("\n## One digit a second (0 low, 9 high)\n```")
    L.append("sec       " + "".join(str((x // 10) % 10) if x % 10 == 0 else " " for x in secs))
    L.append("motion    " + digits(vis))
    L.append("cuts      " + "".join(str(min(c, 9)) if c else "." for c in cut_n))
    if A is not None:
        L.append("loudness  " + digits(np.maximum(loud, -60), -40, -10) + "   (0 is -40 LUFS or quieter, 9 is -10)")
        L.append("onsets    " + "".join(str(min(int(o), 9)) if o else "." for o in ons))
        L.append("beats     " + "".join(str(min(int(b), 9)) if b else "." for b in bts))
    L.append("intensity " + rep["intensity_curve"] + "\n```")
    L.append("\n## Flags")
    L.append("\n".join(f"- {f}" for f in rep["flags"]) or "- none")
    L.append("\n## Each second\n```")
    L.append("  t  motion cuts  LUFS  onsets  shot / notes")
    offsets = (rep.get("cuts_on_beats") or {}).get("offsets_frames", [None] * len(cuts))
    for x in secs:
        notes = " ".join(f"cut@{c - x:.2f}" + (f"({o:+.0f}f)" if o is not None else "") for c, o in zip(cuts, offsets) if x <= c < x + 1)
        L.append(f"{x:3d} {vis[x]:6.1f} {cut_n[x]:4d} {loud[x]:6.1f} {ons[x]:6.0f}  {shot_at(x)} {notes}".rstrip())
    L.append("```")
    (out / "rhythm.md").write_text("\n".join(L) + "\n")
    (out / "rhythm.json").write_text(json.dumps(rep, indent=1, default=float))

    if not a.no_image:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        rows = 4 if A is not None else 2
        fig, ax = plt.subplots(rows, 1, figsize=(16, 1.6 * rows + 1.2), sharex=True, gridspec_kw=dict(hspace=0.08))
        thumbs = out / "thumbs.png"
        n_t = max(1, int(dur // 2))
        sh(["ffmpeg", "-v", "error", "-y", "-i", film, "-vf", f"fps={n_t / dur},scale=-2:90,tile={n_t}x1", "-frames:v", "1", "-update", "1", str(thumbs)])
        ax[0].imshow(plt.imread(thumbs), extent=[0, dur, 0, 1], aspect="auto")
        ax[0].set_yticks([])
        ax[0].set_ylabel("frames")
        mg = np.log1p(V["motiongram"])
        ax[1].imshow(mg, extent=[0, dur, 0, 1], aspect="auto", cmap="magma", vmax=np.percentile(mg, 99.5))
        ax[1].set_yticks([])
        ax[1].set_ylabel("motion")
        for c in cuts:
            ax[1].axvline(c, color="cyan", lw=0.8)
        if A is not None:
            ax[2].plot(A["lt"], np.maximum(A["M"], -60), lw=0.6, color="0.6", label="momentary")
            ax[2].plot(A["lt"], np.maximum(A["S"], -60), lw=1.4, color="C0", label="short-term")
            ax[2].set_ylim(-60, 0)
            ax[2].set_ylabel("LUFS")
            ax[2].legend(loc="lower left", fontsize=7, frameon=False)
            for b in A["beats"]:
                ax[2].axvline(b, color="C1", lw=0.4, alpha=0.6)
            ax[3].plot(secs + 0.5, inten_s, color="C3", lw=2)
            ax[3].set_ylabel("intensity")
            ax[3].set_yticks([])
            ax[3].scatter(hits, np.full(len(hits), np.nanmin(inten_s)), marker="|", color="k", s=40)
        for start, name in shots_named:
            ax[-1].annotate(name, (start, 0), xytext=(2, 2), textcoords="offset points", fontsize=7, rotation=90, va="bottom")
        ax[-1].set_xlabel("seconds")
        ax[-1].set_xlim(0, dur)
        ax[-1].set_xticks(np.arange(0, dur, 5))
        fig.savefig(out / "rhythm.png", dpi=100, bbox_inches="tight")
    print((out / "rhythm.md").read_text())
    print(f"Wrote {out}/rhythm.md, rhythm.json" + ("" if a.no_image else " and rhythm.png"))


if __name__ == "__main__":
    main()
