import os
import sys
import re
import uuid
import subprocess
import tempfile
import time
import json
import threading
import imageio_ffmpeg
from font_library import resolve_and_stage_font_for_render

FONTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "storage", "fonts")

FONT_NAME_MAP = {
    "Montserrat": "Montserrat Black",
    "Russo One": "Russo One",
    "Outfit": "Outfit",
    "Bebas Neue": "Bebas Neue",
    "Bangers": "Bangers",
    "Plus Jakarta Sans": "Plus Jakarta Sans",
    "Inter": "Inter SemiBold"
}

def get_video_stream_info(path: str):
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    dur = 10.0
    fps = 30.0
    has_audio = False
    try:
        proc = subprocess.run(
            [ffmpeg_exe, "-hide_banner", "-i", path],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            stdin=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15
        )
        out = proc.stderr or ""
        dur_m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.?\d*)", out)
        if dur_m:
            h, m, s = dur_m.groups()
            dur = int(h) * 3600 + int(m) * 60 + float(s)
        fps_m = re.search(r"(\d+(?:\.\d+)?)\s*(?:fps|tbr)", out)
        if fps_m:
            fps = float(fps_m.group(1))
        if re.search(r"Stream\s+#\d+:\d+.*:\s*Audio:", out, re.IGNORECASE) or "Audio:" in out:
            has_audio = True
    except Exception:
        pass
    return dur, fps, has_audio


