"""
AutoCaption v5 Generative Scene Engine.

Renders bespoke, data-bound HTML/CSS/SVG/Canvas/GSAP `scene.html` compositions
deterministically via persistent headless Chromium over Chrome DevTools Protocol (CDP),
pipes transparent RGBA PNG frames directly into FFmpeg (`render_png_pipe_overlay_video`),
and provides mechanical DOM/WCAG/safe-zone/subject-zone linting plus source & composited
contact sheets for visual inspection.

CRITICAL STDIO HYGIENE:
  Never write debug prints to stdout. Always use `log_msg` -> stderr.
"""

from __future__ import annotations

import asyncio
import base64
import copy
import datetime
import http.server
import io
import json
import math
import mimetypes
import os
import re
import shutil
import socketserver
import struct
import subprocess
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import uuid
import zlib
from typing import Any, Callable, Dict, List, Optional, Tuple

import av
import imageio_ffmpeg
import numpy as np
import websockets

from dom_renderer import _kill_proc_tree, get_browser_executable
from font_library import build_font_faces_css, get_font_face_file
from project_store import (
    STORAGE_DIR,
    detect_aspect_ratio,
    get_project_dir,
    probe_media_full,
    require_project,
    resolve_project_source_path,
    save_project,
)
from renderer import (
    FONTS_DIR,
    _build_multi_clip_inputs_and_filter,
    get_video_stream_info,
    has_real_video_stream,
    normalize_export_clips,
    render_png_pipe_overlay_video,
)
from sfx_synthesizer import generate_sfx_wav
from transcriber import log_msg

VENDOR_DIR = os.path.join(STORAGE_DIR, "vendor")
os.makedirs(VENDOR_DIR, exist_ok=True)

SAFE_ZONES: Dict[str, Dict[str, float]] = {
    "9:16": {"top": 0.12, "bottom": 0.15, "left": 0.05, "right": 0.15, "lowerRightStartY": 0.45},
    "4:5": {"top": 0.08, "bottom": 0.10, "left": 0.05, "right": 0.05, "lowerRightStartY": 1.0},
    "1:1": {"top": 0.06, "bottom": 0.08, "left": 0.05, "right": 0.05, "lowerRightStartY": 1.0},
    "16:9": {"top": 0.05, "bottom": 0.10, "left": 0.05, "right": 0.05, "lowerRightStartY": 1.0},
}

VENDOR_LIBRARIES = ["/vendor/gsap.min.js", "/vendor/ac-runtime.js", "/vendor/ac-motion.js"]

# Tiny 3x5 pixel bitmap glyphs for crisp timestamp badges on contact sheets (no drawtext/PIL needed)
_GLYPHS_3X5: Dict[str, Tuple[int, ...]] = {
    "0": (7, 5, 5, 5, 7), "1": (2, 6, 2, 2, 7), "2": (7, 1, 7, 4, 7), "3": (7, 1, 7, 1, 7),
    "4": (5, 5, 7, 1, 1), "5": (7, 4, 7, 1, 7), "6": (7, 4, 7, 5, 7), "7": (7, 1, 1, 2, 2),
    "8": (7, 5, 7, 5, 7), "9": (7, 5, 7, 1, 7), ".": (0, 0, 0, 0, 2), "t": (2, 7, 2, 2, 3),
    "=": (0, 7, 0, 7, 0), "s": (3, 4, 2, 1, 6), "-": (0, 0, 7, 0, 0), " ": (0, 0, 0, 0, 0),
    "f": (3, 4, 7, 4, 4), ":": (0, 2, 0, 2, 0),
}


def _encode_png(arr: np.ndarray) -> bytes:
    """Encodes an HxWx3 (RGB) or HxWx4 (RGBA) uint8 array to PNG bytes without PIL."""
    if arr.ndim != 3 or arr.shape[2] not in (3, 4):
        raise ValueError(f"Expected HxWx3 or HxWx4 array, got {arr.shape}")
    h, w, c = arr.shape
    color_type = 6 if c == 4 else 2
    contiguous = np.ascontiguousarray(arr, dtype=np.uint8)
    raw = b"".join(b"\x00" + contiguous[y].tobytes() for y in range(h))

    def _chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, color_type, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", zlib.compress(raw, 6)) + _chunk(b"IEND", b"")


def _decode_png_rgba(png_bytes: bytes) -> np.ndarray:
    """Decodes PNG bytes into an HxWx4 uint8 RGBA numpy array via PyAV."""
    with av.open(io.BytesIO(png_bytes)) as container:
        frame = next(container.decode(video=0))
        return frame.to_ndarray(format="rgba")


def _probe_image_dims(file_path: str) -> Tuple[int, int]:
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    res = subprocess.run(
        [ffmpeg_exe, "-hide_banner", "-i", file_path],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=15,
    )
    out = res.stderr or ""
    for line in out.splitlines():
        if "Video:" in line:
            m = re.search(r",\s*(\d{2,5})x(\d{2,5})", line)
            if m:
                return int(m.group(1)), int(m.group(2))
    return 0, 0


def _map_timeline_t_to_source_t(t: float, clips: Optional[List[Tuple[float, float]]], source_dur: float) -> float:
    sec = max(0.0, float(t))
    if not clips:
        return min(max(0.0, source_dur - 0.001), sec) if source_dur > 0 else sec
    acc = 0.0
    for s, e in clips:
        d = max(0.0, e - s)
        if sec <= acc + d + 1e-6:
            return s + max(0.0, min(max(0.0, d - 0.001), sec - acc))
        acc += d
    last_s, last_e = clips[-1]
    return max(last_s, last_e - 0.001)


def _extract_source_frame_rgb(
    source_video_path: Optional[str],
    source_t: float,
    width: int,
    height: int,
    is_audio_only: bool = False,
) -> np.ndarray:
    """Extracts a single source video frame scaled/cropped to (width, height) as HxWx3 uint8 RGB."""
    if is_audio_only or not source_video_path or not os.path.isfile(source_video_path):
        bg = np.zeros((height, width, 3), dtype=np.uint8)
        bg[:, :] = (24, 28, 36)
        return bg

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    vf = (
        f"scale={width}:{height}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv,"
        f"crop={width}:{height}"
    )
    cmd = [
        ffmpeg_exe, "-hide_banner", "-loglevel", "error",
        "-ss", f"{max(0.0, source_t):.4f}",
        "-i", source_video_path,
        "-frames:v", "1",
        "-vf", vf,
        "-f", "rawvideo",
        "-pix_fmt", "rgb24",
        "pipe:1",
    ]
    res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20)
    expected = width * height * 3
    if res.returncode != 0 or len(res.stdout) < expected:
        # Retry from t=0 if seek hit EOF
        cmd[5] = "0.0000"
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20)
    if len(res.stdout) >= expected:
        return np.frombuffer(res.stdout[:expected], dtype=np.uint8).reshape((height, width, 3)).copy()
    return np.zeros((height, width, 3), dtype=np.uint8)


