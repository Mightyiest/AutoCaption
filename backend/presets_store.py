"""
Unified Preset Store for AutoCaption Studio.
Loads canonical built-in presets from frontend/src/engine/builtinPresets.json
and manages persistent disk-backed user custom presets in backend/storage/custom_presets.json.
"""

import copy
import datetime
import json
import os
import re
import threading
import uuid
from typing import Any, Dict, List, Optional

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(BASE_DIR, ".."))
STORAGE_DIR = os.path.join(BASE_DIR, "storage")
BUILTIN_PRESETS_PATH = os.path.join(REPO_ROOT, "frontend", "src", "engine", "builtinPresets.json")
CUSTOM_PRESETS_PATH = os.path.join(STORAGE_DIR, "custom_presets.json")

os.makedirs(STORAGE_DIR, exist_ok=True)

_LOCK = threading.RLock()

LAYOUT_MODES = ("standard", "dynamic_grid", "ai_director")
GRID_TEMPLATES = ("bento_editorial", "kinetic_collage", "brutalist_hud", "fullframe_takeover")
GRID_CHOREOGRAPHIES = ("progressive", "spotlight")
GRID_EASINGS = ("editorial", "spring", "expo", "back")
GRID_TRANSITION_STYLES = ("luxury_editorial", "char_slit_ae", "silk_camera", "chromatic_snap")
GRID_FONT_PACKS = ("swiss_editorial", "viral_bold", "tech_brutalist", "luxury_serif", "human_craft")

_FALLBACK_DEFAULT_STYLE: Dict[str, Any] = {
    "fontFamily": "Montserrat",
    "fontSize": 34,
    "fontWeight": "800",
    "fontStyle": "normal",
    "textTransform": "uppercase",
    "textAlign": "center",
    "wordSpacing": 8,
    "letterSpacing": -0.5,
    "lineHeight": 1.02,
    "containerWidthPercent": 90,
    "primaryColor": "#FFFFFF",
    "activeColor": "#FFFFFF",
    "inactiveOpacity": 100,
    "strokeEnabled": True,
    "strokeColor": "#000000",
    "strokeWidth": 6,
    "shadowEnabled": False,
    "shadowColor": "#000000",
    "shadowBlur": 0,
    "shadowOffsetX": 0,
    "shadowOffsetY": 0,
    "glowEnabled": False,
    "glowColor": "#38BDF8",
    "glowBlur": 0,
    "backgroundEnabled": False,
    "backgroundColor": "transparent",
    "backgroundOpacity": 85,
    "backgroundPadding": 0,
    "backgroundPaddingX": 0,
    "backgroundPaddingY": 0,
    "borderRadius": 0,
    "backgroundBorderEnabled": False,
    "backgroundBorderWidth": 0,
    "backgroundBorderColor": "transparent",
    "backgroundBlur": 0,
    "positionX": 50,
    "positionY": 74,
    "animationType": "none",
    "maxWordsPerSegment": 3,
    "autoEmojiEnabled": False,
    "emojiStyle": "apple",
    "emojiAnimation": "pop",
    "emojiPosition": "above_word",
    "emojiSize": 42,
    "activeHighlightEnabled": True,
    "autoEmphasisEnabled": False,
    "emphasisColor": "#00FF66",
    "emphasisScale": 1.15,
    "emphasisGlowEnabled": True,
    "emphasisMode": "active_only",
    "layoutMode": "standard",
    "gridTemplate": "bento_editorial",
    "gridChoreography": "progressive",
    "gridEasing": "editorial",
    "gridTransitionStyle": "luxury_editorial",
    "gridMotionBlurEnabled": True,
    "gridCameraDrift": True,
    "gridFontPack": "swiss_editorial",
    "gridPrimaryFont": "Outfit",
    "gridHeroFont": "Bebas Neue",
    "gridEditorialFont": "Playfair Display",
    "gridMonoFont": "JetBrains Mono",
    "gridAccentColor": "#E5FF00",
    "gridAccentTextColor": "#0A0B0E",
    "gridSurfaceColor": "#141824",
    "gridSurfaceOpacity": 82,
    "gridBorderColor": "rgba(255, 255, 255, 0.26)",
    "gridTileRadius": 32,
    "gridTileGap": 24,
    "gridBackdropDim": 0,
    "gridSeed": 42,
    "gridShowIndices": True,
    "gridHollowOutline": False,
}


