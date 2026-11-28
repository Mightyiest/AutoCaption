"""
AutoCaption Studio — Standalone Local Stdio MCP Server.

Exposes AutoCaption's full studio toolkit to Antigravity / MCP clients without requiring
`run_dev.bat` or the FastAPI server to be running:
  - Built-in & custom preset management (including Adobe CC & Windows PC fonts)
  - Project persistence synced directly with `backend/storage/projects/` (Web UI Projects Hub)
  - Faster-Whisper word-level transcription
  - Granular caption/word/keyword/end-word/first-word/time-range/rechunk/emoji/emphasis editing
  - Persistent disk-backed transcript cleanup rules
  - Non-destructive video trimming & middle cuts with caption ripple
  - One-click `.srt` and `.vtt` subtitle export
  - Headless `hybrid` (Canvas 2D WebM alpha + FFmpeg NVENC, default 1:1 preview parity),
    `ass` (fast draft with headless pill fallback), and `dom` video rendering + optional AI upscale

CRITICAL STDIO HYGIENE:
  stdout is reserved exclusively for JSON-RPC frames. All logs, progress messages, and library
  diagnostics are routed strictly to stderr before any backend module is imported.
"""

from __future__ import annotations

import logging
import os
import sys

# Enforce strict MCP stdout hygiene BEFORE importing any AutoCaption / ML modules
os.environ["AUTOCAPTION_MCP_MODE"] = "1"
os.environ["TQDM_DISABLE"] = "1"
os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

logging.basicConfig(
    level=logging.WARNING,
    stream=sys.stderr,
    format="[%(levelname)s] %(name)s: %(message)s",
)

from typing import Any, Dict, List, Optional  # noqa: E402

try:
    from mcp.server.mcpserver import MCPServer as _MCPServerClass  # mcp >= 2.0
except ImportError:
    from mcp.server.fastmcp import FastMCP as _MCPServerClass  # type: ignore  # mcp 1.x fallback

from caption_ops import (  # noqa: E402
    apply_timeline_trim_and_cuts,
    auto_apply_emphasis,
    auto_assign_emojis,
    delete_segment,
    edit_segment_text,
    is_timeline_edited,
    normalize_segments,
    normalize_video_clips,
    project_source_segments_to_timeline,
    rechunk_segments,
    remove_end_words,
    remove_first_words,
    remove_words_by_keyword,
    remove_words_in_time_range,
    replace_words,
    set_word_emphasis,
    set_word_emoji,
    strip_punctuation_from_segments,
)
from cleanup_rules import (  # noqa: E402
    add_cleanup_rule as _add_cleanup_rule_store,
    apply_cleanup_rules,
    delete_cleanup_rule as _delete_cleanup_rule_store,
    load_cleanup_rules,
)
from font_library import get_font_catalog  # noqa: E402
from hybrid_headless_renderer import ensure_frontend_dist_fresh, render_video_headless  # noqa: E402
from presets_store import (  # noqa: E402
    create_custom_preset as _create_custom_preset_store,
    delete_custom_preset as _delete_custom_preset_store,
    get_all_presets,
    get_preset_by_id,
    sanitize_style,
    update_custom_preset as _update_custom_preset_store,
)
from project_store import (  # noqa: E402
    create_project_from_video_path,
    delete_project as _delete_project_store,
    list_projects as _list_projects_store,
    probe_media_full,
    require_project,
    resolve_default_export_path,
    resolve_project_source_path,
    save_project,
)
from subtitle_exporter import generate_srt, generate_vtt  # noqa: E402
from transcriber import log_msg, transcribe_media  # noqa: E402


mcp = _MCPServerClass(
    name="autocaption",
    instructions=(
        "AutoCaption Studio MCP Server. Automates local video transcription, granular caption editing "
        "(removing keywords, trailing/leading words, time ranges, auto-replace, rechunking, emojis, emphasis), "
        "custom preset & Adobe CC/PC font styling, non-destructive video trimming/middle cuts, SRT/VTT export, "
        "and headless MP4 rendering (default `hybrid` engine for 1:1 preview parity). Projects persist to "
        "backend/storage/projects/ and default MP4 exports are saved next to the source video with "
        "`_captioned.mp4` suffix (auto-deduplicated)."
    ),
)


def _format_transcript_preview(segments: List[Dict[str, Any]], max_lines: int = 30) -> str:
    lines = []
    for idx, seg in enumerate(segments[:max_lines]):
        s = float(seg.get("start", 0.0))
        e = float(seg.get("end", 0.0))
        txt = str(seg.get("text") or "").strip()
        lines.append(f"[{idx}] {s:.2f}s-{e:.2f}s: {txt}")
    if len(segments) > max_lines:
        lines.append(f"... ({len(segments) - max_lines} more segments)")
    return "\n".join(lines)


def _normalize_picture_multiplier(raw_val: Any, default: float = 1.0) -> float:
    """
    Converts project videoBrightness / videoContrast into an FFmpeg multiplier (neutral = 1.0).
    Web UI stores percentages (0..200, neutral = 100), whereas legacy MCP projects stored
    multipliers (e.g. 1.0). Values > 3.0 are treated as Web UI percentages and divided by 100.
    """
    if raw_val is None:
        return default
    try:
        v = float(raw_val)
    except (TypeError, ValueError):
        return default
    if not (v > 0.0 and v < 1e6):
        return default
    if v > 3.0:
        return round(v / 100.0, 4)
    return round(v, 4)