def compute_word_energies(
    source_video_path: Optional[str],
    segments: List[Dict[str, Any]],
    video_clips: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """
    Extracts 16kHz mono PCM via FFmpeg (honoring `video_clips` trim/concat if present),
    computes normalized 0.0..1.0 RMS loudness per word via NumPy, and populates
    `index` (sequential), `energy`, `word`, and `text` on every word dict.
    """
    enriched = copy.deepcopy(segments or [])
    flat_words: List[Dict[str, Any]] = []
    idx_counter = 0
    for seg in enriched:
        if not isinstance(seg, dict):
            continue
        words = seg.get("words") or []
        for w in words:
            if not isinstance(w, dict):
                continue
            txt = str(w.get("word") if w.get("word") is not None else (w.get("text") or ""))
            w["word"] = txt
            w["text"] = txt
            w["index"] = idx_counter
            w["energy"] = 0.0
            flat_words.append(w)
            idx_counter += 1

    if not flat_words or not source_video_path or not os.path.isfile(source_video_path):
        return enriched

    try:
        probed_dur, _, has_audio = get_video_stream_info(source_video_path)
    except Exception:
        return enriched

    if not has_audio:
        return enriched

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    sr = 16000
    clips = normalize_export_clips(video_clips, probed_dur)

    if clips:
        input_args, filter_parts, _, a_lbl = _build_multi_clip_inputs_and_filter(
            source_video_path, clips, has_video=False, has_audio=True
        )
        filter_parts.append(f"[{a_lbl}]aresample={sr},aformat=sample_fmts=s16:channel_layouts=mono[pcm_out]")
        cmd = [
            ffmpeg_exe, "-hide_banner", "-loglevel", "error",
            *input_args,
            "-filter_complex", "; ".join(filter_parts),
            "-map", "[pcm_out]",
            "-f", "s16le", "-ac", "1", "-ar", str(sr), "pipe:1",
        ]
    else:
        cmd = [
            ffmpeg_exe, "-hide_banner", "-loglevel", "error",
            "-i", source_video_path,
            "-vn", "-ac", "1", "-ar", str(sr), "-f", "s16le", "pipe:1",
        ]

    try:
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
        if res.returncode != 0 or not res.stdout:
            return enriched
        pcm_len = len(res.stdout) - (len(res.stdout) % 2)
        if pcm_len <= 0:
            return enriched
        samples = np.frombuffer(res.stdout[:pcm_len], dtype=np.int16).astype(np.float32) / 32768.0
    except Exception as exc:
        log_msg("WARN", f"compute_word_energies PCM extraction failed: {exc}")
        return enriched

    if samples.size == 0:
        return enriched

    rms_vals = np.zeros(len(flat_words), dtype=np.float32)
    for i, w in enumerate(flat_words):
        s_t = max(0.0, float(w.get("start", 0.0)))
        e_t = max(s_t + 0.02, float(w.get("end", s_t + 0.05)))
        i0 = max(0, min(samples.size - 1, int(round(s_t * sr))))
        i1 = max(i0 + 1, min(samples.size, int(round(e_t * sr))))
        seg_slice = samples[i0:i1]
        if seg_slice.size > 0:
            rms_vals[i] = float(np.sqrt(np.mean(seg_slice * seg_slice)))

    max_rms = float(np.max(rms_vals)) if rms_vals.size > 0 else 0.0
    if max_rms > 1e-6:
        norm_vals = np.clip(rms_vals / max_rms, 0.0, 1.0)
        for i, w in enumerate(flat_words):
            w["energy"] = round(float(norm_vals[i]), 3)

    return enriched


def _build_scene_context(proj: Dict[str, Any], width: Optional[int] = None, height: Optional[int] = None) -> Dict[str, Any]:
    src_path = resolve_project_source_path(proj)
    w = int(width or proj.get("videoWidth") or proj.get("width") or 1080)
    h = int(height or proj.get("videoHeight") or proj.get("height") or 1920)
    fps = float(proj.get("videoFps") or proj.get("fps") or 30.0)
    dur = float(proj.get("duration") or proj.get("sourceDuration") or 0.0)
    aspect = proj.get("aspectRatio") or detect_aspect_ratio(w, h)
    gs = proj.get("generativeScene") if isinstance(proj.get("generativeScene"), dict) else {}

    segs = compute_word_energies(src_path, proj.get("segments") or [], proj.get("videoClips"))
    flat_words = [w_obj for s in segs for w_obj in (s.get("words") or []) if isinstance(w_obj, dict)]

    return {
        "project_id": proj["id"],
        "title": proj.get("title") or "Untitled Project",
        "width": max(2, w & ~1),
        "height": max(2, h & ~1),
        "fps": fps,
        "duration": dur,
        "aspectRatio": aspect,
        "segments": segs,
        "words": flat_words,
        "fonts": list(gs.get("fonts") or []),
        "assets": list(gs.get("assets") or []),
        "subjectZones": list(gs.get("subjectZones") or []),
        "safeZones": SAFE_ZONES.get(aspect, SAFE_ZONES["9:16"]),
        "safeZonesAll": SAFE_ZONES,
        "audio": dict(gs.get("audio") or {}),
        "vendorLibraries": list(VENDOR_LIBRARIES),
    }


def _wrap_scene_html(raw_html: str, is_root_host: bool = False) -> str:
    """Injects host CSS reset, font stylesheet, bundled vendor scripts, and CDP harness into scene HTML."""
    head_inject = []
    if is_root_host:
        head_inject.append('<base href="/scene/">')
    head_inject.append(
        "<style data-ac-host-reset>"
        "html, body { margin: 0 !important; padding: 0 !important; overflow: hidden !important; "
        "background: transparent !important; background-color: transparent !important; }"
        "</style>"
    )
    head_inject.append('<link rel="stylesheet" href="/api/fonts/css">')
    if "gsap.min.js" not in raw_html:
        head_inject.append('<script src="/vendor/gsap.min.js"></script>')
    if "ac-runtime.js" not in raw_html:
        head_inject.append('<script src="/vendor/ac-runtime.js"></script>')
    if "ac-motion.js" not in raw_html:
        head_inject.append('<script src="/vendor/ac-motion.js"></script>')
    head_block = "\n".join(head_inject)

    harness_script = """<script data-ac-host-harness>
(function () {
  "use strict";
  function _parseAlpha(bg) {
    if (!bg || bg === "transparent") return 0;
    const m = String(bg).match(/rgba?\\([^)]*,\\s*([0-9.]+)\\s*\\)/i);
    if (m) return parseFloat(m[1]);
    return bg.startsWith("rgb(") ? 1 : 0;
  }
  function _effectiveOpacity(el) {
    let op = 1;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur);
      if (cs.display === "none" || cs.visibility === "hidden") return 0;
      op *= parseFloat(cs.opacity || "1");
      if (op <= 0.01) return 0;
      cur = cur.parentElement;
    }
    return op;
  }
  function _effectiveBg(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const bg = getComputedStyle(cur).backgroundColor;
      const a = _parseAlpha(bg);
      if (a > 0.05) return bg;
      cur = cur.parentElement;
    }
    return "rgba(0, 0, 0, 0)";
  }
  window.__acInit = async function () {
    const resp = await fetch("/api/scene/context.json", { cache: "no-store" });
    const ctx = await resp.json();
    window.__AC_CTX__ = ctx;
    document.documentElement.style.width = ctx.width + "px";
    document.documentElement.style.height = ctx.height + "px";
    if (document.body) {
      document.body.style.width = ctx.width + "px";
      document.body.style.height = ctx.height + "px";
    }
    await document.fonts.ready;
    if (Array.isArray(ctx.fonts) && ctx.fonts.length) {
      await Promise.allSettled(
        ctx.fonts.map((fam) => document.fonts.load('400 48px "' + String(fam).replace(/"/g, '\\"') + '"'))
      );
      await document.fonts.ready;
    }
    if (typeof window.initScene === "function") {
      await window.initScene(ctx);
    }
    await Promise.allSettled(
      Array.from(document.images).map((img) => {
        if (img.complete) {
          return typeof img.decode === "function" ? img.decode().catch(() => {}) : Promise.resolve();
        }
        return new Promise((resolve) => {
          img.addEventListener("load", () => {
            if (typeof img.decode === "function") img.decode().catch(() => {}).then(resolve);
            else resolve();
          }, { once: true });
          img.addEventListener("error", resolve, { once: true });
        });
      })
    );
    await document.fonts.ready;
    await window.acRuntime.doubleRaf();
    return {
      ok: true,
      width: ctx.width,
      height: ctx.height,
      fontsLoaded: document.fonts.size,
      imageCount: document.images.length
    };
  };
  window.__acRenderAt = async function (t, stateOverride) {
    const ctx = window.__AC_CTX__ || {};
    const fps = Number(ctx.fps || 30);
    const seg = window.acRuntime.getSegmentAt(ctx, t);
    const word = window.acRuntime.getWordAt(ctx, t);
    const state = stateOverride || {
      frame: Math.round(t * fps),
      fps: fps,
      duration: Number(ctx.duration || 0),
      activeSegment: seg,
      activeWord: word,
      wordProgress: window.acRuntime.wordProgress(word, t),
      segments: ctx.segments || []
    };
    window.acRuntime.seekTime(t);
    if (typeof window.renderAt === "function") {
      await window.renderAt(t, state);
    }
    if (document.documentElement) void document.documentElement.offsetHeight;
    window.acRuntime.seekTime(t);
    await window.acRuntime.doubleRaf();
    return true;
  };
  window.__acLintFrame = function () {
    const videos = document.querySelectorAll("video").length;
    const audios = document.querySelectorAll("audio").length;
    const brokenImages = Array.from(document.images)
      .filter((img) => !img.complete || img.naturalWidth === 0)
      .map((img) => ({ src: img.getAttribute("src") || img.src || "", alt: img.alt || "" }));
    const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
    const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : "transparent";
    const rootOpaque = _parseAlpha(htmlBg) > 0.05 || _parseAlpha(bodyBg) > 0.05;

    const textItems = [];
    const seenEls = new Set();
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || "").trim();
      if (!txt) continue;
      const el = node.parentElement;
      if (!el || seenEls.has(el)) continue;
      const tag = (el.tagName || "").toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") continue;
      seenEls.add(el);
      const op = _effectiveOpacity(el);
      if (op <= 0.01) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      const cs = getComputedStyle(el);
      textItems.push({
        text: (el.innerText || txt).trim().slice(0, 120),
        x: Math.round(rect.left * 10) / 10,
        y: Math.round(rect.top * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
        fontSize: Math.round(parseFloat(cs.fontSize || "0") * 10) / 10,
        color: cs.color,
        backgroundColor: _effectiveBg(el),
        opacity: Math.round(op * 1000) / 1000,
        fontFamily: cs.fontFamily,
        fontWeight: cs.fontWeight,
        isDecorative: (el.dataset && el.dataset.decorative === "true") || el.getAttribute("aria-hidden") === "true"
      });
    }

    const opaqueBoxes = [];
    const allEls = (document.body || document.documentElement).querySelectorAll("*");
    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      const tag = (el.tagName || "").toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE") continue;
      const op = _effectiveOpacity(el);
      if (op <= 0.05) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      const cs = getComputedStyle(el);
      const bgAlpha = _parseAlpha(cs.backgroundColor);
      if (bgAlpha >= 0.15 || tag === "IMG" || tag === "CANVAS" || tag === "SVG") {
        opaqueBoxes.push({
          tag: tag.toLowerCase(),
          x: Math.round(rect.left * 10) / 10,
          y: Math.round(rect.top * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10
        });
      }
    }

    return {
      videoCount: videos,
      audioCount: audios,
      brokenImages: brokenImages,
      rootOpaque: rootOpaque,
      textItems: textItems,
      opaqueBoxes: opaqueBoxes
    };
  };
})();
</script>"""

    out = raw_html
    if re.search(r"<head[^>]*>", out, re.IGNORECASE):
        out = re.sub(r"(<head[^>]*>)", lambda m: m.group(1) + "\n" + head_block, out, count=1, flags=re.IGNORECASE)
    elif re.search(r"<html[^>]*>", out, re.IGNORECASE):
        out = re.sub(r"(<html[^>]*>)", lambda m: m.group(1) + "\n<head>\n" + head_block + "\n</head>", out, count=1, flags=re.IGNORECASE)
    else:
        out = f"<!doctype html><html><head>{head_block}</head><body>{out}</body></html>"

    if re.search(r"</body>", out, re.IGNORECASE):
        out = re.sub(r"</body>", lambda _: harness_script + "\n</body>", out, count=1, flags=re.IGNORECASE)
    else:
        out = out + "\n" + harness_script
    return out


class _ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        import sys
        _, exc_value, _ = sys.exc_info()
        if isinstance(exc_value, (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, OSError)):
            return
        log_msg("WARN", f"Generative HTTP server error from {client_address}: {exc_value}")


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


def _start_scene_server(
    project_dir: str,
    scene_html_path: str,
    context_payload: Dict[str, Any],
) -> Tuple[_ThreadingHTTPServer, int]:
    ctx_bytes = json.dumps(context_payload, ensure_ascii=False).encode("utf-8")
    fonts_list = context_payload.get("fonts") or None
    fonts_css_bytes = build_font_faces_css(fonts_list if fonts_list else None).encode("utf-8")

    with open(scene_html_path, "r", encoding="utf-8") as f:
        raw_scene_html = f.read()
    wrapped_scene_bytes = _wrap_scene_html(raw_scene_html, is_root_host=False).encode("utf-8")
    wrapped_host_bytes = _wrap_scene_html(raw_scene_html, is_root_host=True).encode("utf-8")

    class GenerativeSceneHandler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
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

        def _serve_file(self, fpath: Optional[str]) -> None:
            if not fpath or not os.path.isfile(fpath):
                self._send_bytes(404, b"Not Found", "text/plain")
                return
            ctype, _ = mimetypes.guess_type(fpath)
            low = fpath.lower()
            if low.endswith(".js"):
                ctype = "application/javascript; charset=utf-8"
            elif low.endswith(".css"):
                ctype = "text/css; charset=utf-8"
            elif low.endswith(".html"):
                ctype = "text/html; charset=utf-8"
            elif low.endswith(".otf"):
                ctype = "font/otf"
            elif low.endswith(".ttf"):
                ctype = "font/ttf"
            elif low.endswith(".svg"):
                ctype = "image/svg+xml"
            elif not ctype:
                ctype = "application/octet-stream"
            try:
                with open(fpath, "rb") as fp:
                    self._send_bytes(200, fp.read(), ctype)
            except OSError:
                self._send_bytes(404, b"Unreadable", "text/plain")

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "*")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path

            if path == "/favicon.ico":
                self.send_response(204)
                self.send_header("Content-Length", "0")
                self.send_header("Connection", "close")
                self.end_headers()
                return
            if path == "/host":
                self._send_bytes(200, wrapped_host_bytes, "text/html; charset=utf-8")
                return
            if path == "/scene/__host.html":
                self._send_bytes(200, wrapped_scene_bytes, "text/html; charset=utf-8")
                return
            if path == "/api/scene/context.json":
                self._send_bytes(200, ctx_bytes, "application/json; charset=utf-8")
                return
            if path == "/api/fonts/css":
                qs = urllib.parse.parse_qs(parsed.query or "")
                if qs.get("families"):
                    req_fams = [x.strip() for x in qs["families"][0].split(",") if x.strip()]
                    css_bytes = build_font_faces_css(req_fams or None).encode("utf-8")
                    self._send_bytes(200, css_bytes, "text/css; charset=utf-8")
                else:
                    self._send_bytes(200, fonts_css_bytes, "text/css; charset=utf-8")
                return
            if path.startswith("/api/fonts/file/"):
                face_id = urllib.parse.unquote(path[len("/api/fonts/file/"):]).strip("/")
                info = get_font_face_file(face_id)
                if not info:
                    self._send_bytes(404, b"Font face not found", "text/plain")
                    return
                fpath, media_type, _ = info
                try:
                    with open(fpath, "rb") as fp:
                        self._send_bytes(200, fp.read(), media_type)
                except OSError:
                    self._send_bytes(404, b"Font unreadable", "text/plain")
                return
            if path.startswith("/static/fonts/"):
                self._serve_file(_resolve_safe_subpath(FONTS_DIR, path[len("/static/fonts/"):]))
                return
            if path.startswith("/vendor/"):
                self._serve_file(_resolve_safe_subpath(VENDOR_DIR, path[len("/vendor/"):]))
                return
            if path.startswith("/scene/"):
                self._serve_file(_resolve_safe_subpath(project_dir, path[len("/scene/"):]))
                return
            if path.startswith("/assets/"):
                self._serve_file(_resolve_safe_subpath(os.path.join(project_dir, "assets"), path[len("/assets/"):]))
                return
            self._send_bytes(404, b"Not Found", "text/plain")

    server = _ThreadingHTTPServer(("127.0.0.1", 0), GenerativeSceneHandler)
    port = server.server_address[1]
    srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
    srv_thread.start()
    return server, port


