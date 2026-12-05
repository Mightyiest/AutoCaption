"""
Headless Hybrid Renderer for AutoCaption MCP & CLI Automation.

Renders the exact browser Canvas 2D caption engine (`captionCanvasRenderer.js` + `exportTransparentCaptionTrack`)
inside a headless Chromium (`chrome.exe` / `msedge.exe` `--headless=new`) pointed at an ephemeral local
HTTP server serving `frontend/dist/headless-render.html`, built-in fonts, and Adobe CC / Windows PC fonts,
then composites the resulting VP9+Alpha WebM over the source video via FFmpeg (`render_hybrid_overlay_video`).

Also provides a unified `render_video_headless()` entry supporting `auto`, `hyperframes`, `generative`,
`hybrid` (default), `ass`, and `dom` engines plus optional Real-ESRGAN AI Super-Resolution.
"""

from __future__ import annotations

import http.server
import json
import mimetypes
import os
import shutil
import socketserver
import subprocess
import tempfile
import threading
import time
import urllib.parse
import uuid
from typing import Any, Callable, Dict, List, Optional

from dom_renderer import _kill_proc_tree, get_browser_executable, render_captioned_video_dom
from font_library import get_font_catalog, get_font_face_file, resolve_and_stage_font_for_render
from generative_renderer import render_generative_video
from hyperframes_renderer import render_hyperframes_video
from motion_director_store import sanitize_motion_direction
from presets_store import sanitize_style
from project_store import probe_media_full
from renderer import (
    FONTS_DIR,
    normalize_export_clips,
    render_captioned_video,
    render_hybrid_overlay_video,
    render_trimmed_clean_video,
)
from sfx_synthesizer import generate_sfx_wav
from transcriber import log_msg
from upscaler import is_upscaler_installed, upscale_video

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(BASE_DIR)
FRONTEND_DIR = os.path.join(REPO_ROOT, "frontend")
FRONTEND_DIST_DIR = os.path.join(FRONTEND_DIR, "dist")
HEADLESS_HTML_PATH = os.path.join(FRONTEND_DIST_DIR, "headless-render.html")

_BUILD_LOCK = threading.Lock()


def _get_latest_frontend_engine_mtime() -> float:
    """Returns the newest mtime across frontend files affecting headless caption rendering."""
    newest = 0.0
    watch_files = [
        os.path.join(FRONTEND_DIR, "headless-render.html"),
        os.path.join(FRONTEND_DIR, "src", "headlessRenderEntry.js"),
        os.path.join(FRONTEND_DIR, "vite.config.js"),
        os.path.join(FRONTEND_DIR, "package.json"),
    ]
    engine_dir = os.path.join(FRONTEND_DIR, "src", "engine")
    if os.path.isdir(engine_dir):
        for root, _, files in os.walk(engine_dir):
            for fname in files:
                if fname.endswith(".test.js"):
                    continue
                if fname.endswith((".js", ".jsx", ".json")):
                    watch_files.append(os.path.join(root, fname))

    for fpath in watch_files:
        if os.path.isfile(fpath):
            try:
                newest = max(newest, os.path.getmtime(fpath))
            except OSError:
                pass
    return newest


def is_frontend_dist_stale() -> bool:
    if not os.path.isfile(HEADLESS_HTML_PATH):
        return True
    try:
        dist_mtime = os.path.getmtime(HEADLESS_HTML_PATH)
    except OSError:
        return True
    return dist_mtime < _get_latest_frontend_engine_mtime()


