"""
Procedural Cut SFX Synthesizer for AutoCaption v4 AI Motion Director.

Pure Python + NumPy + wave 48kHz stereo 16-bit PCM WAV generator matching
the Web Audio recipes (`whoosh`, `pop`, `tick`) for 1:1 audio-visual parity
between live playback, WebCodecs export, and FFmpeg headless hybrid export.
"""

from __future__ import annotations

import math
import os
import wave
from typing import Any, Dict, List, Optional

import numpy as np

SAMPLE_RATE = 48000
CHANNELS = 2
SAMPLE_WIDTH = 2


def _synth_whoosh(gain: float = 0.42, sr: int = SAMPLE_RATE) -> np.ndarray:
    """250ms filtered noise sweep: Q=2.2, 280Hz -> 2200Hz -> 420Hz, 0 -> 0.28*gain -> 0 over 200ms."""
    dur_s = 0.25
    n = int(round(dur_s * sr))
    rng = np.random.default_rng(4021)
    noise = rng.uniform(-1.0, 1.0, size=n)

    t = np.arange(n, dtype=np.float64) / float(sr)
    # Frequency curve: 280 -> 2200 (0..90ms), 2200 -> 420 (90..250ms)
    split = 0.09
    freqs = np.where(
        t <= split,
        280.0 * ((2200.0 / 280.0) ** (t / split)),
        2200.0 * ((420.0 / 2200.0) ** ((t - split) / (dur_s - split))),
    )
    f_coeffs = 2.0 * np.sin(math.pi * freqs / float(sr))
    q_inv = 1.0 / 2.2

    bp_out = np.zeros(n, dtype=np.float64)
    low = 0.0
    band = 0.0
    for i in range(n):
        f = float(f_coeffs[i])
        low += f * band
        high = float(noise[i]) - low - q_inv * band
        band += f * high
        bp_out[i] = band

    # Normalize filter peak slightly and apply 200ms envelope
    peak = float(np.max(np.abs(bp_out))) or 1.0
    bp_out = bp_out / max(1.0, peak * 0.85)

    env_n = int(round(0.20 * sr))
    env = np.zeros(n, dtype=np.float64)
    attack_n = max(1, int(round(0.055 * sr)))
    decay_n = max(1, env_n - attack_n)
    env[:attack_n] = np.linspace(0.0, 0.28 * gain, attack_n, endpoint=False)
    env[attack_n:env_n] = np.linspace(0.28 * gain, 0.0, decay_n, endpoint=True)
    return bp_out * env


