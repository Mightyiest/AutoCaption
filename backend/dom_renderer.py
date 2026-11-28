import os
import sys
import json
import time
import uuid
import html
import base64
import shutil
import subprocess
import tempfile
import urllib.parse
import re
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor, as_completed
import imageio_ffmpeg

from renderer import (
    get_video_stream_info as _probe_stream_info,
    has_real_video_stream,
    _resolve_quality_str,
    normalize_export_clips,
    render_trimmed_clean_video,
)
from font_library import get_family_base64_font_face_css

FONTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "storage", "fonts")


def get_browser_executable() -> str:
    candidates = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"),
        os.path.expandvars(r"%PROGRAMFILES%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%PROGRAMFILES(X86)%\Microsoft\Edge\Application\msedge.exe"),
    ]
    for path in candidates:
        if os.path.exists(path):
            return path

    for binary in ["chrome", "google-chrome", "msedge", "edge", "chromium"]:
        p = shutil.which(binary)
        if p and os.path.exists(p):
            return p

    raise RuntimeError("No Google Chrome or Microsoft Edge browser executable found on system.")


@lru_cache(maxsize=1)
def get_base64_fonts_css() -> str:
    css_rules = []
    if not os.path.exists(FONTS_DIR):
        return ""

    # Map distinct weights accurately across all built-in studio fonts
    font_entries = [
        ("Montserrat", "600", "Montserrat-SemiBold.ttf"),
        ("Montserrat", "700", "Montserrat-Bold.ttf"),
        ("Montserrat", "800", "Montserrat-ExtraBold.ttf"),
        ("Montserrat", "900", "Montserrat-Black.ttf"),
        ("Inter", "400", "Inter-Regular.ttf"),
        ("Inter", "500", "Inter-Medium.ttf"),
        ("Inter", "600", "Inter-SemiBold.ttf"),
        ("Inter", "700", "Inter-Bold.ttf"),
        ("Inter", "800 900", "Inter-ExtraBold.ttf"),
        ("Plus Jakarta Sans", "400 600", "PlusJakartaSans-SemiBold.ttf"),
        ("Plus Jakarta Sans", "700", "PlusJakartaSans-Bold.ttf"),
        ("Plus Jakarta Sans", "800 900", "PlusJakartaSans-ExtraBold.ttf"),
        ("Outfit", "400 600", "Outfit-SemiBold.ttf"),
        ("Outfit", "700", "Outfit-Bold.ttf"),
        ("Outfit", "800 900", "Outfit-ExtraBold.ttf"),
        ("Russo One", "400 900", "RussoOne-Regular.ttf"),
        ("Bebas Neue", "400 900", "BebasNeue-Regular.ttf"),
        ("Bangers", "400 900", "Bangers-Regular.ttf"),
    ]

    for family, weight_decl, fname in font_entries:
        full_p = os.path.join(FONTS_DIR, fname)
        if os.path.exists(full_p):
            try:
                with open(full_p, "rb") as font_f:
                    b64 = base64.b64encode(font_f.read()).decode("utf-8")
                    css_rules.append(
                        f"@font-face {{\n"
                        f"  font-family: '{family}';\n"
                        f"  font-weight: {weight_decl};\n"
                        f"  font-style: normal;\n"
                        f"  src: url('data:font/truetype;charset=utf-8;base64,{b64}') format('truetype');\n"
                        f"}}"
                    )
            except Exception:
                pass
    return "\n".join(css_rules)


def _parse_color_with_opacity(color_val: str, opacity_pct: float) -> str:
    op = max(0.0, min(1.0, float(opacity_pct) / 100.0))
    raw = str(color_val or "#0F172A").strip()
    if raw.startswith("#") and len(raw) in (7, 9):
        r = int(raw[1:3], 16)
        g = int(raw[3:5], 16)
        b = int(raw[5:7], 16)
        if len(raw) == 9:
            op *= int(raw[7:9], 16) / 255.0
        return f"rgba({r}, {g}, {b}, {round(op, 4)})"
    rgba_match = re.match(r"^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$", raw, re.I)
    if rgba_match:
        r, g, b, a = rgba_match.groups()
        eff_a = op * (float(a) if a is not None else 1.0)
        return f"rgba({int(float(r))}, {int(float(g))}, {int(float(b))}, {round(eff_a, 4)})"
    return raw