def ensure_frontend_dist_fresh(auto_build: bool = True) -> Dict[str, Any]:
    """
    Ensures `frontend/dist/headless-render.html` exists and is fresher than `frontend/src/engine/*`.
    If missing or stale and `auto_build=True`, runs `npm run build` cleanly with piped stdio
    (never writing to stdout so MCP JSON-RPC remains spotless).
    """
    with _BUILD_LOCK:
        stale = is_frontend_dist_stale()
        if not stale:
            return {"rebuilt": False, "dist_dir": FRONTEND_DIST_DIR, "entry": HEADLESS_HTML_PATH}

        if not auto_build:
            raise RuntimeError(
                f"Frontend headless render bundle is missing or stale at '{HEADLESS_HTML_PATH}'. "
                "Run `npm run build` inside `frontend/`."
            )

        npm_exe = shutil.which("npm.cmd") or shutil.which("npm")
        if not npm_exe:
            raise RuntimeError("`npm` was not found in PATH to rebuild stale frontend/dist bundle.")

        log_msg("HYBRID-HEADLESS", "Frontend dist bundle is missing or stale — running `npm run build`...")
        res = subprocess.run(
            [npm_exe, "run", "build"],
            cwd=FRONTEND_DIR,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
        if res.returncode != 0 or not os.path.isfile(HEADLESS_HTML_PATH):
            err_tail = ((res.stderr or "") + "\n" + (res.stdout or ""))[-1500:]
            raise RuntimeError(f"Failed to build frontend dist for headless hybrid render:\n{err_tail}")

        log_msg("HYBRID-HEADLESS", "Frontend dist bundle rebuilt successfully.")
        return {"rebuilt": True, "dist_dir": FRONTEND_DIST_DIR, "entry": HEADLESS_HTML_PATH}


class _ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        import sys
        _, exc_value, _ = sys.exc_info()
        if isinstance(exc_value, (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, OSError)):
            return
        log_msg("WARN", f"Headless HTTP server error from {client_address}: {exc_value}")


def _resolve_safe_subpath(root_dir: str, rel_path: str) -> Optional[str]:
    clean = urllib.parse.unquote(rel_path).lstrip("/\\")
    if not clean:
        return None
    abs_root = os.path.abspath(root_dir)
    cand = os.path.abspath(os.path.join(abs_root, clean))
    try:
        if os.path.commonpath([abs_root, cand]) != abs_root:
            return None
    except ValueError:
        return None
    return cand if os.path.isfile(cand) else None


def _build_headless_handler(
    job_payload: Dict[str, Any],
    overlay_webm_path: str,
    done_event: threading.Event,
    state: Dict[str, Any],
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
):
    job_bytes = json.dumps(job_payload, ensure_ascii=False).encode("utf-8")

    class HeadlessRenderHandler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Silence default stderr/stdout request logging
            return

        def _send_bytes(self, status: int, data: bytes, content_type: str = "application/octet-stream") -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(data)

        def _read_body(self) -> bytes:
            length_hdr = self.headers.get("Content-Length")
            if length_hdr is not None:
                length = int(length_hdr)
                return self.rfile.read(length) if length > 0 else b""
            # Chunked transfer fallback
            te = (self.headers.get("Transfer-Encoding") or "").lower()
            if "chunked" in te:
                chunks = []
                while True:
                    line = self.rfile.readline().strip()
                    if not line:
                        break
                    chunk_size = int(line.split(b";", 1)[0], 16)
                    if chunk_size == 0:
                        self.rfile.readline()
                        break
                    chunks.append(self.rfile.read(chunk_size))
                    self.rfile.readline()
                return b"".join(chunks)
            return b""

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "*")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path

            if path == "/api/headless/job":
                self._send_bytes(200, job_bytes, "application/json; charset=utf-8")
                return

            if path == "/api/fonts/library":
                try:
                    cat = get_font_catalog(refresh=False)
                    self._send_bytes(200, json.dumps(cat).encode("utf-8"), "application/json; charset=utf-8")
                except Exception as exc:
                    self._send_bytes(500, json.dumps({"error": str(exc)}).encode("utf-8"), "application/json")
                return

            if path.startswith("/api/fonts/file/"):
                face_id = urllib.parse.unquote(path[len("/api/fonts/file/"):]).strip("/")
                info = get_font_face_file(face_id)
                if not info:
                    self._send_bytes(404, b"Font face not found", "text/plain")
                    return
                fpath, media_type, _ = info
                try:
                    with open(fpath, "rb") as f:
                        data = f.read()
                    self._send_bytes(200, data, media_type)
                except OSError:
                    self._send_bytes(404, b"Font unreadable", "text/plain")
                return

            if path.startswith("/static/fonts/"):
                rel = path[len("/static/fonts/"):]
                fpath = _resolve_safe_subpath(FONTS_DIR, rel)
                if not fpath:
                    self._send_bytes(404, b"Static font not found", "text/plain")
                    return
                ctype = "font/otf" if fpath.lower().endswith(".otf") else "font/ttf"
                with open(fpath, "rb") as f:
                    self._send_bytes(200, f.read(), ctype)
                return

            # Static files from frontend/dist
            rel_dist = "headless-render.html" if path in ("/", "") else path.lstrip("/")
            fpath = _resolve_safe_subpath(FRONTEND_DIST_DIR, rel_dist)
            if not fpath:
                self._send_bytes(404, b"Not Found", "text/plain")
                return
            ctype, _ = mimetypes.guess_type(fpath)
            if fpath.endswith(".js"):
                ctype = "application/javascript; charset=utf-8"
            elif fpath.endswith(".css"):
                ctype = "text/css; charset=utf-8"
            elif fpath.endswith(".html"):
                ctype = "text/html; charset=utf-8"
            elif not ctype:
                ctype = "application/octet-stream"
            with open(fpath, "rb") as f:
                self._send_bytes(200, f.read(), ctype)

        def do_POST(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path

            if path == "/api/headless/progress":
                raw = self._read_body()
                try:
                    stats = json.loads(raw.decode("utf-8")) if raw else {}
                except Exception:
                    stats = {}
                state["last_progress"] = stats
                if progress_callback:
                    try:
                        progress_callback(stats)
                    except Exception:
                        pass
                self._send_bytes(200, b'{"ok":true}', "application/json")
                return

            if path == "/api/headless/upload":
                try:
                    body = self._read_body()
                    if not body or len(body) < 32:
                        raise RuntimeError(f"Uploaded transparent WebM overlay is empty ({len(body)} bytes).")
                    tmp_p = f"{overlay_webm_path}.{uuid.uuid4().hex[:6]}.tmp"
                    with open(tmp_p, "wb") as f:
                        f.write(body)
                    os.replace(tmp_p, overlay_webm_path)
                    state["uploaded_bytes"] = len(body)
                    state["success"] = True
                    self._send_bytes(200, b'{"status":"received"}', "application/json")
                except Exception as exc:
                    state["error"] = f"Upload handling error: {exc}"
                    self._send_bytes(500, json.dumps({"error": str(exc)}).encode("utf-8"), "application/json")
                finally:
                    done_event.set()
                return

            if path == "/api/headless/error":
                raw = self._read_body()
                try:
                    payload = json.loads(raw.decode("utf-8")) if raw else {}
                except Exception:
                    payload = {"error": raw.decode("utf-8", errors="replace")}
                err_msg = payload.get("error") or "Unknown browser headless render error"
                stack = payload.get("stack") or ""
                state["error"] = f"{err_msg}\n{stack}".strip()
                self._send_bytes(200, b'{"status":"logged"}', "application/json")
                done_event.set()
                return

            if path == "/api/fonts/stage":
                raw = self._read_body()
                try:
                    payload = json.loads(raw.decode("utf-8")) if raw else {}
                    res = resolve_and_stage_font_for_render(
                        payload.get("family") or payload.get("fontFamily") or "",
                        payload.get("weight") or payload.get("fontWeight") or "900",
                        payload.get("style") or payload.get("fontStyle") or "normal",
                    )
                    self._send_bytes(200, json.dumps(res).encode("utf-8"), "application/json")
                except Exception as exc:
                    self._send_bytes(500, json.dumps({"error": str(exc)}).encode("utf-8"), "application/json")
                return

            self._send_bytes(404, b"Not Found", "text/plain")

    return HeadlessRenderHandler


def generate_transparent_caption_webm_headless(
    overlay_webm_path: str,
    width: int,
    height: int,
    fps: float,
    duration: float,
    segments: List[Dict[str, Any]],
    style: Dict[str, Any],
    custom_dictionary: Optional[Dict[str, str]] = None,
    custom_emphasis_keywords: Optional[List[str]] = None,
    is_audio_only: bool = False,
    auto_build_dist: bool = True,
    timeout_seconds: Optional[float] = None,
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
    motion_direction: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Runs AutoCaption's exact browser Canvas 2D + Mediabunny VP9-alpha caption renderer
    inside headless Chrome/Edge and writes the transparent WebM to `overlay_webm_path`.
    """
    ensure_frontend_dist_fresh(auto_build=auto_build_dist)
    browser_exe = get_browser_executable()

    even_w = max(2, int(width) & ~1)
    even_h = max(2, int(height) & ~1)
    safe_fps = max(1.0, float(fps or 30.0))
    safe_dur = max(0.1, float(duration or 1.0))

    clean_motion = (
        sanitize_motion_direction(motion_direction, {"duration": safe_dur})
        if isinstance(motion_direction, dict)
        else None
    )

    job_payload = {
        "width": even_w,
        "height": even_h,
        "fps": safe_fps,
        "duration": safe_dur,
        "segments": segments or [],
        "style": sanitize_style(style or {}),
        "motionDirection": clean_motion,
        "customDictionary": custom_dictionary or {},
        "customEmphasisKeywords": custom_emphasis_keywords or [],
        "isAudioOnly": bool(is_audio_only),
    }

    done_event = threading.Event()
    state: Dict[str, Any] = {"success": False, "error": None, "uploaded_bytes": 0, "last_progress": None}
    handler_cls = _build_headless_handler(
        job_payload=job_payload,
        overlay_webm_path=overlay_webm_path,
        done_event=done_event,
        state=state,
        progress_callback=progress_callback,
    )

    server = _ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    port = server.server_address[1]
    srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
    srv_thread.start()

    temp_profile = tempfile.mkdtemp(prefix="autocaption_hybrid_profile_")
    stderr_log_path = os.path.join(temp_profile, "chrome_stderr.log")
    stderr_log_file = None
    proc: Optional[subprocess.Popen] = None
    t_start = time.time()
    # Dynamic generous timeout: min 90s, scales with duration
    effective_timeout = float(timeout_seconds) if timeout_seconds else max(90.0, safe_dur * 8.0 + 45.0)

    try:
        url = f"http://127.0.0.1:{port}/headless-render.html?t={uuid.uuid4().hex[:8]}"
        cmd = [
            browser_exe,
            "--headless=new",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
            "--autoplay-policy=no-user-gesture-required",
            "--disable-extensions",
            "--disable-sync",
            "--metrics-recording-only",
            "--mute-audio",
            f"--user-data-dir={temp_profile}",
            f"--window-size={min(even_w, 1280)},{min(even_h, 720)}",
            url,
        ]
        log_msg(
            "HYBRID-HEADLESS",
            f"Launching headless Chromium ({os.path.basename(browser_exe)}) for {even_w}x{even_h}@{safe_fps}fps ({safe_dur:.2f}s)...",
        )
        # Write stderr to a temp file (never an unread PIPE) so verbose Chromium output
        # cannot fill Windows pipe buffers and deadlock long renders.
        stderr_log_file = open(stderr_log_path, "wb")
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=stderr_log_file,
        )

        # Wait until browser uploads the WebM, reports an error, exits unexpectedly, or times out
        deadline = time.time() + effective_timeout
        while not done_event.wait(timeout=0.25):
            if proc.poll() is not None:
                # Give brief grace period for in-flight HTTP upload to finish
                if not done_event.wait(timeout=1.5):
                    stderr_tail = ""
                    try:
                        stderr_log_file.flush()
                        with open(stderr_log_path, "rb") as rf:
                            stderr_tail = rf.read()[-2000:].decode("utf-8", errors="replace")[-1000:]
                    except Exception:
                        pass
                    raise RuntimeError(
                        f"Headless browser exited early with code {proc.returncode} before uploading caption WebM.\n{stderr_tail}"
                    )
                break
            if time.time() > deadline:
                raise TimeoutError(
                    f"Headless hybrid caption rendering timed out after {effective_timeout:.0f}s "
                    f"(last progress: {state.get('last_progress')})."
                )

        if state.get("error"):
            raise RuntimeError(f"Headless browser caption render failed: {state['error']}")

        if not state.get("success") or not os.path.isfile(overlay_webm_path):
            raise RuntimeError("Headless browser completed without producing transparent caption WebM.")

        elapsed = round(time.time() - t_start, 2)
        log_msg(
            "HYBRID-HEADLESS",
            f"Generated transparent WebM overlay ({state['uploaded_bytes']} bytes) in {elapsed}s.",
        )
        return {
            "overlay_webm_path": overlay_webm_path,
            "overlay_bytes": state["uploaded_bytes"],
            "elapsed_seconds": elapsed,
            "browser": os.path.basename(browser_exe),
        }
    finally:
        if proc is not None:
            try:
                _kill_proc_tree(proc)
            except Exception:
                pass
        if stderr_log_file is not None:
            try:
                stderr_log_file.close()
            except Exception:
                pass
        try:
            server.shutdown()
            server.server_close()
        except Exception:
            pass
        try:
            shutil.rmtree(temp_profile, ignore_errors=True)
        except Exception:
            pass


def render_video_headless(
    source_video_path: str,
    output_video_path: str,
    segments: List[Dict[str, Any]],
    style: Dict[str, Any],
    *,
    engine: str = "hybrid",
    video_width: Optional[int] = None,
    video_height: Optional[int] = None,
    target_fps: Optional[float] = None,
    encoder_mode: str = "gpu_nvenc",
    video_quality: str = "crf18",
    brightness: float = 1.0,
    contrast: float = 1.0,
    video_clips: Optional[List[Dict[str, Any]]] = None,
    custom_keyword_rules: Optional[List[Dict[str, Any]]] = None,
    ai_upscale: bool = False,
    upscale_scale: int = 2,
    upscale_model: str = "realesr-animevideov3",
    auto_build_dist: bool = True,
    motion_direction: Optional[Dict[str, Any]] = None,
    generative_scene: Optional[Dict[str, Any]] = None,
    hyperframes_scene: Optional[Dict[str, Any]] = None,
    project_id: Optional[str] = None,
    draft: bool = False,
    output_format: str = "mp4",
) -> Dict[str, Any]:
    """
    Unified headless render entry point for AutoCaption MCP & batch automation.
    Supports:
      - `engine="auto"`: routes to `"hyperframes"` when `hyperframes_scene.enabled` is true,
        else `"generative"` when `generative_scene.enabled` is true, else `"hybrid"`
        (automatically falls back cleanly on error)
      - `engine="hyperframes"`: v6 HyperFrames CLI composition renderer (`hyperframes/index.html`)
      - `engine="generative"`: v5 CDP Chromium PNG-pipe generative scene renderer
      - `engine="hybrid"` (default): 100% browser preview parity (Canvas 2D VP9 alpha + FFmpeg NVENC/x264)
      - `engine="ass"`: fast draft libass burn-in (with headless pill fallback & custom font staging)
      - `engine="dom"`: Chromium PNG frame-capture DOM burn-in
    """
    t0 = time.time()
    requested_engine = str(engine or "hybrid").strip().lower()
    if requested_engine not in ("auto", "hyperframes", "generative", "hybrid", "ass", "dom"):
        raise ValueError(
            f"Unsupported render engine '{engine}'. "
            "Choose from: 'auto', 'hyperframes', 'generative', 'hybrid', 'ass', 'dom'."
        )

    norm_format = str(output_format or "mp4").strip().lower().lstrip(".")
    if norm_format not in ("mp4", "webm"):
        raise ValueError(f"Unsupported output_format '{output_format}'. Choose from: 'mp4', 'webm'.")

    hf_enabled = bool(isinstance(hyperframes_scene, dict) and hyperframes_scene.get("enabled"))
    gs_enabled = bool(isinstance(generative_scene, dict) and generative_scene.get("enabled"))
    if requested_engine == "auto":
        if hf_enabled and project_id:
            norm_engine = "hyperframes"
        elif gs_enabled and project_id:
            norm_engine = "generative"
        else:
            norm_engine = "hybrid"
    else:
        norm_engine = requested_engine

    if norm_format == "webm" and requested_engine != "auto" and norm_engine != "hyperframes":
        raise ValueError(
            f"output_format='webm' is only supported for engine='hyperframes' "
            f"(explicit engine='{requested_engine}' outputs MP4 only)."
        )

    if norm_engine in ("hyperframes", "generative") and not project_id:
        raise ValueError(f"`project_id` is required when `engine='{norm_engine}'`.")

    def _rewrite_webm_to_mp4(path_str: str) -> str:
        root_p, ext_p = os.path.splitext(path_str)
        if ext_p.lower() != ".webm":
            return path_str
        cand = f"{root_p}.mp4"
        if os.path.abspath(cand).lower() == os.path.abspath(source_video_path).lower():
            cand = f"{root_p}_captioned.mp4"
        return cand

    active_output_path = output_video_path
    if norm_engine != "hyperframes" and active_output_path.lower().endswith(".webm"):
        rewritten = _rewrite_webm_to_mp4(active_output_path)
        log_msg(
            "HYBRID-HEADLESS",
            f"Rewriting non-HyperFrames output container from WebM to MP4: '{active_output_path}' -> '{rewritten}'",
        )
        active_output_path = rewritten

    info = probe_media_full(source_video_path)
    probed_dur = float(info["duration"] or 0.0)
    norm_clips = normalize_export_clips(video_clips, probed_dur)
    effective_dur = round(sum(e - s for s, e in norm_clips), 4) if norm_clips else max(0.1, probed_dur)

    out_w = int(video_width) if (video_width and int(video_width) > 0) else int(info["width"] or 1080)
    out_h = int(video_height) if (video_height and int(video_height) > 0) else int(info["height"] or 1920)
    out_w = max(2, out_w & ~1)
    out_h = max(2, out_h & ~1)

    effective_fps = float(target_fps) if (target_fps and float(target_fps) > 0) else float(info["fps"] or 30.0)
    sanitized = sanitize_style(style or {})
    layout_mode = str(sanitized.get("layoutMode") or (style or {}).get("layoutMode") or "standard").strip().lower()
    has_grid_seg = any(
        isinstance(s, dict) and str(s.get("gridMode") or "").strip().lower() in ("grid", "custom")
        for s in (segments or [])
    )
    if norm_engine in ("ass", "dom") and (layout_mode in ("dynamic_grid", "ai_director") or has_grid_seg):
        log_msg(
            "HYBRID-HEADLESS",
            f"Auto-coercing engine '{norm_engine}' -> 'hybrid' because layoutMode='{layout_mode}' requires Canvas 2D rendering.",
        )
        norm_engine = "hybrid"

    clean_motion = (
        sanitize_motion_direction(motion_direction, {"duration": effective_dur})
        if isinstance(motion_direction, dict)
        else None
    )

    # Normalize Web UI percentage brightness/contrast (e.g. 100 -> 1.0) defensively
    def _norm_mult(val: Any) -> float:
        try:
            fv = float(val)
        except (TypeError, ValueError):
            return 1.0
        if not (fv > 0.0 and fv < 1e6):
            return 1.0
        return round(fv / 100.0, 4) if fv > 3.0 else round(fv, 4)

    eff_brightness = _norm_mult(brightness)
    eff_contrast = _norm_mult(contrast)

    # Extract custom emoji dictionary and emphasis keywords from project customKeywordRules
    custom_dict: Dict[str, str] = {}
    custom_emph: List[str] = []
    for rule in (custom_keyword_rules or []):
        if not isinstance(rule, dict):
            continue
        kw = str(rule.get("keyword") or "").strip().lower()
        if not kw:
            continue
        if rule.get("emoji"):
            custom_dict[kw] = str(rule["emoji"])
        if rule.get("isEmphasized") or rule.get("emphasize"):
            custom_emph.append(kw)

    os.makedirs(os.path.dirname(os.path.abspath(active_output_path)), exist_ok=True)
    temp_work_dir = tempfile.mkdtemp(prefix="autocaption_headless_render_")
    active_source = source_video_path
    active_clips = video_clips
    upscaled_used = False

    try:
        # Optional Real-ESRGAN AI Super-Resolution pre-pass
        if ai_upscale and not info["is_audio_only"]:
            if not is_upscaler_installed():
                raise RuntimeError(
                    "AI Super-Resolution requested (`ai_upscale=True`), but Real-ESRGAN is not installed. "
                    "Install it from the AutoCaption Export panel or run `upscaler.ensure_upscaler_ready()`."
                )
            upscale_input = source_video_path
            if norm_clips:
                trimmed_pre = os.path.join(temp_work_dir, "pre_trimmed.mp4")
                render_trimmed_clean_video(
                    source_video_path=source_video_path,
                    output_video_path=trimmed_pre,
                    video_clips=video_clips,
                    encoder_mode=encoder_mode,
                )
                upscale_input = trimmed_pre
                active_clips = None

            upscaled_path = os.path.join(temp_work_dir, "upscaled_source.mp4")
            target_up_w = out_w if video_width else None
            target_up_h = out_h if video_height else None
            log_msg("UPSCALER", f"Running AI Super-Resolution ({upscale_model}, {upscale_scale}x) before caption burn-in...")
            upscale_video(
                source_video_path=upscale_input,
                output_video_path=upscaled_path,
                scale=int(upscale_scale or 2),
                model_name=str(upscale_model or "realesr-animevideov3"),
                target_width=target_up_w,
                target_height=target_up_h,
                encoder_mode=encoder_mode,
            )
            active_source = upscaled_path
            up_info = probe_media_full(upscaled_path)
            if not video_width:
                out_w = max(2, int(up_info["width"]) & ~1)
            if not video_height:
                out_h = max(2, int(up_info["height"]) & ~1)
            upscaled_used = True

        overlay_stats: Optional[Dict[str, Any]] = None
        sfx_wav_path: Optional[str] = None
        fallback_from: Optional[str] = None
        fallback_error: Optional[str] = None
        hf_result: Optional[Dict[str, Any]] = None
        gen_result: Optional[Dict[str, Any]] = None

        if norm_engine == "hyperframes":
            try:
                hf_result = render_hyperframes_video(
                    source_video_path=active_source,
                    output_video_path=active_output_path,
                    project_id=project_id,
                    video_width=out_w,
                    video_height=out_h,
                    target_fps=target_fps,
                    draft=bool(draft),
                    output_format=norm_format,
                    hyperframes_scene=hyperframes_scene,
                )
            except Exception as hf_exc:
                if requested_engine != "auto":
                    raise
                log_msg("WARN", f"HyperFrames render failed under engine='auto'; falling back: {hf_exc}")
                fallback_from = "hyperframes"
                fallback_error = str(hf_exc)
                norm_engine = "generative" if gs_enabled else "hybrid"
                if os.path.exists(active_output_path):
                    try:
                        os.remove(active_output_path)
                    except OSError:
                        pass
                if active_output_path.lower().endswith(".webm"):
                    rewritten = _rewrite_webm_to_mp4(active_output_path)
                    log_msg(
                        "WARN",
                        f"Rewriting auto-fallback output path from WebM to MP4: '{active_output_path}' -> '{rewritten}'",
                    )
                    active_output_path = rewritten

        if norm_engine == "generative":
            try:
                gen_result = render_generative_video(
                    source_video_path=active_source,
                    output_video_path=active_output_path,
                    project_id=project_id,
                    video_width=out_w,
                    video_height=out_h,
                    target_fps=target_fps,
                    encoder_mode=encoder_mode,
                    video_quality=video_quality,
                    brightness=eff_brightness,
                    contrast=eff_contrast,
                    video_clips=active_clips,
                    generative_scene=generative_scene,
                    draft=bool(draft),
                )
            except Exception as gen_exc:
                if requested_engine != "auto":
                    raise
                log_msg("WARN", f"Generative render failed under engine='auto'; falling back to hybrid: {gen_exc}")
                if not fallback_from:
                    fallback_from = "generative"
                    fallback_error = str(gen_exc)
                else:
                    fallback_error = f"{fallback_error}; generative fallback failed: {gen_exc}"
                norm_engine = "hybrid"
                if os.path.exists(active_output_path):
                    try:
                        os.remove(active_output_path)
                    except OSError:
                        pass

        if norm_engine == "hybrid":
            overlay_webm = os.path.join(temp_work_dir, f"overlay_{uuid.uuid4().hex[:8]}.webm")
            overlay_stats = generate_transparent_caption_webm_headless(
                overlay_webm_path=overlay_webm,
                width=out_w,
                height=out_h,
                fps=effective_fps,
                duration=effective_dur,
                segments=segments or [],
                style=sanitized,
                custom_dictionary=custom_dict,
                custom_emphasis_keywords=custom_emph,
                is_audio_only=bool(info["is_audio_only"]),
                auto_build_dist=auto_build_dist,
                motion_direction=clean_motion,
            )
            if clean_motion and (clean_motion.get("audio") or {}).get("cutSfxEnabled"):
                sfx_candidate = os.path.join(temp_work_dir, f"director_sfx_{uuid.uuid4().hex[:8]}.wav")
                sfx_wav_path = generate_sfx_wav(clean_motion, effective_dur, sfx_candidate)

            render_hybrid_overlay_video(
                source_video_path=active_source,
                overlay_webm_path=overlay_webm,
                output_video_path=active_output_path,
                video_width=out_w,
                video_height=out_h,
                video_duration=effective_dur,
                encoder_mode=encoder_mode,
                video_quality=video_quality,
                brightness=eff_brightness,
                contrast=eff_contrast,
                target_fps=target_fps,
                video_clips=active_clips,
                sfx_wav_path=sfx_wav_path,
            )
        elif norm_engine == "ass":
            try:
                resolve_and_stage_font_for_render(
                    sanitized.get("fontFamily") or "",
                    sanitized.get("fontWeight") or "900",
                    sanitized.get("fontStyle") or "normal",
                )
            except Exception:
                pass
            render_captioned_video(
                source_video_path=active_source,
                output_video_path=active_output_path,
                segments=segments or [],
                style=sanitized,
                video_width=out_w,
                video_height=out_h,
                video_duration=effective_dur,
                encoder_mode=encoder_mode,
                brightness=eff_brightness,
                contrast=eff_contrast,
                target_fps=target_fps,
                video_quality=video_quality,
                video_clips=active_clips,
            )
        elif norm_engine == "dom":
            render_captioned_video_dom(
                source_video_path=active_source,
                output_video_path=active_output_path,
                segments=segments or [],
                style=sanitized,
                video_width=out_w,
                video_height=out_h,
                video_duration=effective_dur,
                encoder_mode=encoder_mode,
                brightness=eff_brightness,
                contrast=eff_contrast,
                target_fps=target_fps,
                video_quality=video_quality,
                video_clips=active_clips,
            )

        out_info = probe_media_full(active_output_path)
        elapsed_total = round(time.time() - t0, 2)
        engine_result = hf_result or gen_result
        actual_output_format = (
            str((hf_result or {}).get("output_format") or norm_format or "mp4").strip().lower()
            if norm_engine == "hyperframes"
            else "mp4"
        )
        result_payload: Dict[str, Any] = {
            "status": "completed",
            "engine": norm_engine,
            "draft": bool(draft),
            "output_format": actual_output_format,
            "output_path": os.path.abspath(active_output_path),
            "width": out_info["width"],
            "height": out_info["height"],
            "fps": out_info["fps"],
            "duration": out_info["duration"],
            "file_size_bytes": out_info["file_size_bytes"],
            "has_audio": out_info["has_audio"],
            "sfx_applied": bool(engine_result.get("sfx_applied")) if isinstance(engine_result, dict) else bool(sfx_wav_path),
            "ai_upscale_applied": upscaled_used,
            "elapsed_seconds": elapsed_total,
            **({"overlay": overlay_stats} if overlay_stats else {}),
        }
        if isinstance(hf_result, dict):
            for k in ("quality", "workers", "hyperframes_version", "workspace_dir", "composition_id"):
                if k in hf_result:
                    result_payload[k] = hf_result[k]
        if fallback_from:
            result_payload["fallback_from"] = fallback_from
            result_payload["fallback_error"] = fallback_error
        return result_payload
    finally:
        try:
            shutil.rmtree(temp_work_dir, ignore_errors=True)
        except Exception:
            pass