class _CDPBrowserSession:
    """Persistent headless Chrome session over CDP via `websockets` (with `max_size=None`)."""

    def __init__(self, host_url: str, width: int, height: int):
        self.host_url = host_url
        self.width = max(2, int(width) & ~1)
        self.height = max(2, int(height) & ~1)
        self.proc: Optional[subprocess.Popen] = None
        self.temp_profile = tempfile.mkdtemp(prefix="autocaption_gen_cdp_")
        self.stderr_log_path = os.path.join(self.temp_profile, "chrome_stderr.log")
        self.stderr_file = None
        self.ws = None
        self.session_id: Optional[str] = None
        self._cmd_id = 0
        self.js_errors: List[str] = []
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def __enter__(self) -> "_CDPBrowserSession":
        self._loop = asyncio.new_event_loop()
        try:
            self._loop.run_until_complete(self._start())
        except Exception:
            self.__exit__(None, None, None)
            raise
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        try:
            if self._loop and self.ws:
                try:
                    self._loop.run_until_complete(self.ws.close())
                except Exception:
                    pass
                self.ws = None
        finally:
            if self._loop:
                try:
                    pending = asyncio.all_tasks(self._loop)
                    for task in pending:
                        task.cancel()
                    if pending:
                        self._loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
                    self._loop.run_until_complete(self._loop.shutdown_asyncgens())
                except Exception:
                    pass
                try:
                    self._loop.close()
                except Exception:
                    pass
                self._loop = None
            if self.proc is not None:
                _kill_proc_tree(self.proc)
                self.proc = None
            if self.stderr_file is not None:
                try:
                    self.stderr_file.close()
                except Exception:
                    pass
                self.stderr_file = None
            shutil.rmtree(self.temp_profile, ignore_errors=True)

    def _launch_chrome_and_get_browser_ws(self) -> str:
        browser_exe = get_browser_executable()
        cmd = [
            browser_exe,
            "--headless=new",
            "--remote-debugging-port=0",
            "--remote-allow-origins=*",
            "--disable-gpu-vsync",
            "--run-all-compositor-stages-before-draw",
            "--hide-scrollbars",
            "--mute-audio",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-extensions",
            "--disable-sync",
            f"--user-data-dir={self.temp_profile}",
            f"--window-size={self.width},{self.height}",
        ]
        self.stderr_file = open(self.stderr_log_path, "wb")
        self.proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=self.stderr_file,
        )

        active_port_file = os.path.join(self.temp_profile, "DevToolsActivePort")
        deadline = time.time() + 20.0
        while time.time() < deadline:
            if self.proc.poll() is not None:
                tail = ""
                try:
                    self.stderr_file.flush()
                    with open(self.stderr_log_path, "rb") as rf:
                        tail = rf.read()[-1500:].decode("utf-8", errors="replace")
                except Exception:
                    pass
                raise RuntimeError(f"Headless Chrome exited early ({self.proc.returncode}):\n{tail}")
            if os.path.isfile(active_port_file):
                try:
                    with open(active_port_file, "r", encoding="utf-8") as f:
                        lines = [ln.strip() for ln in f.read().splitlines() if ln.strip()]
                    if len(lines) >= 2 and lines[0].isdigit():
                        return f"ws://127.0.0.1:{int(lines[0])}{lines[1]}"
                except OSError:
                    pass
            try:
                with open(self.stderr_log_path, "rb") as rf:
                    txt = rf.read().decode("utf-8", errors="replace")
                m = re.search(r"DevTools listening on (ws://127\.0\.0\.1:\d+/devtools/browser/\S+)", txt)
                if m:
                    return m.group(1)
            except OSError:
                pass
            time.sleep(0.05)

        raise TimeoutError("Timed out waiting for headless Chrome DevToolsActivePort.")

    async def _send(self, method: str, params: Optional[Dict[str, Any]] = None, use_session: bool = True) -> Dict[str, Any]:
        self._cmd_id += 1
        cid = self._cmd_id
        payload: Dict[str, Any] = {"id": cid, "method": method}
        if params is not None:
            payload["params"] = params
        if use_session and self.session_id:
            payload["sessionId"] = self.session_id
        await self.ws.send(json.dumps(payload))

        while True:
            raw = await self.ws.recv()
            msg = json.loads(raw)
            if "id" in msg and msg["id"] == cid:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method} error: {msg['error']}")
                return msg.get("result") or {}
            # Record runtime/console errors from async CDP events
            evt_method = msg.get("method")
            evt_params = msg.get("params") or {}
            if evt_method == "Runtime.exceptionThrown":
                det = evt_params.get("exceptionDetails") or {}
                exc_obj = det.get("exception") or {}
                desc = exc_obj.get("description") or det.get("text") or "Uncaught JS exception"
                self.js_errors.append(str(desc))
            elif evt_method == "Runtime.consoleAPICalled" and evt_params.get("type") == "error":
                args = evt_params.get("args") or []
                msg_txt = " ".join(str(a.get("value") or a.get("description") or "") for a in args).strip()
                if msg_txt:
                    self.js_errors.append(f"console.error: {msg_txt}")
            elif evt_method == "Log.entryAdded":
                entry = evt_params.get("entry") or {}
                if entry.get("level") == "error":
                    self.js_errors.append(f"browser.log: {entry.get('text') or ''}")

    async def _eval(self, expr: str, await_promise: bool = True) -> Any:
        res = await self._send(
            "Runtime.evaluate",
            {
                "expression": expr,
                "awaitPromise": bool(await_promise),
                "returnByValue": True,
            },
        )
        if "exceptionDetails" in res:
            det = res["exceptionDetails"]
            exc_obj = det.get("exception") or {}
            desc = exc_obj.get("description") or det.get("text") or "JS evaluation error"
            self.js_errors.append(str(desc))
            raise RuntimeError(f"Scene JS error: {desc}")
        return (res.get("result") or {}).get("value")

    async def _start(self) -> None:
        browser_ws_url = self._launch_chrome_and_get_browser_ws()
        self.ws = await websockets.connect(browser_ws_url, max_size=None)
        target_res = await self._send(
            "Target.createTarget",
            {"url": "about:blank"},
            use_session=False,
        )
        target_id = target_res["targetId"]
        attach_res = await self._send(
            "Target.attachToTarget",
            {"targetId": target_id, "flatten": True},
            use_session=False,
        )
        self.session_id = attach_res["sessionId"]

        await self._send("Page.enable")
        await self._send("Runtime.enable")
        await self._send("Log.enable")
        await self._send(
            "Emulation.setDeviceMetricsOverride",
            {"width": self.width, "height": self.height, "deviceScaleFactor": 1, "mobile": False},
        )
        await self._send(
            "Emulation.setDefaultBackgroundColorOverride",
            {"color": {"r": 0, "g": 0, "b": 0, "a": 0}},
        )
        await self._send("Page.navigate", {"url": self.host_url})

        load_deadline = time.time() + 20.0
        while time.time() < load_deadline:
            ready = await self._eval("document.readyState === 'complete' && typeof window.__acInit === 'function'", await_promise=False)
            if ready:
                break
            await asyncio.sleep(0.05)
        await self._eval("window.__acInit()", await_promise=True)

    def render_frame_png(self, t: float, with_lint: bool = False) -> Tuple[bytes, Optional[Dict[str, Any]]]:
        async def _step():
            await self._eval(f"window.__acRenderAt({float(t):.6f})", await_promise=True)
            shot = await self._send("Page.captureScreenshot", {"format": "png", "optimizeForSpeed": True})
            png_bytes = base64.b64decode(shot["data"])
            lint_data = None
            if with_lint:
                lint_data = await self._eval("window.__acLintFrame()", await_promise=False)
            return png_bytes, lint_data

        return self._loop.run_until_complete(_step())


