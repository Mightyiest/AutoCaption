import os
import sys
import re
import gc
import time
import tempfile
import uuid
import subprocess
import datetime
import threading
import shutil
from typing import Any, Callable, Dict, Optional, Tuple
import imageio_ffmpeg
from faster_whisper import WhisperModel


class TranscriptionCancelledError(Exception):
    """Raised when an active transcription job is cancelled by the user."""
    pass

try:
    from huggingface_hub.constants import HUGGINGFACE_HUB_CACHE
    DEFAULT_CACHE_DIR = os.path.abspath(HUGGINGFACE_HUB_CACHE)
except Exception:
    DEFAULT_CACHE_DIR = os.path.abspath(os.path.expanduser(os.path.join("~", ".cache", "huggingface", "hub")))

SUPPORTED_MODELS = [
    {
        "id": "tiny",
        "name": "Tiny",
        "size_label": "~75 MB",
        "approx_size_bytes": 75 * 1024 * 1024,
        "speed": "32x Realtime",
        "vram": "~1 GB VRAM / CPU",
        "description": "Ultra-fast speech recognition with minimal memory footprint.",
        "recommended": False
    },
    {
        "id": "base",
        "name": "Base",
        "size_label": "~145 MB",
        "approx_size_bytes": 145 * 1024 * 1024,
        "speed": "16x Realtime",
        "vram": "~1 GB VRAM / CPU",
        "description": "Recommended default. Fast processing with great accuracy for social clips.",
        "recommended": True
    },
    {
        "id": "small",
        "name": "Small",
        "size_label": "~480 MB",
        "approx_size_bytes": 480 * 1024 * 1024,
        "speed": "6x Realtime",
        "vram": "~2 GB VRAM / CPU",
        "description": "Enhanced accuracy on accents and technical terminology.",
        "recommended": False
    },
    {
        "id": "medium",
        "name": "Medium",
        "size_label": "~1.5 GB",
        "approx_size_bytes": 1500 * 1024 * 1024,
        "speed": "2x Realtime",
        "vram": "~5 GB VRAM / Multi-core CPU",
        "description": "Studio-grade precision. Ideal for noisy audio and complex speech.",
        "recommended": False
    },
    {
        "id": "large-v3-turbo",
        "name": "Large v3 Turbo",
        "size_label": "~1.6 GB",
        "approx_size_bytes": 1600 * 1024 * 1024,
        "speed": "8x Realtime",
        "vram": "~6 GB VRAM",
        "description": "High accuracy optimized for speed, near Large-v3 quality at 4x speed.",
        "recommended": False
    },
    {
        "id": "large-v3",
        "name": "Large v3",
        "size_label": "~3.1 GB",
        "approx_size_bytes": 3100 * 1024 * 1024,
        "speed": "1x Realtime",
        "vram": "~10 GB VRAM",
        "description": "State-of-the-art maximum precision across multilingual audio.",
        "recommended": False
    }
]

_MODEL_CACHE = {}
_MODEL_META_CACHE: Dict[int, Tuple[str, str]] = {}
MODEL_DOWNLOAD_STATUS = {}
LOG_HISTORY = []
_LOG_LOCK = threading.Lock()
_DOWNLOAD_LOCK = threading.Lock()
_DLL_HANDLES = []
_CUDA_SETUP_DONE = False

def get_models_cache_dir() -> str:
    return DEFAULT_CACHE_DIR

def get_model_repo_id(model_name: str) -> str:
    try:
        from faster_whisper.utils import _MODELS
        if model_name in _MODELS:
            return _MODELS[model_name]
    except Exception:
        pass
    if model_name in ("large-v3-turbo", "turbo"):
        return "mobiuslabsgmbh/faster-whisper-large-v3-turbo"
    return f"Systran/faster-whisper-{model_name}"

def get_model_cache_folder(model_name: str) -> str:
    return "models--" + get_model_repo_id(model_name).replace("/", "--")

def get_directory_size(path: str) -> int:
    total = 0
    if not os.path.exists(path):
        return 0
    try:
        for entry in os.scandir(path):
            if entry.is_file():
                total += entry.stat().st_size
            elif entry.is_dir():
                total += get_directory_size(entry.path)
    except Exception:
        pass
    return total

