"""
Synthesizes a solid canvas MP4 + optional 120 BPM modular electronic score for standalone motion pieces.
Usage:
  backend/venv/Scripts/python.exe build_canvas_and_score.py --out <mp4> [--duration 15] [--fps 60] [--size 1920x1080] [--color 0B0B0D] [--bpm 120] [--silence 8.5-9.0] [--drops 9.0] [--no-score]
"""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import tempfile
import wave

import imageio_ffmpeg
import numpy as np
from scipy.signal import butter, lfilter

SR = 48000


def _place(buf: np.ndarray, sig_stereo: np.ndarray, t_sec: float, n_samples: int) -> None:
    idx = int(round(t_sec * SR))
    if idx < 0 or idx >= n_samples:
        return
    avail = min(len(sig_stereo), n_samples - idx)
    if avail > 0:
        buf[idx : idx + avail] += sig_stereo[:avail]


def _make_kick(amp: float = 0.82, pitch_hi: float = 148.0, pitch_lo: float = 44.0, dur: float = 0.24) -> np.ndarray:
    n = int(round(dur * SR))
    t = np.arange(n, dtype=np.float64) / SR
    f_sweep = pitch_lo + (pitch_hi - pitch_lo) * np.exp(-t * 42.0)
    phase = 2.0 * math.pi * np.cumsum(f_sweep) / SR
    body = np.sin(phase) * np.exp(-t * 14.0)
    click = np.sin(2.0 * math.pi * 1650.0 * t) * np.exp(-t * 320.0) * 0.28
    mono = np.tanh((body + click) * 1.45) * amp
    att = max(1, int(0.0015 * SR))
    mono[:att] *= np.linspace(0.0, 1.0, att)
    return np.column_stack([mono, mono])


def _make_snare(amp: float = 0.46, dur: float = 0.17, seed: int = 101) -> np.ndarray:
    n = int(round(dur * SR))
    t = np.arange(n, dtype=np.float64) / SR
    rng = np.random.default_rng(seed)
    noise = rng.uniform(-1.0, 1.0, size=n)
    b, a = butter(2, [950.0 / (0.5 * SR), 7800.0 / (0.5 * SR)], btype="band")
    bp = lfilter(b, a, noise)
    bp = bp / (np.max(np.abs(bp)) + 1e-9)
    tone = np.sin(2.0 * math.pi * 195.0 * t * np.exp(-t * 6.0)) * np.exp(-t * 28.0) * 0.48
    tail_fade = np.clip((dur - t) / 0.025, 0.0, 1.0)
    mono = (bp * np.exp(-t * 26.0) * 0.72 + tone) * tail_fade * amp
    att = max(1, int(0.001 * SR))
    mono[:att] *= np.linspace(0.0, 1.0, att)
    return np.column_stack([mono, np.roll(mono, 11) * 0.96])


def _make_hat(amp: float = 0.16, dur: float = 0.048, seed: int = 202) -> np.ndarray:
    n = int(round(dur * SR))
    t = np.arange(n, dtype=np.float64) / SR
    rng = np.random.default_rng(seed)
    noise = rng.uniform(-1.0, 1.0, size=n)
    b, a = butter(3, 6800.0 / (0.5 * SR), btype="high")
    hp = lfilter(b, a, noise)
    hp = hp / (np.max(np.abs(hp)) + 1e-9)
    mono = hp * np.exp(-t * 65.0) * amp
    att = max(1, int(0.0008 * SR))
    mono[:att] *= np.linspace(0.0, 1.0, att)
    return np.column_stack([mono * 0.92, mono])


def _make_bass(freq: float, dur: float, amp: float = 0.34, cutoff: float = 640.0) -> np.ndarray:
    n = max(1, int(round(dur * SR)))
    t = np.arange(n, dtype=np.float64) / SR
    saw = (2.0 * ((t * freq) % 1.0) - 1.0) * 0.55 + (2.0 * ((t * freq * 1.0035) % 1.0) - 1.0) * 0.45
    b, a = butter(3, min(0.95, cutoff / (0.5 * SR)), btype="low")
    filt = lfilter(b, a, saw)
    sub = np.sin(2.0 * math.pi * freq * t) * 0.60
    env = np.minimum(1.0, t / 0.012) * np.clip((dur - t) / 0.025, 0.0, 1.0) * (0.78 + 0.22 * np.exp(-t * 5.0))
    return np.column_stack([(filt * 0.65 + sub * 0.55) * env * amp, (np.roll(filt, 9) * 0.65 + sub * 0.55) * env * amp])


