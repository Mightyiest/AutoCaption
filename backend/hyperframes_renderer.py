"""
AutoCaption HyperFrames v0.10.15 Runtime Bridge & Workspace Engine.

Manages isolated per-project HyperFrames workspaces (`projects/<id>/hyperframes/`),
stages local Built-in / Adobe CC / Windows PC fonts with relative `@font-face` CSS,
generates synchronous `director_context.js` + `director_context.json` + `hyperframes.json`
+ starter `index.html`, runs `hyperframes check --json` / `snapshot` (contact sheets),
and renders final MP4/WebM via `hyperframes render` using direct `[node_exe, entry_mjs, ...]`
subprocess execution (no `shell=True`).

CRITICAL STDIO HYGIENE:
  Never write debug output to stdout (`print()`). Always use `log_msg` -> stderr.
"""

from __future__ import annotations

import hashlib
import html as html_lib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from typing import Any, Dict, List, Optional, Tuple

import imageio_ffmpeg
import numpy as np

from caption_ops import (
    get_edited_duration,
    is_timeline_edited,
    normalize_segments,
    normalize_video_clips,
    project_source_segments_to_timeline,
)
from font_library import BUILTIN_FONT_MAP, FONTS_DIR, get_font_catalog, get_font_face_file
import generative_renderer as gr
from project_store import (
    detect_aspect_ratio,
    get_project_dir,
    probe_media_full,
    require_project,
    resolve_project_source_path,
)
from renderer import has_real_video_stream, render_trimmed_clean_video
from transcriber import log_msg

HYPERFRAMES_SCHEMA_VERSION = "autocaption.hyperframes.v1"

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
VENDOR_DIR = os.path.join(BASE_DIR, "storage", "vendor")
HYPERFRAMES_MJS_PATH = os.path.join(BASE_DIR, "node_modules", "hyperframes", "bin", "hyperframes.mjs")

_VENDOR_FILES = ("gsap.min.js", "ac-runtime.js", "ac-motion.js", "ac-hf-bridge.js")
_VENDOR_MIN_ALIASES = {"ac-runtime.js": "ac-runtime.min.js"}
_GENERIC_CSS_FONTS = {
    "sans-serif",
    "serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
    "emoji",
    "math",
    "fangsong",
}


def _find_node_executable() -> Optional[str]:
    node = shutil.which("node")
    if node and os.path.isfile(node):
        return os.path.abspath(node)
    if os.name == "nt":
        candidates = [
            os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "nodejs", "node.exe"),
            os.path.join(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), "nodejs", "node.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "nodejs", "node.exe"),
        ]
        for cand in candidates:
            if cand and os.path.isfile(cand):
                return os.path.abspath(cand)
    return None


def find_hyperframes_cli() -> Optional[List[str]]:
    """Resolves `[node_exe, backend/node_modules/hyperframes/bin/hyperframes.mjs]` (fallback `hyperframes`)."""
    node_exe = _find_node_executable()
    if node_exe and os.path.isfile(HYPERFRAMES_MJS_PATH):
        return [node_exe, os.path.abspath(HYPERFRAMES_MJS_PATH)]
    hf_bin = shutil.which("hyperframes")
    if hf_bin and os.path.isfile(hf_bin):
        return [os.path.abspath(hf_bin)]
    return None


def _run_hf_cli(
    args: List[str],
    *,
    cwd: Optional[str] = None,
    timeout: int = 120,
) -> subprocess.CompletedProcess:
    cli = find_hyperframes_cli()
    if not cli:
        raise FileNotFoundError(
            "HyperFrames CLI not found. Expected node + backend/node_modules/hyperframes/bin/hyperframes.mjs."
        )
    cmd = [*cli, *args]
    env = os.environ.copy()
    env.setdefault("HYPERFRAMES_SKIP_SKILLS", "1")
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    if ffmpeg_exe and os.path.isfile(ffmpeg_exe):
        env.setdefault("HYPERFRAMES_FFMPEG_PATH", ffmpeg_exe)
    return subprocess.run(
        cmd,
        cwd=cwd or BASE_DIR,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
        timeout=timeout,
    )


def _extract_json_payload(raw_text: str) -> Any:
    txt = (raw_text or "").strip()
    if not txt:
        return None
    try:
        return json.loads(txt)
    except Exception:
        pass
    first_brace = txt.find("{")
    last_brace = txt.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        try:
            return json.loads(txt[first_brace : last_brace + 1])
        except Exception:
            pass
    return None


_HF_ENV_CACHE: Optional[Dict[str, Any]] = None


def check_hyperframes_env(refresh: bool = False) -> Dict[str, Any]:
    """Checks HyperFrames CLI availability, version, and `doctor` diagnostics (process-cached)."""
    global _HF_ENV_CACHE
    if not refresh and _HF_ENV_CACHE is not None:
        cached = dict(_HF_ENV_CACHE)
        if isinstance(cached.get("cli"), list):
            cached["cli"] = list(cached["cli"])
        return cached

    cli = find_hyperframes_cli()
    if not cli:
        result: Dict[str, Any] = {
            "available": False,
            "cli": None,
            "version": None,
            "doctor_ok": False,
            "doctor_output": "HyperFrames CLI binary or Node.js runtime not found.",
        }
        _HF_ENV_CACHE = dict(result)
        return result

    version: Optional[str] = None
    try:
        ver_res = _run_hf_cli(["--version"], timeout=20)
        ver_raw = (ver_res.stdout or ver_res.stderr or "").strip()
        if ver_res.returncode == 0 and ver_raw:
            version = ver_raw.splitlines()[-1].strip()
    except Exception as exc:
        log_msg("WARN", f"HyperFrames --version failed: {exc}")

    doctor_ok = False
    doctor_output = ""
    try:
        doc_res = _run_hf_cli(["doctor", "--json"], timeout=45)
        raw_out = (doc_res.stdout or "").strip()
        parsed = _extract_json_payload(raw_out)
        if isinstance(parsed, dict) and "ok" in parsed:
            doctor_ok = bool(parsed.get("ok"))
            doctor_output = raw_out
        else:
            doc_plain = _run_hf_cli(["doctor"], timeout=45)
            doctor_ok = doc_plain.returncode == 0
            doctor_output = ((doc_plain.stdout or "") + "\n" + (doc_plain.stderr or "")).strip()
    except Exception as exc:
        doctor_output = f"HyperFrames doctor error: {exc}"
        log_msg("WARN", doctor_output)

    result = {
        "available": bool(cli and version),
        "cli": list(cli),
        "version": version,
        "doctor_ok": doctor_ok,
        "doctor_output": doctor_output,
    }
    _HF_ENV_CACHE = dict(result)
    return dict(result)


