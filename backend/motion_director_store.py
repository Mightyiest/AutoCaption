"""
Strict Schema Sanitizer & Demo Blueprint Builder for AutoCaption v4 AI Motion Director.

Python mirror of `frontend/src/engine/motionDirectionSanitizer.js`.
Validates and clamps Tier-1 Human-Craft beats and Tier-2 declarative `custom_scene` layers
with zero arbitrary code execution (`eval` / `Function` / `<script>` strings stripped).
"""

from __future__ import annotations

import copy
import re
from typing import Any, Dict, List, Optional

MOTION_DIRECTION_SCHEMA_VERSION = "autocaption.motion_director.v4"

ALLOWED_BEAT_MODES: List[str] = [
    "editorial_cluster",
    "minimal_story",
    "dynamic_grid",
    "striped_hero",
    "project_counter",
    "chart_callout",
    "accent_punch",
    "quiet_luxury",
    "bracket_reel",
    "editorial_outro",
    "custom_scene",
]

ALLOWED_TIER2_LAYERS: List[str] = [
    "concentric_ring",
    "corner_viewfinders",
    "kinetic_rule",
    "polygon_burst",
    "grid_overlay",
]

ALLOWED_SFX: List[str] = ["whoosh", "pop", "tick"]

ALLOWED_PROVIDERS: List[str] = [
    "mcp",
    "openai",
    "anthropic",
    "gemini",
    "openai_compatible",
    "demo",
]

ALLOWED_CHROME_TYPES: List[str] = ["none", "slide_dots"]
ALLOWED_BACKGROUND_TYPES: List[str] = ["video_passthrough", "portrait_ken_burns"]
ALLOWED_TRANSITION_STYLES: List[str] = [
    "luxury_editorial",
    "char_slit_ae",
    "silk_camera",
    "chromatic_snap",
    "cut",
    "fade",
]

OPAQUE_SLATE_MODES = {
    "striped_hero",
    "project_counter",
    "chart_callout",
    "accent_punch",
    "quiet_luxury",
    "bracket_reel",
    "editorial_outro",
}

TIER2_LAYER_SCHEMAS: Dict[str, Dict[str, Any]] = {
    "concentric_ring": {
        "description": "Rotating concentric typographic ring with inner accent circle.",
        "params": {
            "ringText": "str (max 120 chars)",
            "radiusRef": "float [60..900]",
            "speed": "float [-5.0..5.0]",
            "opacity": "float [0.02..1.0]",
            "accentColor": "hex/rgba color",
            "inkColor": "hex/rgba color",
        },
    },
    "corner_viewfinders": {
        "description": "Precision camera L-bracket corner viewfinders.",
        "params": {
            "inset": "float [8..200]",
            "length": "float [10..240]",
            "strokeWidth": "float [0.5..12.0]",
            "opacity": "float [0.05..1.0]",
            "color": "hex/rgba color",
        },
    },
    "kinetic_rule": {
        "description": "Animated horizontal or vertical hairline rule with optional mono label.",
        "params": {
            "yPercent": "float [5..95]",
            "widthPercent": "float [10..100]",
            "strokeWidth": "float [0.5..10.0]",
            "opacity": "float [0.05..1.0]",
            "color": "hex/rgba color",
            "label": "str (max 60 chars)",
        },
    },
    "polygon_burst": {
        "description": "Damped geometric confetti / radial polygon accent ring.",
        "params": {
            "count": "int [3..36]",
            "sides": "int [3..8]",
            "radiusRef": "float [40..800]",
            "speed": "float [-5.0..5.0]",
            "opacity": "float [0.05..1.0]",
            "color": "hex/rgba color",
        },
    },
    "grid_overlay": {
        "description": "Subtle architectural hairline grid overlay.",
        "params": {
            "columns": "int [2..16]",
            "rows": "int [2..24]",
            "strokeWidth": "float [0.5..6.0]",
            "opacity": "float [0.02..0.6]",
            "color": "hex/rgba color",
        },
    },
}

_UNSAFE_CODE_KEYS = {
    "code",
    "script",
    "js",
    "javascript",
    "eval",
    "fn",
    "func",
    "function",
    "handler",
    "render",
    "renderjs",
    "renderfn",
    "customcode",
    "customjs",
    "html",
    "expression",
    "callback",
    "onclick",
    "onload",
    "onerror",
    "__proto__",
    "constructor",
    "prototype",
}

_FONT_ALIAS_MAP = {
    "unifrakturmaguntiaembed": "UnifrakturMaguntia",
    "playfairregularembed": "Playfair Display",
    "playfairitalicembed": "Playfair Display",
    "playfairboldembed": "Playfair Display",
    "playfairbolditalicembed": "Playfair Display",
    "montserratblackembed": "Montserrat",
    "intersemiembed": "Inter",
    "bebasneueembed": "Bebas Neue",
    "outfitextraboldembed": "Outfit",
}

_ROLE_TO_FONT_DEFAULTS = {
    "blackletter": ("UnifrakturMaguntia", False, True),
    "gothic": ("UnifrakturMaguntia", False, True),
    "serif": ("Playfair Display", False, False),
    "editorial": ("Playfair Display", False, False),
    "editorial_serif": ("Playfair Display", False, False),
    "italic": ("Playfair Display", True, False),
    "editorial_italic": ("Playfair Display", True, False),
    "mono": ("JetBrains Mono", False, False),
    "tag": ("JetBrains Mono", False, False),
    "meta": ("JetBrains Mono", False, False),
    "display": ("Bebas Neue", False, False),
    "hero": ("Bebas Neue", False, False),
    "condensed": ("Bebas Neue", False, False),
    "bold": ("Montserrat", False, False),
    "impact": ("Montserrat", False, False),
    "quiet": ("Inter", False, False),
    "sans": ("Inter", False, False),
    "body": ("Inter", False, False),
}