def generate_state_html(style: dict, words_data: list, video_width: int, video_height: int, scale: float) -> str:
    font_family = style.get("fontFamily", "Montserrat")
    font_size = round(float(style.get("fontSize", 34)) * scale, 1)
    font_weight = style.get("fontWeight", "900")
    font_style = style.get("fontStyle", "normal")
    text_transform = style.get("textTransform", "uppercase")
    line_height = style.get("lineHeight", 1.02)
    letter_spacing = round(float(style.get("letterSpacing", -0.5)) * scale, 1)
    word_margin = round((float(style.get("wordSpacing", 8)) / 2.0) * scale, 1)
    text_align = style.get("textAlign", "center")

    primary_color = style.get("primaryColor", "#FFFFFF")
    active_highlight_enabled = bool(style.get("activeHighlightEnabled", True))
    active_color = style.get("activeColor", "#FFE600") if active_highlight_enabled else primary_color
    inactive_opacity = max(0.15, min(1.0, float(style.get("inactiveOpacity", 100) if style.get("inactiveOpacity") is not None else 100) / 100.0))

    stroke_enabled = bool(style.get("strokeEnabled", True))
    stroke_width = round(float(style.get("strokeWidth", 6)) * scale, 1) if stroke_enabled else 0
    stroke_color = style.get("strokeColor", "#000000")
    stroke_css = f"-webkit-text-stroke: {stroke_width}px {stroke_color};" if stroke_width > 0 else "-webkit-text-stroke: none;"

    shadow_enabled = bool(style.get("shadowEnabled", True))
    shadow_parts = []
    sb_val = float(style.get("shadowBlur", 8))
    sx_val = float(style.get("shadowOffsetX", 0))
    sy_val = float(style.get("shadowOffsetY", 4))
    sc_val = style.get("shadowColor", "#000000")
    if shadow_enabled and sc_val != "transparent" and (sb_val > 0 or sx_val != 0 or sy_val != 0):
        sx = round(sx_val * scale, 1)
        sy = round(sy_val * scale, 1)
        sb = round(sb_val * scale, 1)
        shadow_parts.append(f"{sx}px {sy}px {sb}px {sc_val}")

    glow_enabled = bool(style.get("glowEnabled", False))
    if glow_enabled and float(style.get("glowBlur", 14)) > 0 and style.get("glowColor", "#38BDF8") != "transparent":
        gb = round(float(style.get("glowBlur", 14)) * scale, 1)
        gc = style.get("glowColor", "#38BDF8")
        shadow_parts.append(f"0 0 {gb}px {gc}")
        shadow_parts.append(f"0 0 {round(gb * 1.6, 1)}px {gc}")

    text_shadow_css = f"text-shadow: {', '.join(shadow_parts)};" if shadow_parts else "text-shadow: none;"

    is_bg_active = bool(style.get("backgroundEnabled", False)) or (
        bool(style.get("backgroundColor")) and style.get("backgroundColor") != "transparent"
    )
    bg_css = "background: transparent;"
    pad_css = "padding: 0px;"
    radius_css = "border-radius: 0px;"
    border_css = "border: none;"
    backdrop_css = "backdrop-filter: none; -webkit-backdrop-filter: none;"
    max_box_w = int(video_width * (float(style.get("containerWidthPercent", 90)) / 100.0))
    box_width_css = f"width: {max_box_w}px;"

    if is_bg_active:
        hex_col = style.get("backgroundColor", "#0F172A")
        op = float(style.get("backgroundOpacity", 85))
        bg_rgba = _parse_color_with_opacity(hex_col, op)
        bg_css = f"background: {bg_rgba};"

        px = round(float(style.get("backgroundPaddingX", 16)) * scale, 1)
        py = round(float(style.get("backgroundPaddingY", 8)) * scale, 1)
        pad_css = f"padding: {py}px {px}px;"

        rad = round(float(style.get("borderRadius", 12)) * scale, 1)
        radius_css = f"border-radius: {rad}px;"

        if style.get("backgroundBorderEnabled", False):
            bw = round(float(style.get("backgroundBorderWidth", 2)) * scale, 1)
            bc = style.get("backgroundBorderColor", "rgba(255,255,255,0.25)")
            border_css = f"border: {bw}px solid {bc};"

        blur_val = round(float(style.get("backgroundBlur", 12)) * scale, 1)
        if blur_val > 0:
            backdrop_css = f"backdrop-filter: blur({blur_val}px); -webkit-backdrop-filter: blur({blur_val}px);"
        box_width_css = f"max-width: {max_box_w}px; width: fit-content; display: inline-block;"

    pos_x = float(style.get("positionX", 50))
    pos_y = float(style.get("positionY", 74))
    anim_type = style.get("animationType", "pop")

    auto_emoji_enabled = bool(style.get("autoEmojiEnabled", False))
    emoji_anim = style.get("emojiAnimation", "pop")
    emoji_pos = style.get("emojiPosition", "above_word")
    emoji_size = round(float(style.get("emojiSize", 42)) * scale, 1)

    auto_emphasis_enabled = bool(style.get("autoEmphasisEnabled", False))
    emphasis_color = style.get("emphasisColor", "#00FF66")
    emphasis_scale = float(style.get("emphasisScale", 1.15))
    emphasis_mode = str(style.get("emphasisMode", "active_only")).lower()

    inlined_fonts = get_base64_fonts_css()
    extra_family_css = get_family_base64_font_face_css(font_family)
    if extra_family_css:
        inlined_fonts = f"{inlined_fonts}\n{extra_family_css}" if inlined_fonts else extra_family_css
    bounce_y = round(-8.0 * scale, 1)
    inline_margin = round(4.0 * scale, 1)

    spans = []
    for w in words_data:
        is_act = bool(w.get("active", False))
        is_emph = bool(w.get("is_emphasized", False))
        emoji_str = w.get("emoji", None)

        classes = ["word-token"]
        if is_act:
            classes.append("is-active")
            classes.append(f"anim-{anim_type}")
            if is_emph and auto_emphasis_enabled:
                classes.append("is-emphasized")
        elif is_emph and auto_emphasis_enabled and emphasis_mode == "always":
            classes.append("is-emphasized-always")

        emoji_html = ""
        if auto_emoji_enabled and is_act and emoji_str:
            clean_emoji = str(emoji_str).strip()
            safe_alt = html.escape(clean_emoji, quote=True)
            emoji_style = str(style.get("emojiStyle", "apple")).lower()
            if emoji_style != "system":
                apple_url = f"https://emojicdn.elk.sh/{urllib.parse.quote(clean_emoji)}?style=apple"
                emoji_html = f'<img class="emoji-sticker anim-{html.escape(emoji_anim)} pos-{html.escape(emoji_pos)}" src="{apple_url}" alt="{safe_alt}" />'
            else:
                emoji_html = f'<span class="emoji-sticker anim-{html.escape(emoji_anim)} pos-{html.escape(emoji_pos)}">{safe_alt}</span>'

        word_text = html.escape(str(w.get("text", "")))
        if emoji_pos in ("above_word", "top_center") and emoji_html:
            spans.append(f'<span class="{" ".join(classes)}" style="position: relative;">{emoji_html}{word_text}</span>')
        elif emoji_pos == "inline" and emoji_html:
            spans.append(f'<span class="{" ".join(classes)}">{word_text} {emoji_html}</span>')
        else:
            spans.append(f'<span class="{" ".join(classes)}">{word_text}</span>')

    body_content = "".join(spans) if words_data else ""

    return f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
{inlined_fonts}