def _normalize_requested_font_name(raw: str) -> str:
    s = str(raw or "").strip()
    if "," in s:
        s = s.split(",", 1)[0].strip()
    s = s.strip("'\"").strip()
    return s


def stage_fonts_for_hyperframes(fonts: Optional[List[str]], fonts_dir: str) -> Dict[str, Any]:
    """
    Resolves Built-in, Adobe CC, and Windows PC fonts via `font_library`,
    copies font face files into `fonts_dir`, and emits `fonts.css` with relative
    `url('./<filename>')` and `font-display: block`.
    """
    abs_fonts_dir = os.path.abspath(fonts_dir)
    os.makedirs(abs_fonts_dir, exist_ok=True)
    css_path = os.path.join(abs_fonts_dir, "fonts.css")

    catalog = get_font_catalog(refresh=False)
    all_families = catalog.get("families") or []
    fam_by_lower: Dict[str, Dict[str, Any]] = {}
    for entry in all_families:
        name = str(entry.get("name") or "").strip()
        if name:
            fam_by_lower[name.lower()] = entry

    if fonts is None:
        target_names = list(BUILTIN_FONT_MAP.keys())
    else:
        seen_req = set()
        target_names = []
        for item in fonts:
            norm = _normalize_requested_font_name(item)
            if not norm or norm.lower() in _GENERIC_CSS_FONTS:
                continue
            key = norm.lower()
            if key not in seen_req:
                seen_req.add(key)
                target_names.append(norm)

    staged_families: List[str] = []
    missing_families: List[str] = []
    css_rules: List[str] = []
    face_count = 0
    copied_files: Dict[str, str] = {}

    for req_name in target_names:
        fam_lower = req_name.lower()
        fam_entry = fam_by_lower.get(fam_lower)

        # Fallback: direct builtin map lookup in case catalog skipped missing or renamed faces
        face_records: List[Dict[str, Any]] = []
        if fam_entry:
            for f in fam_entry.get("faces") or []:
                fid = str(f.get("face_id") or "")
                info = get_font_face_file(fid) if fid else None
                src_path = info[0] if info else None
                if src_path and os.path.isfile(src_path):
                    ext = os.path.splitext(src_path)[1].lower() or ".ttf"
                    if f.get("source") == "builtin":
                        dest_name = os.path.basename(src_path)
                    else:
                        dest_name = info[2] if (info and info[2]) else f"{fid}{ext}"
                    face_records.append(
                        {
                            "src_path": src_path,
                            "dest_name": dest_name,
                            "weight": str(f.get("weight") or "400"),
                            "style": str(f.get("style") or "normal"),
                            "is_variable": bool(f.get("is_variable", False)),
                        }
                    )
        elif req_name in BUILTIN_FONT_MAP:
            for weight_str, style_str, fname, _ass_name in BUILTIN_FONT_MAP[req_name]["files"]:
                fpath = os.path.join(FONTS_DIR, fname)
                if os.path.isfile(fpath):
                    face_records.append(
                        {
                            "src_path": fpath,
                            "dest_name": fname,
                            "weight": weight_str,
                            "style": style_str,
                            "is_variable": False,
                        }
                    )

        if not face_records:
            missing_families.append(req_name)
            continue

        normal_faces = [r for r in face_records if r["style"] == "normal"]
        italic_faces = [r for r in face_records if r["style"] == "italic"]
        safe_fam = req_name.replace("'", "\\'")

        staged_any_for_family = False
        for rec in face_records:
            src_path = rec["src_path"]
            dest_name = rec["dest_name"]
            # Guard filename collision across different source paths
            existing_src = copied_files.get(dest_name)
            if existing_src and os.path.abspath(existing_src) != os.path.abspath(src_path):
                stem, ext = os.path.splitext(dest_name)
                digest = hashlib.sha1(src_path.encode("utf-8")).hexdigest()[:8]
                dest_name = f"{stem}_{digest}{ext}"

            dest_path = os.path.join(abs_fonts_dir, dest_name)
            try:
                if (not os.path.isfile(dest_path)) or (os.path.getsize(dest_path) != os.path.getsize(src_path)):
                    shutil.copy2(src_path, dest_path)
                copied_files[dest_name] = src_path
            except OSError as exc:
                log_msg("WARN", f"Failed copying font face '{src_path}' -> '{dest_path}': {exc}")
                continue

            ext = os.path.splitext(dest_name)[1].lower()
            fmt = "opentype" if ext == ".otf" else ("woff2" if ext == ".woff2" else "truetype")
            style_decl = rec["style"]
            same_style_count = len(italic_faces) if style_decl == "italic" else len(normal_faces)
            if rec["is_variable"] or same_style_count == 1:
                weight_decl = "100 900"
            else:
                weight_decl = rec["weight"]

            css_rules.append(
                f"@font-face {{\n"
                f"  font-family: '{safe_fam}';\n"
                f"  font-weight: {weight_decl};\n"
                f"  font-style: {style_decl};\n"
                f"  font-display: block;\n"
                f"  src: url('./{dest_name}') format('{fmt}');\n"
                f"}}"
            )
            face_count += 1
            staged_any_for_family = True

        if staged_any_for_family:
            staged_families.append(req_name)
        else:
            missing_families.append(req_name)

    with open(css_path, "w", encoding="utf-8") as f:
        f.write("\n".join(css_rules) + ("\n" if css_rules else ""))

    return {
        "fonts_dir": abs_fonts_dir,
        "css_path": css_path,
        "staged_families": staged_families,
        "missing_families": missing_families,
        "face_count": face_count,
    }