def _extract_keyword_rules(project: Dict[str, Any]):
    custom_dict: Dict[str, str] = {}
    custom_emph: List[str] = []
    for r in (project.get("customKeywordRules") or []):
        if not isinstance(r, dict):
            continue
        kw = str(r.get("keyword") or "").strip().lower()
        if not kw:
            continue
        if r.get("emoji"):
            custom_dict[kw] = str(r["emoji"])
        if r.get("isEmphasized") or r.get("emphasize"):
            custom_emph.append(kw)
    return custom_dict, custom_emph


# ---------------------------------------------------------------------------
# 1. Presets & Fonts Discovery / Management
# ---------------------------------------------------------------------------

@mcp.tool()
def list_presets(include_style: bool = False) -> Dict[str, Any]:
    """Lists all built-in and user custom caption presets (including custom Adobe CC / PC font presets)."""
    preset_bundle = get_all_presets()
    all_presets = preset_bundle.get("all") or []
    items = []
    for p in all_presets:
        st = p.get("style") or {}
        entry: Dict[str, Any] = {
            "id": p.get("id"),
            "name": p.get("name"),
            "isCustom": bool(p.get("isCustom")),
            "badge": p.get("badge") or ("CUSTOM" if p.get("isCustom") else "BUILT-IN"),
            "description": p.get("description") or "",
            "fontFamily": st.get("fontFamily"),
            "fontSize": st.get("fontSize"),
            "animationType": st.get("animationType"),
            "backgroundEnabled": bool(st.get("backgroundEnabled")),
        }
        if include_style:
            entry["style"] = st
        items.append(entry)

    return {
        "total": len(items),
        "builtin_count": len(preset_bundle.get("builtin") or []),
        "custom_count": len(preset_bundle.get("custom") or []),
        "presets": items,
    }


@mcp.tool()
def get_preset(preset_id_or_name: str) -> Dict[str, Any]:
    """Retrieves full details and style properties of any built-in or custom preset by ID or name."""
    preset = get_preset_by_id(preset_id_or_name)
    if not preset:
        raise ValueError(f"Preset '{preset_id_or_name}' not found. Call `list_presets` to inspect available presets.")
    return {"preset": preset}