* {{
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}}

body {{
  width: {video_width}px;
  height: {video_height}px;
  background: transparent;
  overflow: hidden;
  position: relative;
}}

#caption-wrapper {{
  position: absolute;
  top: {pos_y}%;
  left: {pos_x}%;
  transform: translate(-50%, -50%);
  text-align: {text_align};
  {box_width_css}
  {bg_css}
  {pad_css}
  {radius_css}
  {border_css}
  {backdrop_css}
  font-family: '{font_family}', sans-serif;
  font-size: {font_size}px;
  font-weight: {font_weight};
  font-style: {font_style};
  line-height: {line_height};
  text-transform: {text_transform};
  letter-spacing: {letter_spacing}px;
  paint-order: stroke fill;
}}

.word-token {{
  display: inline-block;
  margin: 0 {word_margin}px;
  color: {primary_color};
  opacity: {round(inactive_opacity, 3)};
  {stroke_css}
  {text_shadow_css}
  paint-order: stroke fill;
  stroke-linejoin: round;
  -webkit-text-stroke-linejoin: round;
  transform-origin: center center;
}}

.word-token.is-active {{
  color: {active_color};
  opacity: 1.0;
}}

.word-token.is-emphasized-always {{
  color: {emphasis_color};
}}

.word-token.is-active.anim-pop {{
  transform: scale(1.12) translateY(0);
}}