def _synth_pop(gain: float = 0.42, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Sine pitch-drop 520Hz -> 125Hz over 65ms with 75ms decay."""
    dur_s = 0.085
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / float(sr)
    sweep_dur = 0.065
    u = np.clip(t / sweep_dur, 0.0, 1.0)
    freqs = 520.0 * ((125.0 / 520.0) ** u)
    phase = 2.0 * math.pi * np.cumsum(freqs) / float(sr)
    wave_sig = np.sin(phase)

    env = np.zeros(n, dtype=np.float64)
    att = max(1, int(round(0.003 * sr)))
    dec_end = min(n, int(round(0.075 * sr)))
    env[:att] = np.linspace(0.0, 0.32 * gain, att, endpoint=False)
    if dec_end > att:
        dec_t = np.linspace(0.0, 1.0, dec_end - att, endpoint=True)
        env[att:dec_end] = (0.32 * gain) * np.exp(-4.2 * dec_t) * (1.0 - dec_t * 0.15)
    return wave_sig * env


def _synth_tick(gain: float = 0.42, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Triangle transient 1600Hz -> 640Hz over 22ms with 26ms decay."""
    dur_s = 0.032
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / float(sr)
    u = np.clip(t / 0.022, 0.0, 1.0)
    freqs = 1600.0 * ((640.0 / 1600.0) ** u)
    cycles = np.cumsum(freqs) / float(sr)
    frac = cycles - np.floor(cycles)
    tri = 2.0 * np.abs(2.0 * frac - 1.0) - 1.0

    env = np.zeros(n, dtype=np.float64)
    att = max(1, int(round(0.0015 * sr)))
    dec_end = min(n, int(round(0.026 * sr)))
    env[:att] = np.linspace(0.0, 0.26 * gain, att, endpoint=False)
    if dec_end > att:
        dec_t = np.linspace(0.0, 1.0, dec_end - att, endpoint=True)
        env[att:dec_end] = (0.26 * gain) * np.exp(-5.0 * dec_t)
    return tri * env


def _normalize_sfx_list(raw_sfx: Any) -> List[str]:
    if not raw_sfx:
        return []
    items = [raw_sfx] if isinstance(raw_sfx, str) else (list(raw_sfx) if isinstance(raw_sfx, (list, tuple)) else [])
    return [str(x).strip().lower() for x in items if str(x or "").strip().lower() in ("whoosh", "pop", "tick")]


def generate_sfx_wav(
    motion_direction_or_audio: Optional[Dict[str, Any]],
    duration: float,
    out_path: Optional[str] = None,
    *,
    output_wav_path: Optional[str] = None,
) -> Optional[str]:
    """
    Synthesizes a 48kHz stereo 16-bit PCM WAV containing cut SFX cues aligned
    to each v4 beat's `start` timestamp or v5 `generativeScene.audio.cues` (`time`, `sfx`).

    Accepts either:
      - Full `motionDirection` / `generativeScene` dict (`{"audio": {"cutSfxEnabled": True, "cues": [...]}}` or `{"audio": ..., "beats": [...]}`)
      - Direct `audio` dict (`{"cutSfxEnabled": True, "masterGain": 0.42, "cues": [{"time": 0.5, "sfx": ["whoosh"]}]}`)

    Returns `final_out_path` if at least one SFX cue was synthesized, or `None` if
    `cutSfxEnabled` is False, `masterGain <= 0`, or there are no active cues.
    """
    final_out_path = out_path or output_wav_path
    if not final_out_path or not isinstance(motion_direction_or_audio, dict):
        return None

    if isinstance(motion_direction_or_audio.get("audio"), dict):
        audio_cfg = motion_direction_or_audio["audio"]
    elif "cutSfxEnabled" in motion_direction_or_audio or "cues" in motion_direction_or_audio:
        audio_cfg = motion_direction_or_audio
    else:
        return None

    if not audio_cfg.get("cutSfxEnabled"):
        return None

    try:
        gain = max(0.0, min(1.0, float(audio_cfg.get("masterGain", 0.42))))
    except (TypeError, ValueError):
        gain = 0.42
    if gain <= 0.001:
        return None

    try:
        dur = float(duration or 0.0)
    except (TypeError, ValueError):
        dur = 0.0
    if dur <= 0.05:
        return None

    raw_events: List[tuple] = []
    beats = motion_direction_or_audio.get("beats")
    if isinstance(beats, list):
        for beat in beats:
            if not isinstance(beat, dict):
                continue
            cues = _normalize_sfx_list(beat.get("sfx"))
            if not cues:
                continue
            try:
                t_sec = float(beat.get("start", 0.0))
            except (TypeError, ValueError):
                continue
            raw_events.append((t_sec, cues))

    direct_cues = audio_cfg.get("cues")
    if not isinstance(direct_cues, list):
        direct_cues = motion_direction_or_audio.get("cues")
    if isinstance(direct_cues, list):
        for cue_obj in direct_cues:
            if not isinstance(cue_obj, dict):
                continue
            cues = _normalize_sfx_list(cue_obj.get("sfx") or cue_obj.get("type") or cue_obj.get("kind"))
            if not cues:
                continue
            raw_t = cue_obj.get("time", cue_obj.get("t", cue_obj.get("start")))
            if raw_t is None:
                continue
            try:
                t_sec = float(raw_t)
            except (TypeError, ValueError):
                continue
            raw_events.append((t_sec, cues))

    if not raw_events:
        return None

    total_samples = max(1, int(round(dur * SAMPLE_RATE)))
    stereo_buf = np.zeros((total_samples, CHANNELS), dtype=np.float64)

    synth_cache: Dict[str, np.ndarray] = {}
    cues_placed = 0

    for start_sec, cues in raw_events:
        if start_sec < 0.0 or start_sec >= dur:
            continue

        start_idx = int(round(start_sec * SAMPLE_RATE))
        if start_idx >= total_samples:
            continue

        for cue_idx, cue in enumerate(cues):
            if cue not in synth_cache:
                if cue == "whoosh":
                    synth_cache[cue] = _synth_whoosh(gain=gain)
                elif cue == "pop":
                    synth_cache[cue] = _synth_pop(gain=gain)
                elif cue == "tick":
                    synth_cache[cue] = _synth_tick(gain=gain)
            mono = synth_cache.get(cue)
            if mono is None or len(mono) == 0:
                continue

            # Slight 18ms stagger when a beat/cue triggers multiple layered SFX (e.g. ["whoosh", "pop"])
            offset_idx = start_idx + int(round(cue_idx * 0.018 * SAMPLE_RATE))
            if offset_idx >= total_samples:
                continue
            avail = min(len(mono), total_samples - offset_idx)
            if avail <= 0:
                continue

            # Subtle stereo width on whoosh, centered on pop/tick
            if cue == "whoosh":
                stereo_buf[offset_idx : offset_idx + avail, 0] += mono[:avail] * 0.96
                stereo_buf[offset_idx : offset_idx + avail, 1] += mono[:avail] * 1.0
            else:
                stereo_buf[offset_idx : offset_idx + avail, 0] += mono[:avail]
                stereo_buf[offset_idx : offset_idx + avail, 1] += mono[:avail]
            cues_placed += 1

    if cues_placed == 0:
        return None

    clipped = np.clip(stereo_buf, -0.98, 0.98)
    pcm16 = (clipped * 32767.0).astype("<i2")

    os.makedirs(os.path.dirname(os.path.abspath(final_out_path)), exist_ok=True)
    with wave.open(final_out_path, "wb") as wf:
        wf.setnchannels(CHANNELS)
        wf.setsampwidth(SAMPLE_WIDTH)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm16.tobytes())

    return final_out_path
