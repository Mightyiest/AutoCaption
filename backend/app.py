import os
import sys
# Disable Windows symlink warning from huggingface_hub
os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"
import shutil
import uuid
import subprocess
import threading
import tempfile
import psutil
import mimetypes
import re
import urllib.parse
import json
import datetime
import time
import hashlib
import zipfile
from typing import Optional, List, Dict, Any, Union
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, BackgroundTasks, Request, Body
from fastapi.responses import StreamingResponse, FileResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

import imageio_ffmpeg
from transcriber import (
    transcribe_media,
    scan_model_cache,
    trigger_model_download,
    get_model_download_status,
    delete_cached_model,
    get_models_cache_dir,
    setup_cuda_dlls,
    log_msg,
    LOG_HISTORY,
    TranscriptionCancelledError,
    probe_media_info,
)
from renderer import (
    render_captioned_video,
    render_hybrid_overlay_video,
    render_trimmed_clean_video,
    normalize_export_clips,
    get_video_stream_info,
    _prune_debug_dir,
)
from dom_renderer import render_captioned_video_dom
from font_library import get_font_catalog, get_font_face_file, resolve_and_stage_font_for_render
from presets_store import (
    get_all_presets,
    get_preset_by_id,
    create_custom_preset,
    update_custom_preset,
    duplicate_preset,
    delete_custom_preset,
    import_custom_presets,
    export_custom_presets,
)
from cleanup_rules import (
    load_cleanup_rules,
    save_cleanup_rules,
    add_cleanup_rule,
    update_cleanup_rule,
    delete_cleanup_rule,
    apply_cleanup_rules,
)
from subtitle_exporter import generate_srt, generate_vtt
from audio_separator import process_audio_separation, VOCALS_DIR
from upscaler import is_upscaler_installed, ensure_upscaler_ready, upscale_video, AVAILABLE_MODELS, get_video_stream_info as get_upscaler_video_info
from ai_settings import (
    direct_motion_with_llm,
    get_ai_settings,
    save_ai_settings,
    test_ai_connection,
)
from motion_director_store import sanitize_motion_direction
from sfx_synthesizer import generate_sfx_wav

# Base Directories
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STORAGE_DIR = os.path.join(BASE_DIR, "storage")
UPLOADS_DIR = os.path.join(STORAGE_DIR, "uploads")
EXPORTS_DIR = os.path.join(STORAGE_DIR, "exports")
FONTS_DIR = os.path.join(STORAGE_DIR, "fonts")
DEMO_DIR = os.path.join(STORAGE_DIR, "demo")
PROJECTS_DIR = os.path.join(STORAGE_DIR, "projects")
THUMBNAILS_DIR = os.path.join(STORAGE_DIR, "thumbnails")
WAVEFORMS_DIR = os.path.join(STORAGE_DIR, "waveforms")

for d in [UPLOADS_DIR, EXPORTS_DIR, FONTS_DIR, DEMO_DIR, VOCALS_DIR, PROJECTS_DIR, THUMBNAILS_DIR, WAVEFORMS_DIR]:
    os.makedirs(d, exist_ok=True)

app = FastAPI(title="AutoCaption Studio API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/static/uploads", StaticFiles(directory=UPLOADS_DIR), name="uploads")
app.mount("/static/exports", StaticFiles(directory=EXPORTS_DIR), name="exports")
app.mount("/static/vocals", StaticFiles(directory=VOCALS_DIR), name="vocals")
app.mount("/static/demo", StaticFiles(directory=DEMO_DIR), name="demo")
app.mount("/static/thumbnails", StaticFiles(directory=THUMBNAILS_DIR), name="thumbnails")
app.mount("/static/fonts", StaticFiles(directory=FONTS_DIR), name="fonts")

RENDER_JOBS: Dict[str, Dict[str, Any]] = {}
ACTIVE_RENDER_PROCESSES: Dict[str, subprocess.Popen] = {}
SEPARATION_JOBS: Dict[str, Dict[str, Any]] = {}
ACTIVE_SEPARATION_PROCESSES: Dict[str, subprocess.Popen] = {}
UPSCALE_JOBS: Dict[str, Dict[str, Any]] = {}
ACTIVE_UPSCALE_PROCESSES: Dict[str, subprocess.Popen] = {}
TRANSCRIBE_JOBS: Dict[str, Dict[str, Any]] = {}
ACTIVE_TRANSCRIBE_EVENTS: Dict[str, threading.Event] = {}
ACTIVE_TRANSCRIBE_PROCS: Dict[str, subprocess.Popen] = {}
_JOBS_LOCK = threading.Lock()
_GPU_STATS_CACHE: Dict[str, Any] = {"ts": 0.0, "info": None}

VALID_MEDIA_EXTS = {
    ".mp4", ".mov", ".mkv", ".webm", ".avi", ".wmv", ".m4v",
    ".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".wma",
    ".jpg", ".jpeg", ".png", ".webp",
}
_WINDOWS_RESERVED_NAMES = {
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
}
_ACTIVE_JOB_STATES = {
    "queued", "starting", "rendering", "upscaling", "processing", "preparing",
    "extracting_audio", "loading_model", "transcribing", "chunking", "cancelling",
}


def _is_valid_media_file(p: str) -> bool:
    if not p or not os.path.isfile(p):
        return False
    _, ext = os.path.splitext(p.lower())
    return ext in VALID_MEDIA_EXTS


def sanitize_filename(raw_name: Optional[str], fallback_stem: str, ext: str = ".mp4") -> str:
    """Sanitize a filename against traversal, control chars, and Windows reserved device names."""
    base = os.path.basename(str(raw_name or "").strip())
    clean = re.sub(r'[\x00-\x1f/\\?%*:|"<>]+', "", base).strip().rstrip(". ")
    if ext and clean.lower().endswith(ext.lower()):
        stem = clean[:-len(ext)].strip().rstrip(". ")
    else:
        stem = clean
    if not stem or stem.upper() in _WINDOWS_RESERVED_NAMES:
        stem = fallback_stem
    return f"{stem}{ext}" if ext else stem


def _safe_remove_file(path: Optional[str]) -> bool:
    """Safely remove a file if it exists and is not .gitkeep."""
    if not path:
        return False
    try:
        if os.path.basename(path) == ".gitkeep":
            return False
        if os.path.isfile(path):
            os.remove(path)
            return True
    except Exception:
        pass
    return False


def _resolve_export_output_dir(output_dir: Optional[str]) -> tuple:
    """Resolve target directory for rendered exports; defaults to EXPORTS_DIR."""
    if not output_dir or not str(output_dir).strip():
        return (EXPORTS_DIR, False)
    norm_dir = os.path.normpath(str(output_dir).strip())
    if not os.path.isabs(norm_dir):
        raise HTTPException(status_code=400, detail="output_dir must be an absolute directory path")
    if os.path.isfile(norm_dir):
        raise HTTPException(status_code=400, detail="output_dir points to an existing file, not a folder")
    try:
        os.makedirs(norm_dir, exist_ok=True)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Cannot create output directory: {e}")
    if os.path.abspath(norm_dir).lower() == os.path.abspath(EXPORTS_DIR).lower():
        return (EXPORTS_DIR, False)
    return (norm_dir, True)


def _collect_referenced_upload_filenames() -> set:
    """Collect upload filenames referenced by saved projects in PROJECTS_DIR."""
    refs = set()
    if not os.path.isdir(PROJECTS_DIR):
        return refs
    for fname in os.listdir(PROJECTS_DIR):
        if not fname.endswith(".json"):
            continue
        fpath = os.path.join(PROJECTS_DIR, fname)
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                continue
            vf = data.get("videoFilename")
            if vf and isinstance(vf, str) and vf.strip():
                vnorm = vf.strip()
                refs.add(vnorm.lower() if sys.platform == "win32" else vnorm)
                bname = os.path.basename(vnorm)
                refs.add(bname.lower() if sys.platform == "win32" else bname)
        except Exception:
            continue
    return refs


def _dir_size_and_count(folder: str, exclude_names: tuple = (".gitkeep",)) -> Dict[str, Any]:
    """Compute file count and byte/MB size for a directory."""
    count = 0
    total_bytes = 0
    if os.path.isdir(folder):
        for root, _, files in os.walk(folder):
            for fname in files:
                if fname in exclude_names:
                    continue
                fpath = os.path.join(root, fname)
                try:
                    total_bytes += os.path.getsize(fpath)
                    count += 1
                except Exception:
                    pass
    return {
        "files": count,
        "bytes": total_bytes,
        "mb": round(total_bytes / (1024 * 1024), 2),
    }


def _get_storage_stats() -> Dict[str, Any]:
    """Return live storage breakdown for backend/storage subdirectories."""
    debug_dir = os.path.join(STORAGE_DIR, "debug")
    exports_stats = _dir_size_and_count(EXPORTS_DIR)
    uploads_stats = _dir_size_and_count(UPLOADS_DIR)
    debug_stats = _dir_size_and_count(debug_dir)
    thumbnails_stats = _dir_size_and_count(THUMBNAILS_DIR)
    waveforms_stats = _dir_size_and_count(WAVEFORMS_DIR)
    vocals_stats = _dir_size_and_count(VOCALS_DIR)

    refs = _collect_referenced_upload_filenames()
    unused_count = 0
    unused_bytes = 0
    if os.path.isdir(UPLOADS_DIR):
        for fname in os.listdir(UPLOADS_DIR):
            if fname == ".gitkeep":
                continue
            fpath = os.path.join(UPLOADS_DIR, fname)
            if not os.path.isfile(fpath):
                continue
            key = fname.lower() if sys.platform == "win32" else fname
            if key not in refs:
                try:
                    unused_bytes += os.path.getsize(fpath)
                    unused_count += 1
                except Exception:
                    pass

    unused_uploads_stats = {
        "files": unused_count,
        "bytes": unused_bytes,
        "mb": round(unused_bytes / (1024 * 1024), 2),
    }
    total_bytes = (
        exports_stats["bytes"]
        + uploads_stats["bytes"]
        + debug_stats["bytes"]
        + thumbnails_stats["bytes"]
        + waveforms_stats["bytes"]
        + vocals_stats["bytes"]
    )
    return {
        "exports": exports_stats,
        "uploads": uploads_stats,
        "unused_uploads": unused_uploads_stats,
        "debug": debug_stats,
        "thumbnails": thumbnails_stats,
        "waveforms": waveforms_stats,
        "vocals": vocals_stats,
        "total_bytes": total_bytes,
        "total_mb": round(total_bytes / (1024 * 1024), 2),
    }


def _kill_proc_tree(proc: Optional[subprocess.Popen]) -> None:
    if not proc:
        return
    try:
        parent = psutil.Process(proc.pid)
        for child in parent.children(recursive=True):
            try:
                child.kill()
            except Exception:
                pass
        parent.kill()
        proc.wait(timeout=1.5)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _evict_terminal_jobs(job_dict: Dict[str, Dict[str, Any]], max_entries: int = 80, keep_count: int = 40) -> None:
    if len(job_dict) <= max_entries:
        return
    terminal_keys = [
        k for k, v in list(job_dict.items())
        if v.get("status") not in _ACTIVE_JOB_STATES
    ]
    excess = len(job_dict) - keep_count
    for k in terminal_keys[: max(0, excess)]:
        job_dict.pop(k, None)


def _prune_old_jobs():
    with _JOBS_LOCK:
        _evict_terminal_jobs(RENDER_JOBS)
        _evict_terminal_jobs(SEPARATION_JOBS)
        _evict_terminal_jobs(UPSCALE_JOBS)
        _evict_terminal_jobs(TRANSCRIBE_JOBS, max_entries=12, keep_count=4)

    # Clean up temporary export, debug, thumbnail, and vocal separation files older than 24 hours
    try:
        now = time.time()
        cutoff = now - (24 * 3600)
        debug_dir = os.path.join(STORAGE_DIR, "debug")
        for folder in [EXPORTS_DIR, debug_dir, THUMBNAILS_DIR, WAVEFORMS_DIR]:
            if os.path.exists(folder):
                for fname in os.listdir(folder):
                    if fname.startswith(".gitkeep"):
                        continue
                    fpath = os.path.join(folder, fname)
                    if os.path.isfile(fpath) and os.path.getmtime(fpath) < cutoff:
                        try:
                            os.remove(fpath)
                        except Exception:
                            pass
        _prune_debug_dir(debug_dir, max_files=20)
        if os.path.exists(VOCALS_DIR):
            for entry in os.listdir(VOCALS_DIR):
                if entry.startswith(".gitkeep"):
                    continue
                vpath = os.path.join(VOCALS_DIR, entry)
                if os.path.isdir(vpath) and os.path.getmtime(vpath) < cutoff:
                    shutil.rmtree(vpath, ignore_errors=True)
    except Exception:
        pass


class RenderRequest(BaseModel):
    video_filename: str
    segments: Optional[List[Dict[str, Any]]] = []
    style: Dict[str, Any]
    width: Optional[int] = 1080
    height: Optional[int] = 1920
    video_duration: Optional[float] = 10.0
    encoder_mode: Optional[str] = "gpu_nvenc"  # "cpu" | "gpu_nvenc"
    engine_type: Optional[str] = "dom"        # "dom" (Ultra 1:1 Fidelity) | "ass" (Fast Burn)
    preview_metrics: Optional[Dict[str, Any]] = None
    linked_path: Optional[str] = None
    output_filename: Optional[str] = None
    output_dir: Optional[str] = None
    ai_upscale: Optional[bool] = False
    ai_model: Optional[str] = "realesr-animevideov3"
    fps: Optional[float] = None
    video_quality: Optional[str] = None
    brightness: Optional[float] = 1.0
    contrast: Optional[float] = 1.0
    video_clips: Optional[List[Dict[str, Any]]] = None

class UpscaleRequest(BaseModel):
    video_filename: Optional[str] = None
    linked_path: Optional[str] = None
    scale: Optional[int] = 2
    model_name: Optional[str] = "realesr-animevideov3"
    target_width: Optional[int] = None
    target_height: Optional[int] = None
    encoder_mode: Optional[str] = "gpu_nvenc"
    output_filename: Optional[str] = None
    video_clips: Optional[List[Dict[str, Any]]] = None

class TranscribeSavedRequest(BaseModel):
    video_filename: str
    model_name: Optional[str] = "base"
    language: Optional[str] = None
    max_words_per_segment: Optional[int] = 3
    remove_punctuation: Optional[bool] = False
    linked_path: Optional[str] = None

class LinkPathRequest(BaseModel):
    file_path: str

class CheckMediaStatusRequest(BaseModel):
    paths: Optional[List[str]] = None

class TranscribeLinkedRequest(BaseModel):
    file_path: str
    model_name: Optional[str] = "base"
    language: Optional[str] = None
    max_words_per_segment: Optional[int] = 3
    remove_punctuation: Optional[bool] = False

class ModelDownloadRequest(BaseModel):
    model_name: str

class DependencyActionRequest(BaseModel):
    package_id: str

class VocalModelActionRequest(BaseModel):
    model_id: str

class BatchZipRequest(BaseModel):
    filenames: List[str] = []
    file_paths: Optional[List[str]] = None
    zip_name: Optional[str] = "AutoCaption_Batch_Export.zip"


class BrowseFolderRequest(BaseModel):
    initial_dir: Optional[str] = None