def scan_model_cache() -> dict:
    cache_dir = get_models_cache_dir()
    os.makedirs(cache_dir, exist_ok=True)
    models_info = []

    for m in SUPPORTED_MODELS:
        mid = m["id"]
        folder_name = get_model_cache_folder(mid)
        target_path = os.path.join(cache_dir, folder_name)

        is_downloaded = False
        disk_size_bytes = 0

        if os.path.exists(target_path):
            disk_size_bytes = get_directory_size(target_path)
            snapshots_dir = os.path.join(target_path, "snapshots")
            if os.path.isdir(snapshots_dir):
                for entry in os.scandir(snapshots_dir):
                    if entry.is_dir():
                        model_bin = os.path.join(entry.path, "model.bin")
                        if os.path.isfile(model_bin) and os.path.getsize(model_bin) > 10 * 1024 * 1024:
                            is_downloaded = True
                            break

        with _DOWNLOAD_LOCK:
            dl_info = dict(MODEL_DOWNLOAD_STATUS.get(mid, {}))
        dl_status = dl_info.get("status", "completed" if is_downloaded else "idle")
        dl_percent = dl_info.get("percent", 100 if is_downloaded else 0)
        dl_error = dl_info.get("error", None)
        dl_mb = dl_info.get("downloaded_mb", f"{round(disk_size_bytes / (1024 * 1024), 1)} MB" if disk_size_bytes > 0 else "0 MB")
        total_mb = dl_info.get("total_mb", m["size_label"])

        models_info.append({
            **m,
            "is_downloaded": is_downloaded,
            "disk_size_bytes": disk_size_bytes,
            "disk_size_label": f"{round(disk_size_bytes / (1024 * 1024), 1)} MB" if disk_size_bytes > 0 else m["size_label"],
            "download_status": dl_status,
            "download_percent": dl_percent,
            "downloaded_mb": dl_mb,
            "total_mb": total_mb,
            "download_error": dl_error,
            "folder_path": target_path
        })

    return {
        "cache_dir": cache_dir,
        "models": models_info
    }


def _download_worker(model_name: str):
    import requests
    from huggingface_hub import HfApi

    target_model = next((m for m in SUPPORTED_MODELS if m["id"] == model_name), None)
    approx_bytes = target_model["approx_size_bytes"] if target_model else 500 * 1024 * 1024
    cache_dir = get_models_cache_dir()
    repo_id = get_model_repo_id(model_name)

    try:
        log_msg("AI", f"Connecting to Hugging Face Hub for '{repo_id}'...")
        api = HfApi()
        info = api.repo_info(repo_id, files_metadata=True)
        commit_hash = info.sha

        folder_name = get_model_cache_folder(model_name)
        target_dir = os.path.join(cache_dir, folder_name)
        snapshot_dir = os.path.join(target_dir, "snapshots", commit_hash)
        os.makedirs(snapshot_dir, exist_ok=True)
        refs_dir = os.path.join(target_dir, "refs")
        os.makedirs(refs_dir, exist_ok=True)

        files_to_download = []
        total_repo_bytes = 0

        for sibling in info.siblings:
            rfilename = sibling.rfilename
            if rfilename.startswith("."):
                continue
            files_to_download.append(rfilename)
            if hasattr(sibling, "size") and sibling.size:
                total_repo_bytes += sibling.size

        if total_repo_bytes <= 0:
            total_repo_bytes = approx_bytes

        total_mb_str = f"{round(total_repo_bytes / (1024 * 1024), 1)} MB"

        with _DOWNLOAD_LOCK:
            MODEL_DOWNLOAD_STATUS[model_name] = {
                "status": "downloading",
                "percent": 1,
                "downloaded_bytes": 0,
                "total_bytes": total_repo_bytes,
                "downloaded_mb": "0.0 MB",
                "total_mb": total_mb_str,
                "error": None
            }

        cumulative_bytes = 0
        log_msg("AI", f"Streaming download for '{model_name}' ({total_mb_str})...")

        for filename in files_to_download:
            url = f"https://huggingface.co/{repo_id}/resolve/{commit_hash}/{filename}"
            out_file = os.path.join(snapshot_dir, filename)
            part_file = out_file + ".part"
            os.makedirs(os.path.dirname(out_file), exist_ok=True)

            try:
                with requests.get(url, stream=True, timeout=60) as r:
                    r.raise_for_status()
                    with open(part_file, "wb") as f:
                        for chunk in r.iter_content(chunk_size=128 * 1024):
                            if chunk:
                                f.write(chunk)
                                cumulative_bytes += len(chunk)
                                pct = min(99, max(1, int((cumulative_bytes / total_repo_bytes) * 100)))
                                cur_mb_str = f"{round(cumulative_bytes / (1024 * 1024), 1)} MB"

                                with _DOWNLOAD_LOCK:
                                    MODEL_DOWNLOAD_STATUS[model_name] = {
                                        "status": "downloading",
                                        "percent": pct,
                                        "downloaded_bytes": cumulative_bytes,
                                        "total_bytes": total_repo_bytes,
                                        "downloaded_mb": cur_mb_str,
                                        "total_mb": total_mb_str,
                                        "error": None
                                    }
                os.replace(part_file, out_file)
            finally:
                if os.path.exists(part_file):
                    try:
                        os.remove(part_file)
                    except Exception:
                        pass

        with open(os.path.join(refs_dir, "main"), "w", encoding="utf-8") as f:
            f.write(commit_hash)

        final_mb_str = f"{round(cumulative_bytes / (1024 * 1024), 1)} MB"
        with _DOWNLOAD_LOCK:
            MODEL_DOWNLOAD_STATUS[model_name] = {
                "status": "completed",
                "percent": 100,
                "downloaded_bytes": cumulative_bytes,
                "total_bytes": cumulative_bytes,
                "downloaded_mb": final_mb_str,
                "total_mb": final_mb_str,
                "error": None
            }
        log_msg("AI", f"Whisper model '{model_name}' successfully downloaded ({final_mb_str}) and ready for offline use.")

    except Exception as e:
        try:
            log_msg("WARN", f"Direct stream encountered error ({e}), running fallback loader...")
            WhisperModel(model_name, device="cpu", compute_type="int8")
            final_bytes = get_directory_size(os.path.join(cache_dir, get_model_cache_folder(model_name)))
            final_mb_str = f"{round(final_bytes / (1024 * 1024), 1)} MB"
            with _DOWNLOAD_LOCK:
                MODEL_DOWNLOAD_STATUS[model_name] = {
                    "status": "completed",
                    "percent": 100,
                    "downloaded_bytes": final_bytes,
                    "total_bytes": final_bytes or approx_bytes,
                    "downloaded_mb": final_mb_str,
                    "total_mb": final_mb_str,
                    "error": None
                }
            log_msg("AI", f"Whisper model '{model_name}' cached via fallback loader.")
        except Exception as fallback_err:
            with _DOWNLOAD_LOCK:
                MODEL_DOWNLOAD_STATUS[model_name] = {
                    "status": "error",
                    "percent": 0,
                    "downloaded_bytes": 0,
                    "total_bytes": approx_bytes,
                    "downloaded_mb": "0 MB",
                    "total_mb": f"{round(approx_bytes / (1024 * 1024), 1)} MB",
                    "error": str(fallback_err)
                }
            log_msg("ERROR", f"Failed downloading Whisper model '{model_name}': {fallback_err}")


