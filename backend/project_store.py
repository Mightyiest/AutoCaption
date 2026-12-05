"""
Disk-backed AutoCaption Project Store, Media Probing, and Smart Export Path Resolution.
Persists projects into backend/storage/projects/<id>.json using the exact schema expected
by the AutoCaption Web UI (useEditorStore.js / ProjectsHub) and REST backend (app.py).
"""

from __future__ import annotations

import datetime
import json
import os
import re
import shutil
import stat
import subprocess
import time
import urllib.parse
import uuid
from typing import Any, Dict, List, Optional

import imageio_ffmpeg

from caption_ops import (
    create_default_video_clips,
    get_edited_duration,
    is_timeline_edited,
    normalize_segments,
    normalize_video_clips,
)
from motion_director_store import sanitize_motion_direction
from presets_store import get_preset_by_id, sanitize_style
from transcriber import log_msg

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STORAGE_DIR = os.path.join(BASE_DIR, "storage")
PROJECTS_DIR = os.path.join(STORAGE_DIR, "projects")
UPLOADS_DIR = os.path.join(STORAGE_DIR, "uploads")
EXPORTS_DIR = os.path.join(STORAGE_DIR, "exports")
DEMO_DIR = os.path.join(STORAGE_DIR, "demo")
DEBUG_DIR = os.path.join(STORAGE_DIR, "debug")

for _d in (STORAGE_DIR, PROJECTS_DIR, UPLOADS_DIR, EXPORTS_DIR, DEMO_DIR, DEBUG_DIR):
    os.makedirs(_d, exist_ok=True)

ALLOWED_MEDIA_EXTENSIONS = {
    ".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".wmv", ".flv",
    ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus",
}

AUDIO_ONLY_EXTENSIONS = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus"}


def is_valid_media_file(path: Optional[str]) -> bool:
    if not path or not isinstance(path, str):
        return False
    norm = os.path.normpath(path.strip())
    if not os.path.isfile(norm):
        return False
    _, ext = os.path.splitext(norm.lower())
    return ext in ALLOWED_MEDIA_EXTENSIONS


def clean_project_id(project_id: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]", "", str(project_id or "").strip())


def get_project_dir(project_id: str) -> str:
    pid = clean_project_id(project_id)
    if not pid:
        raise ValueError(f"Invalid project_id: {project_id!r}")
    return os.path.join(PROJECTS_DIR, pid)


def detect_aspect_ratio(width: int, height: int) -> str:
    w = max(1, int(width or 1080))
    h = max(1, int(height or 1920))
    ratio = w / float(h)
    if ratio < 0.72:
        return "9:16"
    if ratio < 0.9:
        return "4:5"
    if ratio < 1.15:
        return "1:1"
    return "16:9"


def probe_media_full(file_path: str) -> Dict[str, Any]:
    """Probes duration, display dimensions, fps, audio/video presence, and color tagging via FFmpeg."""
    norm_path = os.path.abspath(os.path.normpath(os.path.expanduser(str(file_path or "").strip())))
    if not os.path.isfile(norm_path):
        raise FileNotFoundError(f"Media file not found: {norm_path}")

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    dur = 0.0
    w = 1080
    h = 1920
    fps = 30.0
    has_video = False
    has_audio = False
    is_color_tagged = False
    rotation = 0

    try:
        res = subprocess.run(
            [ffmpeg_exe, "-hide_banner", "-i", norm_path],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
        )
        out = res.stderr or ""

        dur_m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.?\d*)", out)
        if dur_m:
            h_v, m_v, s_v = dur_m.groups()
            dur = int(h_v) * 3600 + int(m_v) * 60 + float(s_v)

        for line in out.splitlines():
            if "Stream #" in line and "Video:" in line and "attached pic" not in line.lower():
                has_video = True
                res_m = re.search(r",\s*(\d{2,5})x(\d{2,5})", line)
                if res_m:
                    w = int(res_m.group(1))
                    h = int(res_m.group(2))
                fps_m = re.search(r"(\d+(?:\.\d+)?)\s*fps", line)
                if fps_m:
                    fps = float(fps_m.group(1))
                else:
                    tbr_m = re.search(r"(\d+(?:\.\d+)?)\s*tbr", line)
                    if tbr_m:
                        fps = float(tbr_m.group(1))
            elif "Stream #" in line and "Audio:" in line:
                has_audio = True

        rot_m = re.search(r"displaymatrix:\s*rotation\s+of\s+(-?\d+(?:\.\d+)?)\s*degrees", out, re.IGNORECASE)
        if rot_m:
            rotation = int(round(float(rot_m.group(1)))) % 360
        else:
            rot_m2 = re.search(r"^\s*rotate\s*:\s*(-?\d+)", out, re.MULTILINE | re.IGNORECASE)
            if rot_m2:
                rotation = int(rot_m2.group(1)) % 360

        if has_video and rotation in (90, 270):
            w, h = h, w

        is_color_tagged = bool(re.search(r"(bt709|rec709|smpte170m|bt2020)", out, re.IGNORECASE))
    except Exception as exc:
        log_msg("WARN", f"FFmpeg probe encountered issue for '{norm_path}': {exc}")

    _, ext = os.path.splitext(norm_path.lower())
    if ext in AUDIO_ONLY_EXTENSIONS and not has_video:
        w, h = 1080, 1920

    file_size = 0
    try:
        file_size = os.path.getsize(norm_path)
    except OSError:
        pass

    return {
        "path": norm_path,
        "filename": os.path.basename(norm_path),
        "duration": round(dur, 3),
        "width": int(w),
        "height": int(h),
        "fps": round(float(fps or 30.0), 3),
        "aspect_ratio": detect_aspect_ratio(w, h),
        "has_video": has_video,
        "has_audio": has_audio,
        "is_audio_only": not has_video,
        "is_color_tagged": is_color_tagged,
        "rotation": rotation,
        "file_size_bytes": file_size,
    }