def _copy_or_link_file(src_path: str, dest_path: str) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(dest_path)), exist_ok=True)
    if os.path.abspath(src_path) == os.path.abspath(dest_path):
        return
    if os.path.isfile(dest_path) and os.path.getsize(dest_path) == os.path.getsize(src_path):
        return
    if os.path.exists(dest_path):
        try:
            os.remove(dest_path)
        except OSError:
            pass
    try:
        os.link(src_path, dest_path)
    except OSError:
        shutil.copy2(src_path, dest_path)


def _remux_or_copy_source_video(src_path: str, dest_path: str) -> None:
    ext = os.path.splitext(src_path)[1].lower()
    if ext in (".mp4", ".m4v"):
        _copy_or_link_file(src_path, dest_path)
        return
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        src_path,
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        dest_path,
    ]
    res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    if res.returncode != 0 or not os.path.isfile(dest_path):
        _copy_or_link_file(src_path, dest_path)


def _build_starter_index_html(
    *,
    title: str,
    width: int,
    height: int,
    fps: float,
    duration: float,
    primary_font: str,
    has_source_video: bool,
    has_source_audio: bool,
    first_caption: str,
    source_audio_url: Optional[str] = None,
) -> str:
    fps_val = int(round(fps)) if abs(fps - round(fps)) < 1e-4 else round(fps, 3)
    dur_val = round(max(0.2, duration), 3)
    safe_title = html_lib.escape(title or "AutoCaption HyperFrames Scene")
    safe_font = primary_font.replace("'", "\\'")
    safe_initial_text = html_lib.escape(first_caption or title or "AutoCaption")

    if has_source_video:
        audio_attr = 'data-has-audio="true"' if has_source_audio else "muted"
        video_tag = (
            f'      <video id="source-video" class="clip" src="./assets/source_video.mp4" '
            f'data-start="0" data-duration="{dur_val}" data-track-index="0" '
            f'playsinline {audio_attr}></video>\n'
        )
    elif has_source_audio and source_audio_url:
        safe_audio_url = html_lib.escape(source_audio_url, quote=True)
        video_tag = (
            f'      <audio id="source-audio" class="clip" src="{safe_audio_url}" '
            f'data-start="0" data-duration="{dur_val}" data-track-index="0"></audio>\n'
        )
    else:
        video_tag = ""

    bg_css = "#0b101b" if not has_source_video else "#000000"
    font_size_px = max(44, int(round(56 * (min(width, height) / 1080.0))))

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_title}</title>
  <link rel="stylesheet" href="./assets/fonts/fonts.css" />
  <script src="./assets/director_context.js"></script>
  <script src="./assets/vendor/gsap.min.js"></script>
  <script src="./assets/vendor/ac-runtime.min.js"></script>
  <script src="./assets/vendor/ac-motion.js"></script>
  <script src="./assets/vendor/ac-hf-bridge.js"></script>
  <style>
    * {{ box-sizing: border-box; }}
    html, body {{
      margin: 0;
      padding: 0;
      width: {width}px;
      height: {height}px;
      overflow: hidden;
      background: {bg_css};
      font-family: '{safe_font}', 'Inter', sans-serif;
    }}
    #root {{
      position: relative;
      width: {width}px;
      height: {height}px;
      overflow: hidden;
      background: {bg_css};
    }}
    #source-video {{
      position: absolute;
      left: 0;
      top: 0;
      width: {width}px;
      height: {height}px;
      object-fit: cover;
      z-index: 1;
    }}
    #caption-layer {{
      position: absolute;
      left: 8%;
      right: 18%;
      bottom: 30%;
      z-index: 2;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 14px;
      pointer-events: none;
    }}
    #caption-card {{
      display: inline-block;
      max-width: 100%;
      padding: 16px 24px;
      border-radius: 16px;
      background: #0f172a;
      border: 2px solid #38bdf8;
      color: #f8fafc;
      font-family: '{safe_font}', 'Inter', sans-serif;
      font-size: {font_size_px}px;
      font-weight: 800;
      line-height: 1.2;
      letter-spacing: -0.01em;
    }}
    #progress-track {{
      width: 240px;
      height: 8px;
      border-radius: 999px;
      background: #1e293b;
      overflow: hidden;
    }}
    #progress-fill {{
      width: 100%;
      height: 100%;
      background: #38bdf8;
      transform-origin: left center;
      transform: scaleX(0.05);
    }}
  </style>
</head>
<body>
  <div
    id="root"
    data-composition-id="main"
    data-start="0"
    data-duration="{dur_val}"
    data-width="{width}"
    data-height="{height}"
    data-fps="{fps_val}"
  >
{video_tag}    <div id="caption-layer" data-layout-allow-caption-zone="true">
      <div id="caption-card">{safe_initial_text}</div>
      <div id="progress-track" data-layout-ignore="true">
        <div id="progress-fill" data-layout-ignore="true"></div>
      </div>
    </div>
  </div>
  <script>
    (function () {{
      const ctx = window.acHF.getContext();
      const cardEl = document.getElementById("caption-card");
      const fillEl = document.getElementById("progress-fill");
      const fallbackText = {json.dumps(first_caption or title or "AutoCaption")};

      const tl = window.acHF.bindRenderLoop("main", ctx.duration || {dur_val}, function (t, state) {{
        const seg = state.activeSegment;
        const word = state.activeWord;
        let displayTxt = fallbackText;
        if (seg && seg.text) {{
          displayTxt = seg.text;
        }} else if (word && (word.word || word.text)) {{
          displayTxt = word.word || word.text;
        }}
        if (cardEl && cardEl.textContent !== displayTxt) {{
          cardEl.textContent = displayTxt;
        }}
        if (fillEl) {{
          const p = Math.max(0.04, Math.min(1, state.progress || 0));
          fillEl.style.transform = "scaleX(" + p.toFixed(4) + ")";
        }}
      }});
      window.__timelines = window.__timelines || {{}};
      window.__timelines["main"] = tl;
      tl.seek(0);
    }})();
  </script>