def trigger_model_download(model_name: str) -> dict:
    with _DOWNLOAD_LOCK:
        current_info = MODEL_DOWNLOAD_STATUS.get(model_name, {})
        if current_info.get("status") == "downloading":
            return {
                "status": "already_downloading",
                "model_name": model_name,
                **current_info
            }

        target_model = next((m for m in SUPPORTED_MODELS if m["id"] == model_name), None)
        total_bytes = target_model["approx_size_bytes"] if target_model else 500 * 1024 * 1024

        MODEL_DOWNLOAD_STATUS[model_name] = {
            "status": "downloading",
            "percent": 0,
            "downloaded_bytes": 0,
            "total_bytes": total_bytes,
            "downloaded_mb": "0.0 MB",
            "total_mb": f"{round(total_bytes / (1024 * 1024), 1)} MB",
            "error": None
        }
    thread = threading.Thread(target=_download_worker, args=(model_name,), daemon=True)
    thread.start()
    return {"status": "download_started", "model_name": model_name}


def get_model_download_status(model_name: str) -> dict:
    with _DOWNLOAD_LOCK:
        return dict(MODEL_DOWNLOAD_STATUS.get(model_name, {"status": "idle", "error": None}))


def delete_cached_model(model_name: str) -> bool:
    cache_dir = get_models_cache_dir()
    folder_name = get_model_cache_folder(model_name)
    target_path = os.path.join(cache_dir, folder_name)

    with _TRANSCRIBE_LOCK:
        keys_to_remove = [k for k in list(_MODEL_CACHE.keys()) if k.startswith(f"{model_name}_")]
        for k in keys_to_remove:
            del _MODEL_CACHE[k]
        if keys_to_remove:
            gc.collect()

    with _DOWNLOAD_LOCK:
        if model_name in MODEL_DOWNLOAD_STATUS:
            del MODEL_DOWNLOAD_STATUS[model_name]

    if os.path.exists(target_path):
        shutil.rmtree(target_path, ignore_errors=True)
        log_msg("AI", f"Deleted cached Whisper model '{model_name}' from {target_path}")
        return True
    return False


def log_msg(level: str, message: str) -> None:
    timestamp = datetime.datetime.now().strftime("%H:%M:%S")
    entry = {
        "timestamp": timestamp,
        "level": level,
        "message": message
    }
    with _LOG_LOCK:
        LOG_HISTORY.append(entry)
        if len(LOG_HISTORY) > 150:
            del LOG_HISTORY[:-150]
    try:
        out_stream = sys.stderr if os.environ.get("AUTOCAPTION_MCP_MODE") == "1" else sys.stdout
        print(f"[{timestamp}] [{level}] {message}", file=out_stream, flush=True)
    except OSError:
        pass


def setup_cuda_dlls():
    """
    On Windows, adds nvidia-cublas, nvidia-cudnn, nvidia-cuda-nvrtc, torch/lib, etc.
    directories from pip packages to the DLL search path so CTranslate2 can locate CUDA DLLs.
    """
    global _CUDA_SETUP_DONE
    if _CUDA_SETUP_DONE or sys.platform != "win32":
        return
    _CUDA_SETUP_DONE = True

    import site
    dirs_to_check = set()
    try:
        dirs_to_check.update(site.getsitepackages())
    except Exception:
        pass
    try:
        dirs_to_check.add(site.getusersitepackages())
    except Exception:
        pass
    try:
        for p in sys.path:
            if "site-packages" in p:
                dirs_to_check.add(p)
    except Exception:
        pass

    added_paths = []
    for base in dirs_to_check:
        if not os.path.isdir(base):
            continue
        candidate_bins = []
        nvidia_root = os.path.join(base, "nvidia")
        if os.path.isdir(nvidia_root):
            for root, dirs, _ in os.walk(nvidia_root):
                if "bin" in dirs:
                    candidate_bins.append(os.path.join(root, "bin"))
        torch_lib = os.path.join(base, "torch", "lib")
        if os.path.isdir(torch_lib):
            candidate_bins.append(torch_lib)

        for bin_path in candidate_bins:
            try:
                handle = os.add_dll_directory(bin_path)
                _DLL_HANDLES.append(handle)
                added_paths.append(bin_path)
            except Exception:
                pass
            if bin_path not in os.environ.get("PATH", ""):
                os.environ["PATH"] = bin_path + os.pathsep + os.environ.get("PATH", "")

    if added_paths:
        log_msg("SYSTEM", f"NVIDIA CUDA DLL search directories initialized ({len(added_paths)} dirs found).")