def resolve_project_source_path(project: Dict[str, Any]) -> Optional[str]:
    """Resolves the source media file path on disk for a saved project."""
    if not isinstance(project, dict):
        return None

    for key in ("linkedSourcePath", "linked_path"):
        val = project.get(key)
        if val and isinstance(val, str) and val.strip():
            for cand in (urllib.parse.unquote(val.strip()), val.strip()):
                norm = os.path.normpath(cand)
                if is_valid_media_file(norm):
                    return os.path.abspath(norm)

    vfn = project.get("videoFilename")
    if vfn and isinstance(vfn, str) and vfn.strip():
        fn_raw = vfn.strip()
        fn_unq = urllib.parse.unquote(fn_raw)
        for cand in (fn_raw, fn_unq):
            norm = os.path.normpath(cand)
            if os.path.isabs(norm) and is_valid_media_file(norm):
                return os.path.abspath(norm)
        for base_name in dict.fromkeys([os.path.basename(fn_raw), os.path.basename(fn_unq)]):
            if not base_name:
                continue
            for folder in (UPLOADS_DIR, DEMO_DIR, EXPORTS_DIR, DEBUG_DIR):
                cand = os.path.join(folder, base_name)
                if is_valid_media_file(cand):
                    return os.path.abspath(cand)

    return None


def _is_internal_storage_path(file_path: str) -> bool:
    try:
        abs_p = os.path.abspath(file_path)
        for internal_dir in (UPLOADS_DIR, DEMO_DIR, DEBUG_DIR):
            abs_dir = os.path.abspath(internal_dir)
            if os.path.commonpath([abs_p, abs_dir]) == abs_dir:
                return True
    except ValueError:
        return False
    return False


def _deduplicate_output_path(target_path: str, forbidden_paths: Optional[List[str]] = None) -> str:
    forbidden = {os.path.abspath(p).lower() for p in (forbidden_paths or []) if p}
    abs_target = os.path.abspath(target_path)
    root, ext = os.path.splitext(abs_target)

    if abs_target.lower() not in forbidden and not os.path.exists(abs_target):
        return abs_target

    counter = 2
    while True:
        candidate = f"{root}_{counter}{ext}"
        if candidate.lower() not in forbidden and not os.path.exists(candidate):
            return candidate
        counter += 1