</body>
</html>
"""


def prepare_hyperframes_workspace(
    project_id: str,
    fonts: Optional[List[str]] = None,
    target_fps: Optional[float] = 60.0,
    include_source_video: bool = True,
    overwrite_html: bool = False,
) -> Dict[str, Any]:
    """
    Creates and syncs `backend/storage/projects/<project_id>/hyperframes/` with:
    - `assets/vendor/` (`gsap.min.js`, `ac-runtime.js`, `ac-motion.js`, `ac-hf-bridge.js`)
    - `assets/fonts/` (`fonts.css` + staged TTF/OTF files)
    - `assets/media/` (synced from `projects/<id>/assets/`)
    - `assets/sfx/` & `compositions/`
    - `assets/source_video.mp4` (copied/linked, or trimmed if `is_timeline_edited`)
    - `assets/director_context.json` + synchronous `assets/director_context.js`
    - `hyperframes.json`
    - Starter `index.html` (only when missing or `overwrite_html=True`)
    """
    proj = require_project(project_id)
    pdir = get_project_dir(proj["id"])
    workspace_dir = os.path.join(pdir, "hyperframes")
    assets_dir = os.path.join(workspace_dir, "assets")
    vendor_dest = os.path.join(assets_dir, "vendor")
    fonts_dest = os.path.join(assets_dir, "fonts")
    media_dest = os.path.join(assets_dir, "media")
    sfx_dest = os.path.join(assets_dir, "sfx")
    compositions_dir = os.path.join(workspace_dir, "compositions")

    for d in (workspace_dir, assets_dir, vendor_dest, fonts_dest, media_dest, sfx_dest, compositions_dir):
        os.makedirs(d, exist_ok=True)

    # 1. Stage vendor libraries
    for vname in _VENDOR_FILES:
        src_v = os.path.join(VENDOR_DIR, vname)
        if os.path.isfile(src_v):
            _copy_or_link_file(src_v, os.path.join(vendor_dest, vname))
            alias = _VENDOR_MIN_ALIASES.get(vname)
            if alias:
                _copy_or_link_file(src_v, os.path.join(vendor_dest, alias))
        else:
            log_msg("WARN", f"Vendor file missing for HyperFrames workspace: {src_v}")

    # 2. Resolve source media & trim if timeline edited
    src_path = resolve_project_source_path(proj)
    media_info: Dict[str, Any] = {}
    if src_path and os.path.isfile(src_path):
        try:
            media_info = probe_media_full(src_path)
        except Exception as exc:
            log_msg("WARN", f"probe_media_full failed for '{src_path}': {exc}")

    width = max(2, int(proj.get("videoWidth") or proj.get("width") or media_info.get("width") or 1080) & ~1)
    height = max(2, int(proj.get("videoHeight") or proj.get("height") or media_info.get("height") or 1920) & ~1)
    aspect = proj.get("aspectRatio") or detect_aspect_ratio(width, height)
    eff_fps = float(target_fps) if (target_fps and float(target_fps) > 0) else float(proj.get("videoFps") or proj.get("fps") or media_info.get("fps") or 60.0)

    source_dur = float(proj.get("sourceDuration") or media_info.get("duration") or proj.get("duration") or 0.0)
    raw_video_clips = proj.get("videoClips") or []
    video_clips = normalize_video_clips(raw_video_clips, source_dur) if (raw_video_clips and source_dur > 0) else []
    edited = is_timeline_edited(video_clips, source_dur) if (src_path and video_clips and source_dur > 0) else False

    has_src_video_stream = bool(src_path and os.path.isfile(src_path) and has_real_video_stream(src_path))
    has_src_audio = bool(media_info.get("has_audio"))
    dest_video_path = os.path.join(assets_dir, "source_video.mp4")
    has_staged_video = False
    dest_audio_path: Optional[str] = None
    source_audio_rel: Optional[str] = None

    if include_source_video and has_src_video_stream and src_path:
        if edited:
            clip_sig = json.dumps(video_clips, sort_keys=True)
            sig_path = os.path.join(assets_dir, ".source_video_sig.json")
            sig_payload = {"src": os.path.abspath(src_path), "mtime": os.path.getmtime(src_path), "clips": clip_sig}
            need_trim = True
            if os.path.isfile(dest_video_path) and os.path.isfile(sig_path):
                try:
                    with open(sig_path, "r", encoding="utf-8") as sf:
                        prev_sig = json.load(sf)
                    if prev_sig == sig_payload:
                        need_trim = False
                except Exception:
                    pass
            if need_trim:
                render_trimmed_clean_video(src_path, dest_video_path, video_clips)
                with open(sig_path, "w", encoding="utf-8") as sf:
                    json.dump(sig_payload, sf)
        else:
            _remux_or_copy_source_video(src_path, dest_video_path)
        has_staged_video = os.path.isfile(dest_video_path)
    elif include_source_video and (not has_src_video_stream) and has_src_audio and src_path:
        if edited:
            audio_fname = "source_audio.m4a"
            cand_audio_path = os.path.join(assets_dir, audio_fname)
            clip_sig = json.dumps(video_clips, sort_keys=True)
            sig_path = os.path.join(assets_dir, ".source_audio_sig.json")
            sig_payload = {"src": os.path.abspath(src_path), "mtime": os.path.getmtime(src_path), "clips": clip_sig}
            need_trim = True
            if os.path.isfile(cand_audio_path) and os.path.isfile(sig_path):
                try:
                    with open(sig_path, "r", encoding="utf-8") as sf:
                        if json.load(sf) == sig_payload:
                            need_trim = False
                except Exception:
                    pass
            if need_trim:
                render_trimmed_clean_video(src_path, cand_audio_path, video_clips)
                with open(sig_path, "w", encoding="utf-8") as sf:
                    json.dump(sig_payload, sf)
        else:
            src_ext = os.path.splitext(src_path)[1].lower()
            if src_ext not in (".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus"):
                src_ext = ".m4a"
            audio_fname = f"source_audio{src_ext}"
            cand_audio_path = os.path.join(assets_dir, audio_fname)
            _copy_or_link_file(src_path, cand_audio_path)
        if os.path.isfile(cand_audio_path):
            dest_audio_path = cand_audio_path
            source_audio_rel = f"./assets/{audio_fname}"

    if edited:
        eff_dur = float(get_edited_duration(video_clips, source_dur) or proj.get("duration") or source_dur or 2.0)
    else:
        eff_dur = float(proj.get("duration") or source_dur or 2.0)
    eff_dur = max(0.2, round(eff_dur, 4))

    # 3. Stage fonts
    hf_scene = proj.get("hyperframesScene") if isinstance(proj.get("hyperframesScene"), dict) else {}
    gs_scene = proj.get("generativeScene") if isinstance(proj.get("generativeScene"), dict) else {}
    proj_style = proj.get("style") if isinstance(proj.get("style"), dict) else {}

    if fonts is not None:
        requested_fonts = list(fonts)
    else:
        cand_fonts: List[str] = []
        style_font = proj_style.get("fontFamily")
        if style_font and str(style_font).strip():
            cand_fonts.append(str(style_font).strip())
        for f_item in (hf_scene.get("fonts") or []):
            if str(f_item or "").strip():
                cand_fonts.append(str(f_item).strip())
        for f_item in (gs_scene.get("fonts") or []):
            if str(f_item or "").strip():
                cand_fonts.append(str(f_item).strip())
        cand_fonts.extend(["Inter", "Montserrat"])
        requested_fonts = cand_fonts

    font_stage = stage_fonts_for_hyperframes(requested_fonts, fonts_dest)

    # 4. Sync registered assets from projects/<id>/assets/ -> hyperframes/assets/media/
    src_assets_dir = os.path.join(pdir, "assets")
    synced_media_files: Dict[str, str] = {}
    if os.path.isdir(src_assets_dir):
        for fn in os.listdir(src_assets_dir):
            fp = os.path.join(src_assets_dir, fn)
            if os.path.isfile(fp):
                dest_fp = os.path.join(media_dest, fn)
                _copy_or_link_file(fp, dest_fp)
                synced_media_files[fn] = f"./assets/media/{fn}"

    raw_assets = list(hf_scene.get("assets") or gs_scene.get("assets") or [])
    synced_assets: List[Dict[str, Any]] = []
    seen_media_names = set()
    for asset in raw_assets:
        if not isinstance(asset, dict):
            continue
        item = dict(asset)
        base_fn = os.path.basename(str(item.get("file") or item.get("url") or ""))
        if base_fn and base_fn in synced_media_files:
            item["url"] = synced_media_files[base_fn]
            item["file"] = f"assets/media/{base_fn}"
            seen_media_names.add(base_fn)
        synced_assets.append(item)
    for fn, rel_url in sorted(synced_media_files.items()):
        if fn not in seen_media_names:
            synced_assets.append(
                {
                    "asset_id": os.path.splitext(fn)[0],
                    "url": rel_url,
                    "file": f"assets/media/{fn}",
                }
            )

    # 5. Enrich segments & build director_context.json + director_context.js
    segs_for_timeline = normalize_segments(proj.get("segments") or [])
    if edited and video_clips and segs_for_timeline:
        max_seg_end = max((float(s.get("end") or 0.0) for s in segs_for_timeline), default=0.0)
        if (proj.get("linkCaptionsToVideo") is False) or (max_seg_end > eff_dur + 0.25):
            projected = project_source_segments_to_timeline(segs_for_timeline, video_clips)
            if projected:
                segs_for_timeline = projected

    segs = gr.compute_word_energies(
        src_path,
        segs_for_timeline,
        video_clips if edited else (proj.get("videoClips") or None),
    )
    flat_words = [w for s in segs for w in (s.get("words") or []) if isinstance(w, dict)]
    subject_zones = list(hf_scene.get("subjectZones") or gs_scene.get("subjectZones") or [])
    audio_cfg = dict(hf_scene.get("audio") or gs_scene.get("audio") or {})

    context_payload: Dict[str, Any] = {
        "schemaVersion": HYPERFRAMES_SCHEMA_VERSION,
        "project_id": proj["id"],
        "title": proj.get("title") or "Untitled Project",
        "width": width,
        "height": height,
        "fps": eff_fps,
        "duration": eff_dur,
        "aspectRatio": aspect,
        "segments": segs,
        "words": flat_words,
        "style": proj_style,
        "fonts": font_stage["staged_families"],
        "assets": synced_assets,
        "subjectZones": subject_zones,
        "safeZones": gr.SAFE_ZONES.get(aspect, gr.SAFE_ZONES["9:16"]),
        "safeZonesAll": gr.SAFE_ZONES,
        "audio": audio_cfg,
        "hasSourceVideo": has_staged_video,
        "sourceVideoUrl": "./assets/source_video.mp4" if has_staged_video else None,
        "hasSourceAudio": has_src_audio,
        "sourceAudioUrl": source_audio_rel,
    }

    ctx_json_path = os.path.join(assets_dir, "director_context.json")
    ctx_js_path = os.path.join(assets_dir, "director_context.js")
    ctx_json_str = json.dumps(context_payload, indent=2, ensure_ascii=False)
    with open(ctx_json_path, "w", encoding="utf-8") as f:
        f.write(ctx_json_str + "\n")
    with open(ctx_js_path, "w", encoding="utf-8") as f:
        f.write(f"window.__AC_CTX__ = {json.dumps(context_payload, ensure_ascii=False)};\n")

    # 6. Write hyperframes.json matching verified v0.10.15 schema
    hf_config = {
        "$schema": "https://hyperframes.heygen.com/schema/hyperframes.json",
        "registry": "https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry",
        "paths": {
            "blocks": "compositions",
            "components": "compositions/components",
            "assets": "assets",
        },
        "media": {
            "autoProxy": True,
        },
    }
    hf_json_path = os.path.join(workspace_dir, "hyperframes.json")
    with open(hf_json_path, "w", encoding="utf-8") as f:
        json.dump(hf_config, f, indent=2, ensure_ascii=False)
        f.write("\n")

    # 7. Write starter index.html ONLY when missing or overwrite_html=True
    index_html_path = os.path.join(workspace_dir, "index.html")
    html_written = False
    if overwrite_html or not os.path.isfile(index_html_path):
        primary_font = (
            font_stage["staged_families"][0]
            if font_stage["staged_families"]
            else (str(proj_style.get("fontFamily") or "Inter").strip() or "Inter")
        )
        first_caption = ""
        if segs and isinstance(segs[0], dict):
            first_caption = str(segs[0].get("text") or "").strip()
        starter_html = _build_starter_index_html(
            title=str(proj.get("title") or "AutoCaption"),
            width=width,
            height=height,
            fps=eff_fps,
            duration=eff_dur,
            primary_font=primary_font,
            has_source_video=has_staged_video,
            has_source_audio=has_src_audio,
            first_caption=first_caption,
            source_audio_url=source_audio_rel,
        )
        with open(index_html_path, "w", encoding="utf-8") as f:
            f.write(starter_html)
        html_written = True

    return {
        "status": "prepared",
        "schema_version": HYPERFRAMES_SCHEMA_VERSION,
        "project_id": proj["id"],
        "workspace_dir": os.path.abspath(workspace_dir),
        "index_html": os.path.abspath(index_html_path),
        "hyperframes_json": os.path.abspath(hf_json_path),
        "director_context_json": os.path.abspath(ctx_json_path),
        "director_context_js": os.path.abspath(ctx_js_path),
        "fonts": font_stage,
        "assets": synced_assets,
        "has_source_video": has_staged_video,
        "source_video_path": os.path.abspath(dest_video_path) if has_staged_video else None,
        "has_source_audio": has_src_audio,
        "source_audio_path": os.path.abspath(dest_audio_path) if dest_audio_path else None,
        "width": width,
        "height": height,
        "fps": eff_fps,
        "duration": eff_dur,
        "html_written": html_written,
    }


def _collect_check_findings(raw_json: Any) -> Tuple[List[Any], List[Any]]:
    errors: List[Any] = []
    warnings: List[Any] = []
    if not isinstance(raw_json, dict):
        return errors, warnings

    def _walk(obj: Any, section: str = "") -> None:
        if isinstance(obj, dict):
            # Standard lint/layout/contrast/motion/audio arrays
            for key in ("errors", "issues", "findings"):
                val = obj.get(key)
                if isinstance(val, list):
                    for item in val:
                        if isinstance(item, dict):
                            sev = str(item.get("severity") or item.get("level") or "").lower()
                            if sev in ("warn", "warning"):
                                warnings.append(item)
                            elif sev == "info":
                                continue
                            elif key == "errors" or sev == "error" or not sev:
                                errors.append(item)
                        elif item:
                            errors.append(item)
            w_val = obj.get("warnings")
            if isinstance(w_val, list):
                for item in w_val:
                    if item:
                        warnings.append(item)

            for k, v in obj.items():
                if k in ("errors", "warnings", "issues", "findings", "_meta"):
                    continue
                if isinstance(v, (dict, list)):
                    _walk(v, section or k)
        elif isinstance(obj, list):
            for el in obj:
                if isinstance(el, dict):
                    sev = str(el.get("severity") or el.get("level") or "").lower()
                    if sev in ("warn", "warning"):
                        warnings.append(el)
                    elif sev == "error":
                        errors.append(el)
                    elif "message" in el or "code" in el or "rule" in el:
                        if sev != "info":
                            errors.append(el)

    _walk(raw_json)
    return errors, warnings


def check_hyperframes_project(project_id: str) -> Dict[str, Any]:
    """Runs `hyperframes check --json <workspace_dir>` and verifies required workspace files."""
    proj = require_project(project_id)
    pdir = get_project_dir(proj["id"])
    workspace_dir = os.path.abspath(os.path.join(pdir, "hyperframes"))

    required_rel = ("index.html", "hyperframes.json", os.path.join("assets", "director_context.js"))
    missing_files: List[str] = []
    for rel in required_rel:
        if not os.path.isfile(os.path.join(workspace_dir, rel)):
            missing_files.append(rel.replace("\\", "/"))

    if missing_files:
        return {
            "ok": False,
            "project_id": proj["id"],
            "workspace_dir": workspace_dir,
            "errors": [f"Missing required HyperFrames file: {mf}" for mf in missing_files],
            "warnings": [],
            "raw_output": None,
            "missing_files": missing_files,
        }

    try:
        res = _run_hf_cli(["check", "--json", workspace_dir], cwd=workspace_dir, timeout=120)
    except Exception as exc:
        return {
            "ok": False,
            "project_id": proj["id"],
            "workspace_dir": workspace_dir,
            "errors": [f"Failed executing hyperframes check: {exc}"],
            "warnings": [],
            "raw_output": None,
            "missing_files": [],
        }

    raw_json = _extract_json_payload(res.stdout)
    errors, warnings = _collect_check_findings(raw_json)

    if raw_json is not None and isinstance(raw_json, dict) and "ok" in raw_json:
        ok = bool(raw_json.get("ok")) and len(errors) == 0 and res.returncode == 0
    else:
        ok = res.returncode == 0 and len(errors) == 0

    if not ok and not errors:
        err_txt = (res.stderr or res.stdout or "").strip() or f"hyperframes check exited with code {res.returncode}"
        errors.append(err_txt)

    return {
        "ok": ok,
        "project_id": proj["id"],
        "workspace_dir": workspace_dir,
        "errors": errors,
        "warnings": warnings,
        "raw_output": raw_json if raw_json is not None else (res.stdout or res.stderr or "").strip(),
        "missing_files": [],
    }


def _next_hf_preview_path(previews_dir: str, prefix: str) -> str:
    os.makedirs(previews_dir, exist_ok=True)
    existing: List[int] = []
    for fn in os.listdir(previews_dir):
        m = re.match(rf"^{re.escape(prefix)}_v(\d+)\.png$", fn)
        if m:
            existing.append(int(m.group(1)))
    next_v = (max(existing) + 1) if existing else 1
    return os.path.join(previews_dir, f"{prefix}_v{next_v}.png")


def _capture_hf_stills(
    workspace_dir: str,
    timestamps: List[float],
    out_dir: str,
) -> Dict[float, np.ndarray]:
    if not timestamps:
        return {}
    at_arg = ",".join(f"{max(0.0, float(t)):.4f}" for t in timestamps)
    res = _run_hf_cli(
        ["snapshot", workspace_dir, "--at", at_arg, "--no-end", "-o", out_dir, "--json"],
        cwd=workspace_dir,
        timeout=120,
    )
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "").strip()[-800:]
        raise RuntimeError(f"hyperframes snapshot failed (exit {res.returncode}): {err}")

    parsed = _extract_json_payload(res.stdout)
    frame_paths: List[Tuple[Optional[float], str]] = []
    if isinstance(parsed, dict) and isinstance(parsed.get("frames"), list):
        for fr in parsed["frames"]:
            if isinstance(fr, dict) and fr.get("path"):
                fp = fr["path"]
                if not os.path.isabs(fp):
                    fp = os.path.join(workspace_dir, fp)
                t_val = float(fr["time"]) if fr.get("time") is not None else None
                if os.path.isfile(fp):
                    frame_paths.append((t_val, fp))

    if not frame_paths:
        pngs = sorted(
            os.path.join(out_dir, fn)
            for fn in os.listdir(out_dir)
            if fn.lower().endswith(".png")
        )
        for fp in pngs:
            frame_paths.append((None, fp))

    if len(frame_paths) < len(timestamps):
        raise RuntimeError(
            f"hyperframes snapshot returned {len(frame_paths)} PNGs for {len(timestamps)} timestamps."
        )

    decoded: Dict[float, np.ndarray] = {}
    for idx, req_t in enumerate(timestamps):
        chosen_fp = frame_paths[idx][1]
        # Prefer closest timestamp match if snapshot JSON reported times
        best_fp = None
        best_diff = 1e9
        for f_t, f_p in frame_paths:
            if f_t is not None and abs(f_t - req_t) < best_diff:
                best_diff = abs(f_t - req_t)
                best_fp = f_p
        if best_fp is not None and best_diff <= 0.05:
            chosen_fp = best_fp
        with open(chosen_fp, "rb") as f:
            rgba = gr._decode_png_rgba(f.read())
        decoded[req_t] = rgba[:, :, :3].copy()
    return decoded


def snapshot_hyperframes_project(
    project_id: str,
    mode: str = "grid",
    timestamps: Optional[List[float]] = None,
    around_t: Optional[float] = None,
    step_frames: int = 1,
    cols: int = 4,
    rows: int = 3,
    hero_timestamps: Optional[List[float]] = None,
) -> Dict[str, Any]:
    """
    Captures PNG stills using `hyperframes snapshot --at ... -o ...` and stitches
    a contact sheet (`hf_contact_sheet_v<N>.png`) or 8-frame transition strip
    (`hf_transition_v<N>.png`) plus optional hero stills into `projects/<id>/previews/`.
    """
    proj = require_project(project_id)
    pdir = get_project_dir(proj["id"])
    workspace_dir = os.path.abspath(os.path.join(pdir, "hyperframes"))
    if not os.path.isfile(os.path.join(workspace_dir, "index.html")):
        raise FileNotFoundError(f"HyperFrames workspace index.html not found in {workspace_dir}")

    previews_dir = os.path.join(pdir, "previews")
    os.makedirs(previews_dir, exist_ok=True)

    w = max(2, int(proj.get("videoWidth") or proj.get("width") or 1080) & ~1)
    h = max(2, int(proj.get("videoHeight") or proj.get("height") or 1920) & ~1)
    fps = max(1.0, float(proj.get("videoFps") or proj.get("fps") or 60.0))
    dur = max(0.2, float(proj.get("duration") or proj.get("sourceDuration") or 2.0))

    # Read actual root duration/fps/dims from director_context.json if available
    ctx_path = os.path.join(workspace_dir, "assets", "director_context.json")
    if os.path.isfile(ctx_path):
        try:
            with open(ctx_path, "r", encoding="utf-8") as cf:
                ctx = json.load(cf)
            w = max(2, int(ctx.get("width") or w) & ~1)
            h = max(2, int(ctx.get("height") or h) & ~1)
            fps = max(1.0, float(ctx.get("fps") or fps))
            dur = max(0.2, float(ctx.get("duration") or dur))
        except Exception:
            pass

    norm_mode = str(mode or "grid").strip().lower()
    if norm_mode == "transition":
        eff_cols, eff_rows = 4, 2
        center_t = float(around_t if around_t is not None else (dur * 0.5))
        step_s = max(1, int(step_frames or 1)) / fps
        ts_list = [round(max(0.0, min(dur - 0.01, center_t + (i - 3.5) * step_s)), 4) for i in range(8)]
    else:
        norm_mode = "grid"
        eff_cols = max(1, int(cols or 4))
        eff_rows = max(1, int(rows or 3))
        total_cells = eff_cols * eff_rows
        if timestamps:
            ts_list = [round(max(0.0, min(dur - 0.01, float(t))), 4) for t in timestamps[:total_cells]]
        else:
            ts_list = [round((i + 0.5) * dur / float(total_cells), 4) for i in range(total_cells)]

    hero_list = [round(max(0.0, min(dur - 0.01, float(ht))), 4) for ht in (hero_timestamps or [])]
    all_ts = list(dict.fromkeys(ts_list + hero_list))

    tmp_snap_dir = tempfile.mkdtemp(prefix="autocaption_hf_snap_")
    try:
        captured = _capture_hf_stills(workspace_dir, all_ts, tmp_snap_dir)
    finally:
        shutil.rmtree(tmp_snap_dir, ignore_errors=True)

    sample_arr = next(iter(captured.values()))
    frame_h, frame_w = sample_arr.shape[:2]
    tile_w = max(180, min(360, int(round(1440 / float(eff_cols)))))
    tile_h = max(180, int(round(tile_w * (frame_h / float(max(1, frame_w))))))
    gap = 6
    sheet_w = eff_cols * tile_w + (eff_cols + 1) * gap
    sheet_h = eff_rows * tile_h + (eff_rows + 1) * gap
    sheet = np.full((sheet_h, sheet_w, 3), 16, dtype=np.uint8)

    for idx, t_val in enumerate(ts_list):
        r = idx // eff_cols
        c = idx % eff_cols
        if r >= eff_rows:
            break
        rgb = captured[t_val]
        tile_small = gr._resize_rgb(rgb, tile_w, tile_h).copy()
        gr._draw_label_badge(tile_small, f"t={t_val:.2f}s", x=6, y=6, scale=2)
        y0 = gap + r * (tile_h + gap)
        x0 = gap + c * (tile_w + gap)
        sheet[y0 : y0 + tile_h, x0 : x0 + tile_w] = tile_small

    prefix = "hf_transition" if norm_mode == "transition" else "hf_contact_sheet"
    out_path = _next_hf_preview_path(previews_dir, prefix)
    with open(out_path, "wb") as f:
        f.write(gr._encode_png(sheet))

    heroes_out: List[Dict[str, Any]] = []
    for h_idx, ht in enumerate(hero_list, start=1):
        hp = _next_hf_preview_path(previews_dir, f"hf_hero_{h_idx}")
        with open(hp, "wb") as f:
            f.write(gr._encode_png(captured[ht]))
        heroes_out.append({"t": ht, "path": os.path.abspath(hp)})

    return {
        "status": "ok",
        "project_id": proj["id"],
        "mode": norm_mode,
        "path": os.path.abspath(out_path),
        "timestamps": ts_list,
        "heroes": heroes_out,
    }


def _read_root_dimensions_from_html(index_html_path: str) -> Tuple[Optional[int], Optional[int]]:
    try:
        with open(index_html_path, "r", encoding="utf-8") as f:
            txt = f.read()
        wm = re.search(r'data-width=["\'](\d+)["\']', txt)
        hm = re.search(r'data-height=["\'](\d+)["\']', txt)
        w = int(wm.group(1)) if wm else None
        h = int(hm.group(1)) if hm else None
        return w, h
    except Exception:
        return None, None


def _resolve_hf_resolution_preset(
    target_w: int,
    target_h: int,
    base_w: int,
    base_h: int,
) -> Optional[str]:
    """Maps explicit target dimensions to HyperFrames `--resolution` preset if aspect matches and scale is integer."""
    if target_w == base_w and target_h == base_h:
        return None
    if base_w <= 0 or base_h <= 0:
        return None
    scale_w = target_w / float(base_w)
    scale_h = target_h / float(base_h)
    if abs(scale_w - scale_h) > 0.02:
        return None
    if abs(scale_w - round(scale_w)) > 1e-3 or round(scale_w) < 1:
        return None
    preset_map = {
        (1920, 1080): "landscape",
        (1080, 1920): "portrait",
        (1080, 1080): "square",
        (2560, 1440): "landscape-1440p",
        (1440, 2560): "portrait-1440p",
        (1440, 1440): "square-1440p",
        (3840, 2160): "landscape-4k",
        (2160, 3840): "portrait-4k",
        (2160, 2160): "square-4k",
    }
    return preset_map.get((target_w, target_h))


def render_hyperframes_video(
    source_video_path: Optional[str],
    output_video_path: str,
    project_id: str,
    *,
    video_width: Optional[int] = None,
    video_height: Optional[int] = None,
    target_fps: Optional[float] = None,
    draft: bool = False,
    output_format: str = "mp4",
    workers: Optional[int] = None,
    hyperframes_scene: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Renders a project's HyperFrames composition (`projects/<id>/hyperframes/index.html`)
    via `hyperframes render` and returns probed media metadata.
    """
    t0 = time.time()
    proj = require_project(project_id)
    pdir = get_project_dir(proj["id"])
    workspace_dir = os.path.abspath(os.path.join(pdir, "hyperframes"))
    index_html_path = os.path.join(workspace_dir, "index.html")
    if not os.path.isfile(index_html_path):
        raise FileNotFoundError(f"HyperFrames workspace index.html not found: {index_html_path}")

    abs_out = os.path.abspath(os.path.expanduser(str(output_video_path)))
    os.makedirs(os.path.dirname(abs_out), exist_ok=True)

    fmt = str(output_format or "mp4").strip().lower()
    if fmt not in ("mp4", "webm"):
        fmt = "mp4"

    quality = "draft" if draft else "high"
    args: List[str] = [
        "render",
        workspace_dir,
        "--output",
        abs_out,
        "--quality",
        quality,
        "--format",
        fmt,
        "--quiet",
    ]

    if target_fps is not None and float(target_fps) > 0:
        fps_num = float(target_fps)
        fps_str = str(int(round(fps_num))) if abs(fps_num - round(fps_num)) < 1e-4 else f"{fps_num:.3f}"
        args.extend(["--fps", fps_str])

    if workers is not None and int(workers) > 0:
        args.extend(["--workers", str(int(workers))])

    if video_width and video_height:
        base_w, base_h = _read_root_dimensions_from_html(index_html_path)
        if not base_w or not base_h:
            base_w = int(proj.get("videoWidth") or proj.get("width") or video_width)
            base_h = int(proj.get("videoHeight") or proj.get("height") or video_height)
        preset = _resolve_hf_resolution_preset(int(video_width), int(video_height), base_w, base_h)
        if preset:
            args.extend(["--resolution", preset])

    res = _run_hf_cli(args, cwd=workspace_dir, timeout=600)
    if res.returncode != 0 or not os.path.isfile(abs_out):
        err_msg = (res.stderr or res.stdout or "").strip()[-1500:]
        raise RuntimeError(f"hyperframes render failed (exit {res.returncode}): {err_msg}")

    out_info = probe_media_full(abs_out)

    sfx_applied = False
    hf_cfg = hyperframes_scene if isinstance(hyperframes_scene, dict) else (proj.get("hyperframesScene") or {})
    audio_cfg = hf_cfg.get("audio") if isinstance(hf_cfg.get("audio"), dict) else {}
    if audio_cfg.get("cues") or audio_cfg.get("cutSfxEnabled"):
        sfx_applied = True
    else:
        try:
            with open(index_html_path, "r", encoding="utf-8") as f:
                if "<audio" in f.read().lower():
                    sfx_applied = True
        except OSError:
            pass

    return {
        "status": "completed",
        "engine": "hyperframes",
        "draft": bool(draft),
        "output_format": fmt,
        "output_path": abs_out,
        "width": int(out_info.get("width") or 0),
        "height": int(out_info.get("height") or 0),
        "fps": float(out_info.get("fps") or 0.0),
        "duration": float(out_info.get("duration") or 0.0),
        "file_size_bytes": int(out_info.get("file_size_bytes") or 0),
        "has_audio": bool(out_info.get("has_audio")),
        "sfx_applied": bool(sfx_applied),
        "elapsed_seconds": round(time.time() - t0, 2),
    }