_CUDA_VERIFIED = None
_TRANSCRIBE_LOCK = threading.Lock()


def check_cuda_supported() -> bool:
    """
    Performs a lightweight runtime verification of NVIDIA CUDA support without downloading extra models.
    """
    global _CUDA_VERIFIED
    if _CUDA_VERIFIED is not None:
        return _CUDA_VERIFIED

    setup_cuda_dlls()
    try:
        import ctranslate2
        if ctranslate2.get_cuda_device_count() == 0:
            _CUDA_VERIFIED = False
            return False

        supported_types = ctranslate2.get_supported_compute_types("cuda")
        if not supported_types:
            _CUDA_VERIFIED = False
            return False

        _CUDA_VERIFIED = True
        log_msg("SYSTEM", "NVIDIA CUDA hardware acceleration verified and available.")
        return True
    except Exception as e:
        _CUDA_VERIFIED = False
        log_msg("SYSTEM", f"CUDA acceleration unavailable ({e}). Using optimized CPU int8 execution.")
        return False


def get_ffmpeg_path() -> str:
    return imageio_ffmpeg.get_ffmpeg_exe()


def _evict_model_cache():
    if _MODEL_CACHE:
        _MODEL_CACHE.clear()
        _MODEL_META_CACHE.clear()
        gc.collect()
        try:
            import torch
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass


def get_model_runtime_info(model: Any) -> Tuple[str, str]:
    """Returns (device, compute_type) for a loaded WhisperModel instance."""
    meta = _MODEL_META_CACHE.get(id(model))
    if meta:
        return meta
    inner = getattr(model, "model", None)
    dev = getattr(inner, "device", None) or getattr(model, "device", None) or "cpu"
    ctype = getattr(inner, "compute_type", None) or getattr(model, "compute_type", None) or ("float16" if dev == "cuda" else "int8")
    return str(dev), str(ctype)


def get_whisper_model(model_size: str = "base", device: str = "auto", compute_type: str = "default") -> WhisperModel:
    cuda_ok = check_cuda_supported()
    effective_device = "cuda" if (device in ("cuda", "auto") and cuda_ok) else "cpu"
    effective_compute = "float16" if effective_device == "cuda" else "int8"

    cache_key = f"{model_size}_{effective_device}_{effective_compute}"
    if cache_key in _MODEL_CACHE:
        return _MODEL_CACHE[cache_key]

    _evict_model_cache()

    if effective_device == "cuda":
        try:
            log_msg("AI", f"Initializing Whisper '{model_size}' on NVIDIA GPU (CUDA float16)...")
            model = WhisperModel(model_size, device="cuda", compute_type="float16")
            _MODEL_CACHE[cache_key] = model
            _MODEL_META_CACHE[id(model)] = ("cuda", "float16")
            log_msg("AI", f"Whisper '{model_size}' initialized on GPU.")
            return model
        except Exception as cuda_err:
            log_msg("WARN", f"GPU initialization failed ({cuda_err}), switching to CPU (int8)...")

    num_threads = min(4, os.cpu_count() or 4)
    log_msg("AI", f"Loading Whisper '{model_size}' on CPU (int8 AVX with {num_threads} threads)...")
    try:
        model = WhisperModel(model_size, device="cpu", compute_type="int8", cpu_threads=num_threads, num_workers=1)
        _MODEL_CACHE[f"{model_size}_cpu_int8"] = model
        _MODEL_META_CACHE[id(model)] = ("cpu", "int8")
        log_msg("AI", f"Whisper '{model_size}' initialized on CPU (int8).")
        return model
    except Exception as cpu_err:
        log_msg("ERROR", f"CPU int8 init failed ({cpu_err}), using default CPU...")
        model = WhisperModel(model_size, device="cpu", compute_type="default", cpu_threads=num_threads, num_workers=1)
        _MODEL_CACHE[f"{model_size}_cpu_default"] = model
        _MODEL_META_CACHE[id(model)] = ("cpu", "default")
        return model


def probe_media_info(file_path: str):
    """
    Safely probes media file with ffmpeg to return (duration_seconds, has_audio_stream).
    """
    ffmpeg_exe = get_ffmpeg_path()
    dur = 0.0
    has_audio = False
    try:
        proc = subprocess.run(
            [ffmpeg_exe, "-hide_banner", "-i", file_path],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10
        )
        out = proc.stderr or ""
        dur_m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.?\d*)", out)
        if dur_m:
            h, m, s = dur_m.groups()
            dur = int(h) * 3600 + int(m) * 60 + float(s)

        if re.search(r"Stream\s+#\d+:\d+.*:\s*Audio:", out, re.IGNORECASE) or "Audio:" in out:
            has_audio = True
    except Exception as e:
        log_msg("WARN", f"Failed to probe media file info for '{file_path}': {e}")
    return dur, has_audio