def resolve_default_export_path(
    source_video_path: str,
    output_path: Optional[str] = None,
    suffix: str = "_captioned",
    ext: str = ".mp4",
    overwrite: bool = False,
) -> str:
    """
    Computes the export output path:
    - If `output_path` is provided: uses it (if a directory, places `<stem><suffix><ext>` inside).
      Always guards against overwriting `source_video_path`.
    - If `output_path` is omitted:
      * For external local user files -> saves next to the original source video
        (`<source_dir>/<stem><suffix><ext>`, auto-deduplicated `_2`, `_3`, ...).
      * For AutoCaption internal uploads/demo files -> saves in `backend/storage/exports/`.
    """
    src_abs = os.path.abspath(os.path.normpath(source_video_path))
    src_dir = os.path.dirname(src_abs)
    src_stem, _ = os.path.splitext(os.path.basename(src_abs))
    safe_stem = re.sub(r'[<>:"/\\|?*]', "_", src_stem).strip() or "autocaption_export"
    norm_ext = ext if str(ext).startswith(".") else f".{ext}"

    if output_path and str(output_path).strip():
        raw_out = os.path.expanduser(str(output_path).strip())
        if raw_out.endswith(("/", "\\")) or os.path.isdir(raw_out):
            target = os.path.join(os.path.abspath(raw_out), f"{safe_stem}{suffix}{norm_ext}")
        else:
            target = os.path.abspath(raw_out)
            if not os.path.splitext(target)[1]:
                target = f"{target}{norm_ext}"
        os.makedirs(os.path.dirname(target), exist_ok=True)
        if target.lower() == src_abs.lower():
            root, e = os.path.splitext(target)
            target = _deduplicate_output_path(f"{root}{suffix}{e}", forbidden_paths=[src_abs])
        elif not overwrite and os.path.exists(target):
            target = _deduplicate_output_path(target, forbidden_paths=[src_abs])
        return target

    if _is_internal_storage_path(src_abs):
        out_dir = EXPORTS_DIR
    else:
        out_dir = src_dir

    os.makedirs(out_dir, exist_ok=True)
    candidate = os.path.join(out_dir, f"{safe_stem}{suffix}{norm_ext}")
    return _deduplicate_output_path(candidate, forbidden_paths=[src_abs])


def _sync_project_metadata(project: Dict[str, Any]) -> Dict[str, Any]:
    proj = dict(project)
    segments = normalize_segments(proj.get("segments") or [])
    proj["segments"] = segments
    proj["linesCount"] = len(segments)
    proj["wordsCount"] = sum(len(s.get("words") or []) for s in segments)
    proj["captionSnippet"] = segments[0]["text"] if segments else proj.get("captionSnippet", "")

    source_dur = float(proj.get("sourceDuration") or proj.get("duration") or 0.0)
    clips = normalize_video_clips(proj.get("videoClips"), source_dur) if source_dur > 0 else (proj.get("videoClips") or [])
    if clips:
        proj["videoClips"] = clips
        proj["duration"] = get_edited_duration(clips, source_dur)
    if source_dur > 0:
        proj["sourceDuration"] = round(source_dur, 3)

    linked = proj.get("linkedSourcePath") or proj.get("linked_path")
    if linked:
        proj["linkedSourcePath"] = linked
        proj["linked_path"] = linked
        proj["isMediaLinked"] = True
        proj["is_linked"] = True

    if isinstance(proj.get("style"), dict):
        proj["style"] = sanitize_style(proj["style"])

    if isinstance(proj.get("motionDirection"), dict):
        eff_dur = float(proj.get("duration") or proj.get("sourceDuration") or 0.0)
        proj["motionDirection"] = sanitize_motion_direction(
            proj["motionDirection"],
            {"duration": eff_dur} if eff_dur > 0 else None,
        )
    elif "motionDirection" in proj and proj["motionDirection"] is None:
        proj["motionDirection"] = None

    now_iso = datetime.datetime.now().isoformat()
    if isinstance(proj.get("generativeScene"), dict):
        raw_gs = proj["generativeScene"]
        raw_audio = raw_gs.get("audio") if isinstance(raw_gs.get("audio"), dict) else {}
        gs_clean = {
            "schemaVersion": "autocaption.generative_scene.v5",
            "enabled": bool(raw_gs.get("enabled", False)),
            "entryFile": str(raw_gs.get("entryFile") or "scene.html"),
            "version": int(raw_gs.get("version") or 1),
            "fonts": [str(f) for f in (raw_gs.get("fonts") or []) if str(f or "").strip()],
            "assets": list(raw_gs.get("assets") or []) if isinstance(raw_gs.get("assets"), list) else [],
            "subjectZones": list(raw_gs.get("subjectZones") or []) if isinstance(raw_gs.get("subjectZones"), list) else [],
            "audio": dict(raw_audio),
            "lastContactSheet": raw_gs.get("lastContactSheet"),
            "updatedAt": str(raw_gs.get("updatedAt") or now_iso),
        }
        for extra_k, extra_v in raw_gs.items():
            if extra_k not in gs_clean:
                gs_clean[extra_k] = extra_v
        proj["generativeScene"] = gs_clean
    elif "generativeScene" in proj and proj["generativeScene"] is None:
        proj["generativeScene"] = None

    if not proj.get("created_at"):
        proj["created_at"] = proj.get("createdAt") or now_iso
    if not proj.get("createdAt"):
        proj["createdAt"] = proj["created_at"]
    proj["updated_at"] = now_iso
    proj["updatedAt"] = now_iso
    return proj