def has_real_video_stream(path: str) -> bool:
    audio_exts = {".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".wma"}
    _, ext = os.path.splitext((path or "").lower())
    if ext in audio_exts:
        return False
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    try:
        proc = subprocess.run(
            [ffmpeg_exe, "-hide_banner", "-i", path],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            stdin=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15
        )
        out = proc.stderr or ""
        for line in out.splitlines():
            if "Video:" in line and "attached pic" not in line.lower():
                return True
        return False
    except Exception:
        return True


def _prune_debug_dir(debug_dir: str, keep_count: int = 20, max_files: int = None):
    try:
        if not os.path.isdir(debug_dir):
            return
        limit = max_files if max_files is not None else keep_count
        files = []
        for fn in os.listdir(debug_dir):
            fp = os.path.join(debug_dir, fn)
            if os.path.isfile(fp) and fn != ".gitkeep":
                files.append((os.path.getmtime(fp), fp))
        if len(files) > limit:
            files.sort(key=lambda x: x[0])
            for _, fp in files[:-limit]:
                try:
                    os.remove(fp)
                except Exception:
                    pass
    except Exception:
        pass


def escape_ass_text(text: str) -> str:
    if not text:
        return ""
    s = str(text).replace("\r\n", "\n").replace("\r", "\n")
    s = s.replace("\\", "\\\u2060")
    s = s.replace("{", "｛").replace("}", "｝")
    s = s.replace("\n", "\\N")
    return s


def parse_color_to_ass_parts(color_str: str, opacity_pct: float = 100.0, default_alpha_hex: str = "00") -> tuple:
    """Parses CSS hex/rgb/rgba into 6-digit ASS BGR color (&HBBGGRR&), override alpha (&HAA&), and 0..255 ASS alpha."""
    scale_op = max(0.0, min(1.0, float(opacity_pct) / 100.0))
    try:
        default_a_int = max(0, min(255, int(str(default_alpha_hex or "00"), 16)))
    except ValueError:
        default_a_int = 0
    default_op = 1.0 - (default_a_int / 255.0)

    if not color_str:
        ass_a = max(0, min(255, int(round((1.0 - (default_op * scale_op)) * 255))))
        return "&HFFFFFF&", f"&H{ass_a:02X}&", ass_a

    val = str(color_str).strip()
    if val.lower() == "transparent":
        return "&H000000&", "&HFF&", 255

    rgba_m = re.match(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)", val, re.IGNORECASE)
    if rgba_m:
        r_i = max(0, min(255, int(rgba_m.group(1))))
        g_i = max(0, min(255, int(rgba_m.group(2))))
        b_i = max(0, min(255, int(rgba_m.group(3))))
        base_op = max(0.0, min(1.0, float(rgba_m.group(4)))) if rgba_m.group(4) is not None else default_op
        ass_a = max(0, min(255, int(round((1.0 - (base_op * scale_op)) * 255))))
        return f"&H{b_i:02X}{g_i:02X}{r_i:02X}&", f"&H{ass_a:02X}&", ass_a

    hex_val = val.lstrip("#")
    if len(hex_val) == 3:
        hex_val = "".join([c * 2 for c in hex_val])

    try:
        if len(hex_val) == 8:
            r_i = int(hex_val[0:2], 16)
            g_i = int(hex_val[2:4], 16)
            b_i = int(hex_val[4:6], 16)
            base_op = int(hex_val[6:8], 16) / 255.0
            ass_a = max(0, min(255, int(round((1.0 - (base_op * scale_op)) * 255))))
            return f"&H{b_i:02X}{g_i:02X}{r_i:02X}&", f"&H{ass_a:02X}&", ass_a

        if len(hex_val) == 6:
            r_i = int(hex_val[0:2], 16)
            g_i = int(hex_val[2:4], 16)
            b_i = int(hex_val[4:6], 16)
            ass_a = max(0, min(255, int(round((1.0 - (default_op * scale_op)) * 255))))
            return f"&H{b_i:02X}{g_i:02X}{r_i:02X}&", f"&H{ass_a:02X}&", ass_a
    except ValueError:
        pass

    ass_a = max(0, min(255, int(round((1.0 - (default_op * scale_op)) * 255))))
    return "&HFFFFFF&", f"&H{ass_a:02X}&", ass_a


def hex_to_ass_color(hex_str: str, alpha_hex: str = "00") -> str:
    bgr_tag, _, ass_a_int = parse_color_to_ass_parts(hex_str, opacity_pct=100.0, default_alpha_hex=alpha_hex)
    return f"&H{ass_a_int:02X}{bgr_tag[2:-1]}&"

def format_ass_timestamp(seconds: float) -> str:
    total_ms = int(round(seconds * 100))
    cs = total_ms % 100
    total_s = total_ms // 100
    s = total_s % 60
    total_m = total_s // 60
    m = total_m % 60
    h = total_m // 60
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

def get_word_display_intervals(segment: dict, max_end: float = None) -> list:
    words = segment.get("words", [])
    if not words:
        return []

    intervals = []
    seg_start = float(segment.get("start", 0))
    seg_end = float(segment.get("end", seg_start))
    if max_end is not None:
        seg_end = min(seg_end, max_end)
    n_words = len(words)

    for i, w in enumerate(words):
        w_start = float(w.get("start", seg_start))
        if max_end is not None and w_start >= max_end:
            continue
        if i + 1 < n_words:
            next_start = float(words[i + 1].get("start", w_start))
            w_end = min(seg_end, max(w_start + 0.05, next_start))
        else:
            w_end = max(w_start + 0.05, seg_end)
            if max_end is not None:
                w_end = min(w_end, max_end)
        if w_end <= w_start:
            continue

        intervals.append({
            "active_index": i,
            "start": w_start,
            "end": w_end
        })
    return intervals


def build_animation_tags(
    anim_type: str,
    duration_ms: int,
    org_x: int,
    org_y: int,
    emphasis_scale: float = 1.0,
    bounce_px: int = 10,
    is_emphasized: bool = False,
    allow_move: bool = False,
    base_blur: float = 0.0,
    inactive_alpha_int: int = 0,
    shad_alpha_int: int = 0,
    has_shadow: bool = False
) -> str:
    anim_type = (anim_type or "pop").lower()
    emph_mult = max(1.0, float(emphasis_scale)) if is_emphasized else 1.0

    if anim_type == "none":
        if is_emphasized and emph_mult > 1.01:
            sc = int(round(100 * emph_mult))
            return f"\\fscx{sc}\\fscy{sc}"
        return ""

    dur = max(40, duration_ms)
    p1 = max(10, int(dur * 0.25))
    p2 = max(20, int(dur * 0.50))
    p3 = max(30, int(dur * 0.75))
    b_sc = int(round(100 * emph_mult))

    if anim_type == "pop":
        s1 = int(round(111 * emph_mult))
        s2 = int(round(116 * emph_mult))
        return (
            f"\\fscx{b_sc}\\fscy{b_sc}"
            f"\\t(0,{p1},\\fscx{s1}\\fscy{s1})"
            f"\\t({p1},{p2},\\fscx{s2}\\fscy{s2})"
            f"\\t({p2},{p3},\\fscx{s1}\\fscy{s1})"
            f"\\t({p3},{dur},\\fscx{b_sc}\\fscy{b_sc})"
        )

    if anim_type == "bounce":
        s1 = int(round(106 * emph_mult))
        s2 = int(round(110 * emph_mult))
        if allow_move and bounce_px > 0:
            up_y = int(round(org_y - bounce_px))
            return (
                f"\\move({org_x},{org_y},{org_x},{up_y},0,{p2})"
                f"\\fscx{b_sc}\\fscy{b_sc}"
                f"\\t(0,{p2},\\fscx{s2}\\fscy{s2})"
                f"\\t({p2},{dur},\\fscx{b_sc}\\fscy{b_sc})"
            )
        return (
            f"\\fscx{b_sc}\\fscy{b_sc}\\frz0"
            f"\\t(0,{p1},\\fscx{s1}\\fscy{s1}\\frz1)"
            f"\\t({p1},{p2},\\fscx{s2}\\fscy{s2}\\frz0)"
            f"\\t({p2},{p3},\\fscx{s1}\\fscy{s1}\\frz-1)"
            f"\\t({p3},{dur},\\fscx{b_sc}\\fscy{b_sc}\\frz0)"
        )

    if anim_type == "karaoke":
        sc = int(round(106 * emph_mult))
        return f"\\fscx{sc}\\fscy{sc}"

    if anim_type == "glow":
        peak_blur = round(max(base_blur, 2.0) * 1.6, 1)
        end_blur = round(max(base_blur, 0.5), 1)
        sc = int(round(105 * emph_mult))
        return f"\\fscx{sc}\\fscy{sc}\\blur{peak_blur}\\t(0,{dur},\\blur{end_blur})"

    if anim_type == "fade":
        fade_in = min(160, max(40, int(dur * 0.45)))
        sc_tag = f"\\fscx{b_sc}\\fscy{b_sc}" if b_sc != 100 else ""
        # Start seamlessly from the preset's inactive alpha (avoid dimming flicker on 85% presets); fade from 45% when solid 100%
        start_a = inactive_alpha_int if inactive_alpha_int > 2 else 0x8C
        if has_shadow:
            start_shad_a = max(
                shad_alpha_int,
                min(255, int(round((1.0 - (1.0 - shad_alpha_int / 255.0) * (1.0 - start_a / 255.0)) * 255))),
            )
            return (
                f"{sc_tag}\\1a&H{start_a:02X}&\\3a&H{start_a:02X}&\\4a&H{start_shad_a:02X}&"
                f"\\t(0,{fade_in},\\1a&H00&\\3a&H00&\\4a&H{shad_alpha_int:02X}&)"
            )
        return f"{sc_tag}\\alpha&H{start_a:02X}&\\t(0,{fade_in},\\alpha&H00&)"

    return ""


def _build_rounded_rect_ass_path(x: float, y: float, w: float, h: float, r: float) -> str:
    r = max(0.0, min(r, w / 2.0, h / 2.0))
    x0, y0 = round(x, 1), round(y, 1)
    x1, y1 = round(x + w, 1), round(y + h, 1)
    if r < 1.0:
        return f"m {x0} {y0} l {x1} {y0} {x1} {y1} {x0} {y1}"
    k = r * 0.55228475
    return (
        f"m {round(x0 + r, 1)} {y0} "
        f"l {round(x1 - r, 1)} {y0} "
        f"b {round(x1 - r + k, 1)} {y0} {x1} {round(y0 + r - k, 1)} {x1} {round(y0 + r, 1)} "
        f"l {x1} {round(y1 - r, 1)} "
        f"b {x1} {round(y1 - r + k, 1)} {round(x1 - r + k, 1)} {y1} {round(x1 - r, 1)} {y1} "
        f"l {round(x0 + r, 1)} {y1} "
        f"b {round(x0 + r - k, 1)} {y1} {x0} {round(y1 - r + k, 1)} {x0} {round(y1 - r, 1)} "
        f"l {x0} {round(y0 + r, 1)} "
        f"b {x0} {round(y0 + r - k, 1)} {round(x0 + r - k, 1)} {y0} {round(x0 + r, 1)} {y0}"
    )


def generate_ass_subtitle(
    segments: list,
    style: dict,
    video_width: int = 1080,
    video_height: int = 1920,
    preview_base_width: float = 1080.0,
    preview_metrics: dict = None
) -> str:
    video_width = max(2, (int(video_width) // 2) * 2)
    video_height = max(2, (int(video_height) // 2) * 2)
    metrics = preview_metrics or {}

    # Canonical typography scale matching captionScene.js (height / 1920.0)
    font_scale = video_height / 1920.0

    # Coordinate scale for measured word boxes (from preview_metrics container dimensions)
    passed_w = float(metrics.get("container_width", 0) or 0)
    passed_h = float(metrics.get("container_height", 0) or 0)
    coord_scale_x = (video_width / passed_w) if passed_w > 0 else (video_width / 1080.0)
    coord_scale_y = (video_height / passed_h) if passed_h > 0 else font_scale

    raw_font_family = str(style.get("fontFamily", "Montserrat")).replace(",", " ").replace("\n", " ").replace("\r", " ").strip()
    font_res = resolve_and_stage_font_for_render(
        font_family=raw_font_family,
        font_weight=str(style.get("fontWeight", "900") or "900"),
        font_style=str(style.get("fontStyle", "normal") or "normal"),
    )
    font_family = font_res["ass_font_name"]

    raw_font_size = float(style.get("fontSize", 34))
    ass_font_size = max(8, int(round(raw_font_size * font_scale)))

    pri_bgr, pri_a_tag, pri_a_int = parse_color_to_ass_parts(style.get("primaryColor", "#FFFFFF"))
    act_bgr, act_a_tag, act_a_int = parse_color_to_ass_parts(style.get("activeColor", "#FFE600"))
    emph_bgr, emph_a_tag, emph_a_int = parse_color_to_ass_parts(style.get("emphasisColor", "#00FF66"))
    pri_col = hex_to_ass_color(style.get("primaryColor", "#FFFFFF"))
    act_col = hex_to_ass_color(style.get("activeColor", "#FFE600"))
    inactive_opacity = max(15.0, min(100.0, float(style.get("inactiveOpacity", 100) if style.get("inactiveOpacity") is not None else 100)))
    inactive_alpha_int = max(0, min(255, int(round((1.0 - (inactive_opacity / 100.0)) * 255))))
    auto_emphasis_enabled = bool(style.get("autoEmphasisEnabled", False))
    active_highlight_enabled = bool(style.get("activeHighlightEnabled", True))
    emphasis_mode = str(style.get("emphasisMode", "active_only")).lower()
    emphasis_scale = float(style.get("emphasisScale", 1.15) or 1.15)

    # Stroke Outline
    stroke_enabled = style.get("strokeEnabled", True)
    stroke_col = hex_to_ass_color(style.get("strokeColor", "#000000"))
    raw_stroke = float(style.get("strokeWidth", 6)) if stroke_enabled else 0.0
    ass_stroke_width = max(1, int(round((raw_stroke / 2.0) * font_scale))) if raw_stroke > 0 else 0

    # Directional Drop Shadow (supports crisp hard shadows when offset != 0)
    shadow_enabled = style.get("shadowEnabled", True)
    raw_shadow = float(style.get("shadowBlur", 8)) if shadow_enabled else 0.0
    raw_shadow_col = str(style.get("shadowColor", "#000000") if shadow_enabled else "transparent")
    shad_bgr, shad_a_tag, shad_a_int = parse_color_to_ass_parts(raw_shadow_col, default_alpha_hex="30")
    shadow_col = hex_to_ass_color(raw_shadow_col, alpha_hex="30")

    # Scaled Letter-spacing
    css_letter_spacing = float(style.get("letterSpacing", 1.0 if raw_font_family == "Bebas Neue" else -0.5))
    ass_spacing = int(round(css_letter_spacing * font_scale))

    # Shadow offset & blur
    shadow_offset_y_css = float(style.get("shadowOffsetY", 4.0 if raw_shadow > 0 else 0.0))
    shadow_offset_x_css = float(style.get("shadowOffsetX", 0.0))
    shadow_offset_y = int(round(shadow_offset_y_css * font_scale))
    shadow_offset_x = int(round(shadow_offset_x_css * font_scale))
    ass_blur = max(0.0, round(raw_shadow * 0.35 * font_scale, 2)) if raw_shadow > 0 else 0.0

    # Outer Glow (Separated onto Layer 1 halo when enabled)
    glow_enabled = bool(style.get("glowEnabled", False))
    raw_glow = float(style.get("glowBlur", 14)) if glow_enabled else 0.0
    raw_glow_col = str(style.get("glowColor", "#38BDF8"))
    glow_bgr, glow_a_tag, glow_a_int = parse_color_to_ass_parts(raw_glow_col)
    glow_blur = max(1.0, round(raw_glow * 0.45 * font_scale, 2)) if (glow_enabled and raw_glow > 0) else 0.0

    has_shadow = bool(
        shadow_enabled
        and raw_shadow_col.lower() != "transparent"
        and (raw_shadow > 0 or shadow_offset_x != 0 or shadow_offset_y != 0)
    )

    if inactive_alpha_int > 0:
        if has_shadow:
            inact_shad_op = (1.0 - shad_a_int / 255.0) * (inactive_opacity / 100.0)
            inact_shad_a_int = max(0, min(255, int(round((1.0 - inact_shad_op) * 255))))
            inactive_alpha_tag = f"\\alpha&H{inactive_alpha_int:02X}&\\4a&H{inact_shad_a_int:02X}&"
        else:
            inactive_alpha_tag = f"\\alpha&H{inactive_alpha_int:02X}&"
    else:
        inactive_alpha_tag = ""

    inact_glow_op = (1.0 - glow_a_int / 255.0) * (inactive_opacity / 100.0)
    inact_glow_a_int = max(0, min(255, int(round((1.0 - inact_glow_op) * 255))))

    # Background Pill settings (override tags MUST use 6-digit BGR + explicit \1a/\3a for libass)
    bg_enabled = bool(style.get("backgroundEnabled", False))
    raw_bg_col = str(style.get("backgroundColor", "#0F172A"))
    bg_opacity = float(style.get("backgroundOpacity", 85) if style.get("backgroundOpacity") is not None else 85)
    bg_bgr, bg_a_tag, bg_a_int = parse_color_to_ass_parts(raw_bg_col, opacity_pct=bg_opacity)
    bg_pad_x = float(style.get("backgroundPaddingX", style.get("backgroundPadding", 16)) or 0) * font_scale
    bg_pad_y = float(style.get("backgroundPaddingY", style.get("backgroundPadding", 8)) or 0) * font_scale
    bg_radius = float(style.get("borderRadius", 12) or 0) * font_scale
    bg_border_enabled = bool(style.get("backgroundBorderEnabled", False))
    bg_border_w = max(0, int(round(float(style.get("backgroundBorderWidth", 0) or 0) * font_scale))) if bg_border_enabled else 0
    bg_bord_bgr, bg_bord_a_tag, _ = parse_color_to_ass_parts(str(style.get("backgroundBorderColor", "transparent")))

    pos_x = int(round(video_width * (float(style.get("positionX", 50)) / 100.0)))
    pos_y = int(round(video_height * (float(style.get("positionY", 74)) / 100.0)))

    text_transform = str(style.get("textTransform", "uppercase")).strip().lower()
    anim_type = style.get("animationType", "pop")
    bounce_px = max(2, int(round(10 * font_scale)))

    # Suppress synthetic bold when matched font face already provides the target weight
    ass_bold_flag = int(font_res["ass_bold_flag"])

    # Italic styling
    is_italic = style.get("fontStyle") == "italic"
    ass_italic_flag = -1 if is_italic else 0
    italic_tag = "\\i1" if is_italic else ""

    def transform_word(txt: str) -> str:
        txt = (txt or "").strip()
        if text_transform == "uppercase":
            return txt.upper()
        if text_transform == "capitalize":
            return txt.capitalize()
        if text_transform == "lowercase":
            return txt.lower()
        return txt

    # Native Single-Layer Style with stroke and drop-shadow
    ass_shadow_depth = int(round(max(abs(shadow_offset_x), abs(shadow_offset_y), 1 if has_shadow else 0))) if has_shadow else 0
    back_col = shadow_col if has_shadow else "&H00000000&"
    blur_tag = f"\\blur{ass_blur}" if ass_blur > 0 else ""
    shad_tag = f"\\xshad{shadow_offset_x}\\yshad{shadow_offset_y}" if has_shadow else "\\xshad0\\yshad0"

    ass_content = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {video_width}",
        f"PlayResY: {video_height}",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: MainStyle,{font_family},{ass_font_size},{pri_col},{act_col},{stroke_col},{back_col},{ass_bold_flag},{ass_italic_flag},0,0,100,100,{ass_spacing},0,1,{ass_stroke_width},{ass_shadow_depth},5,0,0,0,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    ]

    valid_segments = [s for s in (segments or []) if isinstance(s, dict) and s.get("words")]
    for seg_idx, seg in enumerate(valid_segments):
        words = seg.get("words", [])
        n_words = len(words)
        next_seg_start = float(valid_segments[seg_idx + 1].get("start", 1e9)) if seg_idx + 1 < len(valid_segments) else None
        intervals = get_word_display_intervals(seg, max_end=next_seg_start)
        if not intervals:
            continue

        # Unified Line-Stream Architecture (Natural Font Kerning & Tight Spacing)
        measured_lines = seg.get("measured_lines")
        if measured_lines and isinstance(measured_lines, list) and len(measured_lines) > 0:
            lines = []
            for line_indices in measured_lines:
                lw = [words[i] for i in line_indices if 0 <= i < n_words]
                if lw:
                    lines.append(lw)
            if not lines:
                lines = [words]
        else:
            mid = (n_words + 1) // 2
            lines = [words[:mid], words[mid:]] if n_words > 3 else [words]

        num_lines = len(lines)
        measured_offsets = seg.get("measured_line_offsets")
        if measured_offsets and isinstance(measured_offsets, list) and len(measured_offsets) == num_lines:
            y_offsets = [int(round(pos_y + (measured_offsets[i] * coord_scale_y))) for i in range(num_lines)]
        else:
            fallback_line_h = int(round(ass_font_size * float(style.get("lineHeight", 1.02))))
            y_offsets = [int(round(pos_y + (i - (num_lines - 1) / 2.0) * fallback_line_h)) for i in range(num_lines)]

        text_align = style.get("textAlign", "center")
        align_num = 4 if text_align == "left" else (6 if text_align == "right" else 5)

        word_boxes = seg.get("measured_word_boxes") or []
        box_map = {b.get("index"): b for b in word_boxes if isinstance(b, dict) and "index" in b}
        has_boxes = (len(box_map) >= n_words and all(i in box_map for i in range(n_words)))

        # Emit Layer 0 Background Pill vector drawing if enabled (uses DOM boxes when available,
        # or falls back to deterministic typography box estimation for headless ASS renders)
        if bg_enabled and raw_bg_col.lower() != "transparent" and bg_opacity > 0:
            if has_boxes:
                min_x = min(pos_x + (float(b.get("center_x", 0)) - float(b.get("width", 0)) / 2.0) * coord_scale_x for b in box_map.values())
                max_x = max(pos_x + (float(b.get("center_x", 0)) + float(b.get("width", 0)) / 2.0) * coord_scale_x for b in box_map.values())
                min_y = min(pos_y + (float(b.get("center_y", 0)) - float(b.get("height", 0)) / 2.0) * coord_scale_y for b in box_map.values())
                max_y = max(pos_y + (float(b.get("center_y", 0)) + float(b.get("height", 0)) / 2.0) * coord_scale_y for b in box_map.values())
            else:
                narrow_chars = set("iIl1.,!|':; ")
                wide_chars = set("MWmw@#%&")
                max_line_w = 0.0
                for lw in lines:
                    line_txt = " ".join(
                        transform_word((w.get("word", "") if isinstance(w, dict) else str(w)).strip())
                        for w in lw
                    )
                    est_line_w = 0.0
                    for ch in line_txt:
                        if ch == " ":
                            est_line_w += ass_font_size * 0.30
                        elif ch in narrow_chars:
                            est_line_w += ass_font_size * 0.34 + max(0.0, ass_spacing)
                        elif ch in wide_chars:
                            est_line_w += ass_font_size * 0.78 + max(0.0, ass_spacing)
                        else:
                            est_line_w += ass_font_size * 0.58 + max(0.0, ass_spacing)
                    if est_line_w > max_line_w:
                        max_line_w = est_line_w
                max_container_w = video_width * (float(style.get("containerWidthPercent", 90)) / 100.0)
                est_w = min(max_container_w, max(ass_font_size * 1.2, max_line_w))
                if text_align == "left":
                    min_x = float(pos_x)
                    max_x = float(pos_x) + est_w
                elif text_align == "right":
                    min_x = float(pos_x) - est_w
                    max_x = float(pos_x)
                else:
                    min_x = float(pos_x) - est_w / 2.0
                    max_x = float(pos_x) + est_w / 2.0
                min_y = float(min(y_offsets)) - ass_font_size * 0.56
                max_y = float(max(y_offsets)) + ass_font_size * 0.56

            pill_x = max(0.0, min(float(video_width - 4), min_x - bg_pad_x))
            pill_y = max(0.0, min(float(video_height - 4), min_y - bg_pad_y))
            pill_w = min(max(4.0, (max_x - min_x) + bg_pad_x * 2.0), max(4.0, float(video_width) - pill_x))
            pill_h = min(max(4.0, (max_y - min_y) + bg_pad_y * 2.0), max(4.0, float(video_height) - pill_y))
            pill_path = _build_rounded_rect_ass_path(pill_x, pill_y, pill_w, pill_h, bg_radius)
            seg_s_ts = format_ass_timestamp(intervals[0]["start"])
            seg_e_ts = format_ass_timestamp(intervals[-1]["end"])
            bord_tag = f"\\bord{bg_border_w}\\3c{bg_bord_bgr}\\3a{bg_bord_a_tag}" if bg_border_w > 0 else "\\bord0"
            ass_content.append(
                f"Dialogue: 0,{seg_s_ts},{seg_e_ts},MainStyle,,0,0,0,,{{\\an7\\pos(0,0)\\shad0{bord_tag}\\1c{bg_bgr}\\1a{bg_a_tag}\\p1}}{pill_path}{{\\p0}}"
            )

        def _resolve_word_colors(w_obj: dict) -> tuple:
            is_e = bool(w_obj.get("isEmphasized", False)) if isinstance(w_obj, dict) else False
            if is_e and auto_emphasis_enabled:
                active_tuple = (emph_bgr, emph_a_tag, emph_a_int)
            elif active_highlight_enabled:
                active_tuple = (act_bgr, act_a_tag, act_a_int)
            else:
                active_tuple = (pri_bgr, pri_a_tag, pri_a_int)
            inact_bgr_val = emph_bgr if (is_e and auto_emphasis_enabled and emphasis_mode == "always") else pri_bgr
            return is_e, active_tuple, inact_bgr_val

        def _build_fade_in_color_tag(inact_bgr_val: str, active_bgr_val: str, dur_ms: int) -> str:
            if str(anim_type).lower() != "fade" or inact_bgr_val == active_bgr_val:
                return f"\\c{active_bgr_val}"
            fade_in_ms = min(160, max(40, int(max(40, dur_ms) * 0.45)))
            return f"\\c{inact_bgr_val}\\t(0,{fade_in_ms},\\c{active_bgr_val})"

        def _build_fade_out_tail_tag(prev_act_bgr: str, inact_bgr_val: str, dur_ms: int) -> str:
            col_changed = bool(prev_act_bgr and inact_bgr_val and prev_act_bgr != inact_bgr_val)
            if inactive_alpha_int <= 0 and not col_changed:
                return f"\\c{inact_bgr_val}"
            fade_out_ms = min(160, max(40, int(dur_ms)))
            col_target = f"\\c{inact_bgr_val}" if col_changed else ""
            if has_shadow:
                end_a = f"{inactive_alpha_int:02X}"
                return (
                    f"\\c{prev_act_bgr}\\1a&H00&\\3a&H00&\\4a&H{shad_a_int:02X}&"
                    f"\\t(0,{fade_out_ms},{col_target}\\1a&H{end_a}&\\3a&H{end_a}&\\4a&H{inact_shad_a_int:02X}&)"
                )
            return (
                f"\\c{prev_act_bgr}\\alpha&H00&"
                f"\\t(0,{fade_out_ms},{col_target}\\alpha&H{inactive_alpha_int:02X}&)"
            )

        if has_boxes:
            # PURE ANCHORED PER-WORD RENDERING (100% PREVIEW PARITY)
            is_fade_mode = (str(anim_type or "").lower() == "fade")
            for interval_idx, interval in enumerate(intervals):
                act_idx = interval["active_index"]
                prev_act_idx = intervals[interval_idx - 1]["active_index"] if (is_fade_mode and interval_idx > 0) else -1
                start_ts = format_ass_timestamp(interval["start"])
                end_ts = format_ass_timestamp(interval["end"])
                dur_ms = int((interval["end"] - interval["start"]) * 1000)

                for w_idx, w in enumerate(words):
                    b = box_map[w_idx]
                    word_x = int(round(pos_x + (float(b.get("center_x", 0)) * coord_scale_x)))
                    word_y = int(round(pos_y + (float(b.get("center_y", 0)) * coord_scale_y)))
                    raw_txt = (w.get("word", "") if isinstance(w, dict) else str(w)).strip()
                    word_txt = escape_ass_text(transform_word(raw_txt))
                    is_active = (w_idx == act_idx)
                    is_emph, (target_bgr, target_a_tag, target_a_int), inact_bgr_val = _resolve_word_colors(w)

                    if is_active:
                        anim_tag = build_animation_tags(
                            anim_type, dur_ms, word_x, word_y,
                            emphasis_scale=emphasis_scale,
                            bounce_px=bounce_px,
                            is_emphasized=(is_emph and auto_emphasis_enabled),
                            allow_move=True,
                            base_blur=glow_blur,
                            inactive_alpha_int=inactive_alpha_int,
                            shad_alpha_int=shad_a_int,
                            has_shadow=has_shadow
                        )

                        if glow_enabled and glow_blur > 0:
                            ass_content.append(
                                f"Dialogue: 1,{start_ts},{end_ts},MainStyle,,0,0,0,,{{\\an5\\pos({word_x},{word_y})\\org({word_x},{word_y})\\bord0\\shad0\\1c{glow_bgr}\\1a{glow_a_tag}\\blur{glow_blur}{italic_tag}{anim_tag}}}{word_txt}"
                            )
                        pos_tag = "" if (anim_type == "bounce" and "\\move(" in anim_tag) else f"\\pos({word_x},{word_y})"
                        col_a_tag = f"\\1a{target_a_tag}" if (target_a_int > 0 and "\\alpha" not in anim_tag and "\\1a" not in anim_tag) else ""
                        col_fade_tag = _build_fade_in_color_tag(inact_bgr_val, target_bgr, dur_ms)
                        ass_content.append(
                            f"Dialogue: 2,{start_ts},{end_ts},MainStyle,,0,0,0,,{{\\an5{pos_tag}\\org({word_x},{word_y}){col_fade_tag}{col_a_tag}{italic_tag}{blur_tag}{shad_tag}{anim_tag}}}{word_txt}"
                        )
                    elif w_idx == prev_act_idx:
                        tail_tags = _build_fade_out_tail_tag(target_bgr, inact_bgr_val, dur_ms)
                        if glow_enabled and glow_blur > 0:
                            fade_out_ms = min(160, max(40, int(dur_ms)))
                            ass_content.append(
                                f"Dialogue: 1,{start_ts},{end_ts},MainStyle,,0,0,0,,{{\\an5\\pos({word_x},{word_y})\\bord0\\shad0\\1c{glow_bgr}\\1a{glow_a_tag}\\t(0,{fade_out_ms},\\1a&H{inact_glow_a_int:02X}&)\\blur{glow_blur}{italic_tag}}}{word_txt}"
                            )
                        ass_content.append(
                            f"Dialogue: 1,{start_ts},{end_ts},MainStyle,,0,0,0,,{{\\an5\\pos({word_x},{word_y}){tail_tags}{italic_tag}{blur_tag}{shad_tag}}}{word_txt}"
                        )
                    else:
                        if glow_enabled and glow_blur > 0:
                            ass_content.append(
                                f"Dialogue: 1,{start_ts},{end_ts},MainStyle,,0,0,0,,{{\\an5\\pos({word_x},{word_y})\\bord0\\shad0\\1c{glow_bgr}\\1a&H{inact_glow_a_int:02X}&\\blur{glow_blur}{italic_tag}}}{word_txt}"
                            )
                        ass_content.append(
                            f"Dialogue: 1,{start_ts},{end_ts},MainStyle,,0,0,0,,{{\\an5\\pos({word_x},{word_y})\\c{inact_bgr_val}{inactive_alpha_tag}{italic_tag}{blur_tag}{shad_tag}}}{word_txt}"
                        )
        else:
            # Fallback line stream (if pre-measurement unavailable)
            is_fade_mode = (str(anim_type or "").lower() == "fade")
            for interval_idx, interval in enumerate(intervals):
                act_idx = interval["active_index"]
                prev_act_idx = intervals[interval_idx - 1]["active_index"] if (is_fade_mode and interval_idx > 0) else -1
                start_ts = format_ass_timestamp(interval["start"])
                end_ts = format_ass_timestamp(interval["end"])
                dur_ms = int((interval["end"] - interval["start"]) * 1000)

                global_counter = 0
                for line_idx, line_words in enumerate(lines):
                    line_y = y_offsets[line_idx]
                    tokens = []
                    for w in line_words:
                        cur_idx = global_counter
                        is_active = (cur_idx == act_idx)
                        is_prev_active = (cur_idx == prev_act_idx)
                        global_counter += 1

                        raw_txt = (w.get("word", "") if isinstance(w, dict) else str(w)).strip()
                        word_txt = escape_ass_text(transform_word(raw_txt))
                        is_emph, (target_bgr, _, _), inact_bgr_val = _resolve_word_colors(w)

                        if is_active:
                            anim_tag = build_animation_tags(
                                anim_type, dur_ms, pos_x, line_y,
                                emphasis_scale=emphasis_scale,
                                bounce_px=bounce_px,
                                is_emphasized=(is_emph and auto_emphasis_enabled),
                                allow_move=False,
                                base_blur=glow_blur,
                                inactive_alpha_int=inactive_alpha_int,
                                shad_alpha_int=shad_a_int,
                                has_shadow=has_shadow
                            )
                            has_anim_alpha = ("\\alpha" in anim_tag) or ("\\1a" in anim_tag)
                            if inactive_alpha_tag and not has_anim_alpha:
                                active_alpha_reset = f"\\alpha&H00&\\4a&H{shad_a_int:02X}&" if has_shadow else "\\alpha&H00&"
                            else:
                                active_alpha_reset = ""
                            col_fade_tag = _build_fade_in_color_tag(inact_bgr_val, target_bgr, dur_ms)
                            restore_tag = f"{{\\rMainStyle\\fsp{ass_spacing}{italic_tag}{blur_tag}{shad_tag}}}" if anim_tag else ""
                            tok = f"{{{col_fade_tag}{active_alpha_reset}{italic_tag}{anim_tag}}}{word_txt}{restore_tag}"
                        elif is_prev_active:
                            tail_tags = _build_fade_out_tail_tag(target_bgr, inact_bgr_val, dur_ms)
                            restore_tail = f"{{\\rMainStyle\\fsp{ass_spacing}{italic_tag}{blur_tag}{shad_tag}}}"
                            tok = f"{{{tail_tags}{italic_tag}}}{word_txt}{restore_tail}"
                        else:
                            tok = f"{{\\c{inact_bgr_val}{inactive_alpha_tag}{italic_tag}}}{word_txt}"
                        tokens.append(tok)

                    line_str = " ".join(tokens)
                    if glow_enabled and glow_blur > 0:
                        plain_str = " ".join(escape_ass_text(transform_word((w.get("word", "") if isinstance(w, dict) else str(w)).strip())) for w in line_words)
                        ass_content.append(
                            f"Dialogue: 1,{start_ts},{end_ts},MainStyle,,0,0,0,,{{\\an{align_num}\\pos({pos_x},{line_y})\\fsp{ass_spacing}\\bord0\\shad0\\1c{glow_bgr}\\1a{glow_a_tag}\\blur{glow_blur}{italic_tag}}}{plain_str}"
                        )
                    ass_content.append(
                        f"Dialogue: 2,{start_ts},{end_ts},MainStyle,,0,0,0,,{{\\an{align_num}\\pos({pos_x},{line_y})\\fsp{ass_spacing}{italic_tag}{blur_tag}{shad_tag}}}{line_str}"
                    )

    return "\n".join(ass_content)

def _run_ffmpeg_with_progress(
    cmd: list,
    duration: float,
    total_frames: int,
    native_fps: float,
    progress_callback=None,
    on_proc_ready=None,
    is_cancelled=None,
    status_prefix: str = "Rendering",
    initial_pct: int = 0,
):
    """Execute FFmpeg with safe UTF-8 pipe draining, cancellation, and progress updates."""
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )

    if on_proc_ready:
        try:
            on_proc_ready(proc)
        except Exception:
            pass

    stderr_lines = []

    def _drain_stderr(p):
        try:
            for err_line in iter(p.stderr.readline, ""):
                if not err_line:
                    break
                line_clean = err_line.strip()
                if line_clean:
                    stderr_lines.append(line_clean)
                    if len(stderr_lines) > 50:
                        stderr_lines.pop(0)
        except Exception:
            pass
        finally:
            try:
                p.stderr.close()
            except Exception:
                pass

    t_err = threading.Thread(target=_drain_stderr, args=(proc,), daemon=True)
    t_err.start()

    last_pct = initial_pct
    cur_frame = 0
    cur_fps = 0.0
    cur_speed = "1x"

    try:
        while True:
            if is_cancelled and is_cancelled():
                try:
                    proc.kill()
                    proc.wait(timeout=3)
                except Exception:
                    pass
                return proc, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, True

            line = proc.stdout.readline()
            if not line and proc.poll() is not None:
                break
            if not line:
                continue

            line = line.strip()
            if line.startswith("frame="):
                try:
                    cur_frame = int(line.split("=", 1)[1].strip())
                except Exception:
                    pass
            elif line.startswith("fps="):
                try:
                    cur_fps = float(line.split("=", 1)[1].strip())
                except Exception:
                    pass
            elif line.startswith("speed="):
                try:
                    cur_speed = line.split("=", 1)[1].strip()
                except Exception:
                    pass
            elif line.startswith("out_time_ms="):
                try:
                    out_ms = int(line.split("=", 1)[1].strip())
                    if progress_callback and duration > 0:
                        pct = min(99, int((out_ms / 1000000.0) / duration * 100))
                        last_pct = max(last_pct, pct)
                        progress_callback({
                            "percent": last_pct,
                            "current_frame": cur_frame,
                            "total_frames": total_frames,
                            "fps": cur_fps,
                            "speed": cur_speed,
                            "message": f"{status_prefix}: Frame {cur_frame}/{total_frames} ({cur_fps} FPS)" if total_frames > 0 else f"{status_prefix}: {last_pct}%",
                        })
                except Exception:
                    pass
            elif line.startswith("duration="):
                try:
                    dur_val = float(line.split("=", 1)[1].strip())
                    if dur_val > 0:
                        duration = dur_val
                        total_frames = int(round(duration * (native_fps if native_fps > 0 else 30.0)))
                except Exception:
                    pass

        proc.wait()
        return proc, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, False
    finally:
        try:
            proc.stdout.close()
        except Exception:
            pass
        try:
            t_err.join(timeout=1.5)
        except Exception:
            pass


def _cleanup_partial_file(path: str) -> None:
    if path and os.path.exists(path):
        try:
            os.remove(path)
        except Exception:
            pass


def _resolve_quality_str(video_quality: str, default_val: str = "18") -> str:
    q = str(video_quality or "").strip().lower()
    if q in {"crf18", "18", "very_high"}:
        return "18"
    if q in {"crf20", "20"}:
        return "20"
    if q in {"crf22", "22", "high"}:
        return "22"
    if q in {"crf26", "26", "medium", "low"}:
        return "26"
    return default_val


AUDIO_SEAM_FADE_SEC = 0.008


def normalize_export_clips(video_clips, probed_duration: float = 0.0):
    """
    Validates optional non-destructive video clip intervals [{sourceStart, sourceEnd}, ...].
    Returns None when empty or effectively identical to the full untrimmed source [0, probed_duration]
    so callers keep the zero-overhead fast path.
    """
    if not video_clips or not isinstance(video_clips, list):
        return None

    cleaned = []
    max_bound = float(probed_duration) if probed_duration and float(probed_duration) > 0 else 0.0
    for clip in video_clips:
        if not isinstance(clip, dict):
            continue
        raw_s = clip.get("sourceStart", clip.get("source_start", clip.get("start")))
        raw_e = clip.get("sourceEnd", clip.get("source_end", clip.get("end")))
        if raw_s is None or raw_e is None:
            continue
        try:
            s = max(0.0, float(raw_s))
            e = float(raw_e)
        except (TypeError, ValueError):
            continue
        if max_bound > 0:
            s = min(max_bound, s)
            e = min(max_bound, e)
        if e - s < 0.05:
            continue
        cleaned.append((round(s, 4), round(e, 4)))

    if not cleaned:
        return None

    if (
        len(cleaned) == 1
        and cleaned[0][0] <= 0.015
        and (max_bound <= 0 or abs(cleaned[0][1] - max_bound) <= 0.03)
    ):
        return None

    return cleaned


def _build_multi_clip_inputs_and_filter(
    source_video_path: str,
    clips: list,
    has_video: bool,
    has_audio: bool,
):
    """
    Builds fast per-clip input seek args (-ss ... -t ...) plus exact trim/atrim/afade
    and concat filter statements for multi-clip NLE exports.
    Applies 8ms linear audio anti-click fades at internal cut boundaries.
    """
    input_args = []
    filter_parts = []
    concat_inputs = []
    num_clips = len(clips)

    for idx, (s, e) in enumerate(clips):
        fast_ss = max(0.0, round(s - 0.5, 4)) if s > 1.0 else 0.0
        local_s = round(s - fast_ss, 4)
        local_e = round(e - fast_ss, 4)
        clip_dur = round(e - s, 4)
        read_dur = round(local_e + 0.5, 4)

        if fast_ss > 0:
            input_args.extend(["-ss", str(fast_ss), "-t", str(read_dur), "-i", source_video_path])
        else:
            input_args.extend(["-t", str(read_dur), "-i", source_video_path])

        if has_video:
            filter_parts.append(f"[{idx}:v]trim=start={local_s}:end={local_e},setpts=PTS-STARTPTS[clipv{idx}]")

        if has_audio:
            afades = []
            if idx > 0 and clip_dur > (AUDIO_SEAM_FADE_SEC * 2.5):
                afades.append(f"afade=t=in:st=0:d={AUDIO_SEAM_FADE_SEC}")
            if idx < num_clips - 1 and clip_dur > (AUDIO_SEAM_FADE_SEC * 2.5):
                fade_out_start = round(max(0.0, clip_dur - AUDIO_SEAM_FADE_SEC), 4)
                afades.append(f"afade=t=out:st={fade_out_start}:d={AUDIO_SEAM_FADE_SEC}")
            fade_suffix = f",{','.join(afades)}" if afades else ""
            filter_parts.append(f"[{idx}:a]atrim=start={local_s}:end={local_e},asetpts=PTS-STARTPTS{fade_suffix}[clipa{idx}]")

        if has_video and has_audio:
            concat_inputs.append(f"[clipv{idx}][clipa{idx}]")
        elif has_video:
            concat_inputs.append(f"[clipv{idx}]")
        elif has_audio:
            concat_inputs.append(f"[clipa{idx}]")

    if num_clips == 1:
        v_lbl = "clipv0" if has_video else None
        a_lbl = "clipa0" if has_audio else None
    else:
        v_cnt = 1 if has_video else 0
        a_cnt = 1 if has_audio else 0
        out_pads = f"{'[trimmed_v]' if has_video else ''}{'[trimmed_a]' if has_audio else ''}"
        filter_parts.append(f"{''.join(concat_inputs)}concat=n={num_clips}:v={v_cnt}:a={a_cnt}{out_pads}")
        v_lbl = "trimmed_v" if has_video else None
        a_lbl = "trimmed_a" if has_audio else None

    return input_args, filter_parts, v_lbl, a_lbl


def render_trimmed_clean_video(
    source_video_path: str,
    output_video_path: str,
    video_clips: list,
    encoder_mode: str = "gpu_nvenc",
    on_proc_ready=None,
    is_cancelled=None,
) -> float:
    """
    Pre-trims and concatenates kept video clips into a visually high-quality intermediate MP4
    for upstream passes (such as AI Super-Resolution or DOM render). Returns edited duration.
    """
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    probed_dur, native_fps, has_audio = get_video_stream_info(source_video_path)
    is_audio_only = not has_real_video_stream(source_video_path)
    clips = normalize_export_clips(video_clips, probed_dur)
    if not clips:
        raise ValueError("No edited video clips to trim")

    edited_dur = sum(e - s for s, e in clips)
    effective_fps = native_fps if native_fps > 0 else 30.0
    total_frames = max(1, int(round(edited_dur * effective_fps)))

    input_args, filter_parts, v_lbl, a_lbl = _build_multi_clip_inputs_and_filter(
        source_video_path,
        clips,
        has_video=not is_audio_only,
        has_audio=has_audio,
    )
    filter_complex = "; ".join(filter_parts)

    def _build_cmd(use_nvenc: bool):
        cmd = [ffmpeg_exe, "-nostdin", "-y", *input_args, "-filter_complex", filter_complex]
        if v_lbl:
            cmd.extend(["-map", f"[{v_lbl}]"])
            if use_nvenc:
                cmd.extend(["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "15", "-pix_fmt", "yuv420p"])
            else:
                cmd.extend(["-c:v", "libx264", "-preset", "fast", "-crf", "14", "-pix_fmt", "yuv420p"])
        if a_lbl:
            cmd.extend(["-map", f"[{a_lbl}]", "-c:a", "aac", "-b:a", "192k"])
        else:
            cmd.append("-an")
        cmd.extend(["-progress", "pipe:1", output_video_path])
        return cmd

    use_gpu = (encoder_mode == "gpu_nvenc") and (not is_audio_only)
    proc, stderr_lines, _, _, _, _, cancelled = _run_ffmpeg_with_progress(
        _build_cmd(use_gpu),
        duration=edited_dur,
        total_frames=total_frames,
        native_fps=effective_fps,
        on_proc_ready=on_proc_ready,
        is_cancelled=is_cancelled,
        status_prefix="Trimming clips",
    )
    if cancelled or (is_cancelled and is_cancelled()):
        _cleanup_partial_file(output_video_path)
        return edited_dur

    if proc.returncode != 0 and use_gpu:
        proc, stderr_lines, _, _, _, _, cancelled = _run_ffmpeg_with_progress(
            _build_cmd(False),
            duration=edited_dur,
            total_frames=total_frames,
            native_fps=effective_fps,
            on_proc_ready=on_proc_ready,
            is_cancelled=is_cancelled,
            status_prefix="Trimming clips (CPU)",
        )
        if cancelled or (is_cancelled and is_cancelled()):
            _cleanup_partial_file(output_video_path)
            return edited_dur

    if proc.returncode != 0:
        _cleanup_partial_file(output_video_path)
        err_summary = "\n".join(stderr_lines[-10:]) if stderr_lines else "No stderr logged"
        raise RuntimeError(f"FFmpeg clip pre-trim failed with exit code {proc.returncode}:\n{err_summary}")

    return round(edited_dur, 4)


def render_captioned_video(
    source_video_path: str,
    output_video_path: str,
    segments: list,
    style: dict,
    video_width: int = 1080,
    video_height: int = 1920,
    video_duration: float = None,
    encoder_mode: str = "cpu",
    preview_metrics: dict = None,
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

    video_width = max(2, int(video_width) & ~1)
    video_height = max(2, int(video_height) & ~1)

    temp_dir = os.path.dirname(os.path.abspath(output_video_path))
    os.makedirs(temp_dir, exist_ok=True)
    temp_ass_path = os.path.join(tempfile.gettempdir(), f"autocaption_sub_{uuid.uuid4().hex[:12]}.ass")

    debug_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "storage", "debug")
    os.makedirs(debug_dir, exist_ok=True)
    _prune_debug_dir(debug_dir, keep_count=20)

    ass_text = generate_ass_subtitle(
        segments=segments,
        style=style,
        video_width=video_width,
        video_height=video_height,
        preview_base_width=1080.0,
        preview_metrics=preview_metrics
    )

    with open(temp_ass_path, "w", encoding="utf-8") as f:
        f.write(ass_text)

    debug_ass_path = os.path.join(debug_dir, f"render_{int(time.time())}_{uuid.uuid4().hex[:6]}.ass")
    with open(debug_ass_path, "w", encoding="utf-8") as f:
        f.write(ass_text)

    try:
        def _escape_filter_path(p: str) -> str:
            return p.replace("\\", "/").replace(":", "\\:").replace("'", "'\\\\\\''")

        escaped_ass_path = _escape_filter_path(temp_ass_path)
        escaped_fonts_dir = _escape_filter_path(FONTS_DIR)

        is_audio_only = not has_real_video_stream(source_video_path)
        probed_dur, native_fps, has_audio = get_video_stream_info(source_video_path)
        clips = normalize_export_clips(video_clips, probed_dur)
        if clips:
            duration = round(sum(e - s for s, e in clips), 4)
        else:
            duration = float(video_duration) if video_duration and float(video_duration) > 0.5 else probed_dur
        effective_fps = float(target_fps) if target_fps and float(target_fps) > 0 else (native_fps if native_fps > 0 else 30.0)
        total_frames = max(1, int(round(duration * effective_fps)))

        color_flags = [
            "-colorspace", "bt709",
            "-color_primaries", "bt709",
            "-color_trc", "bt709",
            "-color_range", "tv",
        ]

        def build_cmd(use_nvenc: bool):
            if use_nvenc:
                cq_val = _resolve_quality_str(video_quality, "19")
                c_codec = ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", cq_val, "-pix_fmt", "yuv420p", *color_flags]
            else:
                crf_val = _resolve_quality_str(video_quality, "18")
                c_codec = ["-c:v", "libx264", "-preset", "veryfast", "-crf", crf_val, "-pix_fmt", "yuv420p", *color_flags]

            if clips:
                input_args, filter_parts, v_lbl, a_lbl = _build_multi_clip_inputs_and_filter(
                    source_video_path,
                    clips,
                    has_video=not is_audio_only,
                    has_audio=has_audio,
                )
                if is_audio_only:
                    bg_idx = len(clips)
                    input_args.extend([
                        "-f", "lavfi",
                        "-i", f"color=c=white:s={video_width}x{video_height}:r={effective_fps}:d={max(duration, 0.5)}",
                    ])
                    filter_parts.append(f"[{bg_idx}:v]ass=filename='{escaped_ass_path}':fontsdir='{escaped_fonts_dir}'[outv]")
                    audio_map = ["-map", f"[{a_lbl}]", "-c:a", "aac", "-b:a", "192k"] if a_lbl else ["-an"]
                    return [
                        ffmpeg_exe, "-nostdin", "-y",
                        *input_args,
                        "-filter_complex", "; ".join(filter_parts),
                        "-map", "[outv]",
                        *audio_map,
                        *c_codec,
                        "-shortest",
                        "-progress", "pipe:1",
                        output_video_path,
                    ]
                else:
                    vf_filters = [
                        f"scale={video_width}:{video_height}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv",
                        f"crop={video_width}:{video_height}"
                    ]
                    if target_fps and float(target_fps) > 0:
                        vf_filters.append(f"fps={float(target_fps)}")
                    eq_parts = []
                    if brightness is not None and abs(brightness - 1.0) > 0.01:
                        eq_parts.append(f"brightness={round(brightness - 1.0, 3)}")
                    if contrast is not None and abs(contrast - 1.0) > 0.01:
                        eq_parts.append(f"contrast={round(contrast, 3)}")
                    if eq_parts:
                        vf_filters.append(f"eq={':'.join(eq_parts)}")
                    vf_filters.append(f"ass=filename='{escaped_ass_path}':fontsdir='{escaped_fonts_dir}'")
                    filter_parts.append(f"[{v_lbl}]{','.join(vf_filters)}[outv]")
                    audio_map = ["-map", f"[{a_lbl}]", "-c:a", "aac", "-b:a", "192k"] if a_lbl else ["-an"]
                    return [
                        ffmpeg_exe, "-nostdin", "-y",
                        *input_args,
                        "-filter_complex", "; ".join(filter_parts),
                        "-map", "[outv]",
                        *audio_map,
                        *c_codec,
                        "-progress", "pipe:1",
                        output_video_path,
                    ]

            if is_audio_only:
                vf = f"ass=filename='{escaped_ass_path}':fontsdir='{escaped_fonts_dir}'"
                return [
                    ffmpeg_exe, "-nostdin", "-y",
                    "-f", "lavfi",
                    "-i", f"color=c=white:s={video_width}x{video_height}:r={effective_fps}:d={max(duration, 0.5)}",
                    "-i", source_video_path,
                    "-vf", vf,
                    *c_codec,
                    "-c:a", "aac",
                    "-b:a", "192k",
                    "-shortest",
                    "-progress", "pipe:1",
                    output_video_path
                ]
            else:
                vf_filters = [
                    f"scale={video_width}:{video_height}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv",
                    f"crop={video_width}:{video_height}"
                ]
                if target_fps and float(target_fps) > 0:
                    vf_filters.append(f"fps={float(target_fps)}")
                eq_parts = []
                if brightness is not None and abs(brightness - 1.0) > 0.01:
                    eq_parts.append(f"brightness={round(brightness - 1.0, 3)}")
                if contrast is not None and abs(contrast - 1.0) > 0.01:
                    eq_parts.append(f"contrast={round(contrast, 3)}")
                if eq_parts:
                    vf_filters.append(f"eq={':'.join(eq_parts)}")
                vf_filters.append(f"ass=filename='{escaped_ass_path}':fontsdir='{escaped_fonts_dir}'")
                vf = ",".join(vf_filters)
                audio_args = ["-c:a", "aac", "-b:a", "192k"] if has_audio else ["-an"]
                return [
                    ffmpeg_exe, "-nostdin", "-y",
                    "-i", source_video_path,
                    "-vf", vf,
                    *c_codec,
                    *audio_args,
                    "-progress", "pipe:1",
                    output_video_path
                ]

        use_gpu = (encoder_mode == "gpu_nvenc")
        proc, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, cancelled = _run_ffmpeg_with_progress(
            build_cmd(use_gpu),
            duration=duration,
            total_frames=total_frames,
            native_fps=effective_fps,
            progress_callback=progress_callback,
            on_proc_ready=on_proc_ready,
            is_cancelled=is_cancelled,
            status_prefix="Burning captions",
            initial_pct=5,
        )

        if cancelled or (is_cancelled and is_cancelled()):
            _cleanup_partial_file(output_video_path)
            return

        if proc.returncode != 0 and use_gpu:
            proc_fb, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, cancelled = _run_ffmpeg_with_progress(
                build_cmd(use_nvenc=False),
                duration=duration,
                total_frames=total_frames,
                native_fps=effective_fps,
                progress_callback=progress_callback,
                on_proc_ready=on_proc_ready,
                is_cancelled=is_cancelled,
                status_prefix="Burning captions (CPU)",
                initial_pct=5,
            )
            proc = proc_fb
            if cancelled or (is_cancelled and is_cancelled()):
                _cleanup_partial_file(output_video_path)
                return

        if proc.returncode != 0:
            _cleanup_partial_file(output_video_path)
            err_summary = "\n".join(stderr_lines[-10:]) if stderr_lines else "No stderr logged"
            raise RuntimeError(f"FFmpeg process failed with exit code {proc.returncode}:\n{err_summary}")

        if progress_callback and proc.returncode == 0:
            progress_callback({
                "percent": 100,
                "current_frame": total_frames,
                "total_frames": total_frames,
                "fps": cur_fps,
                "speed": cur_speed,
                "message": "Caption burn-in complete!"
            })

    except Exception:
        _cleanup_partial_file(output_video_path)
        raise
    finally:
        if os.path.exists(temp_ass_path):
            try:
                os.remove(temp_ass_path)
            except Exception:
                pass


def _build_overlay_ffmpeg_cmd(
    ffmpeg_exe: str,
    source_video_path: str,
    overlay_input_args: list,
    output_video_path: str,
    video_width: int,
    video_height: int,
    duration: float,
    effective_fps: float,
    clips: list,
    is_audio_only: bool,
    has_audio: bool,
    has_sfx: bool,
    sfx_wav_path: str,
    bg_filter_str: str,
    color_flags: list,
    video_quality: str,
    can_stream_copy_audio: bool,
    use_nvenc: bool,
    copy_audio: bool = True,
) -> list:
    if use_nvenc:
        cq_val = _resolve_quality_str(video_quality, "20")
        c_codec = ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", cq_val, "-pix_fmt", "yuv420p", *color_flags]
    else:
        crf_val = _resolve_quality_str(video_quality, "20")
        c_codec = ["-c:v", "libx264", "-preset", "fast", "-crf", crf_val, "-pix_fmt", "yuv420p", *color_flags]

    has_out_audio = has_audio or has_sfx
    a_codec = (
        ["-c:a", "copy"]
        if (has_audio and copy_audio and can_stream_copy_audio)
        else (["-c:a", "aac", "-b:a", "192k"] if has_out_audio else ["-an"])
    )

    if clips:
        input_args, filter_parts, v_lbl, a_lbl = _build_multi_clip_inputs_and_filter(
            source_video_path,
            clips,
            has_video=not is_audio_only,
            has_audio=has_audio,
        )
        if is_audio_only:
            bg_idx = len(clips)
            fg_idx = bg_idx + 1
            input_args.extend([
                "-f", "lavfi",
                "-i", f"color=c=white:s={video_width}x{video_height}:r={effective_fps}:d={max(duration, 0.5)}",
                *overlay_input_args,
            ])
            filter_parts.extend([
                f"[{bg_idx}:v]format=yuva420p[bg]",
                f"[{fg_idx}:v]scale={video_width}:{video_height},format=rgba[fg]",
                "[bg][fg]overlay=0:0:eof_action=pass:repeatlast=0[outv]",
            ])
        else:
            fg_idx = len(clips)
            input_args.extend(overlay_input_args)
            filter_parts.extend([
                f"[{v_lbl}]{bg_filter_str}[bg]",
                f"[{fg_idx}:v]scale={video_width}:{video_height},format=rgba[fg]",
                "[bg][fg]overlay=0:0:eof_action=pass:repeatlast=0[outv]",
            ])

        sfx_idx = None
        if has_sfx:
            sfx_idx = fg_idx + 1
            input_args.extend(["-i", sfx_wav_path])
        audio_map_args = []
        if a_lbl and has_sfx and sfx_idx is not None:
            filter_parts.extend([
                f"[{a_lbl}]aresample=48000[orig_a]",
                f"[{sfx_idx}:a]aresample=48000[sfx_a]",
                "[orig_a][sfx_a]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[outa]",
            ])
            audio_map_args = ["-map", "[outa]"]
        elif a_lbl:
            audio_map_args = ["-map", f"[{a_lbl}]"]
        elif has_sfx and sfx_idx is not None:
            audio_map_args = ["-map", f"{sfx_idx}:a"]

        cmd = [
            ffmpeg_exe, "-nostdin", "-y",
            *input_args,
            "-filter_complex", "; ".join(filter_parts),
            "-map", "[outv]",
            *audio_map_args,
        ]
        if is_audio_only:
            cmd.append("-shortest")
        elif duration and duration > 0.1:
            cmd.extend(["-t", str(duration)])
    elif is_audio_only:
        overlay_filter = (
            f"[0:v]format=yuva420p[bg]; "
            f"[1:v]scale={video_width}:{video_height},format=rgba[fg]; "
            f"[bg][fg]overlay=0:0:eof_action=pass:repeatlast=0[outv]"
        )
        fc = overlay_filter
        extra_inputs = []
        audio_map_args = ["-map", "2:a?"]
        if has_sfx:
            extra_inputs = ["-i", sfx_wav_path]
            if has_audio:
                fc = (
                    f"{overlay_filter}; "
                    "[2:a]aresample=48000[orig_a]; "
                    "[3:a]aresample=48000[sfx_a]; "
                    "[orig_a][sfx_a]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[outa]"
                )
                audio_map_args = ["-map", "[outa]"]
            else:
                audio_map_args = ["-map", "3:a"]
        cmd = [
            ffmpeg_exe, "-nostdin", "-y",
            "-f", "lavfi",
            "-i", f"color=c=white:s={video_width}x{video_height}:r={effective_fps}:d={max(duration, 0.5)}",
            *overlay_input_args,
            "-i", source_video_path,
            *extra_inputs,
            "-filter_complex", fc,
            "-map", "[outv]",
            *audio_map_args,
            "-shortest",
        ]
    else:
        overlay_filter = (
            f"[0:v]{bg_filter_str}[bg]; "
            f"[1:v]scale={video_width}:{video_height},format=rgba[fg]; "
            f"[bg][fg]overlay=0:0:eof_action=pass:repeatlast=0[outv]"
        )
        fc = overlay_filter
        extra_inputs = []
        audio_map_args = ["-map", "0:a?"] if has_audio else []
        if has_sfx:
            extra_inputs = ["-i", sfx_wav_path]
            if has_audio:
                fc = (
                    f"{overlay_filter}; "
                    "[0:a]aresample=48000[orig_a]; "
                    "[2:a]aresample=48000[sfx_a]; "
                    "[orig_a][sfx_a]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[outa]"
                )
                audio_map_args = ["-map", "[outa]"]
            else:
                audio_map_args = ["-map", "2:a"]
        cmd = [
            ffmpeg_exe, "-nostdin", "-y",
            "-i", source_video_path,
            *overlay_input_args,
            *extra_inputs,
            "-filter_complex", fc,
            "-map", "[outv]",
            *audio_map_args,
        ]
        if duration and duration > 0.1:
            cmd.extend(["-t", str(duration)])

    cmd.extend([
        *c_codec,
        *a_codec,
        "-progress", "pipe:1",
        "-nostats",
        output_video_path,
    ])
    return cmd


def _prepare_overlay_params(
    source_video_path: str,
    video_width: int,
    video_height: int,
    video_duration: float,
    brightness: float,
    contrast: float,
    target_fps: float,
    video_clips: list,
    sfx_wav_path: str,
):
    video_width = max(2, int(video_width) & ~1)
    video_height = max(2, int(video_height) & ~1)

    is_audio_only = not has_real_video_stream(source_video_path)
    probed_dur, native_fps, has_audio = get_video_stream_info(source_video_path)
    clips = normalize_export_clips(video_clips, probed_dur)
    if clips:
        duration = round(sum(e - s for s, e in clips), 4)
    else:
        duration = float(video_duration) if video_duration and float(video_duration) > 0.5 else probed_dur
    effective_fps = float(target_fps) if target_fps and float(target_fps) > 0 else (native_fps if native_fps > 0 else 30.0)
    total_frames = max(1, int(round(duration * effective_fps)))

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

    color_flags = [
        "-colorspace", "bt709",
        "-color_primaries", "bt709",
        "-color_trc", "bt709",
        "-color_range", "tv",
    ]
    _, src_ext = os.path.splitext(source_video_path.lower())
    has_sfx = bool(sfx_wav_path and isinstance(sfx_wav_path, str) and os.path.isfile(sfx_wav_path))
    can_stream_copy_audio = (not has_sfx) and (not clips) and (not is_audio_only) and (src_ext in {".mp4", ".m4v", ".m4a"})

    return {
        "video_width": video_width,
        "video_height": video_height,
        "is_audio_only": is_audio_only,
        "has_audio": has_audio,
        "clips": clips,
        "duration": duration,
        "effective_fps": effective_fps,
        "total_frames": total_frames,
        "bg_filter_str": bg_filter_str,
        "color_flags": color_flags,
        "has_sfx": has_sfx,
        "can_stream_copy_audio": can_stream_copy_audio,
    }


def render_hybrid_overlay_video(
    source_video_path: str,
    overlay_webm_path: str,
    output_video_path: str,
    video_width: int = 1080,
    video_height: int = 1920,
    video_duration: float = None,
    encoder_mode: str = "gpu_nvenc",
    video_quality: str = "crf18",
    brightness: float = 1.0,
    contrast: float = 1.0,
    target_fps: float = None,
    video_clips: list = None,
    sfx_wav_path: str = None,
    on_proc_ready=None,
    progress_callback=None,
    is_cancelled=None
) -> None:
    """
    Renders master export by burning transparent caption WebM over native video with zero color/gamma loss.
    - Preserves 100% of original source video bitstream colors, contrast, and black levels in Rec.709.
    - Supports non-destructive multi-clip trim + concat with 8ms audio anti-click fades.
    - Decodes WebM VP9 alpha channel directly using libvpx-vp9 for exact previewer caption animation.
    - GPU-accelerated NVENC encoding with safe fallback to AAC transcode and CPU libx264.
    """
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    params = _prepare_overlay_params(
        source_video_path, video_width, video_height, video_duration,
        brightness, contrast, target_fps, video_clips, sfx_wav_path,
    )
    use_gpu = (encoder_mode == "gpu_nvenc")
    overlay_input_args = ["-c:v", "libvpx-vp9", "-i", overlay_webm_path]

    def build_cmd(use_nvenc: bool, copy_audio: bool = True):
        return _build_overlay_ffmpeg_cmd(
            ffmpeg_exe=ffmpeg_exe,
            source_video_path=source_video_path,
            overlay_input_args=overlay_input_args,
            output_video_path=output_video_path,
            video_width=params["video_width"],
            video_height=params["video_height"],
            duration=params["duration"],
            effective_fps=params["effective_fps"],
            clips=params["clips"],
            is_audio_only=params["is_audio_only"],
            has_audio=params["has_audio"],
            has_sfx=params["has_sfx"],
            sfx_wav_path=sfx_wav_path,
            bg_filter_str=params["bg_filter_str"],
            color_flags=params["color_flags"],
            video_quality=video_quality,
            can_stream_copy_audio=params["can_stream_copy_audio"],
            use_nvenc=use_nvenc,
            copy_audio=copy_audio,
        )

    duration = params["duration"]
    total_frames = params["total_frames"]
    effective_fps = params["effective_fps"]
    can_stream_copy_audio = params["can_stream_copy_audio"]
    has_audio = params["has_audio"]

    try:
        proc, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, cancelled = _run_ffmpeg_with_progress(
            build_cmd(use_nvenc=use_gpu, copy_audio=can_stream_copy_audio),
            duration=duration,
            total_frames=total_frames,
            native_fps=effective_fps,
            progress_callback=progress_callback,
            on_proc_ready=on_proc_ready,
            is_cancelled=is_cancelled,
            status_prefix="Overlaying captions",
            initial_pct=0,
        )

        if cancelled or (is_cancelled and is_cancelled()):
            _cleanup_partial_file(output_video_path)
            return

        # Fallback 1: If GPU succeeded video but stream-copying audio failed, retry NVENC with AAC transcode
        if proc.returncode != 0 and use_gpu and can_stream_copy_audio and has_audio:
            proc, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, cancelled = _run_ffmpeg_with_progress(
                build_cmd(use_nvenc=True, copy_audio=False),
                duration=duration,
                total_frames=total_frames,
                native_fps=effective_fps,
                progress_callback=progress_callback,
                on_proc_ready=on_proc_ready,
                is_cancelled=is_cancelled,
                status_prefix="Overlaying captions (AAC)",
                initial_pct=0,
            )
            if cancelled or (is_cancelled and is_cancelled()):
                _cleanup_partial_file(output_video_path)
                return

        # Fallback 2: CPU libx264 + AAC transcode
        if proc.returncode != 0:
            proc_fb, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, cancelled = _run_ffmpeg_with_progress(
                build_cmd(use_nvenc=False, copy_audio=False),
                duration=duration,
                total_frames=total_frames,
                native_fps=effective_fps,
                progress_callback=progress_callback,
                on_proc_ready=on_proc_ready,
                is_cancelled=is_cancelled,
                status_prefix="Overlaying captions (CPU)",
                initial_pct=0,
            )
            proc = proc_fb
            if cancelled or (is_cancelled and is_cancelled()):
                _cleanup_partial_file(output_video_path)
                return

        if proc.returncode != 0:
            _cleanup_partial_file(output_video_path)
            err_summary = "\n".join(stderr_lines[-10:]) if stderr_lines else "No stderr logged"
            raise RuntimeError(f"FFmpeg hybrid overlay failed with exit code {proc.returncode}:\n{err_summary}")

        if progress_callback and proc.returncode == 0:
            progress_callback({
                "percent": 100,
                "current_frame": total_frames,
                "total_frames": total_frames,
                "fps": cur_fps,
                "speed": cur_speed,
                "message": "Hybrid master export complete!"
            })
    except Exception:
        _cleanup_partial_file(output_video_path)
        raise


def _run_ffmpeg_png_pipe(
    cmd: list,
    feed_frames_fn,
    duration: float,
    total_frames: int,
    native_fps: float,
    progress_callback=None,
    on_proc_ready=None,
    is_cancelled=None,
    status_prefix: str = "Rendering generative scene",
):
    """Execute FFmpeg with binary PNG image2pipe stdin and background stdout/stderr drain threads."""
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    if on_proc_ready:
        try:
            on_proc_ready(proc)
        except Exception:
            pass

    stderr_lines = []
    progress_state = {"cur_frame": 0, "cur_fps": 0.0, "cur_speed": "1x", "last_pct": 0}

    def _drain_stderr():
        try:
            for raw_line in iter(proc.stderr.readline, b""):
                if not raw_line:
                    break
                line_clean = raw_line.decode("utf-8", errors="replace").strip()
                if line_clean:
                    stderr_lines.append(line_clean)
                    if len(stderr_lines) > 50:
                        stderr_lines.pop(0)
        except Exception:
            pass
        finally:
            try:
                proc.stderr.close()
            except Exception:
                pass

    def _drain_stdout():
        try:
            for raw_line in iter(proc.stdout.readline, b""):
                if not raw_line:
                    break
                line = raw_line.decode("utf-8", errors="replace").strip()
                if line.startswith("frame="):
                    try:
                        progress_state["cur_frame"] = int(line.split("=", 1)[1].strip())
                    except Exception:
                        pass
                elif line.startswith("fps="):
                    try:
                        progress_state["cur_fps"] = float(line.split("=", 1)[1].strip())
                    except Exception:
                        pass
                elif line.startswith("speed="):
                    try:
                        progress_state["cur_speed"] = line.split("=", 1)[1].strip()
                    except Exception:
                        pass
                elif line.startswith("out_time_ms="):
                    try:
                        out_ms = int(line.split("=", 1)[1].strip())
                        if progress_callback and duration > 0:
                            pct = min(99, int((out_ms / 1000000.0) / duration * 100))
                            progress_state["last_pct"] = max(progress_state["last_pct"], pct)
                            progress_callback({
                                "percent": progress_state["last_pct"],
                                "current_frame": progress_state["cur_frame"],
                                "total_frames": total_frames,
                                "fps": progress_state["cur_fps"],
                                "speed": progress_state["cur_speed"],
                                "message": (
                                    f"{status_prefix}: Frame {progress_state['cur_frame']}/{total_frames}"
                                    if total_frames > 0
                                    else f"{status_prefix}: {progress_state['last_pct']}%"
                                ),
                            })
                    except Exception:
                        pass
        except Exception:
            pass
        finally:
            try:
                proc.stdout.close()
            except Exception:
                pass

    t_err = threading.Thread(target=_drain_stderr, daemon=True)
    t_out = threading.Thread(target=_drain_stdout, daemon=True)
    t_err.start()
    t_out.start()

    cancelled = False
    try:
        try:
            feed_frames_fn(proc.stdin)
        except (BrokenPipeError, OSError):
            # FFmpeg exited early (e.g. NVENC unavailable); let returncode drive fallback
            pass
        finally:
            try:
                if proc.stdin:
                    proc.stdin.flush()
            except Exception:
                pass
            try:
                if proc.stdin:
                    proc.stdin.close()
            except Exception:
                pass

        if is_cancelled and is_cancelled():
            cancelled = True
            try:
                proc.kill()
            except Exception:
                pass

        proc.wait()
        return proc, stderr_lines, progress_state["cur_frame"], progress_state["cur_fps"], progress_state["cur_speed"], total_frames, cancelled
    finally:
        t_err.join(timeout=2.0)
        t_out.join(timeout=2.0)


def render_png_pipe_overlay_video(
    source_video_path: str,
    feed_frames_fn,
    output_video_path: str,
    video_width: int = 1080,
    video_height: int = 1920,
    video_duration: float = None,
    encoder_mode: str = "gpu_nvenc",
    video_quality: str = "crf18",
    brightness: float = 1.0,
    contrast: float = 1.0,
    target_fps: float = None,
    video_clips: list = None,
    sfx_wav_path: str = None,
    on_proc_ready=None,
    progress_callback=None,
    is_cancelled=None,
) -> None:
    """
    Composites a real-time PNG image2pipe RGBA overlay stream (`feed_frames_fn(stdin_stream)`)
    over the source video using the shared multi-clip, Rec.709, brightness/contrast, SFX amix,
    and NVENC -> libx264 fallback pipeline.
    """
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    params = _prepare_overlay_params(
        source_video_path, video_width, video_height, video_duration,
        brightness, contrast, target_fps, video_clips, sfx_wav_path,
    )
    use_gpu = (encoder_mode == "gpu_nvenc")
    effective_fps = params["effective_fps"]
    overlay_input_args = ["-f", "image2pipe", "-vcodec", "png", "-framerate", str(effective_fps), "-i", "pipe:0"]

    def build_cmd(use_nvenc: bool, copy_audio: bool = True):
        return _build_overlay_ffmpeg_cmd(
            ffmpeg_exe=ffmpeg_exe,
            source_video_path=source_video_path,
            overlay_input_args=overlay_input_args,
            output_video_path=output_video_path,
            video_width=params["video_width"],
            video_height=params["video_height"],
            duration=params["duration"],
            effective_fps=effective_fps,
            clips=params["clips"],
            is_audio_only=params["is_audio_only"],
            has_audio=params["has_audio"],
            has_sfx=params["has_sfx"],
            sfx_wav_path=sfx_wav_path,
            bg_filter_str=params["bg_filter_str"],
            color_flags=params["color_flags"],
            video_quality=video_quality,
            can_stream_copy_audio=params["can_stream_copy_audio"],
            use_nvenc=use_nvenc,
            copy_audio=copy_audio,
        )

    duration = params["duration"]
    total_frames = params["total_frames"]
    can_stream_copy_audio = params["can_stream_copy_audio"]
    has_audio = params["has_audio"]

    try:
        proc, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, cancelled = _run_ffmpeg_png_pipe(
            build_cmd(use_nvenc=use_gpu, copy_audio=can_stream_copy_audio),
            feed_frames_fn=feed_frames_fn,
            duration=duration,
            total_frames=total_frames,
            native_fps=effective_fps,
            progress_callback=progress_callback,
            on_proc_ready=on_proc_ready,
            is_cancelled=is_cancelled,
            status_prefix="Rendering generative scene",
        )

        if cancelled or (is_cancelled and is_cancelled()):
            _cleanup_partial_file(output_video_path)
            return

        if proc.returncode != 0 and use_gpu and can_stream_copy_audio and has_audio:
            proc, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, cancelled = _run_ffmpeg_png_pipe(
                build_cmd(use_nvenc=True, copy_audio=False),
                feed_frames_fn=feed_frames_fn,
                duration=duration,
                total_frames=total_frames,
                native_fps=effective_fps,
                progress_callback=progress_callback,
                on_proc_ready=on_proc_ready,
                is_cancelled=is_cancelled,
                status_prefix="Rendering generative scene (AAC)",
            )
            if cancelled or (is_cancelled and is_cancelled()):
                _cleanup_partial_file(output_video_path)
                return

        if proc.returncode != 0:
            proc, stderr_lines, cur_frame, cur_fps, cur_speed, total_frames, cancelled = _run_ffmpeg_png_pipe(
                build_cmd(use_nvenc=False, copy_audio=False),
                feed_frames_fn=feed_frames_fn,
                duration=duration,
                total_frames=total_frames,
                native_fps=effective_fps,
                progress_callback=progress_callback,
                on_proc_ready=on_proc_ready,
                is_cancelled=is_cancelled,
                status_prefix="Rendering generative scene (CPU)",
            )
            if cancelled or (is_cancelled and is_cancelled()):
                _cleanup_partial_file(output_video_path)
                return

        if proc.returncode != 0:
            _cleanup_partial_file(output_video_path)
            err_summary = "\n".join(stderr_lines[-10:]) if stderr_lines else "No stderr logged"
            raise RuntimeError(f"FFmpeg PNG-pipe overlay failed with exit code {proc.returncode}:\n{err_summary}")

        if progress_callback and proc.returncode == 0:
            progress_callback({
                "percent": 100,
                "current_frame": total_frames,
                "total_frames": total_frames,
                "fps": cur_fps,
                "speed": cur_speed,
                "message": "Generative scene export complete!",
            })
    except Exception:
        _cleanup_partial_file(output_video_path)
        raise