def _resolve_role_line_defaults(raw_item: Dict[str, Any]):
    role = _clean_text(raw_item.get("role"), "", 32).lower()
    role_tuple = _ROLE_TO_FONT_DEFAULTS.get(role)
    explicit_font = raw_item.get("font")
    if explicit_font is not None and str(explicit_font).strip():
        font = _normalize_font_name(explicit_font, role_tuple[0] if role_tuple else "Inter")
    else:
        font = role_tuple[0] if role_tuple else "Inter"
    italic = bool(raw_item.get("italic")) if raw_item.get("italic") is not None else (role_tuple[1] if role_tuple else False)
    glow = bool(raw_item.get("glow")) if raw_item.get("glow") is not None else (role_tuple[2] if role_tuple else False)
    return role, font, italic, glow

_UNSAFE_CODE_PATTERN = re.compile(
    r"<\s*script|javascript\s*:|\beval\s*\(|\bnew\s+Function\b|=>\s*\{|\bwindow\.|\bdocument\.|\bglobalThis\b|\bimport\s*\(",
    re.IGNORECASE,
)

_COLOR_PATTERN = re.compile(
    r"^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|transparent)$"
)


def _to_float(val: Any, default: float) -> float:
    if val is None or isinstance(val, bool):
        return default
    try:
        fv = float(val)
        if fv != fv or fv in (float("inf"), float("-inf")):
            return default
        return fv
    except (TypeError, ValueError):
        return default


def _to_int(val: Any, default: int) -> int:
    if val is None or isinstance(val, bool):
        return default
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return default


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _has_unsafe_code(val: Any) -> bool:
    if isinstance(val, str):
        return bool(_UNSAFE_CODE_PATTERN.search(val))
    if isinstance(val, list):
        return any(_has_unsafe_code(x) for x in val)
    if isinstance(val, dict):
        for k, v in val.items():
            if str(k).strip().lower() in _UNSAFE_CODE_KEYS:
                return True
            if _has_unsafe_code(v):
                return True
    return False


def _clean_text(val: Any, default: str = "", max_len: int = 240) -> str:
    if val is None:
        return default
    s = str(val).strip()
    if not s or _UNSAFE_CODE_PATTERN.search(s):
        return default
    s = re.sub(r"<[^>]+>", "", s)
    return s[:max_len]


def _normalize_font_name(val: Any, default: str = "Inter") -> str:
    clean = _clean_text(val, "", 80)
    if not clean:
        return default
    return _FONT_ALIAS_MAP.get(clean.lower(), clean)


def _clean_color(val: Any, default: str) -> str:
    if not isinstance(val, str):
        return default
    s = val.strip()
    if _COLOR_PATTERN.match(s):
        return s
    return default


def _sanitize_sfx(raw_sfx: Any) -> List[str]:
    if raw_sfx is None:
        return []
    items = [raw_sfx] if isinstance(raw_sfx, str) else (list(raw_sfx) if isinstance(raw_sfx, (list, tuple)) else [])
    out: List[str] = []
    for item in items:
        s = str(item or "").strip().lower()
        if s in ALLOWED_SFX and s not in out:
            out.append(s)
    return out[:4]