def _parse_css_rgba(color_str: str) -> Tuple[int, int, int, float]:
    s = str(color_str or "").strip()
    if not s or s.lower() == "transparent":
        return 0, 0, 0, 0.0
    m = re.match(r"rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)", s, re.I)
    if m:
        r = max(0, min(255, int(round(float(m.group(1))))))
        g = max(0, min(255, int(round(float(m.group(2))))))
        b = max(0, min(255, int(round(float(m.group(3))))))
        a = max(0.0, min(1.0, float(m.group(4)))) if m.group(4) is not None else 1.0
        return r, g, b, a
    return 255, 255, 255, 1.0


def _relative_luminance(rgb: Tuple[float, float, float]) -> float:
    def _chan(v: float) -> float:
        c = max(0.0, min(1.0, v / 255.0))
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * _chan(rgb[0]) + 0.7152 * _chan(rgb[1]) + 0.0722 * _chan(rgb[2])


def _wcag_contrast(fg_rgb: Tuple[float, float, float], bg_rgb: Tuple[float, float, float]) -> float:
    l1 = _relative_luminance(fg_rgb)
    l2 = _relative_luminance(bg_rgb)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def _boxes_overlap(a: Tuple[float, float, float, float], b: Tuple[float, float, float, float]) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix0 = max(ax, bx)
    iy0 = max(ay, by)
    ix1 = min(ax + aw, bx + bw)
    iy1 = min(ay + ah, by + bh)
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    return (ix1 - ix0) * (iy1 - iy0)