def save_project(project_data: Dict[str, Any]) -> Dict[str, Any]:
    os.makedirs(PROJECTS_DIR, exist_ok=True)
    proj = _sync_project_metadata(project_data)
    pid = clean_project_id(proj.get("id") or "")
    if not pid:
        pid = f"proj-{int(datetime.datetime.now().timestamp() * 1000)}-{uuid.uuid4().hex[:4]}"
    proj["id"] = pid

    fpath = os.path.join(PROJECTS_DIR, f"{pid}.json")
    tmp_path = f"{fpath}.{uuid.uuid4().hex[:6]}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(proj, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, fpath)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
    log_msg("PROJECTS", f"Saved project '{proj.get('title', pid)}' -> {pid}.json")
    return proj


def get_project(project_id: str) -> Optional[Dict[str, Any]]:
    pid = clean_project_id(project_id)
    if not pid:
        return None
    fpath = os.path.join(PROJECTS_DIR, f"{pid}.json")
    if not os.path.isfile(fpath):
        return None
    with open(fpath, "r", encoding="utf-8") as f:
        data = json.load(f)
    src = resolve_project_source_path(data)
    data["media_online"] = bool(src and os.path.isfile(src))
    data["resolved_source_path"] = src
    return data


def require_project(project_id: str) -> Dict[str, Any]:
    proj = get_project(project_id)
    if proj is None:
        raise FileNotFoundError(f"AutoCaption project '{project_id}' not found in {PROJECTS_DIR}")
    return proj


def list_projects(include_segments: bool = False) -> List[Dict[str, Any]]:
    projects: List[Dict[str, Any]] = []
    if not os.path.isdir(PROJECTS_DIR):
        return projects

    for fname in os.listdir(PROJECTS_DIR):
        if not fname.endswith(".json"):
            continue
        fpath = os.path.join(PROJECTS_DIR, fname)
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            continue

        src = resolve_project_source_path(data)
        media_online = bool(src and os.path.isfile(src))
        src_dur = float(data.get("sourceDuration") or data.get("duration") or 0.0)
        clips = data.get("videoClips") or []
        summary = {
            "id": data.get("id") or os.path.splitext(fname)[0],
            "title": data.get("title") or "Untitled Project",
            "aspectRatio": data.get("aspectRatio") or detect_aspect_ratio(data.get("videoWidth", 1080), data.get("videoHeight", 1920)),
            "width": data.get("videoWidth") or data.get("width") or 1080,
            "height": data.get("videoHeight") or data.get("height") or 1920,
            "fps": data.get("videoFps") or data.get("fps") or 30,
            "duration": data.get("duration") or src_dur,
            "sourceDuration": src_dur,
            "isEdited": is_timeline_edited(clips, src_dur) if clips else False,
            "linesCount": data.get("linesCount") if data.get("linesCount") is not None else len(data.get("segments") or []),
            "wordsCount": data.get("wordsCount") if data.get("wordsCount") is not None else sum(len(s.get("words") or []) for s in (data.get("segments") or [])),
            "activePresetId": data.get("activePresetId") or "default",
            "captionSnippet": data.get("captionSnippet") or "",
            "linkedSourcePath": data.get("linkedSourcePath") or data.get("linked_path"),
            "videoFilename": data.get("videoFilename"),
            "resolvedSourcePath": src,
            "mediaOnline": media_online,
            "hasMotionDirection": bool(data.get("motionDirection")),
            "hasGenerativeScene": bool((data.get("generativeScene") or {}).get("enabled")),
            "hasHyperframesScene": bool((data.get("hyperframesScene") or {}).get("enabled")),
            "hasRemotionScene": bool(
                isinstance(data.get("remotionScene"), dict) and data["remotionScene"].get("sceneDir")
            ),
            "updatedAt": data.get("updated_at") or data.get("updatedAt") or data.get("created_at") or "",
            "createdAt": data.get("created_at") or data.get("createdAt") or "",
        }
        if include_segments:
            summary["segments"] = data.get("segments") or []
            summary["style"] = data.get("style") or {}
            summary["videoClips"] = clips
            if data.get("motionDirection") is not None:
                summary["motionDirection"] = data.get("motionDirection")
            if data.get("generativeScene") is not None:
                summary["generativeScene"] = data.get("generativeScene")
            if data.get("hyperframesScene") is not None:
                summary["hyperframesScene"] = data.get("hyperframesScene")
            if data.get("remotionScene") is not None:
                summary["remotionScene"] = data.get("remotionScene")
        projects.append(summary)

    projects.sort(key=lambda p: p.get("updatedAt") or p.get("createdAt") or "", reverse=True)
    return projects