class OpenFolderRequest(BaseModel):
    folder_path: Optional[str] = None
    file_path: Optional[str] = None


class BatchCleanupRequest(BaseModel):
    filenames: List[str]


class StorageCleanupRequest(BaseModel):
    targets: List[str] = ["exports"]

class TagRec709Request(BaseModel):
    file_path: Optional[str] = None
    linked_path: Optional[str] = None
    filename: Optional[str] = None
    full_range: Optional[bool] = False

def get_system_hardware_stats() -> dict:
    cpu_percent = psutil.cpu_percent(interval=None)
    mem = psutil.virtual_memory()
    total_gb = round(mem.total / (1024 ** 3), 1)
    used_gb = round(mem.used / (1024 ** 3), 1)
    avail_gb = round(mem.available / (1024 ** 3), 1)

    now = time.time()
    cached_gpu = _GPU_STATS_CACHE.get("info")
    if cached_gpu is not None and (now - _GPU_STATS_CACHE.get("ts", 0.0) < 3.0):
        gpu_info = cached_gpu
    else:
        gpu_info = {
            "available": False,
            "name": "CPU Mode",
            "util_percent": 0,
            "used_mb": 0,
            "total_mb": 0
        }
        try:
            res = subprocess.run(
                ["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=1,
                creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
            )
            if res.returncode == 0 and res.stdout.strip():
                parts = [p.strip() for p in res.stdout.strip().split(",")]
                if len(parts) >= 4:
                    gpu_info = {
                        "available": True,
                        "name": parts[0],
                        "util_percent": int(parts[1]),
                        "used_mb": int(parts[2]),
                        "total_mb": int(parts[3])
                    }
        except Exception:
            pass
        _GPU_STATS_CACHE["ts"] = now
        _GPU_STATS_CACHE["info"] = gpu_info

    return {
        "cpu_percent": cpu_percent,
        "cpu_usage_percent": cpu_percent,
        "cpu_threads": os.cpu_count() or 4,
        "ram_total_gb": total_gb,
        "ram_used_gb": used_gb,
        "ram_available_gb": avail_gb,
        "ram_percent": mem.percent,
        "ram_usage_percent": mem.percent,
        "gpu": gpu_info
    }

@app.get("/api/system-status")
def get_system_status():
    hw = get_system_hardware_stats()
    return {
        "status": "online",
        "cpu_threads": hw["cpu_threads"],
        "cpu_percent": hw["cpu_percent"],
        "ram_total_gb": hw["ram_total_gb"],
        "ram_used_gb": hw["ram_used_gb"],
        "ram_available_gb": hw["ram_available_gb"],
        "ram_percent": hw["ram_percent"],
        "gpu": hw["gpu"],
        "logs": LOG_HISTORY[-50:]
    }

@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "service": "AutoCaption Studio",
        "ffmpeg_path": imageio_ffmpeg.get_ffmpeg_exe(),
        "models_available": ["tiny", "base", "small", "medium", "large-v3-turbo"]
    }

@app.get("/api/stats")
def get_stats():
    hardware = get_system_hardware_stats()
    return {
        "hardware": hardware,
        "logs": LOG_HISTORY[-50:]
    }

@app.get("/api/models")
@app.get("/api/models/status")
def get_models_status_endpoint():
    try:
        return scan_model_cache()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/models/download")
def download_model_endpoint(req: ModelDownloadRequest):
    try:
        res = trigger_model_download(req.model_name)
        return res
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/models/download-progress/{model_name}")
def get_model_download_progress_endpoint(model_name: str):
    return get_model_download_status(model_name)