def _make_riser(dur: float, f0: float = 320.0, f1: float = 4200.0, amp: float = 0.20, seed: int = 303) -> np.ndarray:
    n = max(1, int(round(dur * SR)))
    t = np.arange(n, dtype=np.float64) / SR
    rng = np.random.default_rng(seed)
    noise = rng.uniform(-1.0, 1.0, size=n)
    u = t / max(1e-6, dur)
    freqs = f0 * ((f1 / f0) ** u)
    fc = 2.0 * np.sin(math.pi * np.clip(freqs, 60.0, 12000.0) / SR)
    bp = np.zeros(n, dtype=np.float64)
    low = band = 0.0
    for i in range(n):
        f = float(fc[i])
        low += f * band
        high = float(noise[i]) - low - (1.0 / 3.5) * band
        band += f * high
        bp[i] = band
    bp = bp / (np.max(np.abs(bp)) + 1e-9)
    env = (u ** 2.2) * np.clip((dur - t) / 0.012, 0.0, 1.0) * amp
    return np.column_stack([bp * env * 0.95, bp * env])


def _make_drop(amp: float = 0.88) -> np.ndarray:
    dur = 1.15
    n = int(round(dur * SR))
    t = np.arange(n, dtype=np.float64) / SR
    f = 42.0 + 130.0 * np.exp(-t * 28.0)
    sub = np.sin(2.0 * math.pi * np.cumsum(f) / SR) * np.exp(-t * 3.8)
    rng = np.random.default_rng(707)
    b, a = butter(2, [180.0 / (0.5 * SR), 3600.0 / (0.5 * SR)], btype="band")
    crunch = lfilter(b, a, rng.uniform(-1.0, 1.0, size=n))
    crunch = crunch / (np.max(np.abs(crunch)) + 1e-9) * np.exp(-t * 14.0) * 0.45
    mono = np.tanh((sub + crunch) * 1.4) * amp
    att = max(1, int(0.001 * SR))
    mono[:att] *= np.linspace(0.0, 1.0, att)
    return np.column_stack([mono, np.roll(mono, 7) * 0.98])


def _make_pad(freqs: list[float], dur: float, amp: float = 0.20) -> np.ndarray:
    n = max(1, int(round(dur * SR)))
    t = np.arange(n, dtype=np.float64) / SR
    acc_l = np.zeros(n, dtype=np.float64)
    acc_r = np.zeros(n, dtype=np.float64)
    for idx, f in enumerate(freqs):
        det = 1.0 + (idx - 1) * 0.002
        sig = np.sin(2.0 * math.pi * f * t) * 0.72 + np.sin(2.0 * math.pi * f * 2.0 * det * t) * 0.18 + np.sin(2.0 * math.pi * f * 0.5 * t) * 0.30
        pan = 0.45 + 0.1 * ((idx % 2) * 2 - 1)
        acc_l += sig * pan
        acc_r += sig * (1.0 - pan)
    env = np.minimum(1.0, t / 0.18) * np.exp(-t * 0.95) * np.clip((dur - t) / 0.22, 0.0, 1.0)
    return np.column_stack([acc_l * env * amp, acc_r * env * amp])