def _to_float(val: Any, default: float) -> float:
    if val is None:
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _load_builtin_raw() -> Dict[str, Any]:
    if os.path.isfile(BUILTIN_PRESETS_PATH):
        try:
            with open(BUILTIN_PRESETS_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
    return {"version": 1, "defaultStyle": copy.deepcopy(_FALLBACK_DEFAULT_STYLE), "presets": []}


def get_default_style() -> Dict[str, Any]:
    raw = _load_builtin_raw()
    ds = raw.get("defaultStyle")
    if isinstance(ds, dict):
        merged = dict(_FALLBACK_DEFAULT_STYLE)
        merged.update(ds)
        return merged
    return dict(_FALLBACK_DEFAULT_STYLE)


def sanitize_style(style: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Python mirror of frontend/src/engine/presets.js sanitizeStyle() for 1:1 parity."""
    default_style = get_default_style()
    s = style if isinstance(style, dict) else {}

    out = dict(default_style)
    out.update(s)

    font_family = str(s.get("fontFamily") or default_style["fontFamily"]).strip() or default_style["fontFamily"]
    text_transform = str(s.get("textTransform") or "").lower()
    if text_transform not in ("uppercase", "lowercase", "capitalize", "none"):
        text_transform = default_style["textTransform"]

    text_align = str(s.get("textAlign") or "").lower()
    if text_align not in ("center", "left", "right"):
        text_align = default_style["textAlign"]

    raw_bg = s.get("backgroundColor") if s.get("backgroundColor") is not None else default_style["backgroundColor"]
    normalized_bg_color = raw_bg
    parsed_opacity = s.get("backgroundOpacity")
    if isinstance(raw_bg, str):
        rgba_match = re.match(
            r"^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$",
            raw_bg.strip(),
            re.IGNORECASE,
        )
        if rgba_match:
            r = int(_clamp(round(float(rgba_match.group(1))), 0, 255))
            g = int(_clamp(round(float(rgba_match.group(2))), 0, 255))
            b = int(_clamp(round(float(rgba_match.group(3))), 0, 255))
            normalized_bg_color = f"#{r:02X}{g:02X}{b:02X}"
            if parsed_opacity is None and rgba_match.group(4) is not None:
                parsed_opacity = round(float(rgba_match.group(4)) * 100)

    if "backgroundEnabled" in s and s["backgroundEnabled"] is not None:
        bg_enabled = bool(s["backgroundEnabled"])
    else:
        bg_enabled = bool(raw_bg) and str(raw_bg).lower() != "transparent"

    if "strokeEnabled" in s and s["strokeEnabled"] is not None:
        stroke_enabled = bool(s["strokeEnabled"])
    else:
        stroke_enabled = _to_float(s.get("strokeWidth"), 6.0) > 0

    if "shadowEnabled" in s and s["shadowEnabled"] is not None:
        shadow_enabled = bool(s["shadowEnabled"])
    else:
        shadow_enabled = (
            _to_float(s.get("shadowBlur"), 0.0) > 0
            or _to_float(s.get("shadowOffsetX"), 0.0) != 0
            or _to_float(s.get("shadowOffsetY"), 0.0) != 0
        ) and str(s.get("shadowColor") or "").lower() != "transparent"

    emoji_style = str(s.get("emojiStyle") or "").lower()
    if emoji_style not in ("apple", "system"):
        emoji_style = "apple"

    emoji_anim = str(s.get("emojiAnimation") or "").lower()
    if emoji_anim not in ("pop", "bounce", "float", "none"):
        emoji_anim = default_style["emojiAnimation"]

    emoji_pos = str(s.get("emojiPosition") or "").lower()
    if emoji_pos not in ("above_word", "inline", "top_center"):
        emoji_pos = default_style["emojiPosition"]

    emphasis_mode = str(s.get("emphasisMode") or "").lower()
    if emphasis_mode not in ("active_only", "always"):
        emphasis_mode = default_style["emphasisMode"]

    def _pick_enum(key: str, allowed: tuple) -> str:
        val = str(s.get(key) or "").strip().lower()
        return val if val in allowed else default_style[key]

    def _clean_str(key: str) -> str:
        raw_val = s.get(key)
        if raw_val is None:
            return str(default_style[key])
        txt = str(raw_val).strip()
        return txt if txt else str(default_style[key])

    primary_color = s.get("primaryColor") or default_style["primaryColor"]
    active_color = s.get("activeColor") or s.get("primaryColor") or default_style["activeColor"]

    bg_pad_base = s.get("backgroundPadding")
    out.update({
        "fontFamily": font_family,
        "fontSize": _clamp(_to_float(s.get("fontSize"), default_style["fontSize"]), 12, 120),
        "fontWeight": str(s.get("fontWeight") or default_style["fontWeight"]),
        "fontStyle": "italic" if s.get("fontStyle") == "italic" else "normal",
        "textTransform": text_transform,
        "textAlign": text_align,
        "wordSpacing": _clamp(_to_float(s.get("wordSpacing"), default_style["wordSpacing"]), 0, 40),
        "letterSpacing": _clamp(_to_float(s.get("letterSpacing"), default_style["letterSpacing"]), -5, 20),
        "lineHeight": _clamp(_to_float(s.get("lineHeight"), default_style["lineHeight"]), 0.7, 3.0),
        "containerWidthPercent": _clamp(_to_float(s.get("containerWidthPercent"), default_style["containerWidthPercent"]), 40, 100),
        "primaryColor": primary_color,
        "activeColor": active_color,
        "inactiveOpacity": _clamp(_to_float(s.get("inactiveOpacity"), default_style["inactiveOpacity"]), 15, 100),
        "activeHighlightEnabled": bool(s["activeHighlightEnabled"]) if s.get("activeHighlightEnabled") is not None else default_style["activeHighlightEnabled"],
        "strokeEnabled": stroke_enabled,
        "strokeColor": s.get("strokeColor") or default_style["strokeColor"],
        "strokeWidth": _clamp(_to_float(s.get("strokeWidth"), default_style["strokeWidth"]), 0, 24),
        "shadowEnabled": shadow_enabled,
        "shadowColor": s.get("shadowColor") or default_style["shadowColor"],
        "shadowBlur": _clamp(_to_float(s.get("shadowBlur"), default_style["shadowBlur"]), 0, 40),
        "shadowOffsetX": _to_float(s.get("shadowOffsetX"), default_style["shadowOffsetX"]),
        "shadowOffsetY": _to_float(s.get("shadowOffsetY"), default_style["shadowOffsetY"]),
        "glowEnabled": bool(s.get("glowEnabled", False)),
        "glowColor": s.get("glowColor") or default_style["glowColor"],
        "glowBlur": _clamp(_to_float(s.get("glowBlur"), default_style["glowBlur"]), 0, 50),
        "backgroundEnabled": bg_enabled,
        "backgroundColor": normalized_bg_color,
        "backgroundOpacity": _clamp(_to_float(parsed_opacity, default_style["backgroundOpacity"]), 0, 100),
        "backgroundPadding": _clamp(_to_float(bg_pad_base, default_style["backgroundPadding"]), 0, 50),
        "backgroundPaddingX": _clamp(_to_float(s.get("backgroundPaddingX"), _to_float(bg_pad_base, default_style["backgroundPaddingX"])), 0, 60),
        "backgroundPaddingY": _clamp(_to_float(s.get("backgroundPaddingY"), _to_float(bg_pad_base, default_style["backgroundPaddingY"])), 0, 40),
        "borderRadius": _clamp(_to_float(s.get("borderRadius"), default_style["borderRadius"]), 0, 999),
        "backgroundBorderEnabled": bool(s.get("backgroundBorderEnabled", False)),
        "backgroundBorderWidth": _clamp(_to_float(s.get("backgroundBorderWidth"), default_style["backgroundBorderWidth"]), 0, 12),
        "backgroundBorderColor": s.get("backgroundBorderColor") or default_style["backgroundBorderColor"],
        "backgroundBlur": _clamp(_to_float(s.get("backgroundBlur"), default_style["backgroundBlur"]), 0, 30),
        "positionX": _clamp(_to_float(s.get("positionX"), default_style["positionX"]), 5, 95),
        "positionY": _clamp(_to_float(s.get("positionY"), default_style["positionY"]), 5, 95),
        "animationType": str(s.get("animationType") or default_style["animationType"]),
        "maxWordsPerSegment": int(_clamp(round(_to_float(s.get("maxWordsPerSegment"), default_style["maxWordsPerSegment"])), 1, 8)),
        "autoEmojiEnabled": bool(s["autoEmojiEnabled"]) if s.get("autoEmojiEnabled") is not None else default_style["autoEmojiEnabled"],
        "emojiStyle": emoji_style,
        "emojiAnimation": emoji_anim,
        "emojiPosition": emoji_pos,
        "emojiSize": _clamp(_to_float(s.get("emojiSize"), default_style["emojiSize"]), 16, 96),
        "autoEmphasisEnabled": bool(s["autoEmphasisEnabled"]) if s.get("autoEmphasisEnabled") is not None else default_style["autoEmphasisEnabled"],
        "emphasisColor": s.get("emphasisColor") or default_style["emphasisColor"],
        "emphasisScale": _clamp(_to_float(s.get("emphasisScale"), default_style["emphasisScale"]), 1.0, 1.4),
        "emphasisGlowEnabled": bool(s["emphasisGlowEnabled"]) if s.get("emphasisGlowEnabled") is not None else default_style["emphasisGlowEnabled"],
        "emphasisMode": emphasis_mode,
        "layoutMode": _pick_enum("layoutMode", LAYOUT_MODES),
        "gridTemplate": _pick_enum("gridTemplate", GRID_TEMPLATES),
        "gridChoreography": _pick_enum("gridChoreography", GRID_CHOREOGRAPHIES),
        "gridEasing": _pick_enum("gridEasing", GRID_EASINGS),
        "gridTransitionStyle": _pick_enum("gridTransitionStyle", GRID_TRANSITION_STYLES),
        "gridMotionBlurEnabled": bool(s["gridMotionBlurEnabled"]) if s.get("gridMotionBlurEnabled") is not None else default_style["gridMotionBlurEnabled"],
        "gridCameraDrift": bool(s["gridCameraDrift"]) if s.get("gridCameraDrift") is not None else default_style["gridCameraDrift"],
        "gridFontPack": _pick_enum("gridFontPack", GRID_FONT_PACKS),
        "gridPrimaryFont": _clean_str("gridPrimaryFont"),
        "gridHeroFont": _clean_str("gridHeroFont"),
        "gridEditorialFont": _clean_str("gridEditorialFont"),
        "gridMonoFont": _clean_str("gridMonoFont"),
        "gridAccentColor": _clean_str("gridAccentColor"),
        "gridAccentTextColor": _clean_str("gridAccentTextColor"),
        "gridSurfaceColor": _clean_str("gridSurfaceColor"),
        "gridSurfaceOpacity": _clamp(_to_float(s.get("gridSurfaceOpacity"), default_style["gridSurfaceOpacity"]), 0, 100),
        "gridBorderColor": _clean_str("gridBorderColor"),
        "gridTileRadius": _clamp(_to_float(s.get("gridTileRadius"), default_style["gridTileRadius"]), 0, 48),
        "gridTileGap": _clamp(_to_float(s.get("gridTileGap"), default_style["gridTileGap"]), 0, 48),
        "gridBackdropDim": _clamp(_to_float(s.get("gridBackdropDim"), default_style["gridBackdropDim"]), 0, 90),
        "gridSeed": int(_clamp(round(_to_float(s.get("gridSeed"), default_style["gridSeed"])), 1, 99999)),
        "gridShowIndices": bool(s["gridShowIndices"]) if s.get("gridShowIndices") is not None else default_style["gridShowIndices"],
        "gridHollowOutline": bool(s["gridHollowOutline"]) if s.get("gridHollowOutline") is not None else default_style["gridHollowOutline"],
    })

    # Normalize integer-like numeric values cleanly where appropriate
    for int_key in (
        "fontSize", "wordSpacing", "containerWidthPercent", "inactiveOpacity",
        "strokeWidth", "shadowBlur", "glowBlur", "backgroundOpacity",
        "backgroundPadding", "backgroundPaddingX", "backgroundPaddingY",
        "borderRadius", "backgroundBorderWidth", "backgroundBlur",
        "positionX", "positionY", "emojiSize", "maxWordsPerSegment",
        "gridSurfaceOpacity", "gridTileRadius", "gridTileGap", "gridBackdropDim", "gridSeed",
    ):
        v = out.get(int_key)
        if isinstance(v, float) and v.is_integer():
            out[int_key] = int(v)

    return out


def get_builtin_presets() -> List[Dict[str, Any]]:
    raw = _load_builtin_raw()
    result: List[Dict[str, Any]] = []
    for p in raw.get("presets") or []:
        if not isinstance(p, dict) or not p.get("id"):
            continue
        result.append({
            "id": str(p["id"]),
            "name": str(p.get("name") or p["id"]),
            "description": str(p.get("description") or ""),
            "badge": str(p.get("badge") or "BUILTIN"),
            "isCustom": False,
            "style": sanitize_style(p.get("style") or {}),
        })
    return result


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", str(name or "").strip().lower()).strip("_")
    return slug[:36] or "style"


def _atomic_write_json(path: str, payload: Any) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp_path = f"{path}.{uuid.uuid4().hex[:6]}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def load_custom_presets(custom_path: Optional[str] = None) -> List[Dict[str, Any]]:
    target = custom_path or CUSTOM_PRESETS_PATH
    with _LOCK:
        if not os.path.isfile(target):
            return []
        try:
            with open(target, "r", encoding="utf-8") as f:
                raw = json.load(f)
        except Exception:
            return []

        items = raw.get("presets", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        out: List[Dict[str, Any]] = []
        seen_ids = set()
        for item in items:
            if not isinstance(item, dict):
                continue
            pid = str(item.get("id") or "").strip()
            name = str(item.get("name") or "").strip()
            if not pid or not name or pid in seen_ids:
                continue
            seen_ids.add(pid)
            out.append({
                "id": pid,
                "name": name,
                "description": str(item.get("description") or ""),
                "badge": str(item.get("badge") or "CUSTOM").strip().upper()[:16] or "CUSTOM",
                "isCustom": True,
                "createdAt": item.get("createdAt") or item.get("created_at") or "",
                "updatedAt": item.get("updatedAt") or item.get("updated_at") or "",
                "style": sanitize_style(item.get("style") or {}),
            })
        return out


def _save_custom_presets(presets: List[Dict[str, Any]], custom_path: Optional[str] = None) -> None:
    target = custom_path or CUSTOM_PRESETS_PATH
    payload = {
        "version": 1,
        "updatedAt": datetime.datetime.now().isoformat(),
        "presets": presets,
    }
    _atomic_write_json(target, payload)


def get_all_presets(custom_path: Optional[str] = None) -> Dict[str, List[Dict[str, Any]]]:
    builtin = get_builtin_presets()
    custom = load_custom_presets(custom_path=custom_path)
    return {
        "builtin": builtin,
        "custom": custom,
        "all": [*custom, *builtin],
    }


def get_preset_by_id(preset_id: Optional[str], custom_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    if not preset_id:
        return None
    needle = str(preset_id).strip()
    needle_low = needle.lower()
    if needle_low == "beast":
        needle_low = "mrbeast"

    custom = load_custom_presets(custom_path=custom_path)
    builtin = get_builtin_presets()
    combined = [*custom, *builtin]

    # 1. Exact ID match
    for p in combined:
        if p["id"] == needle:
            return p
    # 2. Case-insensitive ID match
    for p in combined:
        if p["id"].lower() == needle_low:
            return p
    # 3. Case-insensitive Name match (super convenient for MCP natural language!)
    for p in combined:
        if p["name"].strip().lower() == needle_low:
            return p
    return None


def create_custom_preset(
    name: str,
    style: Dict[str, Any],
    description: str = "",
    badge: str = "CUSTOM",
    preset_id: Optional[str] = None,
    custom_path: Optional[str] = None,
) -> Dict[str, Any]:
    clean_name = str(name or "").strip()
    if not clean_name:
        raise ValueError("Preset name cannot be empty.")

    builtin_ids = {p["id"].lower() for p in get_builtin_presets()}
    now = datetime.datetime.now().isoformat()

    with _LOCK:
        existing = load_custom_presets(custom_path=custom_path)
        existing_ids = {p["id"].lower() for p in existing}

        if preset_id:
            clean_id = re.sub(r"[^a-zA-Z0-9_-]", "", str(preset_id).strip())
            if not clean_id or clean_id.lower() in builtin_ids:
                clean_id = f"custom_{_slugify(clean_name)}_{uuid.uuid4().hex[:6]}"
        else:
            base_id = f"custom_{_slugify(clean_name)}"
            clean_id = base_id if (base_id.lower() not in existing_ids and base_id.lower() not in builtin_ids) else f"{base_id}_{uuid.uuid4().hex[:6]}"

        # If preset_id already exists among custom presets, update in place; otherwise append at top
        entry = {
            "id": clean_id,
            "name": clean_name,
            "description": str(description or "").strip(),
            "badge": (str(badge or "CUSTOM").strip().upper()[:16] or "CUSTOM"),
            "isCustom": True,
            "createdAt": now,
            "updatedAt": now,
            "style": sanitize_style(style or {}),
        }

        updated = False
        for i, p in enumerate(existing):
            if p["id"].lower() == clean_id.lower():
                entry["createdAt"] = p.get("createdAt") or now
                existing[i] = entry
                updated = True
                break
        if not updated:
            existing.insert(0, entry)

        _save_custom_presets(existing, custom_path=custom_path)
        return entry


def update_custom_preset(
    preset_id: str,
    name: Optional[str] = None,
    style: Optional[Dict[str, Any]] = None,
    description: Optional[str] = None,
    badge: Optional[str] = None,
    custom_path: Optional[str] = None,
) -> Dict[str, Any]:
    target_id = str(preset_id or "").strip()
    if not target_id:
        raise ValueError("Preset ID is required.")

    builtin_ids = {p["id"].lower() for p in get_builtin_presets()}
    if target_id.lower() in builtin_ids:
        raise ValueError("Built-in presets cannot be modified directly. Duplicate it into a custom preset instead.")

    with _LOCK:
        existing = load_custom_presets(custom_path=custom_path)
        for i, p in enumerate(existing):
            if p["id"].lower() == target_id.lower():
                next_name = str(name).strip() if name is not None else p["name"]
                if not next_name:
                    raise ValueError("Preset name cannot be empty.")
                next_desc = str(description).strip() if description is not None else p.get("description", "")
                next_badge = (str(badge).strip().upper()[:16] or "CUSTOM") if badge is not None else p.get("badge", "CUSTOM")
                next_style = sanitize_style(style) if style is not None else p["style"]
                updated_entry = {
                    **p,
                    "name": next_name,
                    "description": next_desc,
                    "badge": next_badge,
                    "isCustom": True,
                    "updatedAt": datetime.datetime.now().isoformat(),
                    "style": next_style,
                }
                existing[i] = updated_entry
                _save_custom_presets(existing, custom_path=custom_path)
                return updated_entry
        raise KeyError(f"Custom preset '{preset_id}' not found.")


def duplicate_preset(
    source_preset_id: str,
    new_name: Optional[str] = None,
    custom_path: Optional[str] = None,
) -> Dict[str, Any]:
    source = get_preset_by_id(source_preset_id, custom_path=custom_path)
    if not source:
        raise KeyError(f"Preset '{source_preset_id}' not found.")
    copy_name = str(new_name or f"{source['name']} (Copy)").strip()
    return create_custom_preset(
        name=copy_name,
        style=copy.deepcopy(source["style"]),
        description=source.get("description", ""),
        badge=source.get("badge", "CUSTOM") if source.get("isCustom") else "CUSTOM",
        custom_path=custom_path,
    )


def delete_custom_preset(preset_id: str, custom_path: Optional[str] = None) -> bool:
    target_id = str(preset_id or "").strip()
    if not target_id:
        return False
    with _LOCK:
        existing = load_custom_presets(custom_path=custom_path)
        remaining = [p for p in existing if p["id"].lower() != target_id.lower()]
        if len(remaining) == len(existing):
            return False
        _save_custom_presets(remaining, custom_path=custom_path)
        return True


def import_custom_presets(
    payload: Any,
    overwrite_existing: bool = False,
    custom_path: Optional[str] = None,
) -> Dict[str, Any]:
    if isinstance(payload, dict):
        if isinstance(payload.get("presets"), list):
            incoming = payload["presets"]
        elif payload.get("name") and isinstance(payload.get("style"), dict):
            incoming = [payload]
        else:
            raise ValueError("Invalid preset import payload: expected { presets: [...] } or a single preset object.")
    elif isinstance(payload, list):
        incoming = payload
    else:
        raise ValueError("Invalid preset import payload.")

    builtin_ids = {p["id"].lower() for p in get_builtin_presets()}
    now = datetime.datetime.now().isoformat()
    imported: List[Dict[str, Any]] = []
    skipped = 0

    with _LOCK:
        existing = load_custom_presets(custom_path=custom_path)
        by_id = {p["id"].lower(): idx for idx, p in enumerate(existing)}

        for item in incoming:
            if not isinstance(item, dict):
                skipped += 1
                continue
            name = str(item.get("name") or "").strip()
            raw_style = item.get("style")
            if not name or not isinstance(raw_style, dict):
                skipped += 1
                continue

            raw_id = re.sub(r"[^a-zA-Z0-9_-]", "", str(item.get("id") or "").strip())
            if not raw_id or raw_id.lower() in builtin_ids:
                raw_id = f"custom_{_slugify(name)}_{uuid.uuid4().hex[:6]}"
            elif raw_id.lower() in by_id and not overwrite_existing:
                raw_id = f"custom_{_slugify(name)}_{uuid.uuid4().hex[:6]}"

            entry = {
                "id": raw_id,
                "name": name,
                "description": str(item.get("description") or "").strip(),
                "badge": (str(item.get("badge") or "CUSTOM").strip().upper()[:16] or "CUSTOM"),
                "isCustom": True,
                "createdAt": item.get("createdAt") or now,
                "updatedAt": now,
                "style": sanitize_style(raw_style),
            }

            if raw_id.lower() in by_id and overwrite_existing:
                existing[by_id[raw_id.lower()]] = entry
            else:
                existing.insert(0, entry)
                by_id = {p["id"].lower(): idx for idx, p in enumerate(existing)}
            imported.append(entry)

        if imported:
            _save_custom_presets(existing, custom_path=custom_path)

    return {
        "imported_count": len(imported),
        "skipped_count": skipped,
        "imported": imported,
        "custom": load_custom_presets(custom_path=custom_path),
    }


def export_custom_presets(
    preset_ids: Optional[List[str]] = None,
    custom_path: Optional[str] = None,
) -> Dict[str, Any]:
    custom = load_custom_presets(custom_path=custom_path)
    if preset_ids:
        wanted = {str(pid).strip().lower() for pid in preset_ids if pid}
        selected = [p for p in custom if p["id"].lower() in wanted]
    else:
        selected = custom
    return {
        "version": 1,
        "exportedAt": datetime.datetime.now().isoformat(),
        "count": len(selected),
        "presets": selected,
    }