def has_audio_stream(file_path: str) -> bool:
    _, has_audio = probe_media_info(file_path)
    return has_audio


def probe_video_duration(file_path: str) -> float:
    dur, _ = probe_media_info(file_path)
    return dur


def _kill_subprocess_tree(proc: Optional[subprocess.Popen]) -> None:
    if not proc:
        return
    try:
        import psutil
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
            proc.wait(timeout=1.5)
        except Exception:
            pass


_FFMPEG_TIME_RE = re.compile(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)")


def extract_audio(
    video_path: str,
    output_wav_path: str,
    total_duration: Optional[float] = None,
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
    stop_event: Optional[threading.Event] = None,
    on_proc_ready: Optional[Callable[[Optional[subprocess.Popen]], None]] = None,
    timeout_seconds: float = 600.0,
) -> bool:
    if stop_event and stop_event.is_set():
        raise TranscriptionCancelledError("Transcription cancelled by user")

    dur, has_audio = probe_media_info(video_path)
    effective_dur = dur if dur > 0 else float(total_duration or 0.0)
    if not has_audio:
        log_msg("WARN", f"'{os.path.basename(video_path)}' has no audio track (video-only / silent). Skipping audio extraction.")
        return False

    ffmpeg_exe = get_ffmpeg_path()
    log_msg("FFMPEG", f"Extracting 16kHz mono audio from {os.path.basename(video_path)}...")
    cmd = [
        ffmpeg_exe,
        "-nostdin",
        "-y",
        "-i", video_path,
        "-vn",
        "-acodec", "pcm_s16le",
        "-ar", "16000",
        "-ac", "1",
        output_wav_path
    ]
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        creationflags=creationflags,
    )
    if on_proc_ready:
        try:
            on_proc_ready(proc)
        except Exception:
            pass

    stderr_chunks = []
    last_emit = [0.0]

    def _read_stderr():
        if not proc.stderr:
            return
        buf = ""
        try:
            while True:
                raw = proc.stderr.read(1024)
                if not raw:
                    break
                text = raw.decode("utf-8", errors="replace")
                stderr_chunks.append(text)
                if len(stderr_chunks) > 256:
                    del stderr_chunks[:-128]
                buf += text
                if "\r" in buf or "\n" in buf:
                    parts = re.split(r"[\r\n]+", buf)
                    buf = parts.pop() if parts else ""
                    if progress_callback and effective_dur > 0:
                        for line in reversed(parts):
                            m = _FFMPEG_TIME_RE.search(line)
                            if m:
                                now_t = time.monotonic()
                                if now_t - last_emit[0] >= 0.2:
                                    last_emit[0] = now_t
                                    h_v, m_v, s_v = m.groups()
                                    cur_sec = int(h_v) * 3600 + int(m_v) * 60 + float(s_v)
                                    pct = min(99, max(0, int((cur_sec / effective_dur) * 100)))
                                    try:
                                        progress_callback({
                                            "stage": "extracting_audio",
                                            "extract_percent": pct,
                                            "extracted_seconds": round(min(cur_sec, effective_dur), 2),
                                            "total_duration": round(effective_dur, 2),
                                        })
                                    except Exception:
                                        pass
                                break
        except Exception:
            pass

    reader_thread = threading.Thread(target=_read_stderr, daemon=True)
    reader_thread.start()

    start_mono = time.monotonic()
    try:
        while proc.poll() is None:
            if stop_event and stop_event.is_set():
                _kill_subprocess_tree(proc)
                reader_thread.join(timeout=1.0)
                if os.path.exists(output_wav_path):
                    try:
                        os.remove(output_wav_path)
                    except Exception:
                        pass
                raise TranscriptionCancelledError("Transcription cancelled during audio extraction")
            if time.monotonic() - start_mono > timeout_seconds:
                _kill_subprocess_tree(proc)
                reader_thread.join(timeout=1.0)
                raise RuntimeError(f"FFmpeg audio extraction timed out after {int(timeout_seconds)}s")
            time.sleep(0.1)

        reader_thread.join(timeout=2.0)
    finally:
        if proc.stderr:
            try:
                proc.stderr.close()
            except Exception:
                pass
        if on_proc_ready:
            try:
                on_proc_ready(None)
            except Exception:
                pass

    if stop_event and stop_event.is_set():
        raise TranscriptionCancelledError("Transcription cancelled during audio extraction")

    err_out = "".join(stderr_chunks)
    if proc.returncode != 0:
        if "Output file does not contain any stream" in err_out or "does not contain any stream" in err_out:
            log_msg("WARN", f"No audio stream found in '{os.path.basename(video_path)}'.")
            return False
        log_msg("ERROR", f"FFmpeg extraction error: {err_out[-1000:]}")
        raise RuntimeError(f"FFmpeg audio extraction failed: {err_out[-1000:]}")

    if not os.path.exists(output_wav_path) or os.path.getsize(output_wav_path) < 500:
        log_msg("WARN", f"Extracted audio from '{os.path.basename(video_path)}' is empty or silent.")
        return False

    if progress_callback:
        try:
            progress_callback({
                "stage": "extracting_audio",
                "extract_percent": 100,
                "extracted_seconds": round(effective_dur, 2),
                "total_duration": round(effective_dur, 2),
            })
        except Exception:
            pass

    log_msg("FFMPEG", f"Audio extraction complete -> {os.path.basename(output_wav_path)}")
    return True