def synthesize_score(duration: float, bpm: float, silences: list[tuple[float, float]], drops: list[float]) -> np.ndarray:
    n_samples = int(round(duration * SR))
    buf = np.zeros((n_samples, 2), dtype=np.float64)
    beat_dur = 60.0 / max(20.0, bpm)
    kick_main = _make_kick(amp=0.82)
    kick_tight = _make_kick(amp=0.68, pitch_hi=165.0, pitch_lo=48.0, dur=0.18)
    snare = _make_snare(amp=0.46)
    snare_snap = _make_snare(amp=0.56, dur=0.13, seed=108)
    bass_notes = [55.0, 73.42, 65.41, 58.27]

    def in_silence(ts: float) -> bool:
        return any(s0 <= ts < s1 for s0, s1 in silences)

    outro_start = max(0.0, duration - 2.5)
    t_b = 0.0
    b_idx = 0
    while t_b < outro_start - 0.05:
        if not in_silence(t_b):
            _place(buf, kick_main if b_idx % 2 == 0 else kick_tight, t_b, n_samples)
            if b_idx % 2 == 1:
                _place(buf, snare, t_b, n_samples)
            note = bass_notes[b_idx % len(bass_notes)]
            _place(buf, _make_bass(note, min(beat_dur * 0.92, outro_start - t_b), amp=0.33), t_b, n_samples)
        t_b += beat_dur
        b_idx += 1

    # Hats after first 2s
    t_h = 2.0 * (beat_dur / 0.5)
    h_idx = 0
    hat_step = beat_dur / 4.0
    while t_h < outro_start - 0.05:
        if not in_silence(t_h):
            amp = 0.20 if (h_idx % 4 == 2) else (0.13 if h_idx % 2 == 1 else 0.08)
            _place(buf, _make_hat(amp=amp, seed=200 + h_idx), t_h, n_samples)
        t_h += hat_step
        h_idx += 1

    if duration >= 3.0:
        _place(buf, snare_snap, 38.0 / 30.0, n_samples)
        _place(buf, _make_riser(min(0.45, beat_dur * 0.9), 340.0, 3800.0, amp=0.19), max(0.0, 2.0 - 0.47), n_samples)

    for d_t in drops:
        _place(buf, _make_drop(amp=0.88), d_t, n_samples)

    if outro_start < duration:
        _place(buf, _make_kick(amp=0.72, pitch_hi=120.0, pitch_lo=42.0, dur=0.35), outro_start, n_samples)
        _place(buf, _make_pad([73.42, 110.0, 146.83, 220.0, 261.63], duration - outro_start - 0.02, amp=0.20), outro_start, n_samples)

    for s0, s1 in silences:
        g_start = max(0, int(round(s0 * SR)))
        g_fade = max(0, int(round((s0 - 0.02) * SR)))
        g_end = min(n_samples, int(round(s1 * SR)))
        if g_fade < g_start:
            buf[g_fade:g_start] *= np.linspace(1.0, 0.0, g_start - g_fade)[:, None]
        buf[g_start:g_end] = 0.0

    end_fade = min(n_samples, int(0.06 * SR))
    if end_fade > 0:
        buf[-end_fade:] *= np.linspace(1.0, 0.0, end_fade)[:, None]

    peak = float(np.max(np.abs(buf)))
    if peak > 1e-6:
        buf = buf * (0.62 / peak)
    return buf


def main() -> None:
    parser = argparse.ArgumentParser(description="Build solid video canvas + 120 BPM modular audio score.")
    parser.add_argument("--out", required=True)
    parser.add_argument("--duration", type=float, default=15.0)
    parser.add_argument("--fps", type=float, default=60.0)
    parser.add_argument("--size", default="1920x1080")
    parser.add_argument("--color", default="0B0B0D")
    parser.add_argument("--bpm", type=float, default=120.0)
    parser.add_argument("--silence", default="8.5-9.0")
    parser.add_argument("--drops", default="9.0")
    parser.add_argument("--no-score", action="store_true")
    ns = parser.parse_args()

    silences = []
    for seg in (ns.silence or "").split(","):
        if "-" in seg:
            a, b = seg.split("-", 1)
            silences.append((float(a), float(b)))
    drops = [float(x) for x in (ns.drops or "").split(",") if x.strip()]

    out_mp4 = os.path.abspath(ns.out)
    os.makedirs(os.path.dirname(out_mp4), exist_ok=True)
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    color_hex = ns.color.lstrip("#")

    if ns.no_score:
        cmd = [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"color=c=0x{color_hex}:s={ns.size}:r={ns.fps}:d={ns.duration}",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
            "-an", "-t", str(ns.duration), out_mp4,
        ]
        subprocess.run(cmd, check=True, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    else:
        tmp_dir = tempfile.mkdtemp(prefix="ac_score_")
        wav_path = os.path.join(tmp_dir, "score.wav")
        stereo = synthesize_score(ns.duration, ns.bpm, silences, drops)
        pcm16 = (np.clip(stereo, -0.98, 0.98) * 32767.0).astype("<i2")
        with wave.open(wav_path, "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(pcm16.tobytes())
        cmd = [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"color=c=0x{color_hex}:s={ns.size}:r={ns.fps}:d={ns.duration}",
            "-i", wav_path,
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "256k", "-t", str(ns.duration), out_mp4,
        ]
        subprocess.run(cmd, check=True, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    print(json.dumps({"ok": True, "out": out_mp4, "duration": ns.duration, "fps": ns.fps, "size": ns.size, "has_audio": not ns.no_score}, indent=2))


if __name__ == "__main__":
    main()