@mcp.tool()
def save_custom_preset(
    name: str,
    style: Optional[Dict[str, Any]] = None,
    base_preset_id: Optional[str] = None,
    project_id: Optional[str] = None,
    description: Optional[str] = None,
    badge: Optional[str] = None,
    preset_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Creates or updates a persistent custom style preset in `backend/storage/custom_presets.json`.
    Can start from an existing project's style (`project_id`) or preset (`base_preset_id`) and apply
    any `style` overrides (such as Adobe CC font `fontFamily: 'Alphabet Soup'`, `fontSize`, colors, etc.).
    """
    merged_style: Dict[str, Any] = {}
    if project_id:
        proj = require_project(project_id)
        if isinstance(proj.get("style"), dict):
            merged_style.update(proj["style"])
    elif base_preset_id:
        base_p = get_preset_by_id(base_preset_id)
        if not base_p:
            raise ValueError(f"Base preset '{base_preset_id}' not found.")
        merged_style.update(base_p.get("style") or {})
    elif preset_id:
        existing = get_preset_by_id(preset_id)
        if existing and existing.get("isCustom"):
            merged_style.update(existing.get("style") or {})

    if isinstance(style, dict) and style:
        merged_style.update(style)

    sanitized = sanitize_style(merged_style)

    if preset_id:
        updated = _update_custom_preset_store(
            preset_id=preset_id,
            name=name,
            description=description,
            badge=badge,
            style=sanitized,
        )
        return {"status": "updated", "preset": updated}

    created = _create_custom_preset_store(
        name=name,
        style=sanitized,
        description=description if description is not None else "",
        badge=badge if badge is not None else "CUSTOM",
    )
    return {"status": "created", "preset": created}


@mcp.tool()
def delete_custom_preset(preset_id: str) -> Dict[str, Any]:
    """Deletes a user-created custom preset by ID (built-in presets cannot be deleted)."""
    deleted = _delete_custom_preset_store(preset_id)
    if not deleted:
        raise ValueError(f"Custom preset '{preset_id}' not found.")
    return {"status": "deleted", "id": preset_id}


@mcp.tool()
def list_fonts(query: str = "", source: str = "all", refresh: bool = False, limit: int = 80) -> Dict[str, Any]:
    """
    Lists available caption fonts from Built-in studio fonts (`builtin`), Adobe Creative Cloud (`adobe_cc`),
    and installed Windows PC fonts (`pc_system`). Use `query` (e.g. 'Alphabet Soup') to search.
    """
    cat = get_font_catalog(refresh=bool(refresh))
    families = cat.get("families") or []
    q = str(query or "").strip().lower()
    src_filter = str(source or "all").strip().lower()
    if src_filter in ("windows_pc", "windows", "pc"):
        src_filter = "pc_system"

    filtered = []
    for fam in families:
        fam_name = str(fam.get("name") or fam.get("value") or fam.get("family") or "")
        fam_src = str(fam.get("source") or "").lower()
        if src_filter != "all" and fam_src != src_filter:
            continue
        if q and q not in fam_name.lower():
            continue
        faces = fam.get("faces") or []
        has_italic = any(str(fc.get("style") or "").lower() == "italic" for fc in faces if isinstance(fc, dict))
        filtered.append({
            "family": fam_name,
            "source": fam.get("source"),
            "weights": fam.get("weights") or [],
            "hasItalic": has_italic,
            "badge": fam.get("badge"),
        })

    max_n = max(1, min(500, int(limit or 80)))
    return {
        "total_matched": len(filtered),
        "returned": min(len(filtered), max_n),
        "counts": cat.get("counts") or {},
        "fonts": filtered[:max_n],
    }


# ---------------------------------------------------------------------------
# 2. Media Probing & Project Lifecycle
# ---------------------------------------------------------------------------

@mcp.tool()
def probe_media(file_path: str) -> Dict[str, Any]:
    """Probes a local video or audio file for duration, width, height, fps, aspect ratio, and streams."""
    return probe_media_full(file_path)


@mcp.tool()
def list_projects(include_segments: bool = False) -> Dict[str, Any]:
    """Lists all saved AutoCaption projects in `backend/storage/projects/` (synced with the Web UI Hub)."""
    projects = _list_projects_store(include_segments=bool(include_segments))
    return {"count": len(projects), "projects": projects}


@mcp.tool()
def get_project(project_id: str, include_words: bool = True) -> Dict[str, Any]:
    """Loads a saved AutoCaption project by ID, including its style, clips, source path, and captions."""
    proj = require_project(project_id)
    out = dict(proj)
    if not include_words and isinstance(out.get("segments"), list):
        out["segments"] = [
            {k: v for k, v in s.items() if k != "words"}
            for s in out["segments"]
        ]
    return {"project": out}


@mcp.tool()
def delete_project(project_id: str) -> Dict[str, Any]:
    """Deletes a saved AutoCaption project JSON from `backend/storage/projects/`."""
    ok = _delete_project_store(project_id)
    if not ok:
        raise ValueError(f"Project '{project_id}' not found.")
    return {"status": "deleted", "project_id": project_id}


@mcp.tool()
def create_project_from_video(
    video_path: str,
    title: Optional[str] = None,
    preset_id: str = "default",
    style_overrides: Optional[Dict[str, Any]] = None,
    auto_transcribe: bool = False,
    model: str = "base",
    language: Optional[str] = None,
    max_words_per_segment: int = 3,
    remove_punctuation: bool = False,
    apply_saved_cleanup_rules: bool = True,
) -> Dict[str, Any]:
    """
    Creates and persists a new AutoCaption project linked directly to a local video/audio file.
    Appears immediately in the AutoCaption Web UI Projects Hub. Optionally runs transcription right away.
    """
    proj = create_project_from_video_path(
        video_path=video_path,
        title=title,
        preset_id=preset_id,
        style_overrides=style_overrides,
    )
    transcribe_summary = None
    if auto_transcribe:
        t_res = transcribe_project(
            project_id=proj["id"],
            model=model,
            language=language,
            max_words_per_segment=max_words_per_segment,
            remove_punctuation=remove_punctuation,
            apply_saved_cleanup_rules=apply_saved_cleanup_rules,
        )
        proj = require_project(proj["id"])
        transcribe_summary = {
            "language": t_res.get("language"),
            "linesCount": t_res.get("linesCount"),
            "wordsCount": t_res.get("wordsCount"),
            "cleanup_stats": t_res.get("cleanup_stats"),
            "transcript_preview": t_res.get("transcript_preview"),
        }

    return {
        "status": "created",
        "project_id": proj["id"],
        "title": proj["title"],
        "source_path": proj.get("linkedSourcePath"),
        "width": proj.get("videoWidth"),
        "height": proj.get("videoHeight"),
        "fps": proj.get("videoFps"),
        "duration": proj.get("duration"),
        "aspectRatio": proj.get("aspectRatio"),
        "activePresetId": proj.get("activePresetId"),
        "transcription": transcribe_summary,
    }


# ---------------------------------------------------------------------------
# 3. Transcription
# ---------------------------------------------------------------------------

@mcp.tool()
def transcribe_project(
    project_id: str,
    model: str = "base",
    language: Optional[str] = None,
    max_words_per_segment: int = 3,
    remove_punctuation: bool = False,
    apply_saved_cleanup_rules: bool = True,
    auto_emojis: bool = False,
    auto_emphasis: bool = False,
) -> Dict[str, Any]:
    """
    Transcribes a project's source video using Faster-Whisper with word-level timestamps,
    projects onto edited clips if trimmed, optionally applies saved cleanup rules/emojis/emphasis,
    and saves the captions back to disk.
    """
    proj = require_project(project_id)
    src_path = resolve_project_source_path(proj)
    if not src_path or not os.path.isfile(src_path):
        raise FileNotFoundError(f"Source media for project '{project_id}' could not be located on disk.")

    result = transcribe_media(
        file_path=src_path,
        model_name=str(model or "base"),
        language=language if (language and language != "auto") else None,
        max_words_per_segment=max(1, int(max_words_per_segment or 3)),
        remove_punctuation=bool(remove_punctuation),
    )

    segments = normalize_segments(result.get("segments") or [])
    src_dur = float(proj.get("sourceDuration") or result.get("duration") or proj.get("duration") or 0.0)
    clips = normalize_video_clips(proj.get("videoClips"), src_dur) if src_dur > 0 else []
    if clips and is_timeline_edited(clips, src_dur):
        segments = project_source_segments_to_timeline(segments, clips)

    cleanup_stats = None
    if apply_saved_cleanup_rules:
        rules = load_cleanup_rules()
        if rules:
            segments, cleanup_stats = apply_cleanup_rules(segments, rules)

    custom_dict, custom_emph = _extract_keyword_rules(proj)
    if auto_emojis or (proj.get("style") or {}).get("autoEmojiEnabled"):
        segments = auto_assign_emojis(segments, overwrite=False, custom_dictionary=custom_dict)
    if auto_emphasis or (proj.get("style") or {}).get("autoEmphasisEnabled"):
        segments = auto_apply_emphasis(segments, overwrite=False, custom_keywords=custom_emph)

    proj["segments"] = segments
    if src_dur > 0 and not proj.get("sourceDuration"):
        proj["sourceDuration"] = src_dur
    saved = save_project(proj)

    return {
        "status": "transcribed",
        "project_id": saved["id"],
        "language": result.get("language"),
        "language_probability": result.get("language_probability"),
        "elapsed_seconds": result.get("elapsed_seconds"),
        "linesCount": saved["linesCount"],
        "wordsCount": saved["wordsCount"],
        "cleanup_stats": cleanup_stats,
        "transcript_preview": _format_transcript_preview(saved["segments"]),
        "segments": saved["segments"],
    }


# ---------------------------------------------------------------------------
# 4. Granular Caption & Word Editing
# ---------------------------------------------------------------------------

@mcp.tool()
def get_captions(project_id: str, include_words: bool = True) -> Dict[str, Any]:
    """Reads a project's current caption segments, timestamps, words, and plain-text transcript."""
    proj = require_project(project_id)
    segs = normalize_segments(proj.get("segments") or [])
    plain_text = " ".join(s["text"] for s in segs if s.get("text"))
    out_segs = segs if include_words else [{k: v for k, v in s.items() if k != "words"} for s in segs]
    return {
        "project_id": proj["id"],
        "linesCount": len(segs),
        "wordsCount": sum(len(s.get("words") or []) for s in segs),
        "full_text": plain_text,
        "transcript_preview": _format_transcript_preview(segs, max_lines=100),
        "segments": out_segs,
    }


@mcp.tool()
def edit_captions(
    project_id: str,
    replace_all_segments: Optional[List[Dict[str, Any]]] = None,
    apply_saved_cleanup_rules: bool = False,
    remove_keywords: Optional[List[str]] = None,
    remove_end_words_count: Optional[int] = None,
    remove_end_matching_word: Optional[str] = None,
    remove_first_words_count: Optional[int] = None,
    remove_first_matching_word: Optional[str] = None,
    remove_time_ranges: Optional[List[Dict[str, float]]] = None,
    replacements: Optional[List[Dict[str, Any]]] = None,
    edit_segment: Optional[Dict[str, Any]] = None,
    delete_segment_ids: Optional[List[str]] = None,
    delete_segment_indices: Optional[List[int]] = None,
    strip_punctuation: bool = False,
    rechunk_max_words: Optional[int] = None,
    rechunk_max_gap: float = 0.35,
    auto_emojis: bool = False,
    auto_emojis_overwrite: bool = False,
    set_emojis: Optional[List[Dict[str, Any]]] = None,
    auto_emphasis: bool = False,
    auto_emphasis_overwrite: bool = False,
    set_emphasis: Optional[List[Dict[str, Any]]] = None,
    match_mode: str = "word",
    case_sensitive: bool = False,
) -> Dict[str, Any]:
    """
    Granular, composable caption editor persisted directly to the project JSON.
    Supports any combination of:
      - `replace_all_segments`: replace entire caption array with custom segments
      - `apply_saved_cleanup_rules`: run all enabled persistent cleanup rules
      - `remove_keywords`: remove words or phrases anywhere in the transcript (e.g. ['um', 'uh', 'basically'])
      - `remove_end_words_count` / `remove_end_matching_word`: remove word(s) from the very end of the transcript
        (e.g. `remove_end_words_count=1` or `remove_end_matching_word='subscribe'`)
      - `remove_first_words_count` / `remove_first_matching_word`: remove word(s) from the very start
      - `remove_time_ranges`: list of `{"start": s, "end": e}` ranges whose words should be removed
      - `replacements`: list of `{"find": "...", "replace": "...", "match_mode": "word", "case_sensitive": false}`
      - `edit_segment`: `{"segment_id" or "segment_index", "text", "start", "end"}`
      - `delete_segment_ids` / `delete_segment_indices`: delete specific segments
      - `strip_punctuation`: remove outer punctuation from all words
      - `rechunk_max_words`: regroup words into N words per caption line (e.g., 1, 2, 3, 4)
      - `auto_emojis` / `set_emojis`: auto-assign or manually attach emojis (`{"emoji", "segment_index", "word_index", "match_word"}`)
      - `auto_emphasis` / `set_emphasis`: auto-highlight or manually toggle emphasis (`{"emphasized", "segment_index", "word_index", "match_word"}`)
    """
    proj = require_project(project_id)
    segments = normalize_segments(replace_all_segments if replace_all_segments is not None else (proj.get("segments") or []))
    before_words = sum(len(s.get("words") or []) for s in segments)
    before_lines = len(segments)
    ops_log: List[Dict[str, Any]] = []

    if apply_saved_cleanup_rules:
        rules = load_cleanup_rules()
        segments, stats = apply_cleanup_rules(segments, rules)
        ops_log.append({"op": "apply_saved_cleanup_rules", "stats": stats})

    if remove_keywords:
        segments, stats = remove_words_by_keyword(
            segments, remove_keywords, match_mode=match_mode, case_sensitive=case_sensitive
        )
        ops_log.append({"op": "remove_keywords", "keywords": remove_keywords, "stats": stats})

    if replacements:
        for rep in replacements:
            if not isinstance(rep, dict) or not rep.get("find"):
                continue
            segments, stats = replace_words(
                segments,
                find_text=str(rep["find"]),
                replace_text=str(rep.get("replace", "")),
                match_mode=str(rep.get("match_mode") or match_mode or "word"),
                case_sensitive=bool(rep.get("case_sensitive", case_sensitive)),
            )
            ops_log.append({"op": "replace", "find": rep["find"], "replace": rep.get("replace", ""), "stats": stats})

    if remove_first_words_count is not None or remove_first_matching_word:
        cnt = remove_first_words_count if remove_first_words_count is not None else 1
        segments, stats = remove_first_words(
            segments,
            count=cnt,
            matching_word=remove_first_matching_word,
            case_sensitive=case_sensitive,
        )
        ops_log.append({"op": "remove_first_words", "stats": stats})

    if remove_end_words_count is not None or remove_end_matching_word:
        cnt = remove_end_words_count if remove_end_words_count is not None else 1
        segments, stats = remove_end_words(
            segments,
            count=cnt,
            matching_word=remove_end_matching_word,
            case_sensitive=case_sensitive,
        )
        ops_log.append({"op": "remove_end_words", "stats": stats})

    if remove_time_ranges:
        for rng in remove_time_ranges:
            if not isinstance(rng, dict):
                continue
            segments, stats = remove_words_in_time_range(
                segments, float(rng.get("start", 0.0)), float(rng.get("end", 0.0))
            )
            ops_log.append({"op": "remove_time_range", "range": rng, "stats": stats})

    if edit_segment and isinstance(edit_segment, dict):
        segments, changed = edit_segment_text(
            segments,
            new_text=edit_segment.get("text"),
            segment_id=edit_segment.get("segment_id"),
            segment_index=edit_segment.get("segment_index"),
            start=edit_segment.get("start"),
            end=edit_segment.get("end"),
        )
        ops_log.append({"op": "edit_segment", "changed": changed})

    if delete_segment_ids:
        for sid in delete_segment_ids:
            segments, changed = delete_segment(segments, segment_id=str(sid))
            ops_log.append({"op": "delete_segment_id", "id": sid, "changed": changed})

    if delete_segment_indices:
        # Delete highest indices first so lower indices don't shift
        for idx in sorted({int(i) for i in delete_segment_indices}, reverse=True):
            segments, changed = delete_segment(segments, segment_index=idx)
            ops_log.append({"op": "delete_segment_index", "index": idx, "changed": changed})

    if strip_punctuation:
        segments = strip_punctuation_from_segments(segments)
        ops_log.append({"op": "strip_punctuation"})

    if rechunk_max_words is not None:
        segments = rechunk_segments(
            segments,
            max_words=max(1, int(rechunk_max_words)),
            max_gap=float(rechunk_max_gap if rechunk_max_gap is not None else 0.35),
            remove_punctuation=bool(strip_punctuation),
        )
        ops_log.append({"op": "rechunk", "max_words": int(rechunk_max_words)})

    custom_dict, custom_emph = _extract_keyword_rules(proj)
    if auto_emojis:
        segments = auto_assign_emojis(segments, overwrite=bool(auto_emojis_overwrite), custom_dictionary=custom_dict)
        ops_log.append({"op": "auto_emojis"})

    if set_emojis:
        for item in set_emojis:
            if not isinstance(item, dict):
                continue
            segments, changed = set_word_emoji(
                segments,
                emoji=item.get("emoji"),
                segment_id=item.get("segment_id"),
                segment_index=item.get("segment_index"),
                word_index=item.get("word_index"),
                match_word=item.get("match_word"),
            )
            ops_log.append({"op": "set_emoji", "changed": changed})

    if auto_emphasis:
        segments = auto_apply_emphasis(segments, overwrite=bool(auto_emphasis_overwrite), custom_keywords=custom_emph)
        ops_log.append({"op": "auto_emphasis"})

    if set_emphasis:
        for item in set_emphasis:
            if not isinstance(item, dict):
                continue
            segments, changed = set_word_emphasis(
                segments,
                emphasized=bool(item.get("emphasized", True)),
                segment_id=item.get("segment_id"),
                segment_index=item.get("segment_index"),
                word_index=item.get("word_index"),
                match_word=item.get("match_word"),
            )
            ops_log.append({"op": "set_emphasis", "changed": changed})

    proj["segments"] = normalize_segments(segments)
    saved = save_project(proj)

    return {
        "status": "updated",
        "project_id": saved["id"],
        "before": {"linesCount": before_lines, "wordsCount": before_words},
        "after": {"linesCount": saved["linesCount"], "wordsCount": saved["wordsCount"]},
        "operations": ops_log,
        "transcript_preview": _format_transcript_preview(saved["segments"]),
        "segments": saved["segments"],
    }


# ---------------------------------------------------------------------------
# 5. Persistent Transcript Cleanup Rules
# ---------------------------------------------------------------------------

@mcp.tool()
def list_cleanup_rules() -> Dict[str, Any]:
    """Lists all saved persistent transcript cleanup rules (`backend/storage/cleanup_rules.json`)."""
    rules = load_cleanup_rules()
    return {"count": len(rules), "rules": rules}


@mcp.tool()
def add_cleanup_rule(
    action: str,
    pattern: str,
    replacement: str = "",
    match_mode: str = "word",
    position: str = "any",
    case_sensitive: bool = False,
    enabled: bool = True,
) -> Dict[str, Any]:
    """
    Saves a persistent transcript cleanup rule usable across Editor, Batch Mode, and MCP.
    - `action`: `'remove'` or `'replace'`
    - `pattern`: word, phrase, or regex pattern to match
    - `replacement`: replacement text (for `'replace'` rules)
    - `match_mode`: `'word'`, `'exact'`, `'contains'`, or `'regex'`
    - `position`: `'any'`, `'start'`, or `'end'` (e.g. remove trailing sign-off words)
    """
    rule = _add_cleanup_rule_store(
        rule_type=action,
        pattern=pattern,
        replacement=replacement,
        match_mode=match_mode,
        position=position,
        case_sensitive=case_sensitive,
        enabled=enabled,
    )
    return {"status": "created", "rule": rule}


@mcp.tool()
def delete_cleanup_rule(rule_id: str) -> Dict[str, Any]:
    """Deletes a saved transcript cleanup rule by ID."""
    ok = _delete_cleanup_rule_store(rule_id)
    if not ok:
        raise ValueError(f"Cleanup rule '{rule_id}' not found.")
    return {"status": "deleted", "id": rule_id}


# ---------------------------------------------------------------------------
# 6. Styling & Non-Destructive Video Trimming / Cuts
# ---------------------------------------------------------------------------

@mcp.tool()
def apply_style(
    project_id: str,
    preset_id_or_name: Optional[str] = None,
    style_overrides: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Applies a built-in or custom preset (by ID or name) and/or individual style overrides
    (`fontFamily`, `fontSize`, `wordSpacing`, `letterSpacing`, `positionY`, `primaryColor`,
    `activeColor`, `backgroundEnabled`, `animationType`, `autoEmojiEnabled`, `autoEmphasisEnabled`, etc.)
    to a project and persists it to disk.
    """
    proj = require_project(project_id)
    next_style = dict(proj.get("style") or {})
    matched_preset = None

    if preset_id_or_name:
        matched_preset = get_preset_by_id(preset_id_or_name)
        if not matched_preset:
            raise ValueError(
                f"Preset '{preset_id_or_name}' not found. Call `list_presets` to see built-in & custom presets."
            )
        next_style = dict(matched_preset.get("style") or {})
        proj["activePresetId"] = matched_preset["id"]

    if isinstance(style_overrides, dict) and style_overrides:
        next_style.update(style_overrides)

    proj["style"] = sanitize_style(next_style)
    saved = save_project(proj)

    return {
        "status": "styled",
        "project_id": saved["id"],
        "activePresetId": saved.get("activePresetId"),
        "matched_preset_name": matched_preset.get("name") if matched_preset else None,
        "style": saved["style"],
    }


@mcp.tool()
def trim_or_cut_video(
    project_id: str,
    trim_start_seconds: Optional[float] = None,
    trim_end_seconds: Optional[float] = None,
    keep_start: Optional[float] = None,
    keep_end: Optional[float] = None,
    cut_ranges: Optional[List[Dict[str, float]]] = None,
    keep_ranges: Optional[List[Dict[str, float]]] = None,
    reset_trim: bool = False,
    link_captions: bool = True,
) -> Dict[str, Any]:
    """
    Non-destructively trims start/end, cuts out middle ranges (`cut_ranges`), keeps explicit source ranges
    (`keep_ranges`), or resets all cuts (`reset_trim=True`) on a project, rippling linked captions automatically.
    """
    proj = require_project(project_id)
    src_dur = float(proj.get("sourceDuration") or proj.get("duration") or 0.0)
    if src_dur <= 0:
        src_path = resolve_project_source_path(proj)
        if src_path:
            src_dur = float(probe_media_full(src_path)["duration"] or 0.0)
    if src_dur <= 0:
        raise ValueError(f"Could not determine source duration for project '{project_id}'.")

    res = apply_timeline_trim_and_cuts(
        video_clips=proj.get("videoClips"),
        segments=proj.get("segments") or [],
        source_duration=src_dur,
        reset_trim=bool(reset_trim),
        trim_start_seconds=trim_start_seconds,
        trim_end_seconds=trim_end_seconds,
        keep_start=keep_start,
        keep_end=keep_end,
        cut_ranges=cut_ranges,
        keep_ranges=keep_ranges,
        link_captions=bool(link_captions),
    )

    proj["sourceDuration"] = res["sourceDuration"]
    proj["videoClips"] = res["videoClips"]
    proj["duration"] = res["editedDuration"]
    proj["segments"] = res["segments"]
    saved = save_project(proj)

    return {
        "status": "trimmed",
        "project_id": saved["id"],
        "sourceDuration": res["sourceDuration"],
        "editedDuration": res["editedDuration"],
        "isEdited": res["isEdited"],
        "clipCount": len(res["videoClips"]),
        "videoClips": res["videoClips"],
        "linesCount": saved["linesCount"],
        "wordsCount": saved["wordsCount"],
    }


# ---------------------------------------------------------------------------
# 7. Subtitles Export & Headless Rendering
# ---------------------------------------------------------------------------

@mcp.tool()
def export_subtitles(
    project_id: str,
    format: str = "srt",
    output_path: Optional[str] = None,
    save_to_disk: bool = True,
    text_transform: str = "none",
) -> Dict[str, Any]:
    """
    Exports a project's edited captions to `.srt` or `.vtt` (honoring word edits and trimmed duration).
    By default saves `<source_dir>/<stem>.srt` (or `.vtt`) next to the source video and returns content + path.
    """
    proj = require_project(project_id)
    fmt = str(format or "srt").strip().lower().lstrip(".")
    if fmt not in ("srt", "vtt"):
        raise ValueError(f"Unsupported subtitle format '{format}'. Use 'srt' or 'vtt'.")

    max_dur = float(proj.get("duration") or 0.0) or None
    segments = normalize_segments(proj.get("segments") or [])
    if fmt == "vtt":
        content, cue_count = generate_vtt(segments, text_transform=text_transform, max_duration=max_dur)
    else:
        content, cue_count = generate_srt(segments, text_transform=text_transform, max_duration=max_dur)

    written_path = None
    if save_to_disk:
        src_path = resolve_project_source_path(proj)
        if src_path:
            written_path = resolve_default_export_path(
                src_path,
                output_path=output_path,
                suffix="",
                ext=f".{fmt}",
                overwrite=bool(output_path),
            )
        elif output_path:
            written_path = os.path.abspath(os.path.expanduser(output_path))
            os.makedirs(os.path.dirname(written_path), exist_ok=True)
        else:
            from project_store import EXPORTS_DIR
            written_path = os.path.join(EXPORTS_DIR, f"{proj['id']}.{fmt}")

        with open(written_path, "w", encoding="utf-8") as f:
            f.write(content)

    return {
        "status": "exported",
        "project_id": proj["id"],
        "format": fmt,
        "output_path": written_path,
        "cue_count": cue_count,
        "content": content,
    }


@mcp.tool()
def render_project(
    project_id: str,
    engine: str = "hybrid",
    output_path: Optional[str] = None,
    encoder_mode: str = "gpu_nvenc",
    video_quality: str = "crf18",
    target_width: Optional[int] = None,
    target_height: Optional[int] = None,
    target_fps: Optional[float] = None,
    ai_upscale: bool = False,
    upscale_scale: int = 2,
    upscale_model: str = "realesr-animevideov3",
    overwrite: bool = False,
) -> Dict[str, Any]:
    """
    Renders a saved AutoCaption project to an MP4 video with burned-in captions.
    - `engine`:
        * `'hybrid'` (default): Exact browser Canvas 2D renderer (`captionCanvasRenderer.js`) via headless Chrome
          -> VP9 alpha WebM -> FFmpeg NVENC/x264 composite for 100% preview parity (supports Adobe CC/PC fonts, pills, emojis).
        * `'ass'`: Fast draft libass subtitle burn-in (with headless pill fallback & font staging).
        * `'dom'`: Headless Chromium DOM PNG snapshot burn-in.
    - `output_path`: Optional custom file path or directory. When omitted, automatically saves next to the
      original source video as `<source_dir>/<stem>_captioned.mp4` (auto-deduplicated, never overwrites source).
    """
    proj = require_project(project_id)
    src_path = resolve_project_source_path(proj)
    if not src_path or not os.path.isfile(src_path):
        raise FileNotFoundError(f"Source media for project '{project_id}' was not found on disk.")

    final_output = resolve_default_export_path(
        source_video_path=src_path,
        output_path=output_path,
        suffix="_captioned",
        ext=".mp4",
        overwrite=bool(overwrite),
    )

    res = render_video_headless(
        source_video_path=src_path,
        output_video_path=final_output,
        segments=normalize_segments(proj.get("segments") or []),
        style=proj.get("style") or {},
        engine=engine,
        video_width=target_width,
        video_height=target_height,
        target_fps=target_fps,
        encoder_mode=encoder_mode,
        video_quality=video_quality,
        brightness=_normalize_picture_multiplier(proj.get("videoBrightness"), 1.0),
        contrast=_normalize_picture_multiplier(proj.get("videoContrast"), 1.0),
        video_clips=proj.get("videoClips"),
        custom_keyword_rules=proj.get("customKeywordRules"),
        ai_upscale=bool(ai_upscale),
        upscale_scale=int(upscale_scale or 2),
        upscale_model=str(upscale_model or "realesr-animevideov3"),
    )
    res["project_id"] = proj["id"]
    res["source_path"] = src_path
    return res


@mcp.tool()
def quick_caption_and_render(
    video_path: str,
    preset_id_or_name: str = "default",
    style_overrides: Optional[Dict[str, Any]] = None,
    model: str = "base",
    language: Optional[str] = None,
    max_words_per_segment: int = 3,
    remove_punctuation: bool = False,
    apply_saved_cleanup_rules: bool = True,
    remove_keywords: Optional[List[str]] = None,
    remove_end_words_count: Optional[int] = None,
    remove_end_matching_word: Optional[str] = None,
    remove_first_words_count: Optional[int] = None,
    remove_first_matching_word: Optional[str] = None,
    replacements: Optional[List[Dict[str, Any]]] = None,
    trim_start_seconds: Optional[float] = None,
    trim_end_seconds: Optional[float] = None,
    cut_ranges: Optional[List[Dict[str, float]]] = None,
    engine: str = "hybrid",
    output_path: Optional[str] = None,
    encoder_mode: str = "gpu_nvenc",
    video_quality: str = "crf18",
    ai_upscale: bool = False,
    upscale_scale: int = 2,
    export_srt: bool = False,
    export_vtt: bool = False,
    title: Optional[str] = None,
) -> Dict[str, Any]:
    """
    One-shot AutoCaption Studio automation pipeline:
    1. Creates & saves a project in `backend/storage/projects/` (synced to Web UI Hub)
    2. Transcribes the local video with Faster-Whisper
    3. Applies saved cleanup rules + any requested keyword/end-word/first-word/replacement edits
    4. Applies any requested start/end trims or middle cuts (with caption ripple)
    5. Applies the requested built-in or custom preset + optional style overrides
    6. Optionally exports `.srt` and/or `.vtt` subtitles next to the video
    7. Renders the final captioned MP4 (default `hybrid` engine) next to the source video (`_captioned.mp4`)
    """
    created = create_project_from_video(
        video_path=video_path,
        title=title,
        preset_id=preset_id_or_name,
        style_overrides=style_overrides,
        auto_transcribe=True,
        model=model,
        language=language,
        max_words_per_segment=max_words_per_segment,
        remove_punctuation=remove_punctuation,
        apply_saved_cleanup_rules=apply_saved_cleanup_rules,
    )
    pid = created["project_id"]

    edit_summary = None
    if any([
        remove_keywords,
        remove_end_words_count is not None,
        remove_end_matching_word,
        remove_first_words_count is not None,
        remove_first_matching_word,
        replacements,
    ]):
        edit_summary = edit_captions(
            project_id=pid,
            remove_keywords=remove_keywords,
            remove_end_words_count=remove_end_words_count,
            remove_end_matching_word=remove_end_matching_word,
            remove_first_words_count=remove_first_words_count,
            remove_first_matching_word=remove_first_matching_word,
            replacements=replacements,
        )

    trim_summary = None
    if any([trim_start_seconds is not None, trim_end_seconds is not None, cut_ranges]):
        trim_summary = trim_or_cut_video(
            project_id=pid,
            trim_start_seconds=trim_start_seconds,
            trim_end_seconds=trim_end_seconds,
            cut_ranges=cut_ranges,
            link_captions=True,
        )

    subtitle_paths: Dict[str, Optional[str]] = {}
    if export_srt:
        srt_res = export_subtitles(project_id=pid, format="srt", save_to_disk=True)
        subtitle_paths["srt"] = srt_res.get("output_path")
    if export_vtt:
        vtt_res = export_subtitles(project_id=pid, format="vtt", save_to_disk=True)
        subtitle_paths["vtt"] = vtt_res.get("output_path")

    render_res = render_project(
        project_id=pid,
        engine=engine,
        output_path=output_path,
        encoder_mode=encoder_mode,
        video_quality=video_quality,
        ai_upscale=ai_upscale,
        upscale_scale=upscale_scale,
    )

    proj_final = require_project(pid)
    return {
        "status": "completed",
        "project_id": pid,
        "title": proj_final["title"],
        "output_path": render_res["output_path"],
        "engine": render_res["engine"],
        "duration": render_res["duration"],
        "width": render_res["width"],
        "height": render_res["height"],
        "file_size_bytes": render_res["file_size_bytes"],
        "elapsed_seconds": render_res["elapsed_seconds"],
        "linesCount": proj_final["linesCount"],
        "wordsCount": proj_final["wordsCount"],
        "transcript_preview": _format_transcript_preview(proj_final.get("segments") or []),
        "subtitle_paths": subtitle_paths,
        "edits_applied": edit_summary.get("operations") if edit_summary else [],
        "trim_applied": trim_summary is not None,
    }


def main() -> None:
    log_msg("MCP", "Starting AutoCaption Studio MCP server (stdio transport)...")
    try:
        # Non-fatal warm check of frontend dist status (only logs; builds lazily on hybrid render)
        from hybrid_headless_renderer import is_frontend_dist_stale
        if is_frontend_dist_stale():
            log_msg("MCP", "Note: frontend/dist is currently stale; will auto-rebuild on first hybrid render.")
    except Exception:
        pass
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