@app.delete("/api/models/{model_name}")
def delete_model_endpoint(model_name: str):
    try:
        deleted = delete_cached_model(model_name)
        updated_status = scan_model_cache()
        return {
            "success": deleted,
            "model_name": model_name,
            **updated_status
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# ---------------------------------------------------------------------------
# Dependency, CUDA Acceleration & Vocal Model Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/dependencies/status")
def get_dependencies_status_endpoint(check_pypi: bool = False):
    from dependency_manager import inspect_all_dependencies
    try:
        return inspect_all_dependencies(check_pypi=check_pypi)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/dependencies/check-updates")
def check_dependencies_updates_endpoint():
    from dependency_manager import inspect_all_dependencies
    try:
        return inspect_all_dependencies(check_pypi=True)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/dependencies/install")
def install_dependency_endpoint(req: DependencyActionRequest):
    from dependency_manager import install_package_task
    try:
        task_id = install_package_task(req.package_id)
        return {"status": "started", "task_id": task_id}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/dependencies/uninstall")
def uninstall_dependency_endpoint(req: DependencyActionRequest):
    from dependency_manager import uninstall_package_task
    try:
        task_id = uninstall_package_task(req.package_id)
        return {"status": "started", "task_id": task_id}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/dependencies/task/{task_id}")
def get_dependency_task_endpoint(task_id: str):
    from dependency_manager import TASK_REGISTRY
    task = TASK_REGISTRY.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task

@app.post("/api/dependencies/task/{task_id}/cancel")
def cancel_dependency_task_endpoint(task_id: str):
    from dependency_manager import cancel_task
    cancelled = cancel_task(task_id)
    return {"status": "cancelled" if cancelled else "not_running"}

@app.get("/api/dependencies/cache-info")
def get_dependencies_cache_info_endpoint():
    from dependency_manager import get_cache_info
    try:
        return get_cache_info()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/dependencies/clean-cache")
def clean_dependencies_cache_endpoint():
    from dependency_manager import clean_all_caches
    try:
        res = clean_all_caches()
        return res
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/vocal-models/status")
def get_vocal_models_endpoint():
    from dependency_manager import get_vocal_models_status
    try:
        return {"models": get_vocal_models_status()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/vocal-models/download")
def download_vocal_model_endpoint(req: VocalModelActionRequest):
    from dependency_manager import download_vocal_model_task
    try:
        task_id = download_vocal_model_task(req.model_id)
        return {"status": "started", "task_id": task_id}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.delete("/api/vocal-models/{model_id}")
def delete_vocal_model_endpoint(model_id: str):
    from dependency_manager import delete_vocal_model, get_vocal_models_status
    try:
        deleted = delete_vocal_model(model_id)
        return {"status": "deleted" if deleted else "not_found", "models": get_vocal_models_status()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/upload-preview")
def upload_for_preview(file: UploadFile = File(...)):
    file_id = uuid.uuid4().hex[:12]
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in VALID_MEDIA_EXTS:
        ext = ".mp4"
    saved_filename = f"{file_id}{ext}"
    saved_path = os.path.join(UPLOADS_DIR, saved_filename)

    log_msg("UPLOAD", f"Ingesting video '{file.filename}' -> {saved_filename}")
    with open(saved_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    return {
        "video_filename": saved_filename,
        "video_url": f"/static/uploads/{saved_filename}",
        "original_name": file.filename
    }

def probe_media_file(file_path: str) -> dict:
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    dur = 0.0
    w = 1080
    h = 1920
    fps = 30.0
    is_color_tagged = False
    try:
        cmd = [ffmpeg_exe, "-hide_banner", "-i", file_path]
        res = subprocess.run(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
        out = res.stderr or ""

        dur_m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.?\d*)", out)
        if dur_m:
            h_val, m_val, s_val = dur_m.groups()
            dur = int(h_val) * 3600 + int(m_val) * 60 + float(s_val)

        res_m = re.search(r"Video:.*?,\s*(\d{2,5})x(\d{2,5})", out)
        if res_m:
            w = int(res_m.group(1))
            h = int(res_m.group(2))

        fps_m = re.search(r"(\d+(?:\.\d+)?)\s*fps", out)
        if fps_m:
            fps = float(fps_m.group(1))
        else:
            tbr_m = re.search(r"(\d+(?:\.\d+)?)\s*tbr", out)
            if tbr_m:
                fps = float(tbr_m.group(1))

        is_color_tagged = bool(re.search(r"(bt709|rec709|smpte170m|bt2020)", out, re.IGNORECASE))
    except Exception:
        pass

    return {
        "duration": round(dur, 2),
        "width": w,
        "height": h,
        "fps": fps,
        "is_color_tagged": is_color_tagged
    }

def resolve_media_path(filename: Optional[str] = None, linked_path: Optional[str] = None) -> Optional[str]:
    """
    Robustly resolves a video or audio file across all storage locations and project registries while blocking directory traversal and non-media extensions.
    """
    if linked_path and isinstance(linked_path, str) and linked_path.strip():
        unquoted_l = urllib.parse.unquote(linked_path.strip())
        norm_l = os.path.normpath(unquoted_l)
        if _is_valid_media_file(norm_l):
            return norm_l
        norm_raw = os.path.normpath(linked_path.strip())
        if _is_valid_media_file(norm_raw):
            return norm_raw

    if filename and isinstance(filename, str) and filename.strip():
        fn_raw = filename.strip()
        fn_unquoted = urllib.parse.unquote(fn_raw)
        base_candidates = list(dict.fromkeys([
            os.path.basename(fn_raw),
            os.path.basename(fn_unquoted),
        ]))
        direct_candidates = list(dict.fromkeys([fn_raw, fn_unquoted]))

        for fn in direct_candidates:
            norm_fn = os.path.normpath(fn)
            if os.path.isabs(norm_fn) and _is_valid_media_file(norm_fn):
                return norm_fn

        for bname in base_candidates:
            if not bname:
                continue
            for folder in [UPLOADS_DIR, DEMO_DIR, EXPORTS_DIR, os.path.join(STORAGE_DIR, "debug")]:
                cand = os.path.join(folder, bname)
                if _is_valid_media_file(cand):
                    return cand

        candidate_names = list(dict.fromkeys([*direct_candidates, *base_candidates]))
        if os.path.isdir(PROJECTS_DIR):
            try:
                for pf in os.listdir(PROJECTS_DIR):
                    if pf.endswith(".json"):
                        try:
                            with open(os.path.join(PROJECTS_DIR, pf), "r", encoding="utf-8") as f:
                                pdata = json.load(f)
                                matches = (
                                    pdata.get("videoFilename") in candidate_names or
                                    pdata.get("title") in candidate_names or
                                    pdata.get("id") in candidate_names or
                                    (os.path.basename(pdata.get("videoFilename") or "") in candidate_names)
                                )
                                if matches:
                                    lsp = pdata.get("linkedSourcePath")
                                    if lsp:
                                        lsp_norm = os.path.normpath(urllib.parse.unquote(lsp))
                                        if _is_valid_media_file(lsp_norm):
                                            return lsp_norm
                                    pvf = pdata.get("videoFilename")
                                    if pvf:
                                        for cand_pvf in [os.path.basename(pvf), os.path.basename(urllib.parse.unquote(pvf))]:
                                            cand_path = os.path.join(UPLOADS_DIR, cand_pvf)
                                            if _is_valid_media_file(cand_path):
                                                return cand_path
                        except Exception:
                            continue
            except Exception:
                pass

        if os.path.isdir(UPLOADS_DIR):
            clean_needle = re.sub(r'[^a-zA-Z0-9]', '', os.path.basename(fn_unquoted).lower())
            if len(clean_needle) > 3:
                for uf in os.listdir(UPLOADS_DIR):
                    clean_uf = re.sub(r'[^a-zA-Z0-9]', '', uf.lower())
                    cand = os.path.join(UPLOADS_DIR, uf)
                    if (clean_needle in clean_uf or clean_uf in clean_needle) and _is_valid_media_file(cand):
                        return cand

    return None

@app.post("/api/media/browse-file")
def browse_file_endpoint():
    """Launches the native Windows File Picker dialog in an isolated process without copying files."""
    try:
        picker_script = os.path.join(BASE_DIR, "file_picker.py")
        res = subprocess.run(
            [sys.executable, picker_script],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180
        )
        output = res.stdout.strip()
        if not output:
            return {"cancelled": True}

        selected_file = None
        try:
            parsed = json.loads(output)
            if parsed.get("cancelled", False):
                return {"cancelled": True}
            selected_file = parsed.get("file_path") or parsed.get("path")
        except Exception:
            selected_file = output

        if not selected_file or selected_file == "__CANCELLED__":
            return {"cancelled": True}

        norm_path = os.path.normpath(selected_file)
        if not os.path.isfile(norm_path):
            return {"cancelled": True}

        file_size_mb = round(os.path.getsize(norm_path) / (1024 * 1024), 2)
        probe = probe_media_file(norm_path)
        quoted_path = urllib.parse.quote(norm_path)

        log_msg("MEDIA", f"Linked local file: '{os.path.basename(norm_path)}' ({file_size_mb} MB) [Zero Copy]")
        return {
            "cancelled": False,
            "file_path": norm_path,
            "filename": os.path.basename(norm_path),
            "size_mb": file_size_mb,
            "duration": probe.get("duration", 0),
            "width": probe.get("width", 1080),
            "height": probe.get("height", 1920),
            "fps": probe.get("fps", 30),
            "stream_url": f"/api/media/stream?path={quoted_path}"
        }
    except Exception as e:
        log_msg("ERROR", f"Native browse file failed: {e}")
        return {"cancelled": True, "error": str(e)}


@app.post("/api/media/browse-folder")
def browse_folder_endpoint(req: Optional[BrowseFolderRequest] = Body(default=None)):
    """Launches the native Windows folder picker dialog without copying files."""
    try:
        picker_script = os.path.join(BASE_DIR, "file_picker.py")
        cmd = [sys.executable, picker_script, "--mode", "folder"]
        initial_dir = (req.initial_dir or "").strip() if req else ""
        if initial_dir and os.path.isdir(initial_dir):
            cmd.extend(["--initial-dir", os.path.normpath(initial_dir)])

        res = subprocess.run(
            cmd,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
        output = res.stdout.strip()
        if not output:
            return {"cancelled": True}

        selected_folder = None
        try:
            parsed = json.loads(output)
            if parsed.get("cancelled", False):
                return {"cancelled": True}
            selected_folder = parsed.get("folder_path") or parsed.get("path")
        except Exception:
            selected_folder = output

        if not selected_folder or selected_folder == "__CANCELLED__":
            return {"cancelled": True}

        norm_path = os.path.normpath(selected_folder)
        os.makedirs(norm_path, exist_ok=True)
        if not os.path.isdir(norm_path):
            return {"cancelled": True}

        log_msg("MEDIA", f"Selected batch output folder: '{norm_path}'")
        return {"cancelled": False, "folder_path": norm_path}
    except Exception as e:
        log_msg("ERROR", f"Native browse folder failed: {e}")
        return {"cancelled": True, "error": str(e)}


@app.post("/api/media/open-folder")
def open_folder_endpoint(req: OpenFolderRequest):
    """Opens a local folder (or highlights an exported file in Windows Explorer)."""
    file_path = os.path.normpath(req.file_path.strip()) if req.file_path and req.file_path.strip() else None
    folder_path = os.path.normpath(req.folder_path.strip()) if req.folder_path and req.folder_path.strip() else None

    target_to_open = None
    if file_path and os.path.isfile(file_path):
        target_to_open = file_path
        if sys.platform == "win32":
            subprocess.Popen(["explorer", f"/select,{file_path}"])
        else:
            subprocess.Popen(["xdg-open", os.path.dirname(file_path)])
    elif folder_path and os.path.isdir(folder_path):
        target_to_open = folder_path
        if sys.platform == "win32":
            os.startfile(folder_path)
        else:
            subprocess.Popen(["xdg-open", folder_path])
    elif file_path and os.path.isdir(os.path.dirname(file_path)):
        target_to_open = os.path.dirname(file_path)
        if sys.platform == "win32":
            os.startfile(target_to_open)
        else:
            subprocess.Popen(["xdg-open", target_to_open])
    else:
        raise HTTPException(status_code=404, detail="Target folder or file does not exist on disk")

    return {"status": "opened", "path": target_to_open}

@app.post("/api/media/link-path")
def link_path_endpoint(req: LinkPathRequest):
    """Directly links a known absolute path on the user's hard drive."""
    p = os.path.normpath(req.file_path)
    if not os.path.isfile(p):
        raise HTTPException(status_code=404, detail="Specified media file does not exist on disk")
    if not _is_valid_media_file(p):
        raise HTTPException(status_code=403, detail="Unsupported media file extension")

    file_size_mb = round(os.path.getsize(p) / (1024 * 1024), 2)
    probe = probe_media_file(p)
    quoted_path = urllib.parse.quote(p)

    log_msg("MEDIA", f"Linked media path: '{os.path.basename(p)}' ({file_size_mb} MB)")
    return {
        "file_path": p,
        "filename": os.path.basename(p),
        "size_mb": file_size_mb,
        "duration": probe.get("duration", 0),
        "width": probe.get("width", 1080),
        "height": probe.get("height", 1920),
        "fps": probe.get("fps", 30),
        "is_color_tagged": probe.get("is_color_tagged", False),
        "stream_url": f"/api/media/stream?path={quoted_path}"
    }

@app.post("/api/media/tag-rec709")
def tag_media_rec709_endpoint(req: TagRec709Request):
    """
    Losslessly injects Rec.709 VUI color metadata tags into an H.264 MP4 bitstream.
    Executes in <1 second with zero quality loss (-c copy) and preserves all video frames bit-for-bit.
    """
    target_path = resolve_media_path(filename=req.filename, linked_path=req.linked_path or req.file_path)
    if not target_path or not os.path.isfile(target_path):
        raise HTTPException(status_code=404, detail="Media file not found on disk")

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    dir_name = os.path.dirname(target_path)
    base_name, ext = os.path.splitext(os.path.basename(target_path))
    clean_base = re.sub(r"_rec709(_tv|_pc)?$", "", base_name)
    range_suffix = "_pc" if req.full_range else "_tv"
    tagged_filename = f"{clean_base}_rec709{range_suffix}{ext}"
    tagged_path = os.path.join(dir_name, tagged_filename)

    # If the tagged file already exists and has valid color tags, return instantly
    if os.path.isfile(tagged_path) and os.path.getsize(tagged_path) > 1000:
        probe = probe_media_file(tagged_path)
        if probe.get("is_color_tagged"):
            quoted = urllib.parse.quote(tagged_path)
            file_size_mb = round(os.path.getsize(tagged_path) / (1024 * 1024), 2)
            log_msg("MEDIA", f"Using existing Rec.709 tagged file: '{tagged_filename}' ({file_size_mb} MB)")
            return {
                "success": True,
                "tagged_path": tagged_path,
                "filename": tagged_filename,
                "size_mb": file_size_mb,
                "duration": probe.get("duration", 0),
                "width": probe.get("width", 1080),
                "height": probe.get("height", 1920),
                "fps": probe.get("fps", 30),
                "is_color_tagged": True,
                "stream_url": f"/api/media/stream?path={quoted}"
            }

    full_range_flag = 1 if req.full_range else 0
    same_target = os.path.abspath(tagged_path) == os.path.abspath(target_path)
    write_path = os.path.join(dir_name, f"{base_name}_tmp_{uuid.uuid4().hex[:6]}{ext}") if same_target else tagged_path

    cmd = [
        ffmpeg_exe, "-nostdin", "-y",
        "-i", target_path,
        "-c", "copy",
        "-bsf:v", f"h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag={full_range_flag}",
        "-color_range", "pc" if req.full_range else "tv",
        "-movflags", "+faststart",
        write_path
    ]

    res = subprocess.run(
        cmd,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )
    if res.returncode != 0 or not os.path.isfile(write_path):
        if os.path.isfile(write_path) and write_path != tagged_path:
            try:
                os.remove(write_path)
            except Exception:
                pass
        raise HTTPException(status_code=500, detail=f"Rec.709 color tagging failed: {res.stderr}")
    if same_target:
        os.replace(write_path, tagged_path)

    probe = probe_media_file(tagged_path)
    quoted = urllib.parse.quote(tagged_path)
    file_size_mb = round(os.path.getsize(tagged_path) / (1024 * 1024), 2)
    log_msg("MEDIA", f"Losslessly injected Rec.709 color tags: '{tagged_filename}' ({file_size_mb} MB)")

    return {
        "success": True,
        "tagged_path": tagged_path,
        "filename": tagged_filename,
        "size_mb": file_size_mb,
        "duration": probe.get("duration", 0),
        "width": probe.get("width", 1080),
        "height": probe.get("height", 1920),
        "fps": probe.get("fps", 30),
        "is_color_tagged": True,
        "stream_url": f"/api/media/stream?path={quoted}"
    }

@app.api_route("/api/media/stream", methods=["GET", "HEAD"])
def stream_media_endpoint(path: str, request: Request):
    """HTTP 206 Partial Content Range streaming of local video files directly from disk."""
    norm_path = os.path.normpath(urllib.parse.unquote(path))
    if not os.path.isfile(norm_path):
        raise HTTPException(status_code=404, detail="Media file not found on disk")

    if not _is_valid_media_file(norm_path):
        raise HTTPException(status_code=403, detail="Forbidden media file type")

    stat_res = os.stat(norm_path)
    file_size = stat_res.st_size
    mime_type, _ = mimetypes.guess_type(norm_path)
    if not mime_type:
        mime_type = "video/mp4"

    if file_size == 0:
        return Response(
            content=b"",
            status_code=200,
            headers={
                "Accept-Ranges": "bytes",
                "Content-Length": "0",
                "Content-Type": mime_type,
                "Cache-Control": "no-store",
            },
        )

    range_header = request.headers.get("range")
    if range_header and range_header.strip().lower() == "bytes=-0":
        return Response(status_code=416, headers={"Content-Range": f"bytes */{file_size}"})

    return FileResponse(
        path=norm_path,
        media_type=mime_type,
        stat_result=stat_res,
        content_disposition_type="inline",
        headers={
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=60",
        },
    )

@app.get("/api/media/thumbnail")
def get_media_thumbnail_endpoint(
    filename: Optional[str] = None,
    path: Optional[str] = None,
    time_offset: Optional[float] = 0.0,
    width: Optional[int] = 480
):
    """
    Extracts, caches, and streams a real video snapshot thumbnail from a video file.
    Supports linked direct disk files, uploaded files, and demo files.
    Defaults to extracting the exact first frame (time_offset = 0.0s) at width=480.
    """
    raw_path = urllib.parse.unquote(path) if path else None
    raw_filename = urllib.parse.unquote(filename) if filename else None

    source_path = resolve_media_path(raw_filename, raw_path)
    if not source_path or not os.path.isfile(source_path):
        raise HTTPException(status_code=404, detail="Media file not found for thumbnail generation")

    try:
        mtime = os.path.getmtime(source_path)
        size = os.path.getsize(source_path)
        offset = max(0.0, float(time_offset) if time_offset is not None else 0.0)
        target_w = max(64, min(1920, int(width or 480)))
        cache_key = hashlib.md5(f"{source_path}_{mtime}_{size}_{offset:.2f}_w{target_w}".encode("utf-8")).hexdigest()
        thumb_path = os.path.join(THUMBNAILS_DIR, f"{cache_key}.jpg")

        if os.path.isfile(thumb_path) and os.path.getsize(thumb_path) > 100:
            return FileResponse(thumb_path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})

        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()

        # Extract frame at specified offset (default 0.0s)
        cmd = [
            ffmpeg_exe, "-nostdin", "-y",
            "-ss", f"{offset:.2f}",
            "-i", source_path,
            "-vframes", "1",
            "-vf", f"scale={target_w}:-2",
            "-q:v", "3",
            thumb_path
        ]
        subprocess.run(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=12,
        )

        # Fallback to direct first frame extraction if first attempt failed
        if not os.path.isfile(thumb_path) or os.path.getsize(thumb_path) == 0:
            cmd_fallback = [
                ffmpeg_exe, "-nostdin", "-y",
                "-i", source_path,
                "-vframes", "1",
                "-vf", f"scale={target_w}:-2",
                "-q:v", "3",
                thumb_path
            ]
            subprocess.run(
                cmd_fallback,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=12,
            )

        if os.path.isfile(thumb_path) and os.path.getsize(thumb_path) > 100:
            return FileResponse(thumb_path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})
        else:
            raise HTTPException(status_code=404, detail="Could not extract video frame (audio-only or corrupt stream)")
    except HTTPException:
        raise
    except Exception as e:
        log_msg("ERROR", f"Thumbnail generation error for '{source_path}': {e}")
        raise HTTPException(status_code=500, detail=f"Failed to generate thumbnail: {e}")


@app.get("/api/media/waveform")
def get_media_waveform_endpoint(
    path: Optional[str] = None,
    filename: Optional[str] = None,
    bins: int = 4000,
):
    """
    Streams 8kHz mono s16le PCM from FFmpeg in 64KB chunks (O(1) RAM) to compute
    normalized 0..1 RMS audio peaks and caches the result on disk by md5(path+mtime+size+bins).
    """
    raw_path = urllib.parse.unquote(path) if path else None
    raw_filename = urllib.parse.unquote(filename) if filename else None

    source_path = resolve_media_path(raw_filename, raw_path)
    if not source_path or not os.path.isfile(source_path):
        raise HTTPException(status_code=404, detail="Media file not found for waveform generation")

    target_bins = max(64, min(16000, int(bins or 4000)))
    duration, has_audio = probe_media_info(source_path)

    if not has_audio or duration <= 0:
        return {
            "peaks": [],
            "bins": 0,
            "duration": round(float(duration or 0.0), 2),
            "has_audio": False,
            "cached": False,
        }

    stat_res = os.stat(source_path)
    cache_key = hashlib.md5(
        f"{source_path}_{stat_res.st_mtime}_{stat_res.st_size}_{target_bins}".encode("utf-8")
    ).hexdigest()
    cache_file = os.path.join(WAVEFORMS_DIR, f"{cache_key}.json")

    if os.path.isfile(cache_file) and os.path.getsize(cache_file) > 10:
        try:
            with open(cache_file, "r", encoding="utf-8") as cf:
                cached_data = json.load(cf)
            if isinstance(cached_data, dict) and isinstance(cached_data.get("peaks"), list):
                return {
                    "peaks": cached_data["peaks"],
                    "bins": len(cached_data["peaks"]),
                    "duration": cached_data.get("duration", round(duration, 2)),
                    "has_audio": bool(cached_data.get("has_audio", len(cached_data["peaks"]) > 0)),
                    "cached": True,
                }
        except Exception:
            pass

    import numpy as np

    sample_rate = 8000
    expected_samples = max(1, int(round(duration * sample_rate)))
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg_exe, "-nostdin", "-hide_banner", "-loglevel", "error",
        "-i", source_path,
        "-vn",
        "-ac", "1",
        "-ar", str(sample_rate),
        "-f", "s16le",
        "-"
    ]

    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )

    sum_sq = np.zeros(target_bins, dtype=np.float64)
    counts = np.zeros(target_bins, dtype=np.int64)
    total_samples_read = 0
    leftover = b""

    try:
        assert proc.stdout is not None
        while True:
            chunk = proc.stdout.read(65536)
            if not chunk:
                break
            if leftover:
                chunk = leftover + chunk
                leftover = b""
            rem = len(chunk) & 1
            if rem:
                leftover = chunk[-1:]
                chunk = chunk[:-1]
            if not chunk:
                continue

            samples = np.frombuffer(chunk, dtype=np.int16).astype(np.float64) / 32768.0
            n_samp = samples.shape[0]
            if n_samp == 0:
                continue

            indices = ((np.arange(total_samples_read, total_samples_read + n_samp, dtype=np.int64) * target_bins) // expected_samples)
            np.clip(indices, 0, target_bins - 1, out=indices)
            np.add.at(sum_sq, indices, samples * samples)
            np.add.at(counts, indices, 1)
            total_samples_read += n_samp

        proc.wait(timeout=30)
    except Exception as wf_err:
        _kill_proc_tree(proc)
        log_msg("WARN", f"Waveform extraction failed for '{os.path.basename(source_path)}': {wf_err}")
        return {
            "peaks": [],
            "bins": 0,
            "duration": round(duration, 2),
            "has_audio": False,
            "cached": False,
        }
    finally:
        if proc.stdout:
            try:
                proc.stdout.close()
            except Exception:
                pass

    if total_samples_read == 0:
        return {
            "peaks": [],
            "bins": 0,
            "duration": round(duration, 2),
            "has_audio": False,
            "cached": False,
        }

    rms = np.zeros(target_bins, dtype=np.float64)
    valid_mask = counts > 0
    rms[valid_mask] = np.sqrt(sum_sq[valid_mask] / counts[valid_mask])
    max_val = float(np.max(rms)) if rms.size > 0 else 0.0
    if max_val > 1e-6:
        norm = rms / max_val
    else:
        norm = rms

    peaks = [round(float(v), 4) for v in norm]
    payload = {
        "peaks": peaks,
        "bins": len(peaks),
        "duration": round(duration, 2),
        "has_audio": True,
        "cached": False,
    }

    tmp_cache = f"{cache_file}.{uuid.uuid4().hex[:6]}.tmp"
    try:
        with open(tmp_cache, "w", encoding="utf-8") as cf:
            json.dump(payload, cf, separators=(",", ":"))
        os.replace(tmp_cache, cache_file)
    except Exception:
        if os.path.exists(tmp_cache):
            try:
                os.remove(tmp_cache)
            except Exception:
                pass

    return payload


@app.post("/api/media/check-status")
def check_media_status_endpoint(body: Any = Body(...)):
    """Premiere Pro-style offline media check: verifies if linked files still exist on disk."""
    raw_paths = []
    if isinstance(body, dict):
        raw_paths = body.get("paths", [])
    elif isinstance(body, list):
        raw_paths = body
    elif hasattr(body, "paths"):
        raw_paths = body.paths or []

    results = {}
    for p in raw_paths:
        if not p or not isinstance(p, str):
            continue
        norm = os.path.normpath(p)
        exists = bool(norm and os.path.isfile(norm))
        results[p] = exists
        results[norm] = exists
        results[norm.replace('\\', '/')] = exists
        results[norm.replace('/', '\\')] = exists

    return {
        "status": "ok",
        "results": results,
        **results
    }

@app.post("/api/transcribe-linked")
def transcribe_linked_endpoint(req: TranscribeLinkedRequest):
    """Transcribes linked media directly from local disk path using ephemeral audio extraction."""
    p = os.path.normpath(req.file_path)
    if not os.path.isfile(p):
        raise HTTPException(status_code=404, detail="Linked video file not found on disk")
    if not _is_valid_media_file(p):
        raise HTTPException(status_code=403, detail="Unsupported media file extension")

    try:
        log_msg("TRANSCRIBE", f"Direct linked transcription: '{os.path.basename(p)}' (Model: {req.model_name})")
        result = transcribe_media(
            file_path=p,
            model_name=req.model_name or "base",
            language=req.language,
            max_words_per_segment=max(1, int(req.max_words_per_segment or 3)),
            remove_punctuation=bool(req.remove_punctuation)
        )
        return {
            "file_path": p,
            "filename": os.path.basename(p),
            "language": result["language"],
            "language_probability": result["language_probability"],
            "duration": result["duration"],
            "total_words": result["total_words"],
            "segments": result["segments"],
            "elapsed_seconds": result["elapsed_seconds"]
        }
    except Exception as e:
        log_msg("ERROR", f"Linked transcription failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/media/prune-storage")
def prune_storage_endpoint():
    """Cleans up stale unreferenced uploads in backend/storage/uploads while preserving project media and .gitkeep."""
    protected_names = {".gitkeep"}
    if os.path.isdir(PROJECTS_DIR):
        for pf in os.listdir(PROJECTS_DIR):
            if pf.endswith(".json"):
                try:
                    with open(os.path.join(PROJECTS_DIR, pf), "r", encoding="utf-8") as f:
                        pdata = json.load(f)
                        vf = pdata.get("videoFilename")
                        if vf:
                            protected_names.add(os.path.basename(vf))
                except Exception:
                    pass

    cleaned_bytes = 0
    removed_files = 0
    if os.path.exists(UPLOADS_DIR):
        for fname in os.listdir(UPLOADS_DIR):
            if fname in protected_names or fname.startswith(".gitkeep"):
                continue
            fpath = os.path.join(UPLOADS_DIR, fname)
            try:
                if os.path.isfile(fpath):
                    cleaned_bytes += os.path.getsize(fpath)
                    os.remove(fpath)
                    removed_files += 1
            except Exception:
                pass
    mb = round(cleaned_bytes / (1024 * 1024), 2)
    log_msg("CLEANUP", f"Pruned {removed_files} files from uploads ({mb} MB reclaimed)")
    return {"freed_mb": mb, "files_removed": removed_files}

# ---------------------------------------------------------------------------
# Project Management Storage Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/projects")
def list_projects_endpoint(include_segments: bool = False):
    projects = []
    if os.path.exists(PROJECTS_DIR):
        for fname in os.listdir(PROJECTS_DIR):
            if fname.endswith(".json"):
                fpath = os.path.join(PROJECTS_DIR, fname)
                try:
                    with open(fpath, "r", encoding="utf-8") as f:
                        data = json.load(f)
                        if data.get("is_linked") and data.get("linked_path"):
                            data["media_online"] = os.path.isfile(data["linked_path"])
                        segs = data.get("segments")
                        if isinstance(segs, list):
                            if "linesCount" not in data or data.get("linesCount") is None:
                                data["linesCount"] = len(segs)
                            if "wordsCount" not in data or data.get("wordsCount") is None:
                                data["wordsCount"] = sum(len(s.get("words") or []) for s in segs if isinstance(s, dict))
                            if not data.get("captionSnippet") and segs and isinstance(segs[0], dict):
                                data["captionSnippet"] = segs[0].get("text") or ""
                        if not include_segments:
                            data.pop("segments", None)
                        projects.append(data)
                except Exception:
                    pass
    projects.sort(key=lambda p: p.get("updated_at") or p.get("updatedAt") or p.get("created_at") or p.get("createdAt") or "", reverse=True)
    return {"projects": projects}

@app.post("/api/projects")
def save_project_endpoint(project_data: Dict[str, Any]):
    pid = project_data.get("id")
    if not pid:
        pid = f"proj_{uuid.uuid4().hex[:10]}"
        project_data["id"] = pid
    if not project_data.get("created_at"):
        project_data["created_at"] = datetime.datetime.now().isoformat()
    project_data["updated_at"] = datetime.datetime.now().isoformat()

    clean_pid = re.sub(r'[^a-zA-Z0-9_-]', '', pid) or f"proj_{uuid.uuid4().hex[:10]}"
    project_data["id"] = clean_pid
    fpath = os.path.join(PROJECTS_DIR, f"{clean_pid}.json")
    tmp_path = f"{fpath}.{uuid.uuid4().hex[:6]}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(project_data, f, separators=(",", ":"))
        os.replace(tmp_path, fpath)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except Exception:
                pass
    log_msg("PROJECTS", f"Saved project '{project_data.get('title', clean_pid)}' -> {clean_pid}.json")
    return {"status": "saved", "project": project_data}

@app.get("/api/projects/{project_id}")
def get_project_endpoint(project_id: str):
    clean_pid = re.sub(r'[^a-zA-Z0-9_-]', '', project_id)
    if not clean_pid:
        raise HTTPException(status_code=400, detail="Invalid project ID")
    fpath = os.path.join(PROJECTS_DIR, f"{clean_pid}.json")
    if not os.path.exists(fpath):
        raise HTTPException(status_code=404, detail="Project not found")
    with open(fpath, "r", encoding="utf-8") as f:
        data = json.load(f)
    if data.get("is_linked") and data.get("linked_path"):
        data["media_online"] = os.path.isfile(data["linked_path"])
    return data

@app.delete("/api/projects/{project_id}")
def delete_project_endpoint(project_id: str):
    clean_pid = re.sub(r'[^a-zA-Z0-9_-]', '', project_id)
    if not clean_pid:
        raise HTTPException(status_code=400, detail="Invalid project ID")
    fpath = os.path.join(PROJECTS_DIR, f"{clean_pid}.json")
    if os.path.exists(fpath):
        os.remove(fpath)
        log_msg("PROJECTS", f"Deleted project {clean_pid}")
        return {"status": "deleted", "id": clean_pid}
    raise HTTPException(status_code=404, detail="Project not found")

@app.post("/api/transcribe-saved")
def transcribe_saved_endpoint(req: TranscribeSavedRequest):
    source_path = resolve_media_path(req.video_filename, req.linked_path)
    if not source_path:
        log_msg("TRANSCRIBE", f"File not found: video_filename='{req.video_filename}', linked_path='{req.linked_path}'")
        raise HTTPException(status_code=404, detail="Video file not found")
            
    try:
        log_msg("TRANSCRIBE", f"Transcribing '{os.path.basename(source_path)}' using model '{req.model_name}'")
        result = transcribe_media(
            file_path=source_path,
            model_name=req.model_name or "base",
            language=req.language,
            max_words_per_segment=max(1, int(req.max_words_per_segment or 3)),
            remove_punctuation=bool(req.remove_punctuation)
        )
        return {
            "video_filename": req.video_filename,
            "language": result["language"],
            "language_probability": result["language_probability"],
            "duration": result["duration"],
            "total_words": result["total_words"],
            "segments": result["segments"],
            "elapsed_seconds": result["elapsed_seconds"]
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


def _do_transcribe_task(
    job_id: str,
    source_path: str,
    video_filename: str,
    model_name: str,
    language: Optional[str],
    max_words_per_segment: int,
    remove_punctuation: bool,
    stop_event: threading.Event,
):
    def on_proc(proc: Optional[subprocess.Popen]):
        with _JOBS_LOCK:
            if proc is None:
                ACTIVE_TRANSCRIBE_PROCS.pop(job_id, None)
            else:
                ACTIVE_TRANSCRIBE_PROCS[job_id] = proc

    def on_progress(p_data: Dict[str, Any]):
        if stop_event.is_set():
            return
        with _JOBS_LOCK:
            job = TRANSCRIBE_JOBS.get(job_id)
            if not job or job.get("status") in ("cancelled", "cancelling"):
                return
            stage = p_data.get("stage", job.get("stage", "transcribing"))
            job["stage"] = stage
            job["status"] = "done" if stage == "done" else stage
            if "stage_label" in p_data:
                job["stage_label"] = p_data["stage_label"]
            if "model_name" in p_data and p_data["model_name"]:
                job["model_name"] = p_data["model_name"]
            if "device" in p_data and p_data["device"]:
                job["device"] = p_data["device"]
            if "compute_type" in p_data and p_data["compute_type"]:
                job["compute_type"] = p_data["compute_type"]
            if "percent" in p_data and p_data["percent"] is not None:
                job["percent"] = float(p_data["percent"])
            if "extract_percent" in p_data and p_data["extract_percent"] is not None:
                job["extract_percent"] = int(p_data["extract_percent"])
            if "processed_seconds" in p_data and p_data["processed_seconds"] is not None:
                job["processed_seconds"] = float(p_data["processed_seconds"])
            if "total_duration" in p_data and p_data["total_duration"] is not None:
                job["total_duration"] = float(p_data["total_duration"])
            if "elapsed_seconds" in p_data and p_data["elapsed_seconds"] is not None:
                job["elapsed_seconds"] = float(p_data["elapsed_seconds"])
            if "eta_seconds" in p_data:
                job["eta_seconds"] = p_data["eta_seconds"]
            if "realtime_speed" in p_data:
                job["realtime_speed"] = p_data["realtime_speed"]
            if "language" in p_data and p_data["language"]:
                job["language"] = p_data["language"]
            if "language_probability" in p_data and p_data["language_probability"] is not None:
                job["language_probability"] = float(p_data["language_probability"])
            if "segment_count" in p_data and p_data["segment_count"] is not None:
                job["segment_count"] = int(p_data["segment_count"])
            if "word_count" in p_data and p_data["word_count"] is not None:
                job["word_count"] = int(p_data["word_count"])

            if p_data.get("reset_lines"):
                job["_lines"] = []
                job["latest_seq"] = 0
                job["_reset_gen"] = job.get("_reset_gen", 0) + 1

            new_line = p_data.get("new_line")
            if isinstance(new_line, dict) and new_line.get("text"):
                lines = job["_lines"]
                lines.append(new_line)
                if len(lines) > 500:
                    del lines[:-500]
                job["latest_seq"] = int(new_line.get("seq", job["latest_seq"] + 1))

    try:
        result = transcribe_media(
            file_path=source_path,
            model_name=model_name,
            language=language,
            max_words_per_segment=max_words_per_segment,
            remove_punctuation=remove_punctuation,
            progress_callback=on_progress,
            stop_event=stop_event,
            on_proc_ready=on_proc,
        )
        with _JOBS_LOCK:
            job = TRANSCRIBE_JOBS.get(job_id)
            if job and not stop_event.is_set() and job.get("status") not in ("cancelled", "cancelling"):
                job["status"] = "done"
                job["stage"] = "done"
                job["stage_label"] = f"Complete ({len(result.get('segments') or [])} caption blocks)"
                job["percent"] = 100.0
                job["extract_percent"] = 100
                job["processed_seconds"] = result.get("duration", job.get("total_duration", 0.0))
                job["total_duration"] = result.get("duration", job.get("total_duration", 0.0))
                job["elapsed_seconds"] = result.get("elapsed_seconds", job.get("elapsed_seconds", 0.0))
                job["eta_seconds"] = 0.0
                job["language"] = result.get("language", job.get("language"))
                job["language_probability"] = result.get("language_probability", job.get("language_probability"))
                job["word_count"] = result.get("total_words", job.get("word_count", 0))
                job["result"] = {
                    "video_filename": video_filename,
                    "language": result["language"],
                    "language_probability": result["language_probability"],
                    "duration": result["duration"],
                    "total_words": result["total_words"],
                    "segments": result["segments"],
                    "elapsed_seconds": result["elapsed_seconds"],
                }
    except TranscriptionCancelledError:
        with _JOBS_LOCK:
            job = TRANSCRIBE_JOBS.get(job_id)
            if job:
                job["status"] = "cancelled"
                job["stage"] = "cancelled"
                job["stage_label"] = "Cancelled by user"
                job["error"] = "Cancelled by user"
    except Exception as e:
        with _JOBS_LOCK:
            job = TRANSCRIBE_JOBS.get(job_id)
            if job and not stop_event.is_set():
                job["status"] = "error"
                job["stage"] = "error"
                job["stage_label"] = f"Error: {str(e)}"
                job["error"] = str(e)
        log_msg("ERROR", f"Async transcription job {job_id} failed: {e}")
    finally:
        with _JOBS_LOCK:
            ACTIVE_TRANSCRIBE_EVENTS.pop(job_id, None)
            ACTIVE_TRANSCRIBE_PROCS.pop(job_id, None)


@app.post("/api/transcribe-start")
def transcribe_start_endpoint(req: TranscribeSavedRequest):
    source_path = resolve_media_path(req.video_filename, req.linked_path)
    if not source_path:
        log_msg("TRANSCRIBE", f"File not found: video_filename='{req.video_filename}', linked_path='{req.linked_path}'")
        raise HTTPException(status_code=404, detail="Video file not found")

    _prune_old_jobs()
    job_id = f"tr_{uuid.uuid4().hex[:10]}"
    model_name = req.model_name or "base"
    probed_dur, _ = probe_media_info(source_path)
    stop_event = threading.Event()
    now_mono = time.monotonic()

    with _JOBS_LOCK:
        ACTIVE_TRANSCRIBE_EVENTS[job_id] = stop_event
        TRANSCRIBE_JOBS[job_id] = {
            "job_id": job_id,
            "status": "queued",
            "stage": "queued",
            "stage_label": "Initializing transcription pipeline...",
            "model_name": model_name,
            "device": None,
            "compute_type": None,
            "percent": 0.0,
            "extract_percent": 0,
            "processed_seconds": 0.0,
            "total_duration": round(probed_dur, 2),
            "elapsed_seconds": 0.0,
            "eta_seconds": None,
            "realtime_speed": None,
            "language": req.language if (req.language and req.language != "auto") else None,
            "language_probability": None,
            "segment_count": 0,
            "word_count": 0,
            "latest_seq": 0,
            "_lines": [],
            "_reset_gen": 0,
            "_started_mono": now_mono,
            "error": None,
            "result": None,
        }

    worker = threading.Thread(
        target=_do_transcribe_task,
        args=(
            job_id,
            source_path,
            req.video_filename or os.path.basename(source_path),
            model_name,
            req.language if (req.language and req.language != "auto") else None,
            max(1, int(req.max_words_per_segment or 3)),
            bool(req.remove_punctuation),
            stop_event,
        ),
        daemon=True,
    )
    worker.start()

    return {
        "status": "queued",
        "job_id": job_id,
        "model_name": model_name,
        "duration": round(probed_dur, 2),
    }


@app.get("/api/transcribe-progress/{job_id}")
def get_transcribe_progress_endpoint(job_id: str, since_seq: int = 0):
    with _JOBS_LOCK:
        job = TRANSCRIBE_JOBS.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Transcription job not found")

        lines = job.get("_lines") or []
        new_lines = [ln for ln in lines if int(ln.get("seq", 0)) > since_seq]
        status = job.get("status", "queued")
        elapsed = job.get("elapsed_seconds", 0.0)
        if status in _ACTIVE_JOB_STATES and job.get("_started_mono"):
            elapsed = round(max(elapsed, time.monotonic() - job["_started_mono"]), 1)

        return {
            "job_id": job["job_id"],
            "status": status,
            "stage": job.get("stage", status),
            "stage_label": job.get("stage_label", ""),
            "model_name": job.get("model_name", "base"),
            "device": job.get("device"),
            "compute_type": job.get("compute_type"),
            "percent": job.get("percent", 0.0),
            "extract_percent": job.get("extract_percent", 0),
            "processed_seconds": job.get("processed_seconds", 0.0),
            "total_duration": job.get("total_duration", 0.0),
            "elapsed_seconds": elapsed,
            "eta_seconds": job.get("eta_seconds"),
            "realtime_speed": job.get("realtime_speed"),
            "language": job.get("language"),
            "language_probability": job.get("language_probability"),
            "segment_count": job.get("segment_count", 0),
            "word_count": job.get("word_count", 0),
            "latest_seq": job.get("latest_seq", 0),
            "reset_gen": job.get("_reset_gen", 0),
            "new_lines": new_lines,
            "error": job.get("error"),
        }


@app.get("/api/transcribe-result/{job_id}")
def get_transcribe_result_endpoint(job_id: str):
    with _JOBS_LOCK:
        job = TRANSCRIBE_JOBS.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Transcription job not found")
        status = job.get("status")
        if status == "cancelled" or status == "cancelling":
            raise HTTPException(status_code=410, detail="Transcription job was cancelled")
        if status == "error":
            raise HTTPException(status_code=500, detail=job.get("error") or "Transcription failed")
        if status != "done" or job.get("result") is None:
            raise HTTPException(status_code=409, detail=f"Transcription job is not complete yet (status: {status})")
        return job["result"]


@app.post("/api/transcribe-cancel/{job_id}")
def cancel_transcribe_endpoint(job_id: str):
    proc_to_kill = None
    with _JOBS_LOCK:
        job = TRANSCRIBE_JOBS.get(job_id)
        if not job:
            return {"status": "cancelled", "job_id": job_id}

        stop_event = ACTIVE_TRANSCRIBE_EVENTS.get(job_id)
        if stop_event:
            stop_event.set()

        prev_status = job.get("status")
        if prev_status in _ACTIVE_JOB_STATES:
            job["status"] = "cancelling"
            job["stage"] = "cancelling"
            job["stage_label"] = "Cancelling transcription..."
        elif prev_status not in ("done", "error"):
            job["status"] = "cancelled"
            job["stage"] = "cancelled"
            job["stage_label"] = "Cancelled by user"
            job["error"] = "Cancelled by user"

        proc_to_kill = ACTIVE_TRANSCRIBE_PROCS.pop(job_id, None)

    if proc_to_kill:
        _kill_proc_tree(proc_to_kill)

    log_msg("TRANSCRIBE", f"Transcription job {job_id} cancel requested by user")
    return {"status": "cancelling", "job_id": job_id}

@app.post("/api/transcribe")
def transcribe_endpoint(
    file: UploadFile = File(...),
    model_name: str = Form("base"),
    language: Optional[str] = Form(None),
    max_words_per_segment: int = Form(3),
    remove_punctuation: bool = Form(False)
):
    file_id = uuid.uuid4().hex[:12]
    ext = os.path.splitext(file.filename)[1] or ".mp4"
    saved_filename = f"{file_id}{ext}"
    saved_path = os.path.join(UPLOADS_DIR, saved_filename)
    
    log_msg("UPLOAD", f"Received file upload '{file.filename}'")
    with open(saved_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)
        
    try:
        result = transcribe_media(
            file_path=saved_path,
            model_name=model_name,
            language=language,
            max_words_per_segment=max(1, int(max_words_per_segment or 3)),
            remove_punctuation=bool(remove_punctuation)
        )
        
        return {
            "video_filename": saved_filename,
            "video_url": f"/static/uploads/{saved_filename}",
            "language": result["language"],
            "language_probability": result["language_probability"],
            "duration": result["duration"],
            "total_words": result["total_words"],
            "segments": result["segments"],
            "elapsed_seconds": result["elapsed_seconds"]
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/upload-video")
def upload_video_endpoint(file: UploadFile = File(...)):
    file_id = uuid.uuid4().hex[:12]
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in VALID_MEDIA_EXTS:
        ext = ".mp4"
    saved_filename = f"{file_id}{ext}"
    saved_path = os.path.join(UPLOADS_DIR, saved_filename)
    
    with open(saved_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)
        
    probe = get_upscaler_video_info(saved_path)
    log_msg("UPLOAD", f"Uploaded video file '{file.filename}' -> {saved_filename} ({probe.get('width')}x{probe.get('height')})")
    
    return {
        "video_filename": saved_filename,
        "video_url": f"/static/uploads/{saved_filename}",
        "width": probe.get("width", 1080),
        "height": probe.get("height", 1920),
        "fps": probe.get("fps", 30),
        "duration": probe.get("duration", 0)
    }

def _do_render_task(job_id: str, req: RenderRequest, source_path: str, output_path: str, export_filename: str):
    engine_name = "Ultra-Fidelity Chrome DOM" if req.engine_type == "dom" else "Fast ASS Subtitles"
    mode_label = "CPU Ultra-Fast" if req.encoder_mode == "cpu" else "NVIDIA GPU NVENC"
    has_upscaled = False
    clean_filename = None
    
    def on_proc(proc):
        ACTIVE_RENDER_PROCESSES[job_id] = proc

    def is_cancelled():
        return RENDER_JOBS.get(job_id, {}).get("status") == "cancelled"

    def on_progress(pct_val):
        try:
            if isinstance(pct_val, dict):
                val = int(pct_val.get("percent", 0))
                cur_f = int(pct_val.get("current_frame", 0))
                tot_f = int(pct_val.get("total_frames", 0))
                fps_v = float(pct_val.get("fps", 0))
                spd_v = str(pct_val.get("speed", "1x"))
                msg_v = str(pct_val.get("message", ""))
                
                RENDER_JOBS[job_id]["current_frame"] = cur_f
                RENDER_JOBS[job_id]["total_frames"] = tot_f
                RENDER_JOBS[job_id]["fps"] = fps_v
                RENDER_JOBS[job_id]["render_details"] = {
                    "current_frame": cur_f,
                    "total_frames": tot_f,
                    "fps": fps_v,
                    "speed": spd_v
                }
            else:
                val = int(pct_val)
                msg_v = f"{val}%"

            if has_upscaled:
                overall = 70 + int(val * 0.29)
                RENDER_JOBS[job_id]["message"] = f"Phase 2/2 (Burning Captions): {msg_v or f'{val}%'}"
            else:
                overall = val
                RENDER_JOBS[job_id]["message"] = msg_v or f"Rendering Captions: {val}%"
                
            if overall >= 100:
                RENDER_JOBS[job_id]["percent"] = 100
            else:
                RENDER_JOBS[job_id]["percent"] = max(RENDER_JOBS[job_id]["percent"], min(99, overall))
        except Exception:
            pass
            
    actual_source_path = source_path
    temp_upscale_trim_path = None
    try:
        RENDER_JOBS[job_id]["percent"] = 5
        RENDER_JOBS[job_id]["status"] = "rendering"
        RENDER_JOBS[job_id]["stage"] = "starting"
        RENDER_JOBS[job_id]["message"] = "Initializing render pipeline..."
        log_msg("RENDER", f"[{engine_name} | {mode_label}] Starting video export for '{req.video_filename}' ({req.width}x{req.height})")

        # Optional AI Super-Resolution Pre-pass (Real-ESRGAN Vulkan)
        if getattr(req, "ai_upscale", False) and is_upscaler_installed():
            src_info = get_upscaler_video_info(source_path)
            target_w = req.width or 1080
            target_h = req.height or 1920
            model_to_use = getattr(req, "ai_model", "realesr-animevideov3") or "realesr-animevideov3"
            log_msg("RENDER", f"AI Super-Resolution requested: upscaling source {src_info['width']}x{src_info['height']} -> {target_w}x{target_h} via Real-ESRGAN Vulkan ({model_to_use})...")
            RENDER_JOBS[job_id]["stage"] = "upscaling"
            RENDER_JOBS[job_id]["percent"] = 6
            RENDER_JOBS[job_id]["message"] = "Phase 1/2: Initializing Real-ESRGAN Vulkan super-resolution..."
            clean_filename = f"clean_upscaled_{job_id}.mp4"
            clean_path = os.path.join(EXPORTS_DIR, clean_filename)
            
            def on_up_prog(p_data: dict):
                pct = 6 + int(p_data.get("percent", 0) * 0.62)
                RENDER_JOBS[job_id]["percent"] = min(68, pct)
                RENDER_JOBS[job_id]["stage"] = "upscaling"
                RENDER_JOBS[job_id]["message"] = f"Phase 1/2 [AI Super-Resolution]: {p_data.get('message', '')}"
                RENDER_JOBS[job_id]["upscale_details"] = p_data
            
            try:
                upscale_input_path = source_path
                active_clips = normalize_export_clips(req.video_clips, src_info["duration"])
                if active_clips:
                    RENDER_JOBS[job_id]["message"] = "Phase 1/2: Pre-trimming kept clips before AI super-resolution..."
                    temp_upscale_trim_path = os.path.join(tempfile.gettempdir(), f"autocaption_pretrim_{job_id}.mp4")
                    render_trimmed_clean_video(
                        source_video_path=source_path,
                        output_video_path=temp_upscale_trim_path,
                        video_clips=req.video_clips,
                        encoder_mode=req.encoder_mode or "gpu_nvenc",
                        on_proc_ready=on_proc,
                        is_cancelled=is_cancelled
                    )
                    if is_cancelled():
                        return
                    upscale_input_path = temp_upscale_trim_path
                    src_info = get_upscaler_video_info(upscale_input_path)

                upscale_scale = 2 if target_w <= src_info["width"] * 2.2 else 4
                upscale_video(
                    source_video_path=upscale_input_path,
                    output_video_path=clean_path,
                    scale=upscale_scale,
                    model_name=model_to_use,
                    target_width=target_w,
                    target_height=target_h,
                    encoder_mode=req.encoder_mode or "gpu_nvenc",
                    progress_callback=on_up_prog,
                    on_proc_ready=on_proc,
                    is_cancelled=is_cancelled
                )
                if os.path.isfile(clean_path) and os.path.getsize(clean_path) > 1000:
                    actual_source_path = clean_path
                    has_upscaled = True
                    RENDER_JOBS[job_id]["clean_download_url"] = f"/static/exports/{clean_filename}"
                    RENDER_JOBS[job_id]["percent"] = 70
                    RENDER_JOBS[job_id]["stage"] = "rendering"
                    RENDER_JOBS[job_id]["message"] = "Phase 2/2: Burning in styled captions onto upscaled master..."
                    log_msg("RENDER", f"AI Super-Resolution pre-pass complete! Now rendering captions onto {clean_filename}.")
            except Exception as up_err:
                if is_cancelled():
                    log_msg("RENDER", f"Job {job_id} cancelled during upscaling, stopping pipeline.")
                    return
                log_msg("WARN", f"AI Super-Resolution pre-pass encountered issue ({up_err}), falling back to native source scaling.")
            finally:
                if temp_upscale_trim_path and os.path.exists(temp_upscale_trim_path):
                    try:
                        os.remove(temp_upscale_trim_path)
                    except Exception:
                        pass

        if is_cancelled():
            return

        effective_brightness = req.brightness if req.brightness is not None else 1.0
        effective_contrast = req.contrast if req.contrast is not None else 1.0
        phase2_clips = None if has_upscaled else req.video_clips

        if req.engine_type == "dom":
            render_captioned_video_dom(
                source_video_path=actual_source_path,
                output_video_path=output_path,
                segments=req.segments or [],
                style=req.style,
                video_width=req.width or 1080,
                video_height=req.height or 1920,
                video_duration=req.video_duration,
                encoder_mode=req.encoder_mode or "gpu_nvenc",
                brightness=effective_brightness,
                contrast=effective_contrast,
                target_fps=req.fps,
                video_quality=req.video_quality or "crf18",
                video_clips=phase2_clips,
                on_proc_ready=on_proc,
                progress_callback=on_progress,
                is_cancelled=is_cancelled
            )
        else:
            render_captioned_video(
                source_video_path=actual_source_path,
                output_video_path=output_path,
                segments=req.segments or [],
                style=req.style,
                video_width=req.width or 1080,
                video_height=req.height or 1920,
                video_duration=req.video_duration,
                encoder_mode=req.encoder_mode or "gpu_nvenc",
                preview_metrics=req.preview_metrics,
                brightness=effective_brightness,
                contrast=effective_contrast,
                target_fps=req.fps,
                video_quality=req.video_quality or "crf18",
                video_clips=phase2_clips,
                on_proc_ready=on_proc,
                progress_callback=on_progress,
                is_cancelled=is_cancelled
            )
        
        if RENDER_JOBS[job_id].get("status") != "cancelled":
            saved_to_custom = bool(RENDER_JOBS[job_id].get("saved_to_custom_dir"))
            final_download_url = (
                f"/api/media/stream?path={urllib.parse.quote(output_path)}"
                if saved_to_custom
                else f"/static/exports/{export_filename}"
            )
            RENDER_JOBS[job_id]["percent"] = 100
            RENDER_JOBS[job_id]["status"] = "done"
            RENDER_JOBS[job_id]["stage"] = "completed"
            RENDER_JOBS[job_id]["message"] = "Export successfully completed!"
            RENDER_JOBS[job_id]["export_filename"] = export_filename
            RENDER_JOBS[job_id]["saved_path"] = output_path
            RENDER_JOBS[job_id]["download_url"] = final_download_url
            if clean_filename and os.path.isfile(os.path.join(EXPORTS_DIR, clean_filename)):
                RENDER_JOBS[job_id]["clean_download_url"] = f"/static/exports/{clean_filename}"
            log_msg("SUCCESS", f"[{engine_name} | {mode_label}] Export complete: {output_path}")
    except Exception as e:
        if RENDER_JOBS[job_id].get("status") != "cancelled":
            RENDER_JOBS[job_id]["status"] = "error"
            RENDER_JOBS[job_id]["stage"] = "error"
            RENDER_JOBS[job_id]["error"] = str(e)
            log_msg("ERROR", f"Render job {job_id} failed: {e}")
    finally:
        if job_id in ACTIVE_RENDER_PROCESSES:
            del ACTIVE_RENDER_PROCESSES[job_id]

@app.post("/api/render")
def render_endpoint(req: RenderRequest, background_tasks: BackgroundTasks):
    if req.segments is None:
        req.segments = []
    layout_mode = str((req.style or {}).get("layoutMode") or "standard").strip().lower()
    has_grid_seg = any(
        isinstance(s, dict) and str(s.get("gridMode") or "").strip().lower() in ("grid", "custom")
        for s in req.segments
    )
    if layout_mode in ("dynamic_grid", "ai_director") or has_grid_seg:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Layout mode '{layout_mode}' (and per-segment Dynamic Grid overrides) cannot be rendered "
                "with legacy 'ass' or 'dom' engines. Use '/api/render-hybrid' ('hybrid') or 'client_canvas'."
            ),
        )
    if (req.width or 0) <= 0 or (req.height or 0) <= 0:
        raise HTTPException(status_code=400, detail="Invalid export dimensions")

    source_path = resolve_media_path(req.video_filename, req.linked_path)
    if not source_path:
        log_msg("RENDER", f"Source file not found: video_filename='{req.video_filename}', linked_path='{req.linked_path}'")
        raise HTTPException(status_code=404, detail="Source video file not found")

    _prune_old_jobs()
    job_id = uuid.uuid4().hex[:12]
    target_dir, is_custom_dir = _resolve_export_output_dir(req.output_dir)
    export_filename = sanitize_filename(req.output_filename, f"export_{job_id}", ".mp4")
    output_path = os.path.join(target_dir, export_filename)
    if os.path.abspath(output_path) == os.path.abspath(source_path):
        export_filename = f"{os.path.splitext(export_filename)[0]}_{job_id[:6]}.mp4"
        output_path = os.path.join(target_dir, export_filename)

    debug_dir = os.path.join(BASE_DIR, "storage", "debug")
    os.makedirs(debug_dir, exist_ok=True)
    _prune_debug_dir(debug_dir, max_files=20)
    try:
        with open(os.path.join(debug_dir, f"render_{job_id}_payload.json"), "w", encoding="utf-8") as f:
            f.write(req.model_dump_json(indent=2))
    except Exception:
        pass

    download_url = (
        f"/api/media/stream?path={urllib.parse.quote(output_path)}"
        if is_custom_dir
        else f"/static/exports/{export_filename}"
    )

    RENDER_JOBS[job_id] = {
        "job_id": job_id,
        "percent": 0,
        "status": "queued",
        "export_filename": export_filename,
        "saved_path": output_path,
        "saved_to_custom_dir": is_custom_dir,
        "download_url": download_url,
        "error": None
    }
    
    background_tasks.add_task(_do_render_task, job_id, req, source_path, output_path, export_filename)
    
    return {
        "status": "queued",
        "job_id": job_id,
        "export_filename": export_filename,
        "saved_path": output_path,
        "saved_to_custom_dir": is_custom_dir,
        "download_url": download_url
    }

def _do_hybrid_render_task(
    job_id: str,
    overlay_webm_path: str,
    source_path: str,
    output_path: str,
    export_filename: str,
    width: int,
    height: int,
    fps: float,
    encoder_mode: str,
    video_quality: str,
    brightness: float,
    contrast: float,
    video_duration: Optional[float] = None,
    video_clips: Optional[List[Dict[str, Any]]] = None,
    sfx_wav_path: Optional[str] = None,
):
    def is_cancelled():
        return RENDER_JOBS.get(job_id, {}).get("status") == "cancelled"

    def on_proc(proc):
        ACTIVE_RENDER_PROCESSES[job_id] = proc

    def on_progress(p_data: dict):
        if is_cancelled():
            return
        pct = p_data.get("percent", 0)
        RENDER_JOBS[job_id]["percent"] = min(99, pct)
        RENDER_JOBS[job_id]["current_frame"] = p_data.get("current_frame", 0)
        RENDER_JOBS[job_id]["total_frames"] = p_data.get("total_frames", 0)
        RENDER_JOBS[job_id]["fps"] = p_data.get("fps", 0)
        RENDER_JOBS[job_id]["message"] = p_data.get("message", "Overlaying previewer captions...")

    try:
        RENDER_JOBS[job_id]["percent"] = 5
        RENDER_JOBS[job_id]["status"] = "rendering"
        RENDER_JOBS[job_id]["stage"] = "rendering"
        RENDER_JOBS[job_id]["message"] = "Phase 2/2: Compositing previewer captions with native video..."
        log_msg("RENDER", f"[Hybrid Studio Overlay] Starting hardware composite for '{export_filename}' ({width}x{height} @ {fps}fps)")

        render_hybrid_overlay_video(
            source_video_path=source_path,
            overlay_webm_path=overlay_webm_path,
            output_video_path=output_path,
            video_width=width,
            video_height=height,
            video_duration=video_duration,
            encoder_mode=encoder_mode,
            video_quality=video_quality,
            brightness=brightness,
            contrast=contrast,
            target_fps=fps,
            video_clips=video_clips,
            sfx_wav_path=sfx_wav_path,
            on_proc_ready=on_proc,
            progress_callback=on_progress,
            is_cancelled=is_cancelled
        )

        if RENDER_JOBS[job_id].get("status") != "cancelled":
            saved_to_custom = bool(RENDER_JOBS[job_id].get("saved_to_custom_dir"))
            final_download_url = (
                f"/api/media/stream?path={urllib.parse.quote(output_path)}"
                if saved_to_custom
                else f"/static/exports/{export_filename}"
            )
            RENDER_JOBS[job_id]["percent"] = 100
            RENDER_JOBS[job_id]["status"] = "done"
            RENDER_JOBS[job_id]["stage"] = "completed"
            RENDER_JOBS[job_id]["message"] = "Hybrid Studio export successfully completed!"
            RENDER_JOBS[job_id]["export_filename"] = export_filename
            RENDER_JOBS[job_id]["saved_path"] = output_path
            RENDER_JOBS[job_id]["download_url"] = final_download_url
            log_msg("SUCCESS", f"[Hybrid Studio Overlay] Export complete: {output_path}")
    except Exception as e:
        if RENDER_JOBS[job_id].get("status") != "cancelled":
            RENDER_JOBS[job_id]["status"] = "error"
            RENDER_JOBS[job_id]["stage"] = "error"
            RENDER_JOBS[job_id]["error"] = str(e)
            log_msg("ERROR", f"Hybrid render job {job_id} failed: {e}")
    finally:
        if job_id in ACTIVE_RENDER_PROCESSES:
            del ACTIVE_RENDER_PROCESSES[job_id]
        for tmp_file in (overlay_webm_path, sfx_wav_path):
            if tmp_file and os.path.exists(tmp_file):
                try:
                    os.remove(tmp_file)
                except Exception:
                    pass

@app.post("/api/render-hybrid")
def render_hybrid_endpoint(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    video_filename: str = Form(""),
    linked_path: Optional[str] = Form(None),
    output_filename: Optional[str] = Form(None),
    output_dir: Optional[str] = Form(None),
    width: int = Form(1080),
    height: int = Form(1920),
    fps: float = Form(30.0),
    encoder_mode: str = Form("gpu_nvenc"),
    video_quality: str = Form("crf18"),
    brightness: float = Form(1.0),
    contrast: float = Form(1.0),
    video_duration: Optional[float] = Form(None),
    video_clips: Optional[str] = Form(None),
    motion_direction: Optional[str] = Form(None),
):
    parsed_clips = None
    if video_clips and isinstance(video_clips, str) and video_clips.strip():
        try:
            loaded = json.loads(video_clips)
            if isinstance(loaded, list):
                parsed_clips = loaded
        except Exception:
            parsed_clips = None

    parsed_motion = None
    if motion_direction and isinstance(motion_direction, str) and motion_direction.strip():
        try:
            loaded_md = json.loads(motion_direction)
            if isinstance(loaded_md, dict):
                parsed_motion = sanitize_motion_direction(
                    loaded_md,
                    {"duration": video_duration} if (video_duration and video_duration > 0) else None,
                )
        except Exception:
            parsed_motion = None

    source_path = resolve_media_path(video_filename, linked_path)
    if not source_path:
        log_msg("RENDER", f"Source file not found: video_filename='{video_filename}', linked_path='{linked_path}'")
        raise HTTPException(status_code=404, detail="Source video file not found")

    _prune_old_jobs()
    job_id = uuid.uuid4().hex[:12]
    target_dir, is_custom_dir = _resolve_export_output_dir(output_dir)

    overlay_path = os.path.join(tempfile.gettempdir(), f"autocaption_overlay_{job_id}.webm")
    try:
        with open(overlay_path, "wb") as f_out:
            shutil.copyfileobj(file.file, f_out)
    except Exception as save_err:
        raise HTTPException(status_code=500, detail=f"Failed to save overlay track: {save_err}")

    sfx_wav_path = None
    if parsed_motion and (parsed_motion.get("audio") or {}).get("cutSfxEnabled"):
        try:
            eff_dur = float(video_duration or 0.0)
            if eff_dur <= 0.1:
                probed_dur, _, _ = get_video_stream_info(source_path)
                norm_clips = normalize_export_clips(parsed_clips, probed_dur)
                eff_dur = sum(e - s for s, e in norm_clips) if norm_clips else probed_dur
            if eff_dur > 0.1:
                sfx_cand = os.path.join(tempfile.gettempdir(), f"autocaption_sfx_{job_id}.wav")
                sfx_wav_path = generate_sfx_wav(parsed_motion, eff_dur, sfx_cand)
        except Exception as sfx_err:
            log_msg("WARN", f"Cut SFX synthesis skipped for job {job_id}: {sfx_err}")
            sfx_wav_path = None

    export_filename = sanitize_filename(output_filename, f"export_{job_id}", ".mp4")
    output_path = os.path.join(target_dir, export_filename)
    if os.path.abspath(output_path) == os.path.abspath(source_path):
        export_filename = f"{os.path.splitext(export_filename)[0]}_{job_id[:6]}.mp4"
        output_path = os.path.join(target_dir, export_filename)

    download_url = (
        f"/api/media/stream?path={urllib.parse.quote(output_path)}"
        if is_custom_dir
        else f"/static/exports/{export_filename}"
    )

    RENDER_JOBS[job_id] = {
        "job_id": job_id,
        "percent": 0,
        "status": "queued",
        "stage": "starting",
        "message": "Initializing Hybrid Studio pipeline...",
        "export_filename": export_filename,
        "saved_path": output_path,
        "saved_to_custom_dir": is_custom_dir,
        "download_url": download_url,
        "sfx_applied": bool(sfx_wav_path),
        "error": None
    }
    
    background_tasks.add_task(
        _do_hybrid_render_task,
        job_id,
        overlay_path,
        source_path,
        output_path,
        export_filename,
        width,
        height,
        fps,
        encoder_mode,
        video_quality,
        brightness,
        contrast,
        video_duration,
        parsed_clips,
        sfx_wav_path,
    )

    return {
        "status": "queued",
        "job_id": job_id,
        "export_filename": export_filename,
        "saved_path": output_path,
        "saved_to_custom_dir": is_custom_dir,
        "download_url": download_url,
        "sfx_applied": bool(sfx_wav_path),
    }

@app.post("/api/render-cancel/{job_id}")
def cancel_render_endpoint(job_id: str):
    if job_id in RENDER_JOBS:
        RENDER_JOBS[job_id]["status"] = "cancelled"
        RENDER_JOBS[job_id]["error"] = "Cancelled by user"
        log_msg("RENDER", f"Job {job_id} cancelled by user")

    proc = ACTIVE_RENDER_PROCESSES.pop(job_id, None)
    _kill_proc_tree(proc)

    return {"status": "cancelled", "job_id": job_id}

@app.get("/api/render-progress/{job_id}")
def get_render_progress(job_id: str):
    if job_id not in RENDER_JOBS:
        raise HTTPException(status_code=404, detail="Job not found")
    return RENDER_JOBS[job_id]

@app.get("/api/download/{filename}")
def download_file_endpoint(filename: str, delete_after: bool = False):
    """
    Forces browser to download the file directly as an attachment without navigating or streaming in the active tab.
    When delete_after=True and the file resides in EXPORTS_DIR, deletes the temporary export file once sent.
    """
    clean_name = os.path.basename(urllib.parse.unquote(filename))
    fpath = os.path.join(EXPORTS_DIR, clean_name)
    is_in_exports = False
    if os.path.isfile(fpath):
        is_in_exports = True
    else:
        up_path = os.path.join(UPLOADS_DIR, clean_name)
        if os.path.isfile(up_path):
            fpath = up_path
        else:
            raise HTTPException(status_code=404, detail="File not found on disk")

    bg_task = BackgroundTask(_safe_remove_file, fpath) if (delete_after and is_in_exports) else None
    return FileResponse(
        fpath,
        media_type="application/octet-stream",
        filename=clean_name,
        headers={
            "Content-Disposition": f'attachment; filename="{clean_name}"'
        },
        background=bg_task,
    )

@app.post("/api/batch/save-export")
def save_batch_export_endpoint(
    file: UploadFile = File(...),
    filename: Optional[str] = Form(None),
    output_dir: Optional[str] = Form(None),
):
    """
    Saves a finished client-rendered video export directly into EXPORTS_DIR (or custom output_dir)
    with its real target filename.
    """
    target_dir, is_custom_dir = _resolve_export_output_dir(output_dir)
    os.makedirs(target_dir, exist_ok=True)
    clean_name = sanitize_filename(filename or file.filename, f"export_{uuid.uuid4().hex[:8]}", ".mp4")
    out_path = os.path.join(target_dir, clean_name)
    with open(out_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    file_size = os.path.getsize(out_path)
    download_url = (
        f"/api/media/stream?path={urllib.parse.quote(out_path)}"
        if is_custom_dir
        else f"/static/exports/{clean_name}"
    )
    log_msg("EXPORT", f"Saved client export to {'custom folder' if is_custom_dir else 'backend storage'}: '{out_path}' ({file_size} bytes)")
    return {
        "status": "saved",
        "filename": clean_name,
        "saved_path": out_path,
        "saved_to_custom_dir": is_custom_dir,
        "download_url": download_url,
    }

@app.post("/api/batch/zip-exports")
def create_batch_zip_endpoint(req: BatchZipRequest):
    """
    Creates a single ZIP archive containing all specified exported video filenames or file_paths
    and returns direct download metadata.
    """
    has_filenames = bool(req.filenames)
    has_paths = bool(req.file_paths)
    if not has_filenames and not has_paths:
        raise HTTPException(status_code=400, detail="No filenames provided for batch ZIP archive")

    os.makedirs(EXPORTS_DIR, exist_ok=True)
    clean_zip_name = sanitize_filename(req.zip_name, "AutoCaption_Batch_Export", ".zip")
    zip_id = uuid.uuid4().hex[:8]
    zip_output_filename = f"batch_{zip_id}_{clean_zip_name}"
    zip_path = os.path.join(EXPORTS_DIR, zip_output_filename)

    added_count = 0
    seen_arcnames = set()
    added_realpaths = set()
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_STORED) as zf:
        def _add_file_to_zip(fpath: str, preferred_name: Optional[str] = None):
            nonlocal added_count
            if not _is_valid_media_file(fpath):
                return
            rpath = os.path.abspath(fpath).lower() if sys.platform == "win32" else os.path.abspath(fpath)
            if rpath in added_realpaths:
                return
            base = preferred_name or os.path.basename(fpath)
            arcname = base if base.lower().endswith(".mp4") else f"{base}.mp4"
            if arcname in seen_arcnames:
                stem, ext = os.path.splitext(arcname)
                idx = 2
                while f"{stem}_{idx}{ext}" in seen_arcnames:
                    idx += 1
                arcname = f"{stem}_{idx}{ext}"
            seen_arcnames.add(arcname)
            added_realpaths.add(rpath)
            zf.write(fpath, arcname=arcname)
            added_count += 1

        if req.file_paths:
            for raw_path in req.file_paths:
                if not raw_path or not isinstance(raw_path, str):
                    continue
                norm_p = os.path.normpath(raw_path.strip())
                if os.path.isabs(norm_p) and _is_valid_media_file(norm_p):
                    _add_file_to_zip(norm_p)

        for fname in (req.filenames or []):
            clean_fname = os.path.basename(urllib.parse.unquote(str(fname)))
            if not clean_fname:
                continue
            fpath = os.path.join(EXPORTS_DIR, clean_fname)
            if not _is_valid_media_file(fpath):
                if not clean_fname.lower().endswith(".mp4"):
                    alt_path = os.path.join(EXPORTS_DIR, f"{clean_fname}.mp4")
                    if _is_valid_media_file(alt_path):
                        fpath = alt_path
            if not _is_valid_media_file(fpath):
                up_path = os.path.join(UPLOADS_DIR, clean_fname)
                if _is_valid_media_file(up_path):
                    fpath = up_path
            if not _is_valid_media_file(fpath):
                resolved = resolve_media_path(clean_fname)
                if resolved and _is_valid_media_file(resolved):
                    fpath = resolved
            if _is_valid_media_file(fpath):
                # Allow duplicate filenames from req.filenames (e.g., identical export names) if distinct request item
                base_arc = clean_fname if clean_fname.lower().endswith(".mp4") else f"{clean_fname}.mp4"
                arcname = base_arc
                if arcname in seen_arcnames:
                    stem, ext = os.path.splitext(arcname)
                    idx = 2
                    while f"{stem}_{idx}{ext}" in seen_arcnames:
                        idx += 1
                    arcname = f"{stem}_{idx}{ext}"
                seen_arcnames.add(arcname)
                zf.write(fpath, arcname=arcname)
                added_count += 1

    if added_count == 0:
        if os.path.exists(zip_path):
            try:
                os.remove(zip_path)
            except Exception:
                pass
        raise HTTPException(status_code=404, detail="None of the specified export files were found on disk")

    log_msg("EXPORT", f"Created batch ZIP archive '{zip_output_filename}' containing {added_count} files")
    return {
        "status": "ready",
        "zip_filename": zip_output_filename,
        "download_url": f"/static/exports/{zip_output_filename}",
        "file_count": added_count
    }


@app.post("/api/batch/cleanup-exports")
def cleanup_batch_exports_endpoint(req: BatchCleanupRequest):
    """Deletes specified temporary export files from EXPORTS_DIR safely."""
    deleted_count = 0
    freed_bytes = 0
    exports_root = os.path.abspath(EXPORTS_DIR)
    for raw_name in (req.filenames or []):
        clean_name = os.path.basename(urllib.parse.unquote(str(raw_name or "")).strip())
        if not clean_name or clean_name in (".", "..", ".gitkeep"):
            continue
        fpath = os.path.abspath(os.path.join(exports_root, clean_name))
        try:
            if os.path.commonpath([exports_root, fpath]) != exports_root:
                continue
        except ValueError:
            continue
        if os.path.isfile(fpath):
            try:
                fsize = os.path.getsize(fpath)
                os.remove(fpath)
                deleted_count += 1
                freed_bytes += fsize
            except Exception:
                pass
    if deleted_count > 0:
        log_msg("EXPORT", f"Freed {round(freed_bytes / (1024 * 1024), 2)} MB ({deleted_count} export file(s)) from backend storage")
    return {
        "deleted_count": deleted_count,
        "freed_bytes": freed_bytes,
        "freed_mb": round(freed_bytes / (1024 * 1024), 2),
    }


@app.get("/api/storage/stats")
def get_storage_stats_endpoint():
    """Returns disk usage stats for backend/storage subdirectories."""
    return _get_storage_stats()


@app.post("/api/storage/cleanup")
def cleanup_storage_endpoint(req: StorageCleanupRequest):
    """Cleans temporary backend storage targets while preserving active renders and project-referenced uploads."""
    targets = {str(t).strip().lower() for t in (req.targets or []) if t}
    deleted_files = 0
    freed_bytes = 0

    active_export_names = set()
    with _JOBS_LOCK:
        for job in RENDER_JOBS.values():
            if job.get("status") in _ACTIVE_JOB_STATES and job.get("export_filename"):
                ef = str(job["export_filename"])
                active_export_names.add(ef.lower() if sys.platform == "win32" else ef)

    if "exports" in targets and os.path.isdir(EXPORTS_DIR):
        for fname in os.listdir(EXPORTS_DIR):
            if fname == ".gitkeep":
                continue
            key = fname.lower() if sys.platform == "win32" else fname
            if key in active_export_names:
                continue
            fpath = os.path.join(EXPORTS_DIR, fname)
            if os.path.isfile(fpath):
                try:
                    fsize = os.path.getsize(fpath)
                    os.remove(fpath)
                    deleted_files += 1
                    freed_bytes += fsize
                except Exception:
                    pass

    if "unused_uploads" in targets and os.path.isdir(UPLOADS_DIR):
        refs = _collect_referenced_upload_filenames()
        for fname in os.listdir(UPLOADS_DIR):
            if fname == ".gitkeep":
                continue
            key = fname.lower() if sys.platform == "win32" else fname
            if key in refs:
                continue
            fpath = os.path.join(UPLOADS_DIR, fname)
            if os.path.isfile(fpath):
                try:
                    fsize = os.path.getsize(fpath)
                    os.remove(fpath)
                    deleted_files += 1
                    freed_bytes += fsize
                except Exception:
                    pass

    if "debug" in targets:
        debug_dir = os.path.join(STORAGE_DIR, "debug")
        if os.path.isdir(debug_dir):
            for fname in os.listdir(debug_dir):
                if fname == ".gitkeep":
                    continue
                fpath = os.path.join(debug_dir, fname)
                if os.path.isfile(fpath):
                    try:
                        fsize = os.path.getsize(fpath)
                        os.remove(fpath)
                        deleted_files += 1
                        freed_bytes += fsize
                    except Exception:
                        pass

    if "vocals" in targets and os.path.isdir(VOCALS_DIR):
        for entry in os.listdir(VOCALS_DIR):
            if entry == ".gitkeep":
                continue
            vpath = os.path.join(VOCALS_DIR, entry)
            try:
                if os.path.isfile(vpath):
                    fsize = os.path.getsize(vpath)
                    os.remove(vpath)
                    deleted_files += 1
                    freed_bytes += fsize
                elif os.path.isdir(vpath):
                    dir_stats = _dir_size_and_count(vpath)
                    shutil.rmtree(vpath, ignore_errors=True)
                    deleted_files += dir_stats["files"]
                    freed_bytes += dir_stats["bytes"]
            except Exception:
                pass

    freed_mb = round(freed_bytes / (1024 * 1024), 2)
    log_msg("STORAGE", f"Cleaned targets {sorted(targets)}: {deleted_files} file(s), freed {freed_mb} MB")
    return {
        "deleted_files": deleted_files,
        "freed_bytes": freed_bytes,
        "freed_mb": freed_mb,
        "stats": _get_storage_stats(),
    }

# ---------------------------------------------------------------------------
# AI Super-Resolution Video Upscaler Endpoints (Real-ESRGAN Vulkan)
# ---------------------------------------------------------------------------

def _do_upscale_task(job_id: str, req: UpscaleRequest, source_path: str, output_path: str, output_filename: str):
    def on_proc(proc):
        ACTIVE_UPSCALE_PROCESSES[job_id] = proc

    def is_cancelled():
        return UPSCALE_JOBS.get(job_id, {}).get("status") == "cancelled"

    def on_progress(p_data: dict):
        if job_id in UPSCALE_JOBS and not is_cancelled():
            UPSCALE_JOBS[job_id].update(p_data)

    temp_trim_path = None
    try:
        UPSCALE_JOBS[job_id]["status"] = "processing"
        UPSCALE_JOBS[job_id]["stage"] = "preparing"
        UPSCALE_JOBS[job_id]["percent"] = 5
        UPSCALE_JOBS[job_id]["message"] = "Initializing Real-ESRGAN Vulkan engine..."

        actual_source = source_path
        probed_dur, _, _ = get_video_stream_info(source_path)
        if normalize_export_clips(req.video_clips, probed_dur):
            UPSCALE_JOBS[job_id]["message"] = "Pre-trimming kept video clips before AI super-resolution..."
            temp_trim_path = os.path.join(tempfile.gettempdir(), f"autocaption_upscale_trim_{job_id}.mp4")
            render_trimmed_clean_video(
                source_video_path=source_path,
                output_video_path=temp_trim_path,
                video_clips=req.video_clips,
                encoder_mode=req.encoder_mode or "gpu_nvenc",
                on_proc_ready=on_proc,
                is_cancelled=is_cancelled
            )
            if is_cancelled():
                return
            actual_source = temp_trim_path

        res = upscale_video(
            source_video_path=actual_source,
            output_video_path=output_path,
            scale=req.scale or 2,
            model_name=req.model_name or "realesr-animevideov3",
            target_width=req.target_width,
            target_height=req.target_height,
            encoder_mode=req.encoder_mode or "gpu_nvenc",
            progress_callback=on_progress,
            on_proc_ready=on_proc,
            is_cancelled=is_cancelled
        )

        if UPSCALE_JOBS[job_id].get("status") != "cancelled":
            UPSCALE_JOBS[job_id]["status"] = "done"
            UPSCALE_JOBS[job_id]["percent"] = 100
            UPSCALE_JOBS[job_id]["stage"] = "completed"
            UPSCALE_JOBS[job_id]["message"] = f"Super-resolution complete ({res['width']}x{res['height']})"
            UPSCALE_JOBS[job_id]["download_url"] = f"/static/exports/{urllib.parse.quote(output_filename)}"
            UPSCALE_JOBS[job_id]["output_path"] = output_path
            UPSCALE_JOBS[job_id]["output_filename"] = output_filename
            UPSCALE_JOBS[job_id]["width"] = res["width"]
            UPSCALE_JOBS[job_id]["height"] = res["height"]
            UPSCALE_JOBS[job_id]["fps"] = res["fps"]
            UPSCALE_JOBS[job_id]["duration"] = res["duration"]
            log_msg("SUCCESS", f"AI Video Upscale {job_id} complete: {output_filename}")
    except Exception as e:
        if UPSCALE_JOBS[job_id].get("status") != "cancelled":
            UPSCALE_JOBS[job_id]["status"] = "error"
            UPSCALE_JOBS[job_id]["error"] = str(e)
            UPSCALE_JOBS[job_id]["stage"] = "failed"
            UPSCALE_JOBS[job_id]["message"] = f"Upscale error: {str(e)}"
            log_msg("ERROR", f"AI Video Upscale {job_id} failed: {e}")
    finally:
        if job_id in ACTIVE_UPSCALE_PROCESSES:
            del ACTIVE_UPSCALE_PROCESSES[job_id]
        if temp_trim_path and os.path.exists(temp_trim_path):
            try:
                os.remove(temp_trim_path)
            except Exception:
                pass

@app.post("/api/upscale")
def upscale_endpoint(req: UpscaleRequest, background_tasks: BackgroundTasks):
    source_path = resolve_media_path(req.video_filename, req.linked_path)
    if not source_path:
        log_msg("UPSCALER", f"Source file not found: video_filename='{req.video_filename}', linked_path='{req.linked_path}'")
        raise HTTPException(status_code=404, detail="Source video file not found")

    _prune_old_jobs()
    job_id = f"up_{uuid.uuid4().hex[:10]}"

    src_stem = os.path.splitext(os.path.basename(source_path))[0]
    fallback_stem = f"{src_stem}_upscaled_{req.scale}x_{job_id[:4]}"
    output_filename = sanitize_filename(req.output_filename, fallback_stem, ".mp4")
    output_path = os.path.join(EXPORTS_DIR, output_filename)
    if os.path.abspath(output_path) == os.path.abspath(source_path):
        output_filename = f"{os.path.splitext(output_filename)[0]}_{job_id[:6]}.mp4"
        output_path = os.path.join(EXPORTS_DIR, output_filename)
    src_info = get_upscaler_video_info(source_path)
    active_clips = normalize_export_clips(req.video_clips, src_info["duration"])
    est_dur = sum(e - s for s, e in active_clips) if active_clips else src_info["duration"]

    UPSCALE_JOBS[job_id] = {
        "job_id": job_id,
        "status": "queued",
        "stage": "queued",
        "percent": 0,
        "current_frame": 0,
        "total_frames": max(1, int(round(est_dur * src_info["fps"]))),
        "fps": 0,
        "eta_seconds": 0,
        "message": "Queued in AI upscaling pipeline...",
        "model_name": req.model_name or "realesr-animevideov3",
        "scale": req.scale or 2,
        "source_width": src_info["width"],
        "source_height": src_info["height"],
        "download_url": f"/static/exports/{urllib.parse.quote(output_filename)}",
        "error": None
    }

    background_tasks.add_task(_do_upscale_task, job_id, req, source_path, output_path, output_filename)

    return {
        "status": "queued",
        "job_id": job_id,
        "download_url": f"/static/exports/{urllib.parse.quote(output_filename)}",
        "source_info": src_info
    }

@app.get("/api/upscale-progress/{job_id}")
def get_upscale_progress_endpoint(job_id: str):
    if job_id not in UPSCALE_JOBS:
        raise HTTPException(status_code=404, detail="Upscale job not found")
    return UPSCALE_JOBS[job_id]

@app.post("/api/upscale-cancel/{job_id}")
def cancel_upscale_endpoint(job_id: str):
    if job_id in UPSCALE_JOBS:
        UPSCALE_JOBS[job_id]["status"] = "cancelled"
        UPSCALE_JOBS[job_id]["stage"] = "cancelled"
        UPSCALE_JOBS[job_id]["error"] = "Cancelled by user"
        log_msg("UPSCALER", f"Upscale job {job_id} cancelled by user")

    proc = ACTIVE_UPSCALE_PROCESSES.pop(job_id, None)
    _kill_proc_tree(proc)

    return {"status": "cancelled", "job_id": job_id}

@app.get("/api/upscale-models")
def get_upscale_models_endpoint():
    return {
        "installed": is_upscaler_installed(),
        "models": AVAILABLE_MODELS
    }

@app.post("/api/upscale-install")
def install_upscaler_endpoint():
    success = ensure_upscaler_ready()
    return {
        "installed": success,
        "status": "ready" if success else "failed"
    }

def _do_separation_task(job_id: str, input_file_path: str, engine: str):
    def on_proc(proc):
        ACTIVE_SEPARATION_PROCESSES[job_id] = proc

    def is_cancelled():
        return SEPARATION_JOBS.get(job_id, {}).get("status") == "cancelled"

    def on_progress(pct, msg=""):
        if job_id in SEPARATION_JOBS and not is_cancelled():
            SEPARATION_JOBS[job_id]["percent"] = pct
            SEPARATION_JOBS[job_id]["message"] = msg

    try:
        SEPARATION_JOBS[job_id]["status"] = "processing"
        SEPARATION_JOBS[job_id]["percent"] = 5
        SEPARATION_JOBS[job_id]["message"] = "Initializing separation model..."

        result = process_audio_separation(
            input_file_path=input_file_path,
            engine=engine,
            job_id=job_id,
            progress_callback=on_progress,
            is_cancelled=is_cancelled,
            on_proc_ready=on_proc
        )

        if not is_cancelled():
            SEPARATION_JOBS[job_id]["status"] = "done"
            SEPARATION_JOBS[job_id]["percent"] = 100
            SEPARATION_JOBS[job_id]["message"] = "Separation complete"
            SEPARATION_JOBS[job_id]["result"] = result
    except Exception as e:
        if not is_cancelled():
            SEPARATION_JOBS[job_id]["status"] = "error"
            SEPARATION_JOBS[job_id]["error"] = str(e)
            SEPARATION_JOBS[job_id]["message"] = f"Separation error: {str(e)}"
    finally:
        ACTIVE_SEPARATION_PROCESSES.pop(job_id, None)

@app.post("/api/separate-audio")
def separate_audio_endpoint(
    background_tasks: BackgroundTasks,
    file: Optional[UploadFile] = File(None),
    filename: Optional[str] = Form(None),
    linked_path: Optional[str] = Form(None),
    engine: Optional[str] = Form("demucs")
):
    if not file and not filename and not linked_path:
        raise HTTPException(status_code=400, detail="Must provide either an uploaded file, an existing filename, or a linked file path.")

    _prune_old_jobs()
    job_id = f"sep_{uuid.uuid4().hex[:10]}"

    if file:
        orig_name = file.filename or "audio_input.mp3"
        safe_ext = os.path.splitext(orig_name)[1].lower()
        if safe_ext not in VALID_MEDIA_EXTS:
            safe_ext = ".mp3"
        saved_filename = f"{job_id}_input{safe_ext}"
        saved_path = os.path.join(UPLOADS_DIR, saved_filename)
        with open(saved_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        input_file_path = saved_path
    else:
        source_path = resolve_media_path(filename, linked_path)
        if not source_path:
            raise HTTPException(status_code=404, detail="Audio/video file not found on disk or storage.")
        input_file_path = source_path

    SEPARATION_JOBS[job_id] = {
        "job_id": job_id,
        "status": "queued",
        "percent": 0,
        "message": "Queued in separation pipeline...",
        "engine": engine or "demucs",
        "error": None,
        "result": None
    }

    background_tasks.add_task(_do_separation_task, job_id, input_file_path, engine or "demucs")

    return {
        "status": "queued",
        "job_id": job_id,
        "engine": engine or "demucs"
    }

@app.get("/api/separate-progress/{job_id}")
def get_separation_progress(job_id: str):
    if job_id not in SEPARATION_JOBS:
        raise HTTPException(status_code=404, detail="Separation job not found")
    return SEPARATION_JOBS[job_id]

@app.post("/api/separate-cancel/{job_id}")
def cancel_separation_endpoint(job_id: str):
    if job_id in SEPARATION_JOBS:
        SEPARATION_JOBS[job_id]["status"] = "cancelled"
        SEPARATION_JOBS[job_id]["error"] = "Cancelled by user"
        log_msg("SEPARATOR", f"Separation job {job_id} cancelled by user")

    proc = ACTIVE_SEPARATION_PROCESSES.pop(job_id, None)
    _kill_proc_tree(proc)

    return {"status": "cancelled", "job_id": job_id}


class FontStageRequest(BaseModel):
    font_family: str
    font_weight: Optional[str] = "900"
    font_style: Optional[str] = "normal"


@app.get("/api/fonts/library")
def get_fonts_library_endpoint(refresh: bool = False):
    catalog = get_font_catalog(refresh=refresh)
    return {
        "status": "success",
        "counts": catalog["counts"],
        "families": catalog["families"],
    }


@app.get("/api/fonts/file/{face_id}")
def get_font_file_endpoint(face_id: str):
    res = get_font_face_file(face_id)
    if not res:
        raise HTTPException(status_code=404, detail="Font face not found")
    file_path, media_type, download_name = res
    return FileResponse(
        file_path,
        media_type=media_type,
        filename=download_name,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.post("/api/fonts/stage")
def stage_font_endpoint(req: FontStageRequest):
    result = resolve_and_stage_font_for_render(
        font_family=req.font_family,
        font_weight=req.font_weight,
        font_style=req.font_style,
    )
    return {"status": "success", **result}


# ---------------------------------------------------------------------------
# Unified Built-in & Custom Style Presets Endpoints
# ---------------------------------------------------------------------------

class CustomPresetCreateRequest(BaseModel):
    name: str
    style: Dict[str, Any]
    description: Optional[str] = ""
    badge: Optional[str] = "CUSTOM"
    id: Optional[str] = None


class CustomPresetUpdateRequest(BaseModel):
    name: Optional[str] = None
    style: Optional[Dict[str, Any]] = None
    description: Optional[str] = None
    badge: Optional[str] = None


class PresetDuplicateRequest(BaseModel):
    name: Optional[str] = None


class CustomPresetsImportRequest(BaseModel):
    presets: Optional[List[Dict[str, Any]]] = None
    preset: Optional[Dict[str, Any]] = None
    overwrite_existing: Optional[bool] = False


@app.get("/api/presets")
def list_presets_endpoint():
    data = get_all_presets()
    return {
        "status": "success",
        "builtin": data["builtin"],
        "custom": data["custom"],
        "presets": data["all"],
    }


@app.get("/api/presets/{preset_id}")
def get_preset_endpoint(preset_id: str):
    preset = get_preset_by_id(preset_id)
    if not preset:
        raise HTTPException(status_code=404, detail=f"Preset '{preset_id}' not found")
    return {"status": "success", "preset": preset}


@app.post("/api/presets/custom")
def create_custom_preset_endpoint(req: CustomPresetCreateRequest):
    try:
        created = create_custom_preset(
            name=req.name,
            style=req.style,
            description=req.description or "",
            badge=req.badge or "CUSTOM",
            preset_id=req.id,
        )
        all_data = get_all_presets()
        log_msg("PRESETS", f"Saved custom preset '{created['name']}' ({created['id']})")
        return {"status": "saved", "preset": created, "custom": all_data["custom"]}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.put("/api/presets/custom/{preset_id}")
def update_custom_preset_endpoint(preset_id: str, req: CustomPresetUpdateRequest):
    try:
        updated = update_custom_preset(
            preset_id=preset_id,
            name=req.name,
            style=req.style,
            description=req.description,
            badge=req.badge,
        )
        all_data = get_all_presets()
        log_msg("PRESETS", f"Updated custom preset '{updated['name']}' ({updated['id']})")
        return {"status": "updated", "preset": updated, "custom": all_data["custom"]}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/presets/{preset_id}/duplicate")
def duplicate_preset_endpoint(preset_id: str, req: Optional[PresetDuplicateRequest] = None):
    try:
        copied = duplicate_preset(preset_id, new_name=req.name if req else None)
        all_data = get_all_presets()
        log_msg("PRESETS", f"Duplicated preset '{preset_id}' -> '{copied['name']}' ({copied['id']})")
        return {"status": "duplicated", "preset": copied, "custom": all_data["custom"]}
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.delete("/api/presets/custom/{preset_id}")
def delete_custom_preset_endpoint(preset_id: str):
    deleted = delete_custom_preset(preset_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Custom preset '{preset_id}' not found")
    all_data = get_all_presets()
    log_msg("PRESETS", f"Deleted custom preset '{preset_id}'")
    return {"status": "deleted", "id": preset_id, "custom": all_data["custom"]}


@app.post("/api/presets/custom/import")
def import_custom_presets_endpoint(payload: Any = Body(...)):
    try:
        overwrite = False
        import_body = payload
        if isinstance(payload, dict):
            overwrite = bool(payload.get("overwrite_existing", False))
            if "preset" in payload and isinstance(payload["preset"], dict):
                import_body = payload["preset"]
        result = import_custom_presets(import_body, overwrite_existing=overwrite)
        log_msg("PRESETS", f"Imported {result['imported_count']} custom preset(s)")
        return {"status": "imported", **result}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/presets/custom/export")
def export_custom_presets_endpoint(ids: Optional[str] = None):
    id_list = [i.strip() for i in ids.split(",") if i.strip()] if ids else None
    bundle = export_custom_presets(preset_ids=id_list)
    return bundle


# ---------------------------------------------------------------------------
# Saved Transcript Cleanup Rules Endpoints
# ---------------------------------------------------------------------------

class CleanupRuleCreateRequest(BaseModel):
    type: str = "remove"  # "remove" | "replace"
    pattern: str
    replacement: Optional[str] = ""
    matchMode: Optional[str] = "word"  # "word" | "exact" | "contains" | "regex"
    position: Optional[str] = "any"    # "any" | "start" | "end"
    caseSensitive: Optional[bool] = False
    enabled: Optional[bool] = True


class CleanupRuleUpdateRequest(BaseModel):
    type: Optional[str] = None
    pattern: Optional[str] = None
    replacement: Optional[str] = None
    matchMode: Optional[str] = None
    position: Optional[str] = None
    caseSensitive: Optional[bool] = None
    enabled: Optional[bool] = None


class CleanupRulesBulkRequest(BaseModel):
    rules: List[Dict[str, Any]]


class CleanupApplyRequest(BaseModel):
    segments: List[Dict[str, Any]]
    rules: Optional[List[Dict[str, Any]]] = None


@app.get("/api/cleanup-rules")
def list_cleanup_rules_endpoint():
    return {"status": "success", "rules": load_cleanup_rules()}


@app.post("/api/cleanup-rules")
def add_cleanup_rule_endpoint(req: CleanupRuleCreateRequest):
    try:
        created = add_cleanup_rule(
            rule_type=req.type,
            pattern=req.pattern,
            replacement=req.replacement or "",
            match_mode=req.matchMode or "word",
            position=req.position or "any",
            case_sensitive=bool(req.caseSensitive),
            enabled=True if req.enabled is None else bool(req.enabled),
        )
        return {"status": "saved", "rule": created, "rules": load_cleanup_rules()}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.put("/api/cleanup-rules")
def replace_cleanup_rules_endpoint(req: CleanupRulesBulkRequest):
    saved = save_cleanup_rules(req.rules)
    return {"status": "saved", "rules": saved}


@app.put("/api/cleanup-rules/{rule_id}")
def update_cleanup_rule_endpoint(rule_id: str, req: CleanupRuleUpdateRequest):
    try:
        patch = {k: v for k, v in req.model_dump().items() if v is not None}
        updated = update_cleanup_rule(rule_id, patch)
        return {"status": "updated", "rule": updated, "rules": load_cleanup_rules()}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.delete("/api/cleanup-rules/{rule_id}")
def delete_cleanup_rule_endpoint(rule_id: str):
    deleted = delete_cleanup_rule(rule_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Cleanup rule '{rule_id}' not found")
    return {"status": "deleted", "id": rule_id, "rules": load_cleanup_rules()}


@app.post("/api/cleanup-rules/apply")
def apply_cleanup_rules_endpoint(req: CleanupApplyRequest):
    rules_to_use = req.rules if req.rules is not None else load_cleanup_rules()
    cleaned, stats = apply_cleanup_rules(req.segments, rules_to_use)
    return {"status": "success", "segments": cleaned, "stats": stats}


# ---------------------------------------------------------------------------
# Subtitle (.srt / .vtt) Export Endpoint
# ---------------------------------------------------------------------------

class SubtitleExportRequest(BaseModel):
    segments: List[Dict[str, Any]]
    format: str = "srt"  # "srt" | "vtt"
    filename: Optional[str] = None
    text_transform: Optional[str] = "none"
    max_duration: Optional[float] = None


@app.post("/api/subtitles/export")
def export_subtitles_endpoint(req: SubtitleExportRequest):
    fmt = str(req.format or "srt").strip().lower().lstrip(".")
    if fmt not in ("srt", "vtt"):
        raise HTTPException(status_code=400, detail="Unsupported subtitle format. Use 'srt' or 'vtt'.")
    if fmt == "vtt":
        content, count = generate_vtt(
            req.segments,
            text_transform=req.text_transform or "none",
            max_duration=req.max_duration,
        )
        media_type = "text/vtt; charset=utf-8"
        ext = ".vtt"
    else:
        content, count = generate_srt(
            req.segments,
            text_transform=req.text_transform or "none",
            max_duration=req.max_duration,
        )
        media_type = "application/x-subrip; charset=utf-8"
        ext = ".srt"

    out_name = sanitize_filename(req.filename, "subtitles", ext)
    return Response(
        content=content.encode("utf-8"),
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{out_name}"',
            "X-Cue-Count": str(count),
        },
    )


# ---------------------------------------------------------------------------
# AI Motion Director Settings & Generation Endpoints
# ---------------------------------------------------------------------------

class AiSettingsUpdateRequest(BaseModel):
    provider: Optional[str] = None
    model: Optional[str] = None
    baseUrl: Optional[str] = None
    apiKey: Optional[str] = None
    clearApiKey: Optional[bool] = False
    temperature: Optional[float] = None


class AiDirectRequest(BaseModel):
    project_id: Optional[str] = None
    prompt: str = ""
    segments: Optional[List[Dict[str, Any]]] = None
    style: Optional[Dict[str, Any]] = None
    video_info: Optional[Dict[str, Any]] = None
    provider: Optional[str] = None
    model: Optional[str] = None
    baseUrl: Optional[str] = None
    apiKey: Optional[str] = None
    temperature: Optional[float] = None
    save_to_project: Optional[bool] = False


@app.get("/api/ai/settings")
def get_ai_settings_endpoint():
    return get_ai_settings(mask=True)


@app.put("/api/ai/settings")
def update_ai_settings_endpoint(req: AiSettingsUpdateRequest):
    try:
        payload = {k: v for k, v in req.model_dump().items() if v is not None}
        return save_ai_settings(payload)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/ai/test")
def test_ai_connection_endpoint(req: Optional[AiSettingsUpdateRequest] = Body(default=None)):
    try:
        override = {k: v for k, v in req.model_dump().items() if v is not None} if req else None
        return test_ai_connection(override_settings=override)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/ai/direct")
def direct_motion_endpoint(req: AiDirectRequest):
    from project_store import get_project as _get_proj, save_project as _save_proj

    segments = req.segments
    style = req.style
    video_info = dict(req.video_info or {})
    proj = None

    if req.project_id:
        proj = _get_proj(req.project_id)
        if proj is None:
            raise HTTPException(status_code=404, detail=f"Project '{req.project_id}' not found")
        if segments is None:
            segments = proj.get("segments") or []
        if style is None:
            style = proj.get("style") or {}
        if not video_info:
            video_info = {
                "width": proj.get("videoWidth") or proj.get("width") or 1080,
                "height": proj.get("videoHeight") or proj.get("height") or 1920,
                "aspectRatio": proj.get("aspectRatio") or "9:16",
                "duration": proj.get("duration") or proj.get("sourceDuration") or 0,
            }

    override: Dict[str, Any] = {}
    for key in ("provider", "model", "baseUrl", "apiKey", "temperature"):
        val = getattr(req, key, None)
        if val is not None:
            override[key] = val

    try:
        motion_direction = direct_motion_with_llm(
            segments=segments or [],
            prompt=req.prompt,
            style=style,
            video_info=video_info,
            settings_override=override or None,
        )
        if proj is not None and req.save_to_project:
            proj["motionDirection"] = motion_direction
            if isinstance(proj.get("style"), dict):
                proj["style"]["layoutMode"] = "ai_director"
            _save_proj(proj)

        return {
            "status": "directed",
            "motionDirection": motion_direction,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI Motion Director failed: {e}")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app:app",
        host="127.0.0.1",
        port=8000,
        reload=True,
        reload_excludes=["storage/*", "tools/*", "venv/*", "*.ass", "*.mp4", "*.webm", "*.wav", "*.mp3", "*.jpg", "*.json"],
    )