def sanitize_tier2_layer(raw_tier2: Any) -> Optional[Dict[str, Any]]:
    """
    Validates and clamps a Tier-2 `custom_scene` declarative layer spec.
    Returns None if invalid, unknown layerType, or contains unsafe script patterns.
    """
    if not isinstance(raw_tier2, dict):
        return None
    if _has_unsafe_code(raw_tier2):
        return None

    layer_type = str(raw_tier2.get("layerType") or raw_tier2.get("type") or "").strip()
    if layer_type not in ALLOWED_TIER2_LAYERS:
        return None

    raw_params = raw_tier2.get("params")
    if not isinstance(raw_params, dict):
        raw_params = {}
    if _has_unsafe_code(raw_params):
        return None

    params: Dict[str, Any] = {}
    if layer_type == "concentric_ring":
        params = {
            "ringText": _clean_text(raw_params.get("ringText"), "AUTOCAPTION · HUMAN CRAFT · ", 120) or "AUTOCAPTION · HUMAN CRAFT · ",
            "radiusRef": round(_clamp(_to_float(raw_params.get("radiusRef", raw_params.get("radius")), 384.0), 60.0, 900.0), 2),
            "speed": round(_clamp(_to_float(raw_params.get("speed"), 0.42), -5.0, 5.0), 3),
            "opacity": round(_clamp(_to_float(raw_params.get("opacity"), 0.16), 0.02, 1.0), 3),
            "accentColor": _clean_color(raw_params.get("accentColor"), "#FF4422"),
            "inkColor": _clean_color(raw_params.get("inkColor"), "#111113"),
        }
    elif layer_type == "corner_viewfinders":
        params = {
            "inset": round(_clamp(_to_float(raw_params.get("inset"), 48.0), 8.0, 200.0), 2),
            "length": round(_clamp(_to_float(raw_params.get("length"), 44.0), 10.0, 240.0), 2),
            "strokeWidth": round(_clamp(_to_float(raw_params.get("strokeWidth"), 2.5), 0.5, 12.0), 2),
            "opacity": round(_clamp(_to_float(raw_params.get("opacity"), 0.72), 0.05, 1.0), 3),
            "color": _clean_color(raw_params.get("color"), "#FF4422"),
        }
    elif layer_type == "kinetic_rule":
        params = {
            "yPercent": round(_clamp(_to_float(raw_params.get("yPercent"), 84.0), 5.0, 95.0), 2),
            "widthPercent": round(_clamp(_to_float(raw_params.get("widthPercent"), 76.0), 10.0, 100.0), 2),
            "strokeWidth": round(_clamp(_to_float(raw_params.get("strokeWidth"), 2.0), 0.5, 10.0), 2),
            "opacity": round(_clamp(_to_float(raw_params.get("opacity"), 0.85), 0.05, 1.0), 3),
            "color": _clean_color(raw_params.get("color"), "#F3D06B"),
            "label": _clean_text(raw_params.get("label"), "", 60),
        }
    elif layer_type == "polygon_burst":
        params = {
            "count": int(_clamp(_to_int(raw_params.get("count"), 12), 3, 36)),
            "sides": int(_clamp(_to_int(raw_params.get("sides"), 4), 3, 8)),
            "radiusRef": round(_clamp(_to_float(raw_params.get("radiusRef", raw_params.get("radius")), 320.0), 40.0, 800.0), 2),
            "speed": round(_clamp(_to_float(raw_params.get("speed"), 0.6), -5.0, 5.0), 3),
            "opacity": round(_clamp(_to_float(raw_params.get("opacity"), 0.65), 0.05, 1.0), 3),
            "color": _clean_color(raw_params.get("color"), "#FFD93D"),
        }
    elif layer_type == "grid_overlay":
        params = {
            "columns": int(_clamp(_to_int(raw_params.get("columns"), 4), 2, 16)),
            "rows": int(_clamp(_to_int(raw_params.get("rows"), 6), 2, 24)),
            "strokeWidth": round(_clamp(_to_float(raw_params.get("strokeWidth"), 1.0), 0.5, 6.0), 2),
            "opacity": round(_clamp(_to_float(raw_params.get("opacity"), 0.14), 0.02, 0.6), 3),
            "color": _clean_color(raw_params.get("color"), "#FFFFFF"),
        }

    # Preserve shared optional spatial/typography fields matching motionDirectionSanitizer.js
    if raw_params.get("arm") is not None:
        params["arm"] = round(_clamp(_to_float(raw_params.get("arm"), 22.0), 4.0, 160.0), 2)
    if raw_params.get("spacing") is not None:
        params["spacing"] = round(_clamp(_to_float(raw_params.get("spacing"), 48.0), 8.0, 320.0), 2)
    if raw_params.get("radius") is not None and "radius" not in params:
        params["radius"] = round(_clamp(_to_float(raw_params.get("radius"), 180.0), 24.0, 900.0), 2)
    if raw_params.get("fontFamily") is not None:
        params["fontFamily"] = _normalize_font_name(raw_params.get("fontFamily"), "JetBrains Mono")
    for coord_key in ("x", "y", "width", "height"):
        if raw_params.get(coord_key) is not None:
            params[coord_key] = round(_clamp(_to_float(raw_params.get(coord_key), 0.0), -1920.0, 3840.0), 2)

    return {"layerType": layer_type, "params": params}


def _sanitize_editorial_lines(raw_lines: Any) -> Optional[List[Dict[str, Any]]]:
    if not isinstance(raw_lines, list):
        return None
    cleaned: List[Dict[str, Any]] = []
    cursor_y = 0.0
    for line in raw_lines[:8]:
        if not isinstance(line, dict) or _has_unsafe_code(line):
            continue
        if isinstance(line.get("inline"), list):
            spans = []
            max_span_sz = 28.0
            for sp in line["inline"][:6]:
                if not isinstance(sp, dict):
                    continue
                txt = _clean_text(sp.get("text"), "", 120)
                if not txt:
                    continue
                sp_role, sp_font, sp_italic, sp_glow = _resolve_role_line_defaults(sp)
                sp_size = round(_clamp(_to_float(sp.get("size"), 28.0), 10.0, 260.0), 2)
                max_span_sz = max(max_span_sz, sp_size)
                span_obj = {
                    "text": txt,
                    "font": sp_font,
                    "size": sp_size,
                    "color": _clean_color(sp.get("color"), "#FFFFFF"),
                    **({"colorTo": _clean_color(sp.get("colorTo"), "#F4CA64")} if sp.get("colorTo") else {}),
                    "yAdjust": round(_clamp(_to_float(sp.get("yAdjust"), 0.0), -80.0, 80.0), 2),
                    "glow": sp_glow,
                    **({"glowColor": _clean_color(sp.get("glowColor"), "rgba(244, 202, 100, 0.48)")} if sp.get("glowColor") else {}),
                }
                if sp_role:
                    span_obj["role"] = sp_role
                if sp_italic:
                    span_obj["italic"] = True
                spans.append(span_obj)
            if spans:
                has_explicit_y = line.get("yOffset") is not None
                y_off = round(_clamp(_to_float(line.get("yOffset"), cursor_y), -600.0, 600.0), 2) if has_explicit_y else round(cursor_y, 2)
                cursor_y = y_off + round(max_span_sz * 1.18, 2)
                cleaned.append({
                    "inline": spans,
                    "xOffset": round(_clamp(_to_float(line.get("xOffset"), 0.0), -600.0, 600.0), 2),
                    "yOffset": y_off,
                })
        else:
            txt = _clean_text(line.get("text"), "", 160)
            if not txt:
                continue
            ln_role, ln_font, ln_italic, ln_glow = _resolve_role_line_defaults(line)
            ln_size = round(_clamp(_to_float(line.get("size"), 28.0), 10.0, 260.0), 2)
            has_explicit_y = line.get("yOffset") is not None
            y_off = round(_clamp(_to_float(line.get("yOffset"), cursor_y), -600.0, 600.0), 2) if has_explicit_y else round(cursor_y, 2)
            cursor_y = y_off + round(ln_size * 1.18, 2)
            line_obj = {
                "text": txt,
                "font": ln_font,
                "size": ln_size,
                "color": _clean_color(line.get("color"), "#FFFFFF"),
                **({"colorTo": _clean_color(line.get("colorTo"), "#F4CA64")} if line.get("colorTo") else {}),
                "xOffset": round(_clamp(_to_float(line.get("xOffset"), 0.0), -600.0, 600.0), 2),
                "yOffset": y_off,
                "glow": ln_glow,
                **({"glowColor": _clean_color(line.get("glowColor"), "rgba(244, 202, 100, 0.48)")} if line.get("glowColor") else {}),
            }
            if ln_role:
                line_obj["role"] = ln_role
            if ln_italic:
                line_obj["italic"] = True
            cleaned.append(line_obj)
    return cleaned or None