def _rmtree_with_retry(path: str, attempts: int = 5, delay: float = 0.15) -> None:
    if not os.path.isdir(path):
        return

    def _handle_readonly(func, p, exc_info):
        try:
            os.chmod(p, stat.S_IWRITE)
            func(p)
        except OSError:
            pass

    for idx in range(attempts):
        if not os.path.isdir(path):
            return
        try:
            shutil.rmtree(path, onerror=_handle_readonly)
            if not os.path.isdir(path):
                return
        except OSError:
            pass
        if idx + 1 < attempts:
            time.sleep(delay)
    shutil.rmtree(path, ignore_errors=True)


def delete_project(project_id: str) -> bool:
    pid = clean_project_id(project_id)
    if not pid:
        return False
    fpath = os.path.join(PROJECTS_DIR, f"{pid}.json")
    pdir = os.path.join(PROJECTS_DIR, pid)
    removed = False
    if os.path.isfile(fpath):
        os.remove(fpath)
        removed = True
    if os.path.isdir(pdir):
        _rmtree_with_retry(pdir)
        removed = True
    if removed:
        log_msg("PROJECTS", f"Deleted project {pid}")
    return removed


def create_project_from_video_path(
    video_path: str,
    title: Optional[str] = None,
    preset_id: str = "default",
    style_overrides: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Creates and persists a new AutoCaption project linked directly to a local video/audio file.
    Synced immediately into backend/storage/projects/ so it appears in the Web UI Projects Hub.
    """
    abs_path = os.path.abspath(os.path.normpath(os.path.expanduser(str(video_path or "").strip())))
    if not is_valid_media_file(abs_path):
        raise FileNotFoundError(f"Unsupported or missing media file: {abs_path}")

    info = probe_media_full(abs_path)
    requested_preset = str(preset_id or "default").strip()
    preset = get_preset_by_id(requested_preset)
    if preset is None:
        if preset_id and str(preset_id).strip() and str(preset_id).strip().lower() not in ("default", "default clean"):
            raise ValueError(f"Preset '{preset_id}' not found. Check available built-in and custom presets.")
        preset = get_preset_by_id("default")
    base_style = dict(preset["style"]) if preset else sanitize_style({})
    if isinstance(style_overrides, dict) and style_overrides:
        base_style.update(style_overrides)
    final_style = sanitize_style(base_style)

    orig_filename = os.path.basename(abs_path)
    clean_title = (str(title).strip() if title and str(title).strip() else os.path.splitext(orig_filename)[0]) or "Untitled Project"
    pid = f"proj-{int(datetime.datetime.now().timestamp() * 1000)}-{uuid.uuid4().hex[:4]}"
    enc_path = urllib.parse.quote(abs_path, safe="")

    project_data: Dict[str, Any] = {
        "id": pid,
        "title": clean_title,
        "aspectRatio": info["aspect_ratio"],
        "width": info["width"],
        "height": info["height"],
        "videoWidth": info["width"],
        "videoHeight": info["height"],
        "fps": info["fps"],
        "videoFps": info["fps"],
        "duration": info["duration"],
        "sourceDuration": info["duration"],
        "videoClips": create_default_video_clips(info["duration"]),
        "linkCaptionsToVideo": True,
        "linesCount": 0,
        "wordsCount": 0,
        "segments": [],
        "style": final_style,
        "motionDirection": None,
        "activePresetId": preset["id"] if preset else "default",
        "customKeywordRules": [],
        "videoFilename": orig_filename,
        "originalFilename": orig_filename,
        "videoUrl": f"http://127.0.0.1:8000/api/media/stream?path={enc_path}",
        "linkedSourcePath": abs_path,
        "linked_path": abs_path,
        "isMediaLinked": True,
        "is_linked": True,
        "videoBrightness": 100,
        "videoContrast": 100,
        "videoColorSpace": "rec709" if info["is_color_tagged"] else "auto",
        "captionSnippet": "",
        "thumbnailUrl": f"http://127.0.0.1:8000/api/media/thumbnail?path={enc_path}&time_offset=0",
        "isActive": False,
    }

    return save_project(project_data)