def strip_punctuation_token(text: str) -> str:
    if not text:
        return ""
    cleaned = text.strip()
    return cleaned.strip(".,!?:;\"'—–-()[]{}/<>~`«»“”‘’")

def chunk_word_tokens(words_list: list, max_words: int = 3, max_gap: float = 0.35, remove_punctuation: bool = False) -> list:
    if not words_list:
        return []

    max_words = max(1, int(max_words or 1))
    segments = []
    current_words = []

    def _flush(buf):
        clean_buf = [w for w in buf if w["word"].strip()]
        if not clean_buf:
            return
        seg_start = clean_buf[0]["start"]
        seg_end = clean_buf[-1]["end"]
        seg_text = " ".join(w["word"].strip() for w in clean_buf)
        segments.append({
            "id": f"seg-{uuid.uuid4().hex[:8]}",
            "start": round(float(seg_start), 3),
            "end": round(float(seg_end), 3),
            "text": seg_text,
            "words": clean_buf,
        })

    last_raw_word = ""
    for word_obj in words_list:
        raw_word = (word_obj.get("_raw_word") or word_obj["word"]).strip()
        if not raw_word:
            continue

        has_ending_punct = bool(last_raw_word and last_raw_word[-1] in ".?!,")

        word_entry = {k: v for k, v in word_obj.items() if k != "_raw_word"}
        word_entry["word"] = strip_punctuation_token(raw_word) if remove_punctuation else raw_word
        if not word_entry["word"].strip():
            last_raw_word = raw_word
            continue

        if not current_words:
            current_words.append(word_entry)
            last_raw_word = raw_word
            continue

        prev_word = current_words[-1]
        time_gap = word_entry["start"] - prev_word["end"]

        if len(current_words) >= max_words or time_gap > max_gap or has_ending_punct:
            _flush(current_words)
            current_words = [word_entry]
        else:
            current_words.append(word_entry)
        last_raw_word = raw_word

    if current_words:
        _flush(current_words)

    return segments