def _sanitize_beat_mode_fields(beat: Dict[str, Any], mode: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if beat.get("anchorX") is not None:
        out["anchorX"] = round(_clamp(_to_float(beat.get("anchorX"), 98.0), 0.0, 1920.0), 3)
    if beat.get("anchorY") is not None:
        out["anchorY"] = round(_clamp(_to_float(beat.get("anchorY"), 528.0), 0.0, 1920.0), 3)
    if beat.get("anchorXPercent") is not None:
        out["anchorXPercent"] = round(_clamp(_to_float(beat.get("anchorXPercent"), 50.0), 5.0, 95.0), 2)
    if beat.get("anchorYPercent") is not None:
        out["anchorYPercent"] = round(_clamp(_to_float(beat.get("anchorYPercent"), 60.0), 10.0, 90.0), 2)
    align_val = str(beat.get("align") or "").strip().lower()
    if align_val in ("left", "center", "right"):
        out["align"] = align_val
    if beat.get("bgOpacity") is not None:
        out["bgOpacity"] = round(_clamp(_to_float(beat.get("bgOpacity"), 1.0 if mode in OPAQUE_SLATE_MODES else 0.0), 0.0, 1.0), 3)
    if beat.get("scrimOpacity") is not None:
        out["scrimOpacity"] = round(_clamp(_to_float(beat.get("scrimOpacity"), 0.0), 0.0, 1.0), 3)
    if beat.get("inkColor") or beat.get("textColor"):
        out["inkColor"] = _clean_color(beat.get("inkColor") or beat.get("textColor"), "#FFFFFF")

    if mode == "editorial_cluster":
        lines = _sanitize_editorial_lines(beat.get("lines"))
        if lines:
            out["lines"] = lines
    elif mode == "minimal_story":
        raw_phrases = beat.get("phrases")
        if isinstance(raw_phrases, list):
            phrases = []
            for p in raw_phrases[:12]:
                if not isinstance(p, dict):
                    continue
                txt = _clean_text(p.get("text"), "", 160)
                if not txt:
                    continue
                ps = max(0.0, round(_to_float(p.get("start"), 0.0), 3))
                pe = max(ps + 0.05, round(_to_float(p.get("end"), ps + 0.5), 3))
                phrases.append({"text": txt, "start": ps, "end": pe})
            if phrases:
                out["phrases"] = phrases
    elif mode == "striped_hero":
        out["bg"] = _clean_color(beat.get("bg"), "#0F1020")
        out["stripeColor"] = _clean_color(beat.get("stripeColor"), "#1A2350")
        out["eyebrow"] = _clean_text(beat.get("eyebrow"), "FEATURED STORY", 80)
        out["headlineLeft"] = _clean_text(beat.get("headlineLeft"), "HUMAN", 60)
        out["headlineRight"] = _clean_text(beat.get("headlineRight"), " CRAFT", 60)
        out["accentColor"] = _clean_color(beat.get("accentColor"), "#FFD93D")
        if beat.get("subCjk"):
            out["subCjk"] = _clean_text(beat.get("subCjk"), "", 80)
    elif mode == "project_counter":
        out["bg"] = _clean_color(beat.get("bg"), "#3B5BF5")
        out["stripeColor"] = _clean_color(beat.get("stripeColor"), "#4868FA")
        out["topLabel"] = _clean_text(beat.get("topLabel"), "CHAPTER", 60)
        total_seg = int(_clamp(_to_int(beat.get("totalSegments"), 8), 1, 24))
        filled_seg = int(_clamp(_to_int(beat.get("filledSegments"), 6), 0, total_seg))
        out["totalSegments"] = total_seg
        out["filledSegments"] = filled_seg
        out["bigNum"] = _clean_text(beat.get("bigNum"), f"{filled_seg:02d}", 12)
        out["totalNum"] = _clean_text(beat.get("totalNum"), f"/ {total_seg:02d}", 16)
        out["projectTitle"] = _clean_text(beat.get("projectTitle"), "Motion Study", 80)
        out["pillLabel"] = _clean_text(beat.get("pillLabel"), "Highlight", 48)
        out["desc"] = _clean_text(beat.get("desc"), "", 140)
    elif mode == "chart_callout":
        out["bg"] = _clean_color(beat.get("bg"), "#0F1020")
        out["dimAfter"] = round(_clamp(_to_float(beat.get("dimAfter"), 0.55), 0.0, 5.0), 3)
        out["dimOpacity"] = round(_clamp(_to_float(beat.get("dimOpacity"), 0.26), 0.05, 1.0), 3)
        out["calloutTop"] = _clean_text(beat.get("calloutTop"), "10x GROWTH", 80)
        out["calloutSub"] = _clean_text(beat.get("calloutSub"), "", 80)
        raw_bars = beat.get("bars")
        if isinstance(raw_bars, list):
            bars = []
            for b in raw_bars[:12]:
                if not isinstance(b, dict):
                    continue
                bars.append({
                    "label": _clean_text(b.get("label"), "", 24),
                    "value": round(_clamp(_to_float(b.get("value"), 0.5), 0.0, 1.0), 3),
                    "peak": bool(b.get("peak", False)),
                    **({"tag": _clean_text(b.get("tag"), "", 32)} if b.get("tag") else {}),
                })
            if bars:
                out["bars"] = bars
    elif mode == "accent_punch":
        out["bg"] = _clean_color(beat.get("bg") or beat.get("bgColor"), "#FFD93D")
        out["inkColor"] = _clean_color(beat.get("inkColor") or beat.get("textColor"), "#0F1020")
        out["mainText"] = _clean_text(beat.get("mainText") or beat.get("headline"), "CRAFT", 48)
        out["subLabel"] = _clean_text(beat.get("subLabel"), "", 60)
        raw_cols = beat.get("confettiColors")
        if isinstance(raw_cols, list):
            out["confettiColors"] = [_clean_color(c, "#FFFFFF") for c in raw_cols[:8]]
    elif mode == "quiet_luxury":
        out["bg"] = _clean_color(beat.get("bg"), "#040406")
        raw_segs = beat.get("segments")
        if isinstance(raw_segs, list):
            segs = []
            for s in raw_segs[:8]:
                if not isinstance(s, dict):
                    continue
                txt = _clean_text(s.get("text"), "", 180)
                if txt:
                    segs.append({"text": txt, "italic": bool(s.get("italic", False))})
            if segs:
                out["segments"] = segs
    elif mode == "bracket_reel":
        out["bg"] = _clean_color(beat.get("bg"), "#FF4422")
        out["inkColor"] = _clean_color(beat.get("inkColor"), "#0D0E12")
        out["topLeft"] = _clean_text(beat.get("topLeft"), "MOTION REEL", 60)
        out["topRight"] = _clean_text(beat.get("topRight"), "BAR 2/8  128 BPM", 60)
        out["prefix"] = _clean_text(beat.get("prefix"), "EVERY", 40)
        out["bracketWord"] = _clean_text(beat.get("bracketWord"), "FRAME", 40)
        out["suffix"] = _clean_text(beat.get("suffix"), "ON PURPOSE", 40)
    elif mode == "editorial_outro":
        out["bg"] = _clean_color(beat.get("bg"), "#F4F0E8")
        out["inkColor"] = _clean_color(beat.get("inkColor"), "#111113")
        out["periodColor"] = _clean_color(beat.get("periodColor"), "#FF4422")
        out["brandWord"] = _clean_text(beat.get("brandWord"), "AutoCaption", 48)
        out["subtitle"] = _clean_text(beat.get("subtitle"), "AI MOTION DIRECTOR", 80)
        if beat.get("ringText"):
            out["ringText"] = _clean_text(beat.get("ringText"), "AUTOCAPTION · HUMAN CRAFT · ", 120)
    if mode == "dynamic_grid":
        for k in ("gridTemplate", "gridFontPack", "gridChoreography", "gridTransitionStyle"):
            if beat.get(k):
                out[k] = _clean_text(beat.get(k), "", 48)
        if beat.get("gridSeed") is not None:
            out["gridSeed"] = int(_clamp(_to_int(beat.get("gridSeed"), 42), 1, 99999))
        if beat.get("gridHeroWordIndex") is not None:
            out["gridHeroWordIndex"] = max(0, _to_int(beat.get("gridHeroWordIndex"), 0))
    out["bgOpacity"] = round(
        _clamp(_to_float(beat.get("bgOpacity"), 1.0 if mode in OPAQUE_SLATE_MODES else 0.0), 0.0, 1.0),
        3,
    )

    return out


def sanitize_motion_direction(
    raw: Optional[Dict[str, Any]],
    options: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Validates & normalizes a v4 `motionDirection` object cleanly:
      - Enforces schemaVersion 'autocaption.motion_director.v4'
      - Clamps audio gain, chrome, background Ken Burns, and transition parameters
      - Normalizes beat timestamps monotonically (start >= 0, end > start, non-overlapping)
      - Filters `mode` against ALLOWED_BEAT_MODES and `sfx` against ALLOWED_SFX
      - Strictly validates Tier-2 `custom_scene` layers (zero eval/code execution)
    """
    opts = options if isinstance(options, dict) else {}
    src = raw if isinstance(raw, dict) else {}

    duration_limit = _to_float(opts.get("duration"), 0.0)
    default_provider = str(src.get("provider") or opts.get("provider") or "mcp").strip().lower()
    if default_provider not in ALLOWED_PROVIDERS:
        default_provider = "mcp"

    raw_audio = src.get("audio") if isinstance(src.get("audio"), dict) else {}
    audio = {
        "cutSfxEnabled": bool(raw_audio.get("cutSfxEnabled", False)),
        "masterGain": round(_clamp(_to_float(raw_audio.get("masterGain"), 0.42), 0.0, 1.0), 3),
    }

    raw_chrome = src.get("chrome") if isinstance(src.get("chrome"), dict) else {}
    chrome_type = str(raw_chrome.get("type") or "none").strip().lower()
    if chrome_type not in ALLOWED_CHROME_TYPES:
        chrome_type = "none"
    chrome = {
        "type": chrome_type,
        "dots": int(_clamp(_to_int(raw_chrome.get("dots"), 4), 1, 12)),
        "activeColor": _clean_color(raw_chrome.get("activeColor"), "#FFD93D"),
        "progressLine": bool(raw_chrome.get("progressLine", True)),
    }

    raw_bg = src.get("background") if isinstance(src.get("background"), dict) else {}
    bg_type = str(raw_bg.get("type") or "video_passthrough").strip().lower()
    if bg_type not in ALLOWED_BACKGROUND_TYPES:
        bg_type = "video_passthrough"
    background = {
        "type": bg_type,
        "zoomFrom": round(_clamp(_to_float(raw_bg.get("zoomFrom"), 1.0), 0.85, 1.4), 4),
        "zoomTo": round(_clamp(_to_float(raw_bg.get("zoomTo"), 1.052), 0.85, 1.4), 4),
        "panY": round(_clamp(_to_float(raw_bg.get("panY"), -8.0), -200.0, 200.0), 2),
    }

    raw_beats = src.get("beats") if isinstance(src.get("beats"), list) else []
    indexed_beats = []
    for idx, b in enumerate(raw_beats[:64]):
        if not isinstance(b, dict):
            continue
        s_val = max(0.0, _to_float(b.get("start"), 0.0))
        indexed_beats.append((s_val, idx, b))

    indexed_beats.sort(key=lambda item: (item[0], item[1]))

    beats: List[Dict[str, Any]] = []
    prev_end = 0.0
    for idx, (s_val, _, b) in enumerate(indexed_beats):
        start = round(max(prev_end, s_val), 3)
        raw_end = _to_float(b.get("end"), start + 1.5)
        end = round(max(start + 0.15, raw_end), 3)
        if duration_limit > 0.2:
            if start >= duration_limit:
                continue
            end = round(min(duration_limit, max(start + 0.15, end)), 3)
            if end <= start:
                continue
        prev_end = end

        mode = str(b.get("mode") or "editorial_cluster").strip()
        if mode not in ALLOWED_BEAT_MODES:
            mode = "editorial_cluster"

        raw_trans = b.get("transition") if isinstance(b.get("transition"), dict) else {}
        t_style = str(raw_trans.get("style") or "luxury_editorial").strip()
        if t_style not in ALLOWED_TRANSITION_STYLES:
            t_style = "luxury_editorial"
        transition = {
            "style": t_style,
            "duration": round(_clamp(_to_float(raw_trans.get("duration"), 0.34), 0.05, 1.5), 3),
            "blurPx": round(_clamp(_to_float(raw_trans.get("blurPx"), 6.5), 0.0, 24.0), 2),
        }

        tier2 = sanitize_tier2_layer(b.get("tier2"))
        if mode == "custom_scene" and tier2 is None:
            mode = "editorial_cluster"

        beat_id = _clean_text(b.get("id"), f"b{idx + 1}", 48) or f"b{idx + 1}"
        beat_label = _clean_text(b.get("label"), f"Beat {idx + 1}", 80) or f"Beat {idx + 1}"
        seg_id = _clean_text(b.get("segmentId"), "", 64) or None

        clean_beat: Dict[str, Any] = {
            "id": beat_id,
            "label": beat_label,
            "start": start,
            "end": end,
            "segmentId": seg_id,
            "mode": mode,
            "sfx": _sanitize_sfx(b.get("sfx")),
            "transition": transition,
        }
        if tier2 is not None:
            clean_beat["tier2"] = tier2

        clean_beat.update(_sanitize_beat_mode_fields(b, mode))
        beats.append(clean_beat)

    out: Dict[str, Any] = {
        "schemaVersion": MOTION_DIRECTION_SCHEMA_VERSION,
        "prompt": _clean_text(src.get("prompt"), "", 2000),
        "provider": default_provider,
        "audio": audio,
        "tier2Enabled": bool(src.get("tier2Enabled", src.get("tier2CustomScene", False))),
        "chrome": chrome,
        "background": background,
        "beats": beats,
    }
    if src.get("activeReel"):
        out["activeReel"] = _clean_text(src.get("activeReel"), "", 48)
    return out


def _scale_beats_to_duration(beats: List[Dict[str, Any]], base_duration: float, target_duration: Optional[float]) -> List[Dict[str, Any]]:
    if not target_duration or target_duration <= 0.2 or base_duration <= 0.0:
        return beats
    if abs(target_duration - base_duration) < 0.05:
        return beats
    ratio = float(target_duration) / float(base_duration)
    scaled: List[Dict[str, Any]] = []
    for b in beats:
        nb = copy.deepcopy(b)
        nb["start"] = round(float(nb["start"]) * ratio, 3)
        nb["end"] = round(float(nb["end"]) * ratio, 3)
        if isinstance(nb.get("phrases"), list):
            for p in nb["phrases"]:
                p["start"] = round(float(p["start"]) * ratio, 3)
                p["end"] = round(float(p["end"]) * ratio, 3)
        scaled.append(nb)
    return scaled


def create_demo_motion_direction(
    reel_id: str = "editorial_hook",
    segments: Optional[List[Dict[str, Any]]] = None,
    duration: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Generates one of the 3 curated Round-3 Human-Craft demo motionDirection blueprints:
      - 'editorial_hook': Ref 1 box-free Blackletter + serif clusters & minimal pullback
      - 'kinetic_slides': Ref 3 16:9 kinetic slide deck (stripes, 06/08 counter, chart, confetti)
      - 'quiet_luxury_reel': Refs 2 & 4 obsidian serif, vermilion viewfinder brackets, cream outro
    """
    rid = str(reel_id or "editorial_hook").strip().lower()

    if rid == "kinetic_slides":
        base_dur = 8.0
        raw = {
            "schemaVersion": MOTION_DIRECTION_SCHEMA_VERSION,
            "activeReel": "kinetic_slides",
            "prompt": "High-impact 16:9 kinetic slide deck: navy drifting stripes intro, cobalt 06/08 project counter, dimmed green-peak growth chart with yellow callout, and full-yellow confetti punch.",
            "provider": "mcp",
            "audio": {"cutSfxEnabled": True, "masterGain": 0.42},
            "tier2Enabled": False,
            "chrome": {"type": "slide_dots", "dots": 4, "activeColor": "#FFD93D", "progressLine": True},
            "background": {"type": "video_passthrough", "zoomFrom": 1.0, "zoomTo": 1.0, "panY": 0},
            "beats": [
                {
                    "id": "s1",
                    "label": "01 Hero Stripes",
                    "start": 0.0,
                    "end": 1.85,
                    "mode": "striped_hero",
                    "sfx": [],
                    "bg": "#0F1020",
                    "stripeColor": "#1A2350",
                    "eyebrow": "8 MONTHS OF SIDE PROJECTS",
                    "headlineLeft": "8 MONTHS",
                    "headlineRight": " OF SHIPPING",
                    "accentColor": "#FFD93D",
                    "subCjk": "2026年4月から・作ったものまとめ",
                },
                {
                    "id": "s2",
                    "label": "02 Counter 06/08",
                    "start": 1.85,
                    "end": 3.85,
                    "mode": "project_counter",
                    "sfx": ["whoosh", "pop"],
                    "bg": "#3B5BF5",
                    "stripeColor": "#4868FA",
                    "topLabel": "作ったもの",
                    "totalSegments": 8,
                    "filledSegments": 6,
                    "bigNum": "06",
                    "totalNum": "/ 08",
                    "projectTitle": "Stream Audio Tuner",
                    "pillLabel": "Chrome Extension",
                    "desc": "Real-time tab EQ, loudness limiter & studio warmth",
                },
                {
                    "id": "s3",
                    "label": "03 Growth Chart",
                    "start": 3.85,
                    "end": 6.0,
                    "mode": "chart_callout",
                    "sfx": ["whoosh"],
                    "bg": "#0F1020",
                    "dimAfter": 0.55,
                    "dimOpacity": 0.26,
                    "calloutTop": "10x ORGANIC GROWTH",
                    "calloutSub": "利用者の山を作るのは",
                    "bars": [
                        {"label": "4月", "value": 0.24, "peak": False},
                        {"label": "5月", "value": 0.36, "peak": False},
                        {"label": "6月", "value": 0.88, "peak": True, "tag": "Launch Peak"},
                        {"label": "7月", "value": 0.44, "peak": False},
                        {"label": "8月", "value": 0.51, "peak": False},
                        {"label": "9月", "value": 0.58, "peak": False},
                        {"label": "10月", "value": 0.96, "peak": True, "tag": "古戦場明け"},
                        {"label": "11月", "value": 0.64, "peak": False},
                    ],
                },
                {
                    "id": "s4",
                    "label": "04 Accent Punch",
                    "start": 6.0,
                    "end": 8.0,
                    "mode": "accent_punch",
                    "sfx": ["pop"],
                    "bg": "#FFD93D",
                    "inkColor": "#0F1020",
                    "mainText": "体力",
                    "subLabel": "STAMINA & CRAFT",
                    "confettiColors": ["#3B5BF5", "#EF4444", "#0F1020", "#FFFFFF"],
                },
            ],
        }
    elif rid == "quiet_luxury_reel":
        base_dur = 8.0
        raw = {
            "schemaVersion": MOTION_DIRECTION_SCHEMA_VERSION,
            "activeReel": "quiet_luxury_reel",
            "prompt": "Obsidian quiet luxury Playfair serif with selective italic emphasis, hard-cutting into vermilion viewfinder brackets + elastic FRAME lockup and cream AutoCaption outro.",
            "provider": "mcp",
            "audio": {"cutSfxEnabled": True, "masterGain": 0.42},
            "tier2Enabled": False,
            "chrome": {"type": "none", "dots": 4, "activeColor": "#FF4422", "progressLine": False},
            "background": {"type": "video_passthrough", "zoomFrom": 1.0, "zoomTo": 1.0, "panY": 0},
            "beats": [
                {
                    "id": "q1",
                    "label": "01 Quiet Luxury",
                    "start": 0.0,
                    "end": 2.1,
                    "mode": "quiet_luxury",
                    "sfx": [],
                    "bg": "#040406",
                    "segments": [{"text": "Take everything humans have ever invented.", "italic": False}],
                },
                {
                    "id": "q2",
                    "label": "02 Selective Italic",
                    "start": 2.1,
                    "end": 4.2,
                    "mode": "quiet_luxury",
                    "sfx": [],
                    "bg": "#040406",
                    "segments": [
                        {"text": "Now fit it into ", "italic": False},
                        {"text": "one day.", "italic": True},
                    ],
                },
                {
                    "id": "q3",
                    "label": "03 Bracket Reel",
                    "start": 4.2,
                    "end": 6.25,
                    "mode": "bracket_reel",
                    "sfx": ["tick", "whoosh"],
                    "bg": "#FF4422",
                    "inkColor": "#0D0E12",
                    "topLeft": "CLAUDE MOTION REEL 2026",
                    "topRight": "BAR 2/8  128 BPM",
                    "prefix": "EVERY",
                    "bracketWord": "FRAME",
                    "suffix": "ON PURPOSE",
                },
                {
                    "id": "q4",
                    "label": "04 Editorial Outro",
                    "start": 6.25,
                    "end": 8.0,
                    "mode": "editorial_outro",
                    "sfx": ["pop"],
                    "bg": "#F4F0E8",
                    "inkColor": "#111113",
                    "periodColor": "#FF4422",
                    "brandWord": "AutoCaption",
                    "subtitle": "AI MOTION DIRECTOR",
                    "ringText": "AUTOCAPTION · HUMAN CRAFT · MOTION DIRECTOR · ",
                    "tier2": {
                        "layerType": "concentric_ring",
                        "params": {
                            "ringText": "AUTOCAPTION · HUMAN CRAFT · MOTION DIRECTOR · ",
                            "radiusRef": 384,
                            "speed": 0.42,
                            "opacity": 0.16,
                            "accentColor": "#FF4422",
                            "inkColor": "#111113",
                        },
                    },
                },
            ],
        }
    else:
        base_dur = 7.5
        raw = {
            "schemaVersion": MOTION_DIRECTION_SCHEMA_VERSION,
            "activeReel": "editorial_hook",
            "prompt": "Human-craft editorial talking-head over real portrait: asymmetric Blackletter & serif chest clusters with zero boxes, then pull back to quiet minimal serif.",
            "provider": "mcp",
            "audio": {"cutSfxEnabled": True, "masterGain": 0.42},
            "tier2Enabled": False,
            "chrome": {"type": "none", "dots": 4, "activeColor": "#F3D06B", "progressLine": False},
            "background": {"type": "portrait_ken_burns", "zoomFrom": 1.0, "zoomTo": 1.052, "panY": -8},
            "beats": [
                {
                    "id": "b1",
                    "label": "If the Angels",
                    "start": 0.0,
                    "end": 1.7,
                    "mode": "editorial_cluster",
                    "sfx": [],
                    "anchorX": 98,
                    "anchorY": 528,
                    "lines": [
                        {"text": "If the", "font": "Inter", "size": 30, "color": "#FFFFFF", "xOffset": 10, "yOffset": 0, "glow": False},
                        {"text": "Angels", "font": "UnifrakturMaguntia", "size": 106, "color": "#FFF9E8", "colorTo": "#F4CA64", "xOffset": 0, "yOffset": 38, "glow": True, "glowColor": "rgba(244, 202, 100, 0.48)"},
                    ],
                },
                {
                    "id": "b2",
                    "label": "Possibility of Suffering",
                    "start": 1.7,
                    "end": 3.65,
                    "mode": "editorial_cluster",
                    "sfx": ["whoosh"],
                    "anchorX": 74,
                    "anchorY": 490,
                    "lines": [
                        {"text": "The other is the", "font": "Inter", "size": 25, "color": "#F8FAFC", "xOffset": 2, "yOffset": 0, "glow": False},
                        {"text": "Possibility", "font": "Playfair Display", "size": 62, "color": "#FFFFFF", "xOffset": 0, "yOffset": 34, "glow": False},
                        {"text": "of", "font": "Inter", "size": 23, "color": "rgba(255,255,255,0.92)", "xOffset": 4, "yOffset": 110, "glow": False},
                        {"text": "Suffering.", "font": "Playfair Display", "size": 68, "color": "#F0C35A", "xOffset": 0, "yOffset": 144, "glow": True, "glowColor": "rgba(240, 195, 90, 0.56)"},
                    ],
                },
                {
                    "id": "b3",
                    "label": "For the Joy",
                    "start": 3.65,
                    "end": 5.3,
                    "mode": "editorial_cluster",
                    "sfx": ["whoosh"],
                    "anchorX": 84,
                    "anchorY": 514,
                    "lines": [
                        {
                            "inline": [
                                {"text": "For the ", "font": "Inter", "size": 28, "color": "#FFFFFF", "yAdjust": -10},
                                {"text": "Joy", "font": "UnifrakturMaguntia", "size": 112, "color": "#FFF9E8", "colorTo": "#F4CA64", "glow": True, "glowColor": "rgba(244, 202, 100, 0.50)"},
                            ],
                            "xOffset": 0,
                            "yOffset": 0,
                        },
                        {"text": "that was set before Him", "font": "Inter", "size": 26, "color": "#FFFFFF", "xOffset": 8, "yOffset": 112, "glow": False},
                    ],
                },
                {
                    "id": "b4",
                    "label": "Human Pullback",
                    "start": 5.3,
                    "end": 7.5,
                    "mode": "minimal_story",
                    "sfx": [],
                    "anchorX": 270,
                    "anchorY": 632,
                    "phrases": [
                        {"text": "was set", "start": 5.3, "end": 6.0},
                        {"text": "before Him,", "start": 6.0, "end": 6.75},
                        {"text": "in the present.", "start": 6.75, "end": 7.5},
                    ],
                },
            ],
        }

    raw["beats"] = _scale_beats_to_duration(raw["beats"], base_dur, duration)

    if isinstance(segments, list) and segments:
        for i, b in enumerate(raw["beats"]):
            if i < len(segments) and isinstance(segments[i], dict) and segments[i].get("id"):
                b["segmentId"] = str(segments[i]["id"])

    return sanitize_motion_direction(raw, {"duration": duration} if duration else None)