def register_scene_asset_file(
    project_id: str,
    asset_id: str,
    file_path: str,
    role: str = "plate",
    description: str = "",
) -> Dict[str, Any]:
    """
    Validates, converts/downscales (max(w, h) <= 2048px) via FFmpeg into
    `projects/<pid>/assets/<asset_id>.png`. When a HyperFrames workspace or
    `hyperframesScene` exists, also copies directly into
    `projects/<pid>/hyperframes/assets/media/<asset_id>.png`, updates
    `project["hyperframesScene"]["assets"]`, and returns `hyperframes_url`
    alongside `url`. Updates `project["generativeScene"]["assets"]` when
    already present or when no HyperFrames scene/workspace is active.
    """
    proj = require_project(project_id)
    src = os.path.abspath(os.path.normpath(os.path.expanduser(str(file_path or "").strip())))
    if not os.path.isfile(src):
        raise FileNotFoundError(f"Asset file not found: {src}")

    clean_id = re.sub(r"[^a-zA-Z0-9_-]", "_", str(asset_id or "").strip()).strip("_")
    if not clean_id:
        raise ValueError(f"Invalid asset_id: {asset_id!r}")

    norm_role = str(role or "plate").strip().lower()
    if norm_role not in ("plate", "surface", "card_art"):
        norm_role = "plate"

    pdir = get_project_dir(proj["id"])
    assets_dir = os.path.join(pdir, "assets")
    os.makedirs(assets_dir, exist_ok=True)
    dest_path = os.path.join(assets_dir, f"{clean_id}.png")

    w, h = _probe_image_dims(src)
    needs_resize = max(w, h) > 2048 or w <= 0 or h <= 0
    needs_convert = os.path.splitext(src)[1].lower() != ".png"

    if needs_resize or needs_convert:
        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
        # Allow odd single-frame PNG dimensions by using -1 when not video-encoding
        vf = "scale='if(gte(iw,ih),min(2048,iw),-1)':'if(gte(iw,ih),-1,min(2048,ih))'"
        cmd = [ffmpeg_exe, "-y", "-hide_banner", "-loglevel", "error", "-i", src, "-vf", vf, "-frames:v", "1", dest_path]
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        if res.returncode != 0 or not os.path.isfile(dest_path):
            err = (res.stderr or b"").decode("utf-8", errors="replace")[-600:]
            raise RuntimeError(f"Failed to process scene asset '{src}': {err}")
    else:
        if os.path.abspath(src) != os.path.abspath(dest_path):
            shutil.copy2(src, dest_path)

    final_w, final_h = _probe_image_dims(dest_path)
    if final_w <= 0 or final_h <= 0:
        raise RuntimeError(f"Registered asset '{dest_path}' is not a valid image.")

    asset_record = {
        "asset_id": clean_id,
        "url": f"./assets/{clean_id}.png",
        "file": f"assets/{clean_id}.png",
        "role": norm_role,
        "width": final_w,
        "height": final_h,
        "description": str(description or "").strip(),
    }

    now_iso = datetime.datetime.now().isoformat()
    hf_dir = os.path.join(pdir, "hyperframes")
    has_hf_scene = isinstance(proj.get("hyperframesScene"), dict)
    has_hf_workspace = os.path.isdir(hf_dir)
    hf_active = has_hf_scene or has_hf_workspace

    result_record = dict(asset_record)

    if hf_active:
        hf_media_dir = os.path.join(hf_dir, "assets", "media")
        os.makedirs(hf_media_dir, exist_ok=True)
        hf_dest_path = os.path.join(hf_media_dir, f"{clean_id}.png")
        if os.path.abspath(dest_path) != os.path.abspath(hf_dest_path):
            shutil.copy2(dest_path, hf_dest_path)

        hf_url = f"./assets/media/{clean_id}.png"
        hf_record = {
            **asset_record,
            "url": hf_url,
            "file": f"assets/media/{clean_id}.png",
        }
        hf = dict(proj.get("hyperframesScene") or {}) if has_hf_scene else {}
        hf.setdefault("schemaVersion", "autocaption.hyperframes.v1")
        hf.setdefault("enabled", False)
        hf.setdefault("workspaceDir", os.path.abspath(hf_dir))
        hf.setdefault("entryFile", "index.html")
        hf.setdefault("version", 0)
        hf_assets = [a for a in (hf.get("assets") or []) if isinstance(a, dict) and a.get("asset_id") != clean_id]
        hf_assets.append(hf_record)
        hf["assets"] = hf_assets
        hf["updatedAt"] = now_iso
        proj["hyperframesScene"] = hf
        result_record["hyperframes_url"] = hf_url

    has_existing_gs = isinstance(proj.get("generativeScene"), dict)
    if has_existing_gs or not hf_active:
        gs = dict(proj.get("generativeScene") or {})
        gs.setdefault("schemaVersion", "autocaption.generative_scene.v5")
        gs.setdefault("enabled", False)
        gs.setdefault("entryFile", "scene.html")
        gs.setdefault("version", 1)
        assets_list = [a for a in (gs.get("assets") or []) if isinstance(a, dict) and a.get("asset_id") != clean_id]
        assets_list.append(asset_record)
        gs["assets"] = assets_list
        gs["updatedAt"] = now_iso
        proj["generativeScene"] = gs

    save_project(proj)

    return result_record