.word-token.is-active.anim-bounce {{
  transform: translateY({bounce_y}px) scale(1.05);
}}

.word-token.is-active.anim-karaoke {{
  transform: scale(1.05);
}}

.word-token.is-active.anim-fade {{
  opacity: 1.0;
}}

.word-token.is-active.is-emphasized {{
  color: {emphasis_color} !important;
  transform: scale({emphasis_scale});
}}

.emoji-sticker {{
  display: inline-block;
  width: {emoji_size}px;
  height: {emoji_size}px;
  font-size: {emoji_size}px;
  line-height: 1;
  pointer-events: none;
  object-fit: contain;
  vertical-align: middle;
  font-family: "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif;
}}

.emoji-sticker.pos-above_word,
.emoji-sticker.pos-top_center {{
  position: absolute;
  left: 50%;
  bottom: 110%;
  transform: translateX(-50%);
  white-space: nowrap;
}}

.emoji-sticker.pos-inline {{
  margin-left: {inline_margin}px;
  vertical-align: middle;
}}
</style>
</head>
<body>
  <div id="caption-wrapper">
    {body_content}
  </div>
</body>
</html>
"""


def extract_timeline_intervals(segments: list, total_duration: float) -> list:
    intervals = []
    current_time = 0.0

    sorted_segs = sorted(segments or [], key=lambda s: float(s.get("start", 0)))

    for seg in sorted_segs:
        words = seg.get("words", [])
        if not words:
            continue

        seg_start = float(seg.get("start", 0))
        seg_end = float(seg.get("end", seg_start))

        if seg_start > current_time + 0.03:
            dur = round(seg_start - current_time, 3)
            if dur >= 0.03:
                intervals.append({
                    "type": "empty",
                    "start": current_time,
                    "end": current_time + dur,
                    "duration": dur,
                    "words_data": []
                })
                current_time += dur

        n_words = len(words)
        for idx, w in enumerate(words):
            w_start = max(current_time, max(seg_start, float(w.get("start", seg_start))))
            if idx + 1 < n_words:
                next_start = float(words[idx + 1].get("start", w_start))
                w_end = min(seg_end, next_start)
            else:
                w_end = seg_end

            dur = max(0.03, round(w_end - w_start, 3))
            words_data = []
            for j, word_obj in enumerate(words):
                raw_txt = (word_obj.get("word", "") if isinstance(word_obj, dict) else str(word_obj)).strip()
                is_active = (j == idx)
                is_emph = bool(word_obj.get("isEmphasized", False)) if isinstance(word_obj, dict) else False
                emoji_str = word_obj.get("emoji", None) if isinstance(word_obj, dict) else None
                words_data.append({
                    "text": raw_txt,
                    "active": is_active,
                    "is_emphasized": is_emph,
                    "emoji": emoji_str
                })

            intervals.append({
                "type": "caption",
                "start": w_start,
                "end": w_start + dur,
                "duration": dur,
                "words_data": words_data
            })
            current_time = w_start + dur

    if total_duration and total_duration > current_time + 0.05:
        dur = round(total_duration - current_time, 3)
        intervals.append({
            "type": "empty",
            "start": current_time,
            "end": current_time + dur,
            "duration": dur,
            "words_data": []
        })

    if not intervals:
        intervals.append({
            "type": "empty",
            "start": 0.0,
            "end": max(0.5, float(total_duration or 1.0)),
            "duration": max(0.5, float(total_duration or 1.0)),
            "words_data": []
        })

    return intervals


def _kill_proc_tree(proc: subprocess.Popen) -> None:
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                stdin=subprocess.DEVNULL,
                timeout=5,
            )
        else:
            proc.kill()
        proc.wait(timeout=3)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def capture_single_snapshot(browser_exe: str, html_path: str, out_png_path: str, video_width: int, video_height: int) -> bool:
    file_url = "file:///" + os.path.abspath(html_path).replace("\\", "/")
    abs_out_png = os.path.abspath(out_png_path)
    user_data_dir = os.path.join(os.path.dirname(abs_out_png), f"u_{uuid.uuid4().hex[:8]}")

    cmd = [
        browser_exe,
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        f"--user-data-dir={user_data_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--default-background-color=00000000",
        f"--window-size={video_width},{video_height}",
        f"--screenshot={abs_out_png}",
        file_url,
    ]
    proc = None
    try:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        proc.wait(timeout=15)
        return proc.returncode == 0 and os.path.exists(abs_out_png)
    except subprocess.TimeoutExpired:
        if proc is not None:
            _kill_proc_tree(proc)
        return False
    except Exception:
        if proc is not None:
            _kill_proc_tree(proc)
        return False
    finally:
        if os.path.exists(user_data_dir):
            try:
                shutil.rmtree(user_data_dir, ignore_errors=True)
            except Exception:
                pass


def get_video_stream_info(video_path: str) -> tuple:
    """Inspects video file to get (duration_seconds, fps)."""
    dur, fps, _ = _probe_stream_info(video_path)
    return dur, fps


def render_captioned_video_dom(
    source_video_path: str,
    output_video_path: str,
    segments: list,
    style: dict,
    video_width: int = 1080,
    video_height: int = 1920,
    video_duration: float = None,
    encoder_mode: str = "gpu_nvenc",
    brightness: float = 1.0,
    contrast: float = 1.0,
    target_fps: float = None,
    video_quality: str = "crf18",
    video_clips: list = None,
    on_proc_ready=None,
    progress_callback=None,
    is_cancelled=None
) -> None:
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    browser_exe = get_browser_executable()

    video_width = max(2, int(video_width) & ~1)
    video_height = max(2, int(video_height) & ~1)

    # Canonical scale relative to 1920 reference height (1:1 with frontend captionScene.js)
    scale = video_height / 1920.0

    temp_dir = tempfile.mkdtemp(prefix="autocaption_dom_")

    try:
        probed_raw_dur, _, _ = _probe_stream_info(source_video_path)
        active_source_path = source_video_path
        if normalize_export_clips(video_clips, probed_raw_dur):
            trimmed_tmp = os.path.join(temp_dir, "trimmed_dom_source.mp4")
            render_trimmed_clean_video(
                source_video_path=source_video_path,
                output_video_path=trimmed_tmp,
                video_clips=video_clips,
                encoder_mode=encoder_mode,
                on_proc_ready=on_proc_ready,
                is_cancelled=is_cancelled,
            )
            if is_cancelled and is_cancelled():
                return
            active_source_path = trimmed_tmp

        probed_dur, native_fps, has_audio = _probe_stream_info(active_source_path)
        effective_duration = float(video_duration) if video_duration and float(video_duration) > 0.5 else probed_dur
        if effective_duration < probed_dur:
            effective_duration = probed_dur
        effective_fps = float(target_fps) if target_fps and float(target_fps) > 0 else native_fps
        source_video_path = active_source_path

        intervals = extract_timeline_intervals(segments, effective_duration)

        state_map = {}
        tasks_to_render = []
        frame_manifest = []

        for inter in intervals:
            html_str = generate_state_html(style, inter.get("words_data", []), video_width, video_height, scale)

            if html_str not in state_map:
                state_idx = len(state_map)
                html_path = os.path.join(temp_dir, f"state_{state_idx:04d}.html")
                png_path = os.path.join(temp_dir, f"state_{state_idx:04d}.png")

                with open(html_path, "w", encoding="utf-8") as f:
                    f.write(html_str)

                state_map[html_str] = png_path
                tasks_to_render.append((browser_exe, html_path, png_path, video_width, video_height))

            frame_manifest.append({
                "path": state_map[html_str],
                "duration": inter["duration"]
            })

        completed_count = 0
        total_tasks = len(tasks_to_render)

        executor = ThreadPoolExecutor(max_workers=min(4, os.cpu_count() or 4))
        try:
            futures = [
                executor.submit(capture_single_snapshot, t[0], t[1], t[2], t[3], t[4])
                for t in tasks_to_render
            ]
            for f in as_completed(futures):
                if is_cancelled and is_cancelled():
                    executor.shutdown(wait=False, cancel_futures=True)
                    return
                try:
                    f.result()
                except Exception:
                    pass
                completed_count += 1
                if progress_callback and total_tasks > 0:
                    pct = int(completed_count / total_tasks * 50)
                    progress_callback(pct)
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

        if is_cancelled and is_cancelled():
            return

        concat_txt = os.path.join(temp_dir, "concat_frames.txt")
        def _escape_ffconcat(p: str) -> str:
            return p.replace("\\", "/").replace("'", "'\\''")

        with open(concat_txt, "w", encoding="utf-8") as f:
            f.write("ffconcat version 1.0\n")
            for item in frame_manifest:
                clean_p = _escape_ffconcat(item["path"])
                f.write(f"file '{clean_p}'\n")
                f.write(f"duration {max(0.03, item['duration']):.3f}\n")
            last_p = _escape_ffconcat(frame_manifest[-1]["path"])
            f.write(f"file '{last_p}'\n")

        is_audio_only = not has_real_video_stream(source_video_path)

        def build_encode_cmd(use_nvenc: bool) -> list:
            cq_val = _resolve_quality_str(video_quality, "20")
            crf_val = _resolve_quality_str(video_quality, "18")
            codec_args = (
                ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", cq_val]
                if use_nvenc
                else ["-c:v", "libx264", "-preset", "fast", "-crf", crf_val]
            )
            color_args = [
                "-pix_fmt", "yuv420p",
                "-colorspace", "bt709",
                "-color_primaries", "bt709",
                "-color_trc", "bt709",
                "-color_range", "tv",
            ]
            if is_audio_only:
                filter_complex = (
                    f"[1:v]scale={video_width}:{video_height}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv,crop={video_width}:{video_height}[bg]; "
                    f"[2:v]fps=fps={effective_fps},format=rgba[fg]; "
                    f"[bg][fg]overlay=0:0:eof_action=pass:repeatlast=1[outv]"
                )
                return [
                    ffmpeg_exe, "-nostdin", "-y",
                    "-i", source_video_path,
                    "-f", "lavfi",
                    "-i", f"color=c=white:s={video_width}x{video_height}:r={effective_fps}:d={effective_duration}",
                    "-f", "concat", "-safe", "0", "-i", concat_txt,
                    "-filter_complex", filter_complex,
                    "-map", "[outv]",
                    "-map", "0:a?",
                    "-shortest",
                    *color_args,
                    *codec_args,
                    "-c:a", "aac", "-b:a", "192k",
                    output_video_path,
                ]

            bg_filters = [
                f"scale={video_width}:{video_height}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv",
                f"crop={video_width}:{video_height}",
            ]
            if target_fps and float(target_fps) > 0:
                bg_filters.append(f"fps={float(target_fps)}")
            eq_parts = []
            if brightness is not None and abs(brightness - 1.0) > 0.01:
                eq_parts.append(f"brightness={round(brightness - 1.0, 3)}")
            if contrast is not None and abs(contrast - 1.0) > 0.01:
                eq_parts.append(f"contrast={round(contrast, 3)}")
            if eq_parts:
                bg_filters.append(f"eq={':'.join(eq_parts)}")
            bg_filter_str = ",".join(bg_filters)

            filter_complex = (
                f"[0:v]{bg_filter_str}[bg]; "
                f"[1:v]fps=fps={effective_fps},format=rgba[fg]; "
                f"[bg][fg]overlay=0:0:eof_action=pass:repeatlast=1[outv]"
            )
            audio_args = ["-c:a", "aac", "-b:a", "192k"] if has_audio else ["-an"]
            return [
                ffmpeg_exe, "-nostdin", "-y",
                "-i", source_video_path,
                "-f", "concat", "-safe", "0", "-i", concat_txt,
                "-filter_complex", filter_complex,
                "-map", "[outv]",
                "-map", "0:a?",
                *color_args,
                *codec_args,
                *audio_args,
                output_video_path,
            ]

        def _run_encode(cmd_args: list):
            p = subprocess.Popen(
                cmd_args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            if on_proc_ready:
                try:
                    on_proc_ready(p)
                except Exception:
                    pass
            _, stderr_out = p.communicate()
            return p.returncode, stderr_out

        use_gpu = (encoder_mode == "gpu_nvenc")
        rc, stderr_out = _run_encode(build_encode_cmd(use_gpu))

        if is_cancelled and is_cancelled():
            if os.path.exists(output_video_path):
                try:
                    os.remove(output_video_path)
                except Exception:
                    pass
            return

        if rc != 0 and use_gpu:
            rc, stderr_out = _run_encode(build_encode_cmd(False))
            if is_cancelled and is_cancelled():
                if os.path.exists(output_video_path):
                    try:
                        os.remove(output_video_path)
                    except Exception:
                        pass
                return

        if rc != 0:
            if os.path.exists(output_video_path):
                try:
                    os.remove(output_video_path)
                except Exception:
                    pass
            raise RuntimeError(f"FFmpeg render error: {stderr_out}")

        if progress_callback:
            progress_callback(100)

    finally:
        try:
            shutil.rmtree(temp_dir, ignore_errors=True)
        except Exception:
            pass