def transcribe_media(
    file_path: str,
    model_name: str = "base",
    language: str = None,
    max_words_per_segment: int = 3,
    remove_punctuation: bool = False,
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
    stop_event: Optional[threading.Event] = None,
    on_proc_ready: Optional[Callable[[Optional[subprocess.Popen]], None]] = None,
) -> dict:
    t_start = time.time()
    mono_start = time.monotonic()
    punct_label = " (No Punctuation)" if remove_punctuation else ""
    log_msg("TRANSCRIBE", f"Starting job for '{os.path.basename(file_path)}' (Model: {model_name}, Max words/line: {max_words_per_segment}{punct_label})")

    def _emit(payload: Dict[str, Any]) -> None:
        if not progress_callback:
            return
        try:
            progress_callback(payload)
        except Exception:
            pass

    def _check_cancelled() -> None:
        if stop_event and stop_event.is_set():
            raise TranscriptionCancelledError("Transcription cancelled by user")

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp_audio:
        tmp_audio_path = tmp_audio.name

    try:
        _check_cancelled()
        probed_dur, has_audio = probe_media_info(file_path)

        _emit({
            "stage": "extracting_audio",
            "stage_label": "Extracting 16kHz audio track...",
            "model_name": model_name,
            "percent": 0.0,
            "extract_percent": 0,
            "processed_seconds": 0.0,
            "total_duration": round(probed_dur, 2),
            "elapsed_seconds": round(time.monotonic() - mono_start, 1),
            "eta_seconds": None,
            "realtime_speed": None,
            "segment_count": 0,
            "word_count": 0,
        })

        def _on_extract_progress(ex_data: Dict[str, Any]) -> None:
            _emit({
                "stage": "extracting_audio",
                "stage_label": f"Extracting audio track ({ex_data.get('extract_percent', 0)}%)...",
                "model_name": model_name,
                "percent": 0.0,
                "extract_percent": ex_data.get("extract_percent", 0),
                "processed_seconds": 0.0,
                "total_duration": ex_data.get("total_duration", round(probed_dur, 2)),
                "elapsed_seconds": round(time.monotonic() - mono_start, 1),
            })

        audio_extracted = False
        if has_audio:
            audio_extracted = extract_audio(
                file_path,
                tmp_audio_path,
                total_duration=probed_dur,
                progress_callback=_on_extract_progress,
                stop_event=stop_event,
                on_proc_ready=on_proc_ready,
            )

        _check_cancelled()

        # Verify extracted audio is present and non-empty
        if not audio_extracted or not os.path.exists(tmp_audio_path) or os.path.getsize(tmp_audio_path) < 500:
            t_elapsed = round(time.time() - t_start, 2)
            log_msg("SUCCESS", f"Processed media without speech/audio track in {t_elapsed}s. (0 speech segments detected)")
            _emit({
                "stage": "done",
                "stage_label": "No speech or audio track detected.",
                "model_name": model_name,
                "percent": 100.0,
                "extract_percent": 100,
                "processed_seconds": round(probed_dur, 2),
                "total_duration": round(probed_dur, 2),
                "elapsed_seconds": t_elapsed,
                "eta_seconds": 0.0,
                "language": "en",
                "language_probability": 1.0,
                "segment_count": 0,
                "word_count": 0,
            })
            return {
                "language": "en",
                "language_probability": 1.0,
                "duration": round(probed_dur, 2),
                "segments": [],
                "total_words": 0,
                "elapsed_seconds": t_elapsed
            }

        transcribe_kwargs = {
            "vad_filter": True,
            "vad_parameters": dict(min_silence_duration_ms=300),
            "word_timestamps": True,
            "condition_on_previous_text": False,
            "compression_ratio_threshold": 2.4,
            "no_speech_threshold": 0.6
        }
        if language and language != "auto":
            transcribe_kwargs["language"] = language

        log_msg("TRANSCRIBE", "Running Whisper inference with word timestamp alignment...")

        # Cancellable lock acquisition so queued jobs can abort immediately
        lock_acquired = False
        queued_notified = False
        while not lock_acquired:
            _check_cancelled()
            lock_acquired = _TRANSCRIBE_LOCK.acquire(timeout=0.25)
            if not lock_acquired and not queued_notified:
                queued_notified = True
                _emit({
                    "stage": "queued",
                    "stage_label": "Waiting for active Whisper transcription to finish...",
                    "model_name": model_name,
                    "percent": 0.0,
                    "extract_percent": 100,
                    "total_duration": round(probed_dur, 2),
                    "elapsed_seconds": round(time.monotonic() - mono_start, 1),
                })

        try:
            _check_cancelled()
            _emit({
                "stage": "loading_model",
                "stage_label": f"Loading Whisper '{model_name}' model...",
                "model_name": model_name,
                "percent": 0.0,
                "extract_percent": 100,
                "processed_seconds": 0.0,
                "total_duration": round(probed_dur, 2),
                "elapsed_seconds": round(time.monotonic() - mono_start, 1),
            })

            model = get_whisper_model(model_size=model_name, device="auto")
            active_device, active_compute = get_model_runtime_info(model)
            _check_cancelled()

            def _run_incremental_inference(active_model: Any, dev_label: str, compute_label: str, is_retry: bool = False):
                raw_segments, info = active_model.transcribe(tmp_audio_path, **transcribe_kwargs)
                info_dur = float(getattr(info, "duration", 0.0) or 0.0)
                total_dur = info_dur if info_dur > 0 else probed_dur
                detected_lang = getattr(info, "language", None) or (language if (language and language != "auto") else "en")
                detected_prob = round(float(getattr(info, "language_probability", 1.0) or 0.0), 3)
                decode_mono_start = time.monotonic()

                _emit({
                    "stage": "transcribing",
                    "stage_label": f"Transcribing with Whisper {model_name} ({dev_label.upper()} {compute_label})...",
                    "model_name": model_name,
                    "device": dev_label,
                    "compute_type": compute_label,
                    "percent": 0.0,
                    "extract_percent": 100,
                    "processed_seconds": 0.0,
                    "total_duration": round(total_dur, 2),
                    "elapsed_seconds": round(time.monotonic() - mono_start, 1),
                    "eta_seconds": None,
                    "realtime_speed": None,
                    "language": detected_lang,
                    "language_probability": detected_prob,
                    "segment_count": 0,
                    "word_count": 0,
                    "reset_lines": is_retry,
                })

                collected_words = []
                seg_count = 0
                try:
                    for segment in raw_segments:
                        _check_cancelled()
                        seg_count += 1
                        seg_text = (getattr(segment, "text", "") or "").strip()
                        seg_start = float(getattr(segment, "start", 0.0) or 0.0)
                        seg_end = float(getattr(segment, "end", seg_start) or seg_start)
                        log_msg("TRANSCRIBE", f"Processed speech segment {seg_count}: '{seg_text}' ({seg_start:.2f}s - {seg_end:.2f}s)")

                        seg_words = getattr(segment, "words", None)
                        if seg_words:
                            for w in seg_words:
                                raw_word_str = w.word
                                display_word = strip_punctuation_token(raw_word_str) if remove_punctuation else raw_word_str
                                if display_word.strip():
                                    collected_words.append({
                                        "id": f"w-{uuid.uuid4().hex[:8]}",
                                        "word": raw_word_str,
                                        "_raw_word": raw_word_str,
                                        "start": round(float(w.start), 3),
                                        "end": round(float(w.end), 3),
                                        "confidence": round(float(w.probability), 3)
                                    })

                        now_mono = time.monotonic()
                        proc_sec = min(seg_end, total_dur) if total_dur > 0 else seg_end
                        pct = min(99.0, round((proc_sec / total_dur) * 100.0, 1)) if total_dur > 0 else 0.0
                        decode_elapsed = max(0.05, now_mono - decode_mono_start)
                        rt_speed = round(proc_sec / decode_elapsed, 2) if (proc_sec >= 1.5 and decode_elapsed >= 0.5) else None
                        eta_sec = (
                            round(max(0.0, total_dur - proc_sec) / rt_speed, 1)
                            if (rt_speed and rt_speed > 0.05 and total_dur > 0)
                            else None
                        )

                        _emit({
                            "stage": "transcribing",
                            "stage_label": f"Transcribing with Whisper {model_name}...",
                            "model_name": model_name,
                            "device": dev_label,
                            "compute_type": compute_label,
                            "percent": pct,
                            "extract_percent": 100,
                            "processed_seconds": round(proc_sec, 2),
                            "total_duration": round(total_dur, 2),
                            "elapsed_seconds": round(now_mono - mono_start, 1),
                            "eta_seconds": eta_sec,
                            "realtime_speed": rt_speed,
                            "language": detected_lang,
                            "language_probability": detected_prob,
                            "segment_count": seg_count,
                            "word_count": len(collected_words),
                            "new_line": {
                                "seq": seg_count,
                                "start": round(seg_start, 2),
                                "end": round(seg_end, 2),
                                "text": seg_text,
                            } if seg_text else None,
                        })
                finally:
                    close_fn = getattr(raw_segments, "close", None)
                    if callable(close_fn):
                        try:
                            close_fn()
                        except Exception:
                            pass

                return collected_words, total_dur, detected_lang, detected_prob, dev_label, compute_label

            try:
                all_words, final_duration, final_lang, final_prob, active_device, active_compute = _run_incremental_inference(
                    model, active_device, active_compute, is_retry=False
                )
            except TranscriptionCancelledError:
                raise
            except Exception as inf_err:
                log_msg("WARN", f"Primary inference encountered issue ({inf_err}). Retrying with CPU int8...")
                _evict_model_cache()
                _emit({
                    "stage": "loading_model",
                    "stage_label": "GPU fallback — loading Whisper on CPU (int8)...",
                    "model_name": model_name,
                    "device": "cpu",
                    "compute_type": "int8",
                    "percent": 0.0,
                    "processed_seconds": 0.0,
                    "total_duration": round(probed_dur, 2),
                    "elapsed_seconds": round(time.monotonic() - mono_start, 1),
                    "reset_lines": True,
                })
                cpu_model = get_whisper_model(model_size=model_name, device="cpu", compute_type="int8")
                cpu_dev, cpu_comp = get_model_runtime_info(cpu_model)
                _check_cancelled()
                all_words, final_duration, final_lang, final_prob, active_device, active_compute = _run_incremental_inference(
                    cpu_model, cpu_dev, cpu_comp, is_retry=True
                )
        finally:
            _TRANSCRIBE_LOCK.release()

        _check_cancelled()
        _emit({
            "stage": "chunking",
            "stage_label": f"Formatting {len(all_words)} words into caption lines...",
            "model_name": model_name,
            "device": active_device,
            "compute_type": active_compute,
            "percent": 99.0,
            "extract_percent": 100,
            "processed_seconds": round(final_duration, 2),
            "total_duration": round(final_duration, 2),
            "elapsed_seconds": round(time.monotonic() - mono_start, 1),
            "eta_seconds": 0.0,
            "language": final_lang,
            "language_probability": final_prob,
            "word_count": len(all_words),
        })

        log_msg("TRANSCRIBE", f"Applying short-form viral chunking to {len(all_words)} total words...")
        chunked_segments = chunk_word_tokens(all_words, max_words=max_words_per_segment, remove_punctuation=remove_punctuation)

        t_elapsed = time.time() - t_start
        log_msg("SUCCESS", f"Transcription complete in {t_elapsed:.2f}s! ({len(chunked_segments)} caption segments generated)")

        _emit({
            "stage": "done",
            "stage_label": f"Complete ({len(chunked_segments)} caption blocks)",
            "model_name": model_name,
            "device": active_device,
            "compute_type": active_compute,
            "percent": 100.0,
            "extract_percent": 100,
            "processed_seconds": round(final_duration, 2),
            "total_duration": round(final_duration, 2),
            "elapsed_seconds": round(t_elapsed, 2),
            "eta_seconds": 0.0,
            "language": final_lang,
            "language_probability": final_prob,
            "word_count": len(all_words),
        })

        return {
            "language": final_lang,
            "language_probability": final_prob,
            "duration": round(final_duration, 2),
            "segments": chunked_segments,
            "total_words": len(all_words),
            "elapsed_seconds": round(t_elapsed, 2)
        }
    except TranscriptionCancelledError:
        log_msg("TRANSCRIBE", f"Transcription cancelled for '{os.path.basename(file_path)}'")
        raise
    except Exception as e:
        log_msg("ERROR", f"Transcription failed: {str(e)}")
        raise
    finally:
        if os.path.exists(tmp_audio_path):
            try:
                os.remove(tmp_audio_path)
            except Exception:
                pass