def _default_sample_timestamps(proj: Dict[str, Any], count: int = 5) -> List[float]:
    dur = max(0.2, float(proj.get("duration") or proj.get("sourceDuration") or 2.0))
    segs = proj.get("segments") or []
    pts = [0.05]
    if segs:
        pts.append(max(0.0, float(segs[0].get("start", 0.1)) + 0.08))
        mid_seg = segs[len(segs) // 2]
        pts.append(max(0.0, float(mid_seg.get("start", dur * 0.5)) + 0.08))
    if dur > 0.4:
        for frac in (0.25, 0.5, 0.75, 0.9):
            pts.append(round(dur * frac, 3))
    uniq = sorted({round(max(0.0, min(dur - 0.02, p)), 3) for p in pts})
    if len(uniq) > count:
        step = (len(uniq) - 1) / float(max(1, count - 1))
        uniq = [uniq[int(round(i * step))] for i in range(count)]
    return uniq


def run_scene_smoke_and_lint(
    project_id: str,
    sample_timestamps: Optional[List[float]] = None,
) -> Dict[str, Any]:
    """
    Runs headless Chromium CDP smoke check + mechanical DOM Layout Linter across sample timestamps:
    checks zero <video>, broken <img>, opaque root, JS runtime/console errors,
    text < 44px (scaled by W/1080), safe-zone breaches, subjectZones overlaps,
    and WCAG 2.1 contrast < 4.5:1 against real source video frame RGB pixels.
    """
    proj = require_project(project_id)
    pdir = get_project_dir(proj["id"])
    gs = proj.get("generativeScene") if isinstance(proj.get("generativeScene"), dict) else {}
    entry_file = str(gs.get("entryFile") or "scene.html")
    scene_path = os.path.join(pdir, entry_file)
    if not os.path.isfile(scene_path):
        raise FileNotFoundError(f"Generative scene HTML not found: {scene_path}")

    ctx = _build_scene_context(proj)
    w, h = ctx["width"], ctx["height"]
    scale_ref = w / 1080.0
    min_font_px = round(44.0 * scale_ref, 2)
    aspect = ctx["aspectRatio"]
    sz = SAFE_ZONES.get(aspect, SAFE_ZONES["9:16"])

    ts_list = [float(t) for t in sample_timestamps] if sample_timestamps else _default_sample_timestamps(proj, count=5)
    src_path = resolve_project_source_path(proj)
    is_audio_only = (not src_path) or (not has_real_video_stream(src_path))
    probed_dur = float(proj.get("sourceDuration") or proj.get("duration") or 0.0)
    clips = normalize_export_clips(proj.get("videoClips"), probed_dur) if src_path else None

    errors: List[str] = []
    warnings: List[str] = []
    frame_reports: List[Dict[str, Any]] = []
    subject_zones = ctx.get("subjectZones") or []

    server, port = _start_scene_server(pdir, scene_path, ctx)
    try:
        host_url = f"http://127.0.0.1:{port}/scene/__host.html"
        with _CDPBrowserSession(host_url, w, h) as session:
            for t in ts_list:
                png_bytes, lint_data = session.render_frame_png(t, with_lint=True)
                lint_data = lint_data or {}
                overlay_rgba = _decode_png_rgba(png_bytes)
                if overlay_rgba.shape[0] != h or overlay_rgba.shape[1] != w:
                    ys = (np.arange(h) * (overlay_rgba.shape[0] / float(h))).astype(np.int32)
                    xs = (np.arange(w) * (overlay_rgba.shape[1] / float(w))).astype(np.int32)
                    overlay_rgba = overlay_rgba[ys[:, None], xs[None, :]]

                src_t = _map_timeline_t_to_source_t(t, clips, probed_dur)
                src_rgb = _extract_source_frame_rgb(src_path, src_t, w, h, is_audio_only=is_audio_only)
                composited_rgb = _alpha_composite(src_rgb, overlay_rgba)
                is_full_cutaway = float(np.mean(overlay_rgba[:, :, 3] >= 230)) >= 0.85

                if lint_data.get("videoCount", 0) > 0:
                    errors.append(f"t={t:.2f}s: Forbidden <video> element detected ({lint_data['videoCount']}).")
                if lint_data.get("audioCount", 0) > 0:
                    warnings.append(f"t={t:.2f}s: <audio> element detected; use generativeScene.audio.cues for SFX.")
                for brk in lint_data.get("brokenImages") or []:
                    errors.append(f"t={t:.2f}s: Broken <img> asset '{brk.get('src')}'.")
                if lint_data.get("rootOpaque"):
                    errors.append(f"t={t:.2f}s: Root html/body has opaque background; must stay transparent.")

                for item in lint_data.get("textItems") or []:
                    txt_label = str(item.get("text") or "")[:32]
                    x, y = float(item.get("x", 0)), float(item.get("y", 0))
                    bw, bh = float(item.get("width", 0)), float(item.get("height", 0))
                    fs = float(item.get("fontSize", 0))
                    is_dec = bool(item.get("isDecorative", False))

                    if not is_dec and fs < (min_font_px - 0.1):
                        errors.append(
                            f"t={t:.2f}s: Text '{txt_label}' fontSize={fs}px is below {min_font_px}px floor."
                        )

                    # Safe-zone check for reading text
                    if not is_dec:
                        top_px = sz["top"] * h
                        bot_px = (1.0 - sz["bottom"]) * h
                        left_px = sz["left"] * w
                        right_px = (1.0 - sz["right"]) * w
                        if y < top_px - 1.0 or (y + bh) > bot_px + 1.0 or x < left_px - 1.0:
                            errors.append(
                                f"t={t:.2f}s: Text '{txt_label}' breaches {aspect} safe zone at ({x:.0f},{y:.0f},{bw:.0f}x{bh:.0f})."
                            )
                        elif (y + bh) > (sz.get("lowerRightStartY", 1.0) * h) and (x + bw) > right_px + 1.0:
                            errors.append(
                                f"t={t:.2f}s: Text '{txt_label}' breaches lower-right UI rail on {aspect} at x+w={x+bw:.0f}>{right_px:.0f}."
                            )
                        elif sz.get("lowerRightStartY", 1.0) >= 1.0 and (x + bw) > (1.0 - sz["right"]) * w + 1.0:
                            errors.append(
                                f"t={t:.2f}s: Text '{txt_label}' breaches right safe zone on {aspect}."
                            )

                    # WCAG 2.1 contrast check against CSS background or actual composited backing pixels
                    fg_r, fg_g, fg_b, fg_a = _parse_css_rgba(item.get("color", ""))
                    bg_r, bg_g, bg_b, bg_a = _parse_css_rgba(item.get("backgroundColor", ""))

                    x0 = max(0, min(w - 1, int(math.floor(x))))
                    y0 = max(0, min(h - 1, int(math.floor(y))))
                    x1 = max(x0 + 1, min(w, int(math.ceil(x + bw))))
                    y1 = max(y0 + 1, min(h, int(math.ceil(y + bh))))

                    if bg_a >= 0.99:
                        eff_bg = (float(bg_r), float(bg_g), float(bg_b))
                    else:
                        patch_comp = composited_rgb[y0:y1, x0:x1]
                        patch_alpha = overlay_rgba[y0:y1, x0:x1, 3]
                        if patch_comp.size > 0:
                            fg_vec = np.array([fg_r, fg_g, fg_b], dtype=np.float32)
                            dist_to_fg = np.linalg.norm(patch_comp.astype(np.float32) - fg_vec, axis=2)
                            bg_mask = (patch_alpha < 38) | (dist_to_fg >= 40.0)
                            if np.any(bg_mask):
                                mean_bg = np.mean(patch_comp[bg_mask], axis=0)
                            else:
                                mean_bg = np.mean(patch_comp, axis=(0, 1))
                            eff_bg = (float(mean_bg[0]), float(mean_bg[1]), float(mean_bg[2]))
                        else:
                            eff_bg = (128.0, 128.0, 128.0)

                    eff_fg = (
                        fg_r * fg_a + eff_bg[0] * (1.0 - fg_a),
                        fg_g * fg_a + eff_bg[1] * (1.0 - fg_a),
                        fg_b * fg_a + eff_bg[2] * (1.0 - fg_a),
                    )
                    ratio = _wcag_contrast(eff_fg, eff_bg)
                    if not is_dec and ratio < 4.5:
                        errors.append(
                            f"t={t:.2f}s: Text '{txt_label}' WCAG contrast {ratio:.2f}:1 is below 4.5:1."
                        )

                    # Subject zones overlap check for text (only during passthrough, not full-frame cutaways)
                    if not is_full_cutaway:
                        for sz_item in subject_zones:
                            if not isinstance(sz_item, dict):
                                continue
                            t0_z = float(sz_item.get("t0", 0.0))
                            t1_z = float(sz_item.get("t1", 1e9))
                            box = sz_item.get("box")
                            if t0_z <= t <= t1_z and isinstance(box, (list, tuple)) and len(box) == 4:
                                ov = _boxes_overlap((x, y, bw, bh), (float(box[0]), float(box[1]), float(box[2]), float(box[3])))
                                if ov > 0.0:
                                    errors.append(
                                        f"t={t:.2f}s: Text '{txt_label}' overlaps subjectZone box {list(box)}."
                                    )

                # Subject zones overlap check for non-text elements using actual rendered alpha pixels (passthrough only)
                if not is_full_cutaway:
                    for obox in lint_data.get("opaqueBoxes") or []:
                        ox, oy, ow, oh = float(obox["x"]), float(obox["y"]), float(obox["width"]), float(obox["height"])
                        for sz_item in subject_zones:
                            if not isinstance(sz_item, dict):
                                continue
                            t0_z = float(sz_item.get("t0", 0.0))
                            t1_z = float(sz_item.get("t1", 1e9))
                            box = sz_item.get("box")
                            if t0_z <= t <= t1_z and isinstance(box, (list, tuple)) and len(box) == 4:
                                bx, by, bw_z, bh_z = float(box[0]), float(box[1]), float(box[2]), float(box[3])
                                ix0 = max(0, min(w, int(math.floor(max(ox, bx)))))
                                iy0 = max(0, min(h, int(math.floor(max(oy, by)))))
                                ix1 = max(0, min(w, int(math.ceil(min(ox + ow, bx + bw_z)))))
                                iy1 = max(0, min(h, int(math.ceil(min(oy + oh, by + bh_z)))))
                                if ix1 > ix0 and iy1 > iy0:
                                    ov_alpha = overlay_rgba[iy0:iy1, ix0:ix1, 3]
                                    if ov_alpha.size > 0 and float(np.mean(ov_alpha >= 38)) > 0.02:
                                        errors.append(
                                            f"t={t:.2f}s: Opaque <{obox['tag']}> overlaps subjectZone box {list(box)}."
                                        )

                frame_reports.append({
                    "t": t,
                    "isCutaway": is_full_cutaway,
                    "textCount": len(lint_data.get("textItems") or []),
                    "brokenImages": len(lint_data.get("brokenImages") or []),
                    "videoCount": lint_data.get("videoCount", 0),
                })

            for js_err in session.js_errors:
                errors.append(f"JS runtime error: {js_err}")
    finally:
        server.shutdown()
        server.server_close()

    dedup_errors = list(dict.fromkeys(errors))
    dedup_warnings = list(dict.fromkeys(warnings))
    return {
        "ok": len(dedup_errors) == 0,
        "errors": dedup_errors,
        "warnings": dedup_warnings,
        "lint": {"frames": frame_reports, "minFontPx": min_font_px, "aspectRatio": aspect},
        "sample_timestamps": ts_list,
        "checked_fonts": ctx.get("fonts") or [],
    }


def _draw_rect_outline(canvas: np.ndarray, x: int, y: int, w: int, h: int, color: Tuple[int, int, int], thickness: int = 2) -> None:
    ch, cw, _ = canvas.shape
    x0 = max(0, min(cw - 1, x))
    y0 = max(0, min(ch - 1, y))
    x1 = max(x0 + 1, min(cw, x + w))
    y1 = max(y0 + 1, min(ch, y + h))
    t = max(1, thickness)
    canvas[y0:min(y1, y0 + t), x0:x1] = color
    canvas[max(y0, y1 - t):y1, x0:x1] = color
    canvas[y0:y1, x0:min(x1, x0 + t)] = color
    canvas[y0:y1, max(x0, x1 - t):x1] = color


def _draw_safe_zone_guides(frame: np.ndarray, aspect: str) -> None:
    h, w, _ = frame.shape
    sz = SAFE_ZONES.get(aspect, SAFE_ZONES["9:16"])
    top_y = int(round(sz["top"] * h))
    bot_y = int(round((1.0 - sz["bottom"]) * h))
    left_x = int(round(sz["left"] * w))
    right_x = int(round((1.0 - sz["right"]) * w))
    lr_y = int(round(sz.get("lowerRightStartY", 1.0) * h))

    # Subtle red tint in unsafe top/bottom bands + cyan safe inner frame
    frame[:top_y] = (frame[:top_y].astype(np.float32) * 0.72 + np.array([180, 30, 30], dtype=np.float32) * 0.28).astype(np.uint8)
    frame[bot_y:] = (frame[bot_y:].astype(np.float32) * 0.72 + np.array([180, 30, 30], dtype=np.float32) * 0.28).astype(np.uint8)
    if lr_y < bot_y:
        frame[lr_y:bot_y, right_x:] = (
            frame[lr_y:bot_y, right_x:].astype(np.float32) * 0.72 + np.array([180, 110, 20], dtype=np.float32) * 0.28
        ).astype(np.uint8)
    _draw_rect_outline(frame, left_x, top_y, max(4, right_x - left_x), max(4, bot_y - top_y), (56, 189, 248), thickness=max(2, w // 360))


def _draw_label_badge(canvas: np.ndarray, text: str, x: int = 8, y: int = 8, scale: int = 2) -> None:
    ch, cw, _ = canvas.shape
    s = max(1, scale)
    pad = 4 * s
    bw = min(cw - x, len(text) * 4 * s + pad * 2)
    bh = min(ch - y, 5 * s + pad * 2)
    if bw <= 0 or bh <= 0:
        return
    canvas[y:y + bh, x:x + bw] = (12, 16, 24)
    cx = x + pad
    cy = y + pad
    for ch_char in text.lower():
        glyph = _GLYPHS_3X5.get(ch_char, _GLYPHS_3X5[" "])
        for row_idx, row_bits in enumerate(glyph):
            for col_idx in range(3):
                if (row_bits >> (2 - col_idx)) & 1:
                    py0 = cy + row_idx * s
                    px0 = cx + col_idx * s
                    if py0 + s <= ch and px0 + s <= cw:
                        canvas[py0:py0 + s, px0:px0 + s] = (248, 250, 252)
        cx += 4 * s


def _next_versioned_preview_path(previews_dir: str, prefix: str) -> str:
    os.makedirs(previews_dir, exist_ok=True)
    existing = []
    for fn in os.listdir(previews_dir):
        m = re.match(rf"^{re.escape(prefix)}_v(\d+)\.png$", fn)
        if m:
            existing.append(int(m.group(1)))
    next_v = (max(existing) + 1) if existing else 1
    return os.path.join(previews_dir, f"{prefix}_v{next_v}.png")


def _alpha_composite(bg_rgb: np.ndarray, fg_rgba: np.ndarray) -> np.ndarray:
    alpha = fg_rgba[:, :, 3:4].astype(np.float32) / 255.0
    comp = fg_rgba[:, :, :3].astype(np.float32) * alpha + bg_rgb.astype(np.float32) * (1.0 - alpha)
    return np.clip(comp, 0, 255).astype(np.uint8)


def _resize_rgb(arr: np.ndarray, target_w: int, target_h: int) -> np.ndarray:
    h, w, _ = arr.shape
    if w == target_w and h == target_h:
        return arr
    ys = (np.arange(target_h) * (h / float(target_h))).astype(np.int32)
    xs = (np.arange(target_w) * (w / float(target_w))).astype(np.int32)
    return arr[ys[:, None], xs[None, :]]


def render_contact_sheet_image(
    project_id: str,
    overlay: bool = False,
    mode: str = "grid",
    timestamps: Optional[List[float]] = None,
    around_t: Optional[float] = None,
    step_frames: int = 2,
    cols: int = 4,
    rows: int = 3,
    include_safe_zones: bool = True,
    hero_timestamps: Optional[List[float]] = None,
) -> Dict[str, Any]:
    """
    Generates a contact sheet (source-only, composited grid, or 8-frame transition strip)
    in `projects/<pid>/previews/`, honoring `videoClips` time mapping.
    """
    proj = require_project(project_id)
    pdir = get_project_dir(proj["id"])
    previews_dir = os.path.join(pdir, "previews")
    os.makedirs(previews_dir, exist_ok=True)

    w = max(2, int(proj.get("videoWidth") or proj.get("width") or 1080) & ~1)
    h = max(2, int(proj.get("videoHeight") or proj.get("height") or 1920) & ~1)
    fps = max(1.0, float(proj.get("videoFps") or proj.get("fps") or 30.0))
    dur = max(0.2, float(proj.get("duration") or proj.get("sourceDuration") or 2.0))
    aspect = proj.get("aspectRatio") or detect_aspect_ratio(w, h)

    src_path = resolve_project_source_path(proj)
    is_audio_only = (not src_path) or (not has_real_video_stream(src_path))
    probed_dur = float(proj.get("sourceDuration") or dur)
    clips = normalize_export_clips(proj.get("videoClips"), probed_dur) if src_path else None

    norm_mode = str(mode or "grid").strip().lower()
    if norm_mode == "transition":
        eff_cols, eff_rows = 4, 2
        center_t = float(around_t if around_t is not None else (dur * 0.5))
        step_s = max(1, int(step_frames or 2)) / fps
        ts_list = [round(max(0.0, min(dur - 0.01, center_t + (i - 3.5) * step_s)), 4) for i in range(8)]
    else:
        norm_mode = "grid"
        eff_cols = max(1, int(cols or 4))
        eff_rows = max(1, int(rows or 3))
        total_cells = eff_cols * eff_rows
        if timestamps:
            ts_list = [round(max(0.0, min(dur - 0.01, float(t))), 4) for t in timestamps[:total_cells]]
        else:
            ts_list = [
                round((i + 0.5) * dur / float(total_cells), 4)
                for i in range(total_cells)
            ]

    gs = proj.get("generativeScene") if isinstance(proj.get("generativeScene"), dict) else {}
    entry_file = str(gs.get("entryFile") or "scene.html")
    scene_path = os.path.join(pdir, entry_file)

    overlay_frames: Dict[float, np.ndarray] = {}
    hero_list = [round(max(0.0, min(dur - 0.01, float(ht))), 4) for ht in (hero_timestamps or [])]
    all_render_ts = list(dict.fromkeys(ts_list + (hero_list if overlay else [])))

    if overlay:
        if not os.path.isfile(scene_path):
            raise FileNotFoundError(f"Cannot render overlay contact sheet: '{scene_path}' not found.")
        ctx = _build_scene_context(proj, w, h)
        server, port = _start_scene_server(pdir, scene_path, ctx)
        try:
            host_url = f"http://127.0.0.1:{port}/scene/__host.html"
            with _CDPBrowserSession(host_url, w, h) as session:
                for t in all_render_ts:
                    png_bytes, _ = session.render_frame_png(t, with_lint=False)
                    overlay_frames[t] = _decode_png_rgba(png_bytes)
        finally:
            server.shutdown()
            server.server_close()

    # Build tile dimensions keeping sheet readable (~1440px max width)
    tile_w = max(180, min(360, int(round(1440 / float(eff_cols)))))
    tile_h = max(180, int(round(tile_w * (h / float(w)))))
    gap = 6
    sheet_w = eff_cols * tile_w + (eff_cols + 1) * gap
    sheet_h = eff_rows * tile_h + (eff_rows + 1) * gap
    sheet = np.full((sheet_h, sheet_w, 3), 16, dtype=np.uint8)

    hero_paths: List[str] = []
    comp_cache: Dict[float, np.ndarray] = {}

    for t in all_render_ts:
        src_t = _map_timeline_t_to_source_t(t, clips, probed_dur)
        bg = _extract_source_frame_rgb(src_path, src_t, w, h, is_audio_only=is_audio_only)
        comp = _alpha_composite(bg, overlay_frames[t]) if (overlay and t in overlay_frames) else bg
        comp_cache[t] = comp

    for idx, t in enumerate(ts_list):
        r = idx // eff_cols
        c = idx % eff_cols
        if r >= eff_rows:
            break
        tile_full = comp_cache[t].copy()
        if include_safe_zones:
            _draw_safe_zone_guides(tile_full, aspect)
        tile_small = _resize_rgb(tile_full, tile_w, tile_h)
        _draw_label_badge(tile_small, f"t={t:.2f}s", x=6, y=6, scale=2)
        y0 = gap + r * (tile_h + gap)
        x0 = gap + c * (tile_w + gap)
        sheet[y0:y0 + tile_h, x0:x0 + tile_w] = tile_small

    if not overlay:
        out_path = os.path.join(previews_dir, "source_sheet.png")
    elif norm_mode == "transition":
        out_path = _next_versioned_preview_path(previews_dir, "transition")
    else:
        out_path = _next_versioned_preview_path(previews_dir, "contact_sheet")

    with open(out_path, "wb") as f:
        f.write(_encode_png(sheet))

    if overlay and hero_list:
        for h_idx, ht in enumerate(hero_list, start=1):
            hp = _next_versioned_preview_path(previews_dir, f"hero_{h_idx}")
            with open(hp, "wb") as f:
                f.write(_encode_png(comp_cache[ht]))
            hero_paths.append(os.path.abspath(hp))

    if isinstance(proj.get("generativeScene"), dict):
        proj["generativeScene"]["lastContactSheet"] = os.path.abspath(out_path)
        proj["generativeScene"]["updatedAt"] = datetime.datetime.now().isoformat()
        save_project(proj)

    return {
        "status": "rendered",
        "project_id": proj["id"],
        "path": os.path.abspath(out_path),
        "overlay": bool(overlay),
        "mode": norm_mode,
        "timestamps": ts_list,
        "hero_paths": hero_paths,
        "cols": eff_cols,
        "rows": eff_rows,
        "width": sheet_w,
        "height": sheet_h,
    }


def render_generative_video(
    source_video_path: str,
    output_video_path: str,
    project_id: str,
    *,
    video_width: Optional[int] = None,
    video_height: Optional[int] = None,
    target_fps: Optional[float] = None,
    encoder_mode: str = "gpu_nvenc",
    video_quality: str = "crf18",
    brightness: float = 1.0,
    contrast: float = 1.0,
    video_clips: Optional[List[Dict[str, Any]]] = None,
    generative_scene: Optional[Dict[str, Any]] = None,
    draft: bool = False,
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
    is_cancelled: Optional[Callable[[], bool]] = None,
) -> Dict[str, Any]:
    """
    Renders a project's generative `scene.html` frame-by-frame via persistent CDP Chrome
    and pipes RGBA PNG frames directly into FFmpeg (`render_png_pipe_overlay_video`).
    """
    t0 = time.time()
    proj = require_project(project_id)
    pdir = get_project_dir(proj["id"])
    gs = generative_scene if isinstance(generative_scene, dict) else (proj.get("generativeScene") or {})
    entry_file = str(gs.get("entryFile") or "scene.html")
    scene_path = os.path.join(pdir, entry_file)
    if not os.path.isfile(scene_path):
        raise FileNotFoundError(f"Generative scene HTML not found: {scene_path}")

    info = probe_media_full(source_video_path)
    probed_dur = float(info["duration"] or 0.0)
    clips_arg = video_clips if video_clips is not None else proj.get("videoClips")
    norm_clips = normalize_export_clips(clips_arg, probed_dur)
    effective_dur = round(sum(e - s for s, e in norm_clips), 4) if norm_clips else max(0.1, probed_dur)

    base_w = int(video_width or proj.get("videoWidth") or info["width"] or 1080)
    base_h = int(video_height or proj.get("videoHeight") or info["height"] or 1920)
    if draft:
        out_w = max(2, (base_w // 2) & ~1)
        out_h = max(2, (base_h // 2) & ~1)
        eff_quality = "crf26"
    else:
        out_w = max(2, base_w & ~1)
        out_h = max(2, base_h & ~1)
        eff_quality = video_quality

    effective_fps = float(target_fps) if (target_fps and float(target_fps) > 0) else float(info["fps"] or proj.get("videoFps") or 30.0)
    total_frames = max(1, int(round(effective_dur * effective_fps)))

    ctx = _build_scene_context(proj, out_w, out_h)
    ctx["fps"] = effective_fps
    ctx["duration"] = effective_dur

    temp_sfx_dir = tempfile.mkdtemp(prefix="autocaption_gen_sfx_")
    sfx_wav_path: Optional[str] = None
    audio_cfg = gs.get("audio") if isinstance(gs.get("audio"), dict) else {}
    if audio_cfg.get("cutSfxEnabled"):
        cand_wav = os.path.join(temp_sfx_dir, f"gen_sfx_{uuid.uuid4().hex[:8]}.wav")
        sfx_wav_path = generate_sfx_wav(audio_cfg, effective_dur, cand_wav)

    server, port = _start_scene_server(pdir, scene_path, ctx)
    try:
        host_url = f"http://127.0.0.1:{port}/scene/__host.html"

        def feed_frames(stdin_stream) -> None:
            with _CDPBrowserSession(host_url, out_w, out_h) as session:
                for f_idx in range(total_frames):
                    if is_cancelled and is_cancelled():
                        break
                    t_sec = f_idx / effective_fps
                    png_bytes, _ = session.render_frame_png(t_sec, with_lint=False)
                    stdin_stream.write(png_bytes)

        render_png_pipe_overlay_video(
            source_video_path=source_video_path,
            feed_frames_fn=feed_frames,
            output_video_path=output_video_path,
            video_width=out_w,
            video_height=out_h,
            video_duration=effective_dur,
            encoder_mode=encoder_mode,
            video_quality=eff_quality,
            brightness=brightness,
            contrast=contrast,
            target_fps=effective_fps,
            video_clips=clips_arg,
            sfx_wav_path=sfx_wav_path,
            progress_callback=progress_callback,
            is_cancelled=is_cancelled,
        )
    finally:
        server.shutdown()
        server.server_close()
        shutil.rmtree(temp_sfx_dir, ignore_errors=True)

    out_info = probe_media_full(output_video_path)
    return {
        "status": "completed",
        "engine": "generative",
        "draft": bool(draft),
        "output_path": os.path.abspath(output_video_path),
        "width": out_info["width"],
        "height": out_info["height"],
        "fps": out_info["fps"],
        "duration": out_info["duration"],
        "file_size_bytes": out_info["file_size_bytes"],
        "has_audio": out_info["has_audio"],
        "sfx_applied": bool(sfx_wav_path),
        "elapsed_seconds": round(time.time() - t0, 2),
    }
