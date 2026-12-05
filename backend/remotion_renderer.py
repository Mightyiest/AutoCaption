"""
AutoCaption Opt-In Remotion 4 Sidecar Bridge & Multi-Clip FFmpeg Stitcher.

Manages a single shared Remotion 4 sidecar runtime outside OneDrive
(`%LOCALAPPDATA%\\AutoCaption\\remotion_sidecar` on Windows,
`~/.cache/autocaption/remotion_sidecar` on macOS/Linux, overridable via
`AUTOCAPTION_REMOTION_DIR`), initializes lightweight per-scene Remotion workspaces
with zero per-project `node_modules`, converts AutoCaption Faster-Whisper segments
to `@remotion/captions` `Caption[]`, renders stills/videos via Node `render_scene.mjs`
reusing HyperFrames' cached Chromium + GPU NVENC, and stitches multiple MP4 clips
with normalized video/audio streams and `cut`/`xfade` transitions.

CRITICAL STDIO HYGIENE:
  Never write debug logs to stdout (`print()`). Always route logs strictly to
  `sys.stderr` (via `log_msg` in MCP mode) and use `shell=False` on all subprocesses.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

# When executed directly as a CLI (`--doctor` / `--bootstrap`), enforce MCP stderr
# hygiene BEFORE importing AutoCaption backend modules so stdout remains strict JSON.
if __name__ == "__main__":
    os.environ["AUTOCAPTION_MCP_MODE"] = "1"

import imageio_ffmpeg  # noqa: E402

from caption_ops import (  # noqa: E402
    get_edited_duration,
    is_timeline_edited,
    normalize_segments,
    normalize_video_clips,
    project_source_segments_to_timeline,
)
import generative_renderer as gr  # noqa: E402
from hyperframes_renderer import (  # noqa: E402
    _copy_or_link_file,
    _remux_or_copy_source_video,
    stage_fonts_for_hyperframes,
)
from project_store import (  # noqa: E402
    EXPORTS_DIR,
    PROJECTS_DIR,
    _rmtree_with_retry,
    detect_aspect_ratio,
    get_project_dir,
    probe_media_full,
    require_project,
    resolve_default_export_path,
    resolve_project_source_path,
    save_project,
)
from renderer import has_real_video_stream, render_trimmed_clean_video  # noqa: E402
from transcriber import log_msg  # noqa: E402

BASE_DIR = _BACKEND_DIR
REMOTION_SCHEMA_VERSION = "autocaption.remotion.v1"
REMOTION_SCENE_SCHEMA_VERSION = "autocaption.remotion_scene.v1"
REMOTION_LICENSE_NOTE = "Free for individuals & teams <= 3; company license required >= 4"
VALID_PRESETS = ("lean", "full")
VALID_CODECS = ("h264", "vp8", "vp9", "prores")
VALID_HW_MODES = ("if-possible", "disable", "required")
VALID_COLOR_SPACES = ("default", "bt709", "bt2020-ncl", "bt2020-cl")
VALID_STITCH_TRANSITIONS = ("cut", "fade", "dissolve", "wipeleft", "wiperight", "fadeblack")
VALID_FIT_MODES = ("contain", "cover")

_PRESET_REQUIRED_PACKAGES: Dict[str, Tuple[str, ...]] = {
    "lean": ("remotion", "@remotion/renderer"),
    "full": ("remotion", "@remotion/renderer", "@remotion/three", "@remotion/lottie"),
}

_RUNNER_SYNC_FILES = ("render_scene.mjs", "remotion.config.ts")

_TRACKED_PACKAGES = (
    "remotion",
    "@remotion/renderer",
    "@remotion/captions",
    "@remotion/transitions",
    "@remotion/google-fonts",
    "@remotion/three",
    "@react-three/fiber",
    "three",
    "@remotion/lottie",
    "tailwindcss",
)

_TEMPLATE_SYNC_FILES = (
    "render_scene.mjs",
    "tsconfig.json",
    "remotion.config.ts",
    "package.lean.json",
    "package.full.json",
    "README.md",
)

_NVENC_PROBE_CACHE: Dict[str, bool] = {}


def _log(level: str, message: str) -> None:
    """Routes logs strictly to stderr (via `log_msg` when MCP mode is active)."""
    if os.environ.get("AUTOCAPTION_MCP_MODE") == "1":
        log_msg(level, message)
        return
    ts = datetime.datetime.now().strftime("%H:%M:%S")
    try:
        print(f"[{ts}] [{level}] {message}", file=sys.stderr, flush=True)
    except OSError:
        pass


# ---------------------------------------------------------------------------
# Path, Runtime, Browser & Hardware Discovery
# ---------------------------------------------------------------------------

def get_remotion_sidecar_dir() -> str:
    """
    Returns the shared Remotion sidecar directory outside OneDrive:
      1. `AUTOCAPTION_REMOTION_DIR` env override (if set)
      2. `%LOCALAPPDATA%\\AutoCaption\\remotion_sidecar` on Windows
      3. `~/.cache/autocaption/remotion_sidecar` on macOS/Linux
    """
    override = str(os.environ.get("AUTOCAPTION_REMOTION_DIR") or "").strip()
    if override:
        return os.path.abspath(os.path.expanduser(override))

    if os.name == "nt":
        local_app_data = str(os.environ.get("LOCALAPPDATA") or "").strip()
        if not local_app_data:
            local_app_data = os.path.join(os.path.expanduser("~"), "AppData", "Local")
        return os.path.abspath(os.path.join(local_app_data, "AutoCaption", "remotion_sidecar"))

    return os.path.abspath(os.path.join(os.path.expanduser("~"), ".cache", "autocaption", "remotion_sidecar"))


def get_remotion_template_dir() -> str:
    """Returns the tracked template directory `<repo>/backend/remotion_sidecar`."""
    return os.path.abspath(os.path.join(BASE_DIR, "remotion_sidecar"))


def resolve_node_and_npm() -> Tuple[Optional[str], Optional[str]]:
    """Resolves absolute paths to `node` and `npm.cmd`/`npm` without invoking a shell."""
    node_exe: Optional[str] = None
    found_node = shutil.which("node")
    if found_node and os.path.isfile(found_node):
        node_exe = os.path.abspath(found_node)
    elif os.name == "nt":
        for cand in (
            os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "nodejs", "node.exe"),
            os.path.join(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), "nodejs", "node.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs", "nodejs", "node.exe"),
        ):
            if cand and os.path.isfile(cand):
                node_exe = os.path.abspath(cand)
                break

    npm_exe: Optional[str] = None
    if os.name == "nt":
        for candidate_name in ("npm.cmd", "npm"):
            found_npm = shutil.which(candidate_name)
            if found_npm and os.path.isfile(found_npm):
                npm_exe = os.path.abspath(found_npm)
                break
        if not npm_exe and node_exe:
            sibling = os.path.join(os.path.dirname(node_exe), "npm.cmd")
            if os.path.isfile(sibling):
                npm_exe = os.path.abspath(sibling)
    else:
        found_npm = shutil.which("npm")
        if found_npm and os.path.isfile(found_npm):
            npm_exe = os.path.abspath(found_npm)
        elif node_exe:
            sibling = os.path.join(os.path.dirname(node_exe), "npm")
            if os.path.isfile(sibling):
                npm_exe = os.path.abspath(sibling)

    return node_exe, npm_exe


def _browser_version_sort_key(abs_path: str, base_dir: str) -> Tuple[Tuple[int, ...], str]:
    rel = os.path.relpath(abs_path, base_dir)
    dotted = re.findall(r"\d+(?:\.\d+)+", rel)
    if dotted:
        best = max(dotted, key=lambda s: (s.count("."), len(s)))
        return (tuple(int(part) for part in best.split(".")), rel)
    nums = [int(n) for n in re.findall(r"\d+", rel)]
    return (tuple(nums), rel)


def resolve_browser_executable() -> Optional[str]:
    """
    Resolves a Chromium/Headless-Shell executable for Remotion (forward-slashed abs path):
      1. `REMOTION_BROWSER_EXECUTABLE` env var
      2. `HYPERFRAMES_BROWSER_PATH` env var
      3. Recursive scan of `${HYPERFRAMES_CACHE_DIR:-~/.cache/hyperframes}/chrome/`
         sorted by numeric version tuple for `chrome-headless-shell(.exe)`
      4. Fallback to Chrome/Edge via `dom_renderer.get_browser_executable()`
      5. macOS Chrome fallback (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`)
    """
    for env_key in ("REMOTION_BROWSER_EXECUTABLE", "HYPERFRAMES_BROWSER_PATH"):
        env_browser = str(os.environ.get(env_key) or "").strip()
        if env_browser:
            expanded = os.path.abspath(os.path.expanduser(env_browser))
            if os.path.isfile(expanded):
                return expanded.replace("\\", "/")

    hf_cache_env = str(os.environ.get("HYPERFRAMES_CACHE_DIR") or "").strip()
    if hf_cache_env:
        cache_base = os.path.abspath(os.path.expanduser(hf_cache_env))
        chrome_sub = os.path.join(cache_base, "chrome")
        hf_chrome_cache = chrome_sub if os.path.isdir(chrome_sub) else cache_base
    else:
        hf_chrome_cache = os.path.expanduser("~/.cache/hyperframes/chrome")

    if os.path.isdir(hf_chrome_cache):
        target_name = "chrome-headless-shell.exe" if os.name == "nt" else "chrome-headless-shell"
        fallback_name = "chrome.exe" if os.name == "nt" else "chrome"
        exact_matches: List[str] = []
        secondary_matches: List[str] = []
        for root, _, files in os.walk(hf_chrome_cache):
            for fname in files:
                lower = fname.lower()
                if lower == target_name:
                    exact_matches.append(os.path.abspath(os.path.join(root, fname)))
                elif lower == fallback_name:
                    secondary_matches.append(os.path.abspath(os.path.join(root, fname)))
        if exact_matches:
            exact_matches.sort(key=lambda p: _browser_version_sort_key(p, hf_chrome_cache), reverse=True)
            return exact_matches[0].replace("\\", "/")
        if secondary_matches:
            secondary_matches.sort(key=lambda p: _browser_version_sort_key(p, hf_chrome_cache), reverse=True)
            return secondary_matches[0].replace("\\", "/")

    try:
        from dom_renderer import get_browser_executable as _dom_get_browser

        dom_browser = _dom_get_browser()
        if dom_browser and os.path.isfile(dom_browser):
            return os.path.abspath(dom_browser).replace("\\", "/")
    except Exception:
        pass

    macos_chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    if os.path.isfile(macos_chrome):
        return macos_chrome

    return None


def _check_nvenc_available(ffmpeg_exe: Optional[str]) -> bool:
    if not ffmpeg_exe or not os.path.isfile(ffmpeg_exe):
        return False
    key = os.path.abspath(ffmpeg_exe)
    if key in _NVENC_PROBE_CACHE:
        return _NVENC_PROBE_CACHE[key]

    available = False
    try:
        res = subprocess.run(
            [
                ffmpeg_exe,
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=256x256:d=0.05",
                "-frames:v",
                "1",
                "-c:v",
                "h264_nvenc",
                "-f",
                "null",
                "-",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            shell=False,
            timeout=10,
        )
        available = res.returncode == 0
    except Exception:
        available = False

    _NVENC_PROBE_CACHE[key] = available
    return available


def _read_installed_packages(sidecar_dir: str) -> Dict[str, Optional[str]]:
    versions: Dict[str, Optional[str]] = {}
    nm_dir = os.path.join(sidecar_dir, "node_modules")
    for pkg in _TRACKED_PACKAGES:
        pkg_json = os.path.join(nm_dir, *pkg.split("/"), "package.json")
        ver: Optional[str] = None
        if os.path.isfile(pkg_json):
            try:
                with open(pkg_json, "r", encoding="utf-8") as f:
                    data = json.load(f)
                raw_v = data.get("version")
                if raw_v:
                    ver = str(raw_v)
            except Exception:
                ver = None
        versions[pkg] = ver
    return versions


def _read_preset_meta(sidecar_dir: str) -> Dict[str, Any]:
    meta_path = os.path.join(sidecar_dir, ".preset.json")
    if not os.path.isfile(meta_path):
        return {}
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _sha256_file(file_path: str) -> Optional[str]:
    if not os.path.isfile(file_path):
        return None
    digest = hashlib.sha256()
    with open(file_path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _sync_sidecar_runner_files(sidecar_dir: str) -> List[str]:
    """
    Compares SHA-256 of tracked `backend/remotion_sidecar/{render_scene.mjs, remotion.config.ts}`
    against `<sidecar_dir>` and copies if missing or changed so bootstrapped sidecars never go stale.
    """
    template_dir = get_remotion_template_dir()
    synced: List[str] = []
    if not os.path.isdir(template_dir) or not os.path.isdir(sidecar_dir):
        return synced
    for fname in _RUNNER_SYNC_FILES:
        src_f = os.path.join(template_dir, fname)
        if not os.path.isfile(src_f):
            continue
        dst_f = os.path.join(sidecar_dir, fname)
        if _sha256_file(src_f) != _sha256_file(dst_f):
            shutil.copy2(src_f, dst_f)
            synced.append(fname)
            _log("REMOTION", f"Auto-synced updated sidecar template '{fname}' -> {dst_f}")
    return synced


def _has_required_preset_packages(sidecar_dir: str, preset: str) -> bool:
    nm_dir = os.path.join(sidecar_dir, "node_modules")
    required = _PRESET_REQUIRED_PACKAGES.get(preset, _PRESET_REQUIRED_PACKAGES["lean"])
    for pkg in required:
        pkg_json = os.path.join(nm_dir, *pkg.split("/"), "package.json")
        if not os.path.isfile(pkg_json):
            return False
    return True


def _is_sidecar_installed(sidecar_dir: str, preset: Optional[str] = None) -> bool:
    render_mjs = os.path.join(sidecar_dir, "render_scene.mjs")
    if not os.path.isfile(render_mjs):
        return False
    check_preset = preset if preset in VALID_PRESETS else "lean"
    return _has_required_preset_packages(sidecar_dir, check_preset)


def _find_remotion_best_practices_skill() -> Optional[str]:
    candidates = (
        os.path.expanduser("~/.gemini/config/skills/remotion-best-practices/SKILL.md"),
        os.path.expanduser("~/.agents/skills/remotion-best-practices/SKILL.md"),
    )
    for cand in candidates:
        if os.path.isfile(cand):
            return os.path.abspath(cand)
    return None


def _probe_video_with_ffprobe(file_path: str) -> Dict[str, Any]:
    """
    Probes exact video/audio metadata via `ffprobe` when available on PATH,
    merged with `probe_media_full()` fallback so duration/dims/fps/audio are always accurate.
    """
    abs_path = os.path.abspath(file_path)
    base_info = probe_media_full(abs_path)
    ffprobe_exe = shutil.which("ffprobe")
    if not ffprobe_exe or not os.path.isfile(ffprobe_exe):
        return base_info

    try:
        res = subprocess.run(
            [
                ffprobe_exe,
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                abs_path,
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            shell=False,
            timeout=15,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return base_info
        parsed = json.loads(res.stdout)
        streams = parsed.get("streams") or []
        fmt = parsed.get("format") or {}

        video_stream = next(
            (
                s
                for s in streams
                if s.get("codec_type") == "video"
                and not (isinstance(s.get("disposition"), dict) and s["disposition"].get("attached_pic"))
            ),
            None,
        )
        audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

        dur_val = None
        if video_stream and video_stream.get("duration") not in (None, "N/A"):
            try:
                dur_val = float(video_stream["duration"])
            except (TypeError, ValueError):
                dur_val = None
        if (dur_val is None or dur_val <= 0) and fmt.get("duration") not in (None, "N/A"):
            try:
                dur_val = float(fmt["duration"])
            except (TypeError, ValueError):
                dur_val = None
        if dur_val is not None and dur_val > 0:
            base_info["duration"] = round(dur_val, 6)

        if video_stream:
            base_info["has_video"] = True
            base_info["is_audio_only"] = False
            vw = int(video_stream.get("width") or 0)
            vh = int(video_stream.get("height") or 0)
            rot = int(base_info.get("rotation") or 0)
            if vw > 0 and vh > 0:
                if rot in (90, 270):
                    vw, vh = vh, vw
                base_info["width"] = vw
                base_info["height"] = vh
                base_info["aspect_ratio"] = detect_aspect_ratio(vw, vh)

            rate_str = str(video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate") or "")
            if "/" in rate_str:
                num_s, den_s = rate_str.split("/", 1)
                try:
                    num_f, den_f = float(num_s), float(den_s)
                    if den_f > 0 and num_f > 0:
                        base_info["fps"] = round(num_f / den_f, 3)
                except ValueError:
                    pass

            base_info["video_codec"] = video_stream.get("codec_name")
            if video_stream.get("nb_frames") not in (None, "N/A"):
                try:
                    base_info["nb_frames"] = int(video_stream["nb_frames"])
                except (TypeError, ValueError):
                    pass

        base_info["has_audio"] = audio_stream is not None
        if audio_stream:
            base_info["audio_codec"] = audio_stream.get("codec_name")
            if audio_stream.get("sample_rate") not in (None, "N/A"):
                try:
                    base_info["audio_sample_rate"] = int(audio_stream["sample_rate"])
                except (TypeError, ValueError):
                    pass
    except Exception as exc:
        _log("WARN", f"ffprobe enrichment fell back to ffmpeg probe for '{abs_path}': {exc}")

    return base_info


# ---------------------------------------------------------------------------
# Sidecar Bootstrap & Doctor
# ---------------------------------------------------------------------------

def bootstrap_remotion_sidecar(preset: str = "full", force_reinstall: bool = False) -> Dict[str, Any]:
    """
    Syncs the Remotion 4 sidecar template into `get_remotion_sidecar_dir()` (outside OneDrive),
    selects `package.<preset>.json` (`lean` or `full`), runs `npm install` when required,
    and records `.preset.json`.
    """
    t0 = time.time()
    norm_preset = str(preset or "full").strip().lower()
    if norm_preset not in VALID_PRESETS:
        raise ValueError(f"Invalid Remotion preset '{preset}'. Expected one of: {', '.join(VALID_PRESETS)}")

    node_exe, npm_exe = resolve_node_and_npm()
    if not node_exe or not npm_exe:
        raise FileNotFoundError(
            "Node.js and npm are required to bootstrap the Remotion sidecar. Install Node.js 20+ and ensure it is on PATH."
        )

    template_dir = get_remotion_template_dir()
    if not os.path.isdir(template_dir):
        raise FileNotFoundError(f"Remotion sidecar template directory not found: {template_dir}")

    pkg_template_path = os.path.join(template_dir, f"package.{norm_preset}.json")
    if not os.path.isfile(pkg_template_path):
        raise FileNotFoundError(f"Remotion preset manifest missing: {pkg_template_path}")

    render_template_path = os.path.join(template_dir, "render_scene.mjs")
    if not os.path.isfile(render_template_path):
        raise FileNotFoundError(f"Remotion sidecar runner missing: {render_template_path}")

    sidecar_dir = get_remotion_sidecar_dir()
    os.makedirs(sidecar_dir, exist_ok=True)

    # Read previous preset state before syncing
    prev_meta = _read_preset_meta(sidecar_dir)
    prev_preset = str(prev_meta.get("preset") or "").strip().lower() or None

    # Sync template files while preserving existing node_modules unless force_reinstall
    for fname in _TEMPLATE_SYNC_FILES:
        src_f = os.path.join(template_dir, fname)
        if os.path.isfile(src_f):
            shutil.copy2(src_f, os.path.join(sidecar_dir, fname))

    src_starter = os.path.join(template_dir, "starter")
    if os.path.isdir(src_starter):
        shutil.copytree(src_starter, os.path.join(sidecar_dir, "starter"), dirs_exist_ok=True)

    # Compare target package.<preset>.json against active package.json
    dest_pkg_json = os.path.join(sidecar_dir, "package.json")
    with open(pkg_template_path, "r", encoding="utf-8") as f:
        new_pkg_text = f.read()
    old_pkg_text: Optional[str] = None
    if os.path.isfile(dest_pkg_json):
        try:
            with open(dest_pkg_json, "r", encoding="utf-8") as f:
                old_pkg_text = f.read()
        except OSError:
            old_pkg_text = None

    pkg_changed = old_pkg_text != new_pkg_text
    if pkg_changed or force_reinstall:
        with open(dest_pkg_json, "w", encoding="utf-8") as f:
            f.write(new_pkg_text)

    has_required_pkgs = _has_required_preset_packages(sidecar_dir, norm_preset)
    need_install = bool(
        force_reinstall
        or (not has_required_pkgs)
        or (prev_preset != norm_preset)
        or pkg_changed
    )

    if force_reinstall:
        nm_dir = os.path.join(sidecar_dir, "node_modules")
        if os.path.isdir(nm_dir):
            _log("REMOTION", f"force_reinstall=True: removing existing node_modules at {nm_dir}")
            _rmtree_with_retry(nm_dir)

    if need_install and (force_reinstall or (prev_preset and prev_preset != norm_preset)):
        lockfile = os.path.join(sidecar_dir, "package-lock.json")
        if os.path.isfile(lockfile):
            try:
                os.remove(lockfile)
            except OSError:
                pass

    ran_npm_install = False
    if need_install:
        _log("REMOTION", f"Installing Remotion sidecar ({norm_preset} preset) in {sidecar_dir} ...")
        res = subprocess.run(
            [npm_exe, "install"],
            cwd=sidecar_dir,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            shell=False,
            timeout=600,
        )
        if res.stderr and res.stderr.strip():
            _log("REMOTION", f"npm install stderr (tail): {res.stderr.strip()[-600:]}")
        if res.returncode != 0:
            err_tail = ((res.stderr or "") + "\n" + (res.stdout or "")).strip()[-1500:]
            raise RuntimeError(f"Remotion sidecar `npm install` failed (exit {res.returncode}): {err_tail}")
        ran_npm_install = True
        _log("REMOTION", f"Remotion sidecar ({norm_preset}) installed in {time.time() - t0:.1f}s.")

    installed_pkgs = _read_installed_packages(sidecar_dir)
    remotion_version = installed_pkgs.get("remotion")
    if not remotion_version:
        try:
            parsed_pkg = json.loads(new_pkg_text)
            deps = parsed_pkg.get("dependencies") or {}
            remotion_version = str(deps.get("remotion") or "").lstrip("^~") or None
        except Exception:
            remotion_version = None

    preset_meta = {
        "preset": norm_preset,
        "remotionVersion": remotion_version,
        "installedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }
    with open(os.path.join(sidecar_dir, ".preset.json"), "w", encoding="utf-8") as f:
        json.dump(preset_meta, f, indent=2, ensure_ascii=False)
        f.write("\n")

    return {
        "status": "installed" if ran_npm_install else "up_to_date",
        "ok": _is_sidecar_installed(sidecar_dir, preset=norm_preset),
        "sidecarDir": sidecar_dir,
        "templateDir": template_dir,
        "preset": norm_preset,
        "remotionVersion": remotion_version,
        "ranNpmInstall": ran_npm_install,
        "installedPackages": installed_pkgs,
        "browserExecutable": resolve_browser_executable(),
        "elapsedSeconds": round(time.time() - t0, 2),
    }


def check_remotion_env() -> Dict[str, Any]:
    """
    Returns full diagnostic dictionary for `remotion_doctor()` covering Node, npm,
    shared Remotion sidecar state, exact installed package versions, cached Chromium,
    FFmpeg/NVENC availability, upstream skill presence, and license note.
    """
    node_path, npm_path = resolve_node_and_npm()
    node_version: Optional[str] = None
    if node_path:
        try:
            res = subprocess.run(
                [node_path, "--version"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                shell=False,
                timeout=15,
            )
            if res.returncode == 0 and res.stdout.strip():
                node_version = res.stdout.strip().splitlines()[-1].strip()
        except Exception as exc:
            _log("WARN", f"node --version check failed: {exc}")

    sidecar_dir = get_remotion_sidecar_dir()
    template_dir = get_remotion_template_dir()
    render_script = os.path.join(sidecar_dir, "render_scene.mjs")
    render_script_present = os.path.isfile(render_script)
    installed_packages = _read_installed_packages(sidecar_dir)
    sidecar_installed = bool(
        installed_packages.get("remotion")
        and installed_packages.get("@remotion/renderer")
        and render_script_present
    )

    preset_meta = _read_preset_meta(sidecar_dir)
    preset: Optional[str] = None
    if preset_meta.get("preset") in VALID_PRESETS:
        preset = str(preset_meta["preset"])
    elif sidecar_installed:
        if installed_packages.get("@remotion/three") or installed_packages.get("@remotion/lottie"):
            preset = "full"
        else:
            preset = "lean"

    browser_executable = resolve_browser_executable()

    ffmpeg_path: Optional[str] = None
    try:
        ff = imageio_ffmpeg.get_ffmpeg_exe()
        if ff and os.path.isfile(ff):
            ffmpeg_path = os.path.abspath(ff)
    except Exception:
        ffmpeg_path = None
    nvenc_available = _check_nvenc_available(ffmpeg_path)

    skill_path = _find_remotion_best_practices_skill()

    ok = bool(node_path and sidecar_installed and render_script_present and browser_executable)
    missing: List[str] = []
    if not node_path:
        missing.append("node executable not found on PATH")
    if not sidecar_installed:
        missing.append(
            f"Remotion sidecar not installed in '{sidecar_dir}' "
            "(run `python scripts/install_skills.py --setup-remotion-sidecar` or pass `auto_bootstrap=True`)"
        )
    if not render_script_present:
        missing.append(f"render_scene.mjs not found in '{sidecar_dir}'")
    if not browser_executable:
        missing.append("Chromium / chrome-headless-shell executable not found")

    return {
        "ok": ok,
        "nodePath": node_path,
        "nodeVersion": node_version,
        "npmPath": npm_path,
        "sidecarDir": sidecar_dir,
        "templateDir": template_dir,
        "sidecarInstalled": sidecar_installed,
        "renderScriptPresent": render_script_present,
        "preset": preset,
        "installedPackages": installed_packages,
        "browserExecutable": browser_executable,
        "ffmpegPath": ffmpeg_path,
        "nvencAvailable": nvenc_available,
        "remotionBestPracticesSkillPath": skill_path,
        "licenseNote": REMOTION_LICENSE_NOTE,
        "missingRequirements": missing,
    }


# ---------------------------------------------------------------------------
# Caption Conversion (@remotion/captions)
# ---------------------------------------------------------------------------

def convert_segments_to_remotion_captions(
    segments: List[Dict[str, Any]],
    words_with_energy: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """
    Deterministic 1:1 converter from AutoCaption segments to `@remotion/captions` `Caption[]`.

    Each word becomes:
      {
        "text": (" " + w) if idx > 0 else w,
        "startMs": round(start * 1000),
        "endMs": round(end * 1000),
        "timestampMs": round((start + end) * 500),
        "confidence": float | None,
        "energy": float,
        "segmentIndex": int,
        "pageBreakAfter": bool,
      }
    """
    norm_segs = normalize_segments(segments or [])
    if not norm_segs:
        return []

    energy_by_id: Dict[str, float] = {}
    energy_by_idx: Dict[int, float] = {}
    if words_with_energy:
        flat_energy_words: List[Dict[str, Any]] = []
        for item in words_with_energy:
            if not isinstance(item, dict):
                continue
            if isinstance(item.get("words"), list):
                for sub_w in item["words"]:
                    if isinstance(sub_w, dict):
                        flat_energy_words.append(sub_w)
            else:
                flat_energy_words.append(item)

        for i, ew in enumerate(flat_energy_words):
            raw_e = ew.get("energy")
            if raw_e is None:
                continue
            try:
                val = round(float(raw_e), 3)
            except (TypeError, ValueError):
                continue
            wid = ew.get("id")
            if wid:
                energy_by_id[str(wid)] = val
            idx_key = ew.get("index")
            if isinstance(idx_key, int):
                energy_by_idx[idx_key] = val
            else:
                energy_by_idx[i] = val

    captions: List[Dict[str, Any]] = []
    global_idx = 0

    for seg_idx, seg in enumerate(norm_segs):
        raw_words = seg.get("words") or []
        valid_words: List[Tuple[Dict[str, Any], str]] = []
        for w in raw_words:
            if not isinstance(w, dict):
                continue
            tok = str(w.get("word") if w.get("word") is not None else (w.get("text") or "")).strip()
            if tok:
                valid_words.append((w, tok))

        last_pos = len(valid_words) - 1
        seg_start = float(seg.get("start") or 0.0)

        for pos, (w, tok) in enumerate(valid_words):
            start_s = max(0.0, float(w.get("start", seg_start)))
            end_s = max(start_s, float(w.get("end", start_s)))
            start_ms = int(round(start_s * 1000.0))
            end_ms = max(start_ms + 20, int(round(end_s * 1000.0)))
            timestamp_ms = int(round((start_ms + end_ms) * 0.5))

            conf_raw = w.get("confidence")
            confidence: Optional[float] = None
            if conf_raw is not None:
                try:
                    confidence = round(float(conf_raw), 4)
                except (TypeError, ValueError):
                    confidence = None

            energy_val: float = 0.0
            wid = str(w.get("id") or "")
            if wid and wid in energy_by_id:
                energy_val = energy_by_id[wid]
            elif global_idx in energy_by_idx:
                energy_val = energy_by_idx[global_idx]
            elif w.get("energy") is not None:
                try:
                    energy_val = round(float(w["energy"]), 3)
                except (TypeError, ValueError):
                    energy_val = 0.0

            captions.append(
                {
                    "text": (" " + tok) if global_idx > 0 else tok,
                    "startMs": start_ms,
                    "endMs": end_ms,
                    "timestampMs": timestamp_ms,
                    "confidence": confidence,
                    "energy": energy_val,
                    "segmentIndex": seg_idx,
                    "pageBreakAfter": pos == last_pos,
                }
            )
            global_idx += 1

    return captions


# ---------------------------------------------------------------------------
# Scene Initialization
# ---------------------------------------------------------------------------

def _slugify(raw: str, fallback: str = "scene") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw or "").strip().lower()).strip("_-")
    return cleaned[:48] or fallback


def _copy_starter_src(dest_src_dir: str, sidecar_dir: str, overwrite: bool = False) -> List[str]:
    """Copies starter `src/` files from tracked template (or installed sidecar) respecting `overwrite`."""
    candidates = (
        os.path.join(get_remotion_template_dir(), "starter", "src"),
        os.path.join(sidecar_dir, "starter", "src"),
    )
    starter_src_dir = next((c for c in candidates if os.path.isdir(c)), None)
    if not starter_src_dir:
        raise FileNotFoundError(
            f"Remotion starter template not found in '{candidates[0]}' or '{candidates[1]}'."
        )

    written: List[str] = []
    for root, _, files in os.walk(starter_src_dir):
        rel_root = os.path.relpath(root, starter_src_dir)
        target_root = dest_src_dir if rel_root == "." else os.path.join(dest_src_dir, rel_root)
        os.makedirs(target_root, exist_ok=True)
        for fname in files:
            src_fp = os.path.join(root, fname)
            dst_fp = os.path.join(target_root, fname)
            if overwrite or not os.path.isfile(dst_fp):
                shutil.copy2(src_fp, dst_fp)
                written.append(os.path.abspath(dst_fp))
    return written


def init_remotion_scene(
    project_id: Optional[str] = None,
    scene_name: Optional[str] = None,
    scene_dir: Optional[str] = None,
    preset: str = "full",
    auto_bootstrap: bool = False,
    fonts: Optional[List[str]] = None,
    include_source_video: bool = True,
    width: Optional[int] = None,
    height: Optional[int] = None,
    fps: Optional[float] = None,
    duration_seconds: Optional[float] = None,
    title: Optional[str] = None,
    subtitle: Optional[str] = None,
    accent_color: str = "#64F4AC",
    overwrite: bool = False,
) -> Dict[str, Any]:
    """
    Initializes a lightweight Remotion 4 scene folder (zero per-project `node_modules`)
    either standalone (intros/outros/promos) or linked to an AutoCaption `project_id`
    (auto-exporting Faster-Whisper captions as `@remotion/captions` `Caption[]`, RMS word
    energies, staged Adobe/PC fonts, registered assets, trimmed `source_video.mp4` or
    `source_audio.<ext>`, `director_context.json`, and `props.json`, and persisting
    `project["remotionScene"]`).

    When `project_id` is passed, explicit `width`/`height`/`fps`/`duration_seconds`
    overrides take precedence and fall back to the project's dimensions/fps/duration;
    standalone scenes default to 1920x1080 @ 60fps for 10.0s.
    """
    norm_preset = str(preset or "full").strip().lower()
    if norm_preset not in VALID_PRESETS:
        raise ValueError(f"Invalid Remotion preset '{preset}'. Expected one of: {', '.join(VALID_PRESETS)}")

    sidecar_dir = get_remotion_sidecar_dir()
    sidecar_ready = _is_sidecar_installed(sidecar_dir, preset=norm_preset)
    if auto_bootstrap and not sidecar_ready:
        bootstrap_remotion_sidecar(preset=norm_preset)
        sidecar_ready = _is_sidecar_installed(sidecar_dir, preset=norm_preset)

    proj: Optional[Dict[str, Any]] = None
    if project_id and str(project_id).strip():
        proj = require_project(project_id)

    # Resolve destination scene_dir
    if scene_dir and str(scene_dir).strip():
        dest_scene_dir = os.path.abspath(os.path.expanduser(str(scene_dir).strip()))
    elif proj is not None:
        dest_scene_dir = os.path.abspath(os.path.join(get_project_dir(proj["id"]), "remotion"))
    else:
        slug_source = scene_name or title or f"scene_{int(time.time())}"
        slug = _slugify(slug_source, fallback=f"scene_{int(time.time())}")
        dest_scene_dir = os.path.abspath(os.path.join(PROJECTS_DIR, f"remotion_{slug}"))

    src_dir = os.path.join(dest_scene_dir, "src")
    public_dir = os.path.join(dest_scene_dir, "public")
    fonts_dir = os.path.join(public_dir, "fonts")
    for d in (dest_scene_dir, src_dir, public_dir, fonts_dir):
        os.makedirs(d, exist_ok=True)

    _copy_starter_src(src_dir, sidecar_dir, overwrite=bool(overwrite))

    captions: List[Dict[str, Any]] = []
    font_stage: Optional[Dict[str, Any]] = None
    source_video_rel: Optional[str] = None
    source_audio_rel: Optional[str] = None
    synced_assets: List[Dict[str, Any]] = []
    director_context: Optional[Dict[str, Any]] = None
    has_src_audio = False

    if proj is not None:
        pdir = get_project_dir(proj["id"])
        src_path = resolve_project_source_path(proj)
        media_info: Dict[str, Any] = {}
        if src_path and os.path.isfile(src_path):
            try:
                media_info = probe_media_full(src_path)
            except Exception as exc:
                _log("WARN", f"probe_media_full failed for '{src_path}': {exc}")

        raw_w = (
            int(width)
            if (width is not None and int(width) > 0)
            else int(proj.get("videoWidth") or proj.get("width") or media_info.get("width") or 1080)
        )
        raw_h = (
            int(height)
            if (height is not None and int(height) > 0)
            else int(proj.get("videoHeight") or proj.get("height") or media_info.get("height") or 1920)
        )
        eff_w = max(2, raw_w & ~1)
        eff_h = max(2, raw_h & ~1)
        aspect = (
            detect_aspect_ratio(eff_w, eff_h)
            if (width is not None or height is not None)
            else (proj.get("aspectRatio") or detect_aspect_ratio(eff_w, eff_h))
        )

        raw_fps = (
            float(fps)
            if (fps is not None and float(fps) > 0)
            else float(proj.get("videoFps") or proj.get("fps") or media_info.get("fps") or 60.0)
        )
        eff_fps = max(1, int(round(raw_fps)))

        source_dur = float(proj.get("sourceDuration") or media_info.get("duration") or proj.get("duration") or 0.0)
        raw_clips = proj.get("videoClips") or []
        norm_clips = normalize_video_clips(raw_clips, source_dur) if (raw_clips and source_dur > 0) else []
        edited = is_timeline_edited(norm_clips, source_dur) if (src_path and norm_clips and source_dur > 0) else False

        if duration_seconds is not None and float(duration_seconds) > 0:
            eff_dur = float(duration_seconds)
        elif edited:
            eff_dur = float(get_edited_duration(norm_clips, source_dur) or proj.get("duration") or source_dur or 2.0)
        else:
            eff_dur = float(proj.get("duration") or source_dur or 2.0)
        eff_dur = max(0.2, round(eff_dur, 4))
        duration_in_frames = max(1, int(round(eff_dur * eff_fps)))

        # Stage source video or audio-only media (honoring videoClips trims via render_trimmed_clean_video)
        has_src_video = bool(src_path and os.path.isfile(src_path) and has_real_video_stream(src_path))
        has_src_audio = bool(media_info.get("has_audio"))
        dest_video_path = os.path.join(public_dir, "source_video.mp4")

        if include_source_video and has_src_video and src_path:
            if edited:
                clip_sig = json.dumps(norm_clips, sort_keys=True)
                sig_path = os.path.join(public_dir, ".source_video_sig.json")
                sig_payload = {
                    "src": os.path.abspath(src_path),
                    "mtime": os.path.getmtime(src_path),
                    "clips": clip_sig,
                }
                need_trim = True
                if os.path.isfile(dest_video_path) and os.path.isfile(sig_path):
                    try:
                        with open(sig_path, "r", encoding="utf-8") as sf:
                            if json.load(sf) == sig_payload:
                                need_trim = False
                    except Exception:
                        pass
                if need_trim:
                    render_trimmed_clean_video(src_path, dest_video_path, norm_clips)
                    with open(sig_path, "w", encoding="utf-8") as sf:
                        json.dump(sig_payload, sf)
            else:
                _remux_or_copy_source_video(src_path, dest_video_path)
            if os.path.isfile(dest_video_path):
                source_video_rel = "source_video.mp4"
        elif include_source_video and (not has_src_video) and has_src_audio and src_path:
            if edited:
                audio_fname = "source_audio.m4a"
                dest_audio_path = os.path.join(public_dir, audio_fname)
                clip_sig = json.dumps(norm_clips, sort_keys=True)
                sig_path = os.path.join(public_dir, ".source_audio_sig.json")
                sig_payload = {
                    "src": os.path.abspath(src_path),
                    "mtime": os.path.getmtime(src_path),
                    "clips": clip_sig,
                }
                need_trim = True
                if os.path.isfile(dest_audio_path) and os.path.isfile(sig_path):
                    try:
                        with open(sig_path, "r", encoding="utf-8") as sf:
                            if json.load(sf) == sig_payload:
                                need_trim = False
                    except Exception:
                        pass
                if need_trim:
                    render_trimmed_clean_video(src_path, dest_audio_path, norm_clips)
                    with open(sig_path, "w", encoding="utf-8") as sf:
                        json.dump(sig_payload, sf)
            else:
                src_ext = os.path.splitext(src_path)[1].lower()
                if src_ext not in (".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".opus"):
                    src_ext = ".m4a"
                audio_fname = f"source_audio{src_ext}"
                dest_audio_path = os.path.join(public_dir, audio_fname)
                _copy_or_link_file(src_path, dest_audio_path)
            if os.path.isfile(dest_audio_path):
                source_audio_rel = audio_fname

        # Project unprojected source segments if timeline was edited without caption ripple
        segs_for_timeline = normalize_segments(proj.get("segments") or [])
        if edited and norm_clips and segs_for_timeline:
            max_seg_end = max((float(s.get("end") or 0.0) for s in segs_for_timeline), default=0.0)
            if (proj.get("linkCaptionsToVideo") is False) or (max_seg_end > eff_dur + 0.25):
                projected = project_source_segments_to_timeline(segs_for_timeline, norm_clips)
                if projected:
                    segs_for_timeline = projected

        enriched_segs = gr.compute_word_energies(
            src_path,
            segs_for_timeline,
            norm_clips if edited else (proj.get("videoClips") or None),
        )
        flat_words = [w for s in enriched_segs for w in (s.get("words") or []) if isinstance(w, dict)]
        captions = convert_segments_to_remotion_captions(enriched_segs, flat_words)

        # Stage project / requested fonts into public/fonts/ + public/fonts/fonts.css
        proj_style = proj.get("style") if isinstance(proj.get("style"), dict) else {}
        hf_scene = proj.get("hyperframesScene") if isinstance(proj.get("hyperframesScene"), dict) else {}
        gs_scene = proj.get("generativeScene") if isinstance(proj.get("generativeScene"), dict) else {}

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

        font_stage = stage_fonts_for_hyperframes(requested_fonts, fonts_dir)
        staged_fonts = list(font_stage["staged_families"]) if font_stage else []

        # Sync registered assets from projects/<id>/assets/ -> public/media/
        media_dest = os.path.join(public_dir, "media")
        os.makedirs(media_dest, exist_ok=True)
        src_assets_dir = os.path.join(pdir, "assets")
        synced_media_files: Dict[str, str] = {}
        if os.path.isdir(src_assets_dir):
            for fn in os.listdir(src_assets_dir):
                fp = os.path.join(src_assets_dir, fn)
                if os.path.isfile(fp):
                    _copy_or_link_file(fp, os.path.join(media_dest, fn))
                    synced_media_files[fn] = f"media/{fn}"

        raw_assets = list(hf_scene.get("assets") or gs_scene.get("assets") or [])
        seen_media_names = set()
        for asset in raw_assets:
            if not isinstance(asset, dict):
                continue
            item = dict(asset)
            base_fn = os.path.basename(str(item.get("file") or item.get("url") or ""))
            if base_fn and base_fn in synced_media_files:
                item["url"] = synced_media_files[base_fn]
                item["file"] = f"media/{base_fn}"
                seen_media_names.add(base_fn)
            synced_assets.append(item)
        for fn, rel_url in sorted(synced_media_files.items()):
            if fn not in seen_media_names:
                synced_assets.append(
                    {
                        "asset_id": os.path.splitext(fn)[0],
                        "url": rel_url,
                        "file": f"media/{fn}",
                    }
                )

        subject_zones = list(hf_scene.get("subjectZones") or gs_scene.get("subjectZones") or [])
        audio_cfg = dict(hf_scene.get("audio") or gs_scene.get("audio") or {})

        director_context = {
            "schemaVersion": REMOTION_SCHEMA_VERSION,
            "project_id": proj["id"],
            "projectId": proj["id"],
            "title": proj.get("title") or "Untitled Project",
            "width": eff_w,
            "height": eff_h,
            "fps": eff_fps,
            "duration": eff_dur,
            "durationInFrames": duration_in_frames,
            "aspectRatio": aspect,
            "segments": enriched_segs,
            "words": flat_words,
            "style": proj_style,
            "fonts": staged_fonts,
            "assets": synced_assets,
            "subjectZones": subject_zones,
            "audio": audio_cfg,
            "safeZones": gr.SAFE_ZONES.get(aspect, gr.SAFE_ZONES["9:16"]),
            "safeZonesAll": gr.SAFE_ZONES,
            "hasSourceVideo": bool(source_video_rel),
            "sourceVideo": source_video_rel,
            "sourceVideoUrl": source_video_rel,
            "hasSourceAudio": has_src_audio,
            "sourceAudio": source_audio_rel,
            "sourceAudioUrl": source_audio_rel,
        }

        captions_json_path = os.path.join(public_dir, "captions.json")
        with open(captions_json_path, "w", encoding="utf-8") as f:
            json.dump(captions, f, indent=2, ensure_ascii=False)
            f.write("\n")

        director_ctx_path = os.path.join(public_dir, "director_context.json")
        with open(director_ctx_path, "w", encoding="utf-8") as f:
            json.dump(director_context, f, indent=2, ensure_ascii=False)
            f.write("\n")

        props_payload: Dict[str, Any] = {
            "title": title if title is not None else (proj.get("title") or "AutoCaption Scene"),
            "subtitle": subtitle if subtitle is not None else (proj.get("captionSnippet") or ""),
            "accentColor": accent_color or "#64F4AC",
            "width": eff_w,
            "height": eff_h,
            "fps": eff_fps,
            "durationInFrames": duration_in_frames,
            "fonts": staged_fonts,
            "captions": captions,
            "directorContext": director_context,
            "sourceVideo": source_video_rel,
            "sourceAudio": source_audio_rel,
        }
    else:
        eff_w = max(2, int(width if (width is not None and int(width) > 0) else 1920) & ~1)
        eff_h = max(2, int(height if (height is not None and int(height) > 0) else 1080) & ~1)
        eff_fps = max(1, int(round(float(fps if (fps is not None and float(fps) > 0) else 60.0))))
        eff_dur = max(0.2, float(duration_seconds if (duration_seconds is not None and float(duration_seconds) > 0) else 10.0))
        duration_in_frames = max(1, int(round(eff_dur * eff_fps)))

        standalone_fonts = list(fonts) if fonts is not None else ["Inter", "Montserrat"]
        font_stage = stage_fonts_for_hyperframes(standalone_fonts, fonts_dir)
        staged_fonts = list(font_stage["staged_families"]) if font_stage else []

        props_payload = {
            "title": title if title is not None else (scene_name or "AutoCaption Studio"),
            "subtitle": subtitle if subtitle is not None else "Code-Driven 60 FPS Motion",
            "accentColor": accent_color or "#64F4AC",
            "width": eff_w,
            "height": eff_h,
            "fps": eff_fps,
            "durationInFrames": duration_in_frames,
            "fonts": staged_fonts,
            "captions": [],
            "directorContext": None,
            "sourceVideo": None,
            "sourceAudio": None,
        }

    props_path = os.path.join(dest_scene_dir, "props.json")
    with open(props_path, "w", encoding="utf-8") as f:
        json.dump(props_payload, f, indent=2, ensure_ascii=False)
        f.write("\n")

    entry_path = os.path.abspath(os.path.join(src_dir, "index.ts"))
    if not os.path.isfile(entry_path):
        for alt in ("index.tsx", "index.js"):
            cand = os.path.join(src_dir, alt)
            if os.path.isfile(cand):
                entry_path = os.path.abspath(cand)
                break

    remotion_scene_meta: Optional[Dict[str, Any]] = None
    if proj is not None:
        prev_rm = dict(proj.get("remotionScene") or {}) if isinstance(proj.get("remotionScene"), dict) else {}
        entry_rel = os.path.relpath(entry_path, dest_scene_dir).replace("\\", "/")
        remotion_scene_meta = {
            **prev_rm,
            "schemaVersion": REMOTION_SCENE_SCHEMA_VERSION,
            "sceneDir": os.path.abspath(dest_scene_dir),
            "entryFile": entry_rel,
            "compositionId": str(prev_rm.get("compositionId") or "MainScene"),
            "preset": norm_preset,
            "width": eff_w,
            "height": eff_h,
            "fps": eff_fps,
            "durationInFrames": duration_in_frames,
            "fonts": staged_fonts,
            "hasSourceVideo": bool(source_video_rel),
            "hasSourceAudio": bool(has_src_audio),
            "updatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }
        proj["remotionScene"] = remotion_scene_meta
        save_project(proj)

    result: Dict[str, Any] = {
        "status": "initialized",
        "scene_dir": dest_scene_dir,
        "entry_path": entry_path,
        "public_dir": os.path.abspath(public_dir),
        "props_path": os.path.abspath(props_path),
        "captions_count": len(captions),
        "sidecar_dir": sidecar_dir,
        "sidecar_ready": sidecar_ready,
        "width": eff_w,
        "height": eff_h,
        "fps": eff_fps,
        "duration_in_frames": duration_in_frames,
    }
    if proj is not None:
        result["project_id"] = proj["id"]
        result["source_video"] = source_video_rel
        result["source_audio"] = source_audio_rel
        result["assets"] = synced_assets
        result["remotionScene"] = remotion_scene_meta
    if font_stage is not None:
        result["fonts"] = font_stage
    return result


# ---------------------------------------------------------------------------
# Scene Rendering (Still & Video)
# ---------------------------------------------------------------------------

def _parse_final_json_line(raw_stdout: str) -> Optional[Dict[str, Any]]:
    lines = [ln.strip() for ln in (raw_stdout or "").splitlines() if ln.strip()]
    for line in reversed(lines):
        if line.startswith("{") and line.endswith("}"):
            try:
                parsed = json.loads(line)
                if isinstance(parsed, dict):
                    return parsed
            except Exception:
                continue
    txt = (raw_stdout or "").strip()
    if txt:
        first_b = txt.find("{")
        last_b = txt.rfind("}")
        if first_b != -1 and last_b > first_b:
            try:
                parsed = json.loads(txt[first_b : last_b + 1])
                if isinstance(parsed, dict):
                    return parsed
            except Exception:
                pass
    return None


def _resolve_scene_entry(abs_scene_dir: str) -> str:
    for rel in (
        os.path.join("src", "index.ts"),
        os.path.join("src", "index.tsx"),
        os.path.join("src", "index.js"),
        "index.ts",
        "index.tsx",
    ):
        cand = os.path.join(abs_scene_dir, rel)
        if os.path.isfile(cand):
            return os.path.abspath(cand)
    raise FileNotFoundError(
        f"Remotion scene entry file (src/index.ts or src/index.tsx) not found in '{abs_scene_dir}'."
    )


def _assemble_remotion_contact_sheet(
    outputs: List[Dict[str, Any]],
    sheet_path: str,
    fps: Optional[float] = None,
) -> str:
    """
    Assembles a crisp labeled PNG contact sheet from rendered Remotion stills.
    Uses Pillow (`PIL.Image`) when installed, with a seamless pure-numpy/PyAV
    fallback via `generative_renderer` helpers so contact sheets always work.
    """
    valid_items = [o for o in outputs if isinstance(o, dict) and os.path.isfile(str(o.get("output_path") or ""))]
    if not valid_items:
        raise ValueError("Cannot assemble contact sheet: no valid still PNGs were rendered.")

    n = len(valid_items)
    cols = min(4, max(1, n))
    rows = int(math.ceil(n / float(cols)))
    gap = 8
    os.makedirs(os.path.dirname(os.path.abspath(sheet_path)), exist_ok=True)

    def _label_for(frame_num: int) -> str:
        if fps and fps > 0:
            return f"f={frame_num} t={frame_num / float(fps):.2f}s"
        return f"f={frame_num}"

    try:
        from PIL import Image, ImageDraw, ImageFont  # type: ignore

        first_img = Image.open(valid_items[0]["output_path"])
        src_w, src_h = first_img.size
        first_img.close()
        tile_w = max(240, min(420, int(round(1440 / float(cols)))))
        tile_h = max(160, int(round(tile_w * (src_h / float(max(1, src_w))))))
        sheet_w = cols * tile_w + (cols + 1) * gap
        sheet_h = rows * tile_h + (rows + 1) * gap

        canvas = Image.new("RGB", (sheet_w, sheet_h), (16, 18, 26))
        draw = ImageDraw.Draw(canvas)
        font_obj = ImageFont.load_default()
        resample_filter = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.BICUBIC)

        for idx, item in enumerate(valid_items):
            r = idx // cols
            c = idx % cols
            with Image.open(item["output_path"]) as im:
                rgba = im.convert("RGBA")
                bg_tile = Image.new("RGBA", rgba.size, (16, 18, 26, 255))
                comp = Image.alpha_composite(bg_tile, rgba).convert("RGB")
                tile = comp.resize((tile_w, tile_h), resample_filter)
            x0 = gap + c * (tile_w + gap)
            y0 = gap + r * (tile_h + gap)
            canvas.paste(tile, (x0, y0))

            label = _label_for(int(item["frame"]))
            bbox = draw.textbbox((0, 0), label, font=font_obj)
            tw = max(1, bbox[2] - bbox[0])
            th = max(1, bbox[3] - bbox[1])
            pad_x, pad_y = 8, 5
            draw.rectangle(
                [x0 + 6, y0 + 6, x0 + 6 + tw + pad_x * 2, y0 + 6 + th + pad_y * 2],
                fill=(12, 16, 24),
                outline=(56, 189, 248),
            )
            draw.text((x0 + 6 + pad_x, y0 + 6 + pad_y), label, fill=(248, 250, 252), font=font_obj)

        canvas.save(sheet_path, format="PNG")
        return os.path.abspath(sheet_path)
    except ImportError:
        pass

    # Fallback without Pillow: decode RGBA PNGs via PyAV & assemble with numpy/zlib PNG encoder
    decoded_frames: List[Tuple[int, np.ndarray]] = []
    for item in valid_items:
        with open(item["output_path"], "rb") as f:
            rgba = gr._decode_png_rgba(f.read())
        bg = np.full((rgba.shape[0], rgba.shape[1], 3), (16, 18, 26), dtype=np.uint8)
        rgb = gr._alpha_composite(bg, rgba)
        decoded_frames.append((int(item["frame"]), rgb))

    src_h, src_w = decoded_frames[0][1].shape[:2]
    tile_w = max(240, min(420, int(round(1440 / float(cols)))))
    tile_h = max(160, int(round(tile_w * (src_h / float(max(1, src_w))))))
    sheet_w = cols * tile_w + (cols + 1) * gap
    sheet_h = rows * tile_h + (rows + 1) * gap
    sheet = np.full((sheet_h, sheet_w, 3), 16, dtype=np.uint8)

    for idx, (frame_num, rgb) in enumerate(decoded_frames):
        r = idx // cols
        c = idx % cols
        tile_small = gr._resize_rgb(rgb, tile_w, tile_h).copy()
        gr._draw_label_badge(tile_small, _label_for(frame_num), x=6, y=6, scale=2)
        y0 = gap + r * (tile_h + gap)
        x0 = gap + c * (tile_w + gap)
        sheet[y0 : y0 + tile_h, x0 : x0 + tile_w] = tile_small

    with open(sheet_path, "wb") as f:
        f.write(gr._encode_png(sheet))
    return os.path.abspath(sheet_path)


def render_remotion_scene(
    scene_dir: Optional[str] = None,
    composition_id: str = "MainScene",
    mode: str = "video",
    output_path: Optional[str] = None,
    frame: int = 0,
    props_path: Optional[str] = None,
    codec: str = "h264",
    hardware_acceleration: str = "if-possible",
    video_bitrate: str = "14M",
    crf: int = 16,
    auto_bootstrap: bool = False,
    preset: str = "full",
    project_id: Optional[str] = None,
    frames: Optional[List[int]] = None,
    contact_sheet: bool = False,
    transparent: bool = False,
    color_space: str = "bt709",
    prores_profile: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Renders a Remotion composition (either single/batch PNG stills with optional contact sheet
    or a full video MP4/WebM/MOV including alpha-transparent overlays) using the shared
    sidecar's `render_scene.mjs` (auto-synced via SHA-256), cached Chromium executable, and
    GPU NVENC when `hardware_acceleration != "disable"`.
    """
    t0 = time.time()
    norm_mode = str(mode or "video").strip().lower()
    if norm_mode not in ("video", "still"):
        raise ValueError(f"Invalid render mode '{mode}'. Expected 'video' or 'still'.")

    norm_codec = str(codec or "h264").strip().lower()
    if norm_codec not in VALID_CODECS:
        raise ValueError(f"Invalid codec '{codec}'. Expected one of: {', '.join(VALID_CODECS)}")

    norm_hw = str(hardware_acceleration or "if-possible").strip().lower()
    if norm_hw not in VALID_HW_MODES:
        raise ValueError(
            f"Invalid hardware_acceleration '{hardware_acceleration}'. Expected one of: {', '.join(VALID_HW_MODES)}"
        )

    norm_color_space = str(color_space or "bt709").strip().lower()
    if norm_color_space not in VALID_COLOR_SPACES:
        raise ValueError(
            f"Invalid color_space '{color_space}'. Expected one of: {', '.join(VALID_COLOR_SPACES)}"
        )

    norm_transparent = bool(transparent)
    if norm_transparent and norm_codec == "h264":
        norm_codec = "vp9"

    norm_prores_profile = (
        str(prores_profile).strip().lower() if (prores_profile is not None and str(prores_profile).strip()) else None
    )

    proj: Optional[Dict[str, Any]] = None
    if project_id and str(project_id).strip():
        proj = require_project(project_id)

    if scene_dir and str(scene_dir).strip():
        abs_scene_dir = os.path.abspath(os.path.expanduser(str(scene_dir).strip()))
    elif proj is not None:
        rm_meta = proj.get("remotionScene") if isinstance(proj.get("remotionScene"), dict) else {}
        cand_dir = rm_meta.get("sceneDir") or os.path.join(get_project_dir(proj["id"]), "remotion")
        abs_scene_dir = os.path.abspath(os.path.expanduser(str(cand_dir)))
    else:
        raise ValueError("render_remotion_scene requires either `scene_dir` or `project_id`.")

    if not os.path.isdir(abs_scene_dir):
        raise FileNotFoundError(f"Remotion scene directory not found: {abs_scene_dir}")

    entry_path = _resolve_scene_entry(abs_scene_dir)
    public_dir = os.path.join(abs_scene_dir, "public")

    resolved_props: Optional[str] = None
    if props_path and str(props_path).strip():
        cand_props = os.path.abspath(os.path.expanduser(str(props_path).strip()))
        if not os.path.isfile(cand_props):
            raise FileNotFoundError(f"Remotion props file not found: {cand_props}")
        resolved_props = cand_props
    else:
        default_props = os.path.join(abs_scene_dir, "props.json")
        if os.path.isfile(default_props):
            resolved_props = os.path.abspath(default_props)

    node_exe, _ = resolve_node_and_npm()
    if not node_exe:
        raise FileNotFoundError("Node.js executable not found on PATH.")

    sidecar_dir = get_remotion_sidecar_dir()
    if not _is_sidecar_installed(sidecar_dir):
        if auto_bootstrap:
            bootstrap_remotion_sidecar(preset=preset)
        else:
            raise RuntimeError(
                f"Remotion sidecar is not installed at '{sidecar_dir}'. "
                "Run `python scripts/install_skills.py --setup-remotion-sidecar` or pass `auto_bootstrap=True`."
            )

    # Auto-sync tracked render_scene.mjs & remotion.config.ts by SHA-256 before invoking Node
    _sync_sidecar_runner_files(sidecar_dir)

    render_script = os.path.join(sidecar_dir, "render_scene.mjs")
    if not os.path.isfile(render_script):
        raise FileNotFoundError(f"Remotion sidecar runner missing: {render_script}")

    comp_id = str(composition_id or "MainScene").strip() or "MainScene"
    batch_frames: Optional[List[int]] = None
    if norm_mode == "still" and frames is not None and len(frames) > 0:
        batch_frames = [int(f) for f in frames]

    still_out_dir: Optional[str] = None
    if norm_mode == "still" and batch_frames:
        if output_path and str(output_path).strip():
            raw_out = os.path.abspath(os.path.expanduser(str(output_path).strip()))
            if os.path.splitext(raw_out)[1].lower() in (".png", ".jpg", ".jpeg", ".webp"):
                still_out_dir = os.path.dirname(raw_out)
            else:
                still_out_dir = raw_out
        else:
            still_out_dir = os.path.abspath(os.path.join(abs_scene_dir, "previews"))
        os.makedirs(still_out_dir, exist_ok=True)
        abs_out = os.path.join(still_out_dir, f"still_f{batch_frames[0]}.png")
    elif output_path and str(output_path).strip():
        abs_out = os.path.abspath(os.path.expanduser(str(output_path).strip()))
        os.makedirs(os.path.dirname(abs_out), exist_ok=True)
    elif norm_mode == "still":
        abs_out = os.path.abspath(os.path.join(abs_scene_dir, "previews", f"still_f{int(frame)}.png"))
        os.makedirs(os.path.dirname(abs_out), exist_ok=True)
    else:
        scene_slug = _slugify(os.path.basename(abs_scene_dir), fallback="remotion_scene")
        comp_slug = _slugify(comp_id, fallback="MainScene")
        ext_map = {"h264": ".mp4", "vp8": ".webm", "vp9": ".webm", "prores": ".mov"}
        ext = ext_map.get(norm_codec, ".mp4")
        abs_out = os.path.abspath(os.path.join(EXPORTS_DIR, f"{scene_slug}_{comp_slug}{ext}"))
        os.makedirs(os.path.dirname(abs_out), exist_ok=True)

    browser_exe = resolve_browser_executable()
    cmd: List[str] = [
        node_exe,
        render_script,
        "--entry",
        entry_path,
        "--comp-id",
        comp_id,
        "--mode",
        norm_mode,
        "--out",
        abs_out,
    ]
    if os.path.isdir(public_dir):
        cmd.extend(["--public-dir", os.path.abspath(public_dir)])
    if resolved_props:
        cmd.extend(["--props", resolved_props])
    if browser_exe:
        cmd.extend(["--browser-executable", browser_exe])
    if norm_transparent:
        cmd.append("--transparent")

    if norm_mode == "still":
        if batch_frames:
            cmd.extend(["--frames", ",".join(str(f) for f in batch_frames), "--out-dir", still_out_dir or os.path.dirname(abs_out)])
        else:
            cmd.extend(["--frame", str(int(frame))])
    else:
        cmd.extend(
            [
                "--codec",
                norm_codec,
                "--hardware-acceleration",
                norm_hw,
                "--color-space",
                norm_color_space,
            ]
        )
        if norm_prores_profile:
            cmd.extend(["--prores-profile", norm_prores_profile])
        if norm_codec != "prores":
            if norm_hw == "disable":
                cmd.extend(["--crf", str(int(crf))])
            else:
                cmd.extend(["--video-bitrate", str(video_bitrate)])

    env = os.environ.copy()
    if browser_exe:
        env["REMOTION_BROWSER_EXECUTABLE"] = browser_exe

    timeout_sec = 300 if norm_mode == "still" else 900
    _log("REMOTION", f"Rendering Remotion {norm_mode} ({comp_id}) -> {still_out_dir if batch_frames else abs_out}")
    res = subprocess.run(
        cmd,
        cwd=sidecar_dir,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
        shell=False,
        timeout=timeout_sec,
    )

    if res.stderr and res.stderr.strip():
        _log("REMOTION", f"render_scene.mjs stderr (tail): {res.stderr.strip()[-800:]}")

    parsed = _parse_final_json_line(res.stdout)

    # Resolve produced output path(s)
    outputs_list: List[Dict[str, Any]] = []
    actual_out = abs_out
    if isinstance(parsed, dict):
        if isinstance(parsed.get("outputs"), list):
            for item in parsed["outputs"]:
                if not isinstance(item, dict):
                    continue
                op = str(item.get("outputPath") or item.get("output_path") or "").strip()
                if op and os.path.isfile(op):
                    outputs_list.append(
                        {
                            "frame": int(item.get("frame", 0)),
                            "output_path": os.path.abspath(op),
                            "file_size_bytes": os.path.getsize(op),
                        }
                    )
        p_out = str(parsed.get("outputPath") or "").strip()
        if p_out and os.path.isfile(p_out):
            actual_out = os.path.abspath(p_out)
        elif outputs_list:
            actual_out = outputs_list[0]["output_path"]

    failed = (
        res.returncode != 0
        or (isinstance(parsed, dict) and parsed.get("ok") is False)
        or (batch_frames is not None and not outputs_list)
        or (batch_frames is None and not os.path.isfile(actual_out))
    )
    if failed:
        err_detail: Optional[str] = None
        err_json = _parse_final_json_line(res.stderr)
        if isinstance(err_json, dict) and err_json.get("error"):
            err_detail = str(err_json["error"])
        elif isinstance(parsed, dict) and parsed.get("error"):
            err_detail = str(parsed["error"])
        else:
            err_detail = ((res.stderr or "") + "\n" + (res.stdout or "")).strip()[-1500:]
        raise RuntimeError(f"Remotion {norm_mode} render failed (exit {res.returncode}): {err_detail}")

    file_size = os.path.getsize(actual_out) if os.path.isfile(actual_out) else 0
    result: Dict[str, Any] = {
        "status": "completed",
        "ok": True,
        "mode": norm_mode,
        "composition_id": comp_id,
        "output_path": actual_out,
        "file_size_bytes": file_size,
        "transparent": norm_transparent,
        "elapsed_seconds": round(time.time() - t0, 2),
        "browser_executable": browser_exe,
    }

    if isinstance(parsed, dict):
        if parsed.get("width") is not None:
            result["width"] = int(parsed["width"])
        if parsed.get("height") is not None:
            result["height"] = int(parsed["height"])
        if parsed.get("fps") is not None:
            result["fps"] = float(parsed["fps"])
        if parsed.get("durationInFrames") is not None:
            result["duration_in_frames"] = int(parsed["durationInFrames"])
        if parsed.get("codec") is not None:
            result["codec"] = str(parsed["codec"])
        if parsed.get("hardwareAcceleration") is not None:
            result["hardware_acceleration"] = str(parsed["hardwareAcceleration"])
        if parsed.get("colorSpace") is not None:
            result["color_space"] = str(parsed["colorSpace"])

    if norm_mode == "still":
        if outputs_list:
            result["outputs"] = outputs_list
            result["frames"] = [o["frame"] for o in outputs_list]
            result["frame"] = outputs_list[0]["frame"]
            if contact_sheet and len(outputs_list) >= 2:
                sheet_target = os.path.join(still_out_dir or os.path.dirname(actual_out), "contact_sheet.png")
                result["contact_sheet_path"] = _assemble_remotion_contact_sheet(
                    outputs_list,
                    sheet_target,
                    fps=result.get("fps"),
                )
        else:
            clamped_frame = (
                int(parsed["frame"])
                if (isinstance(parsed, dict) and parsed.get("frame") is not None)
                else int(frame)
            )
            result["frame"] = clamped_frame
    else:
        result.setdefault("codec", norm_codec)
        result.setdefault("color_space", norm_color_space)
        probe = _probe_video_with_ffprobe(actual_out)
        result["duration"] = float(probe.get("duration") or 0.0)
        result["width"] = int(probe.get("width") or result.get("width") or 0)
        result["height"] = int(probe.get("height") or result.get("height") or 0)
        result["fps"] = float(probe.get("fps") or result.get("fps") or 0.0)
        result["has_audio"] = bool(probe.get("has_audio"))
        result["ffprobe"] = probe

    if proj is not None:
        rm_meta = dict(proj.get("remotionScene") or {}) if isinstance(proj.get("remotionScene"), dict) else {}
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        rm_meta.setdefault("schemaVersion", REMOTION_SCENE_SCHEMA_VERSION)
        rm_meta.setdefault("sceneDir", abs_scene_dir)
        rm_meta["compositionId"] = comp_id
        rm_meta["lastRenderPath"] = actual_out
        rm_meta["lastRenderMode"] = norm_mode
        rm_meta["lastRenderAt"] = now_iso
        rm_meta["updatedAt"] = now_iso
        proj["remotionScene"] = rm_meta
        save_project(proj)
        result["project_id"] = proj["id"]

    return result


# ---------------------------------------------------------------------------
# Multi-Clip FFmpeg Stitcher (Rec.709 + 48 kHz AAC Parity)
# ---------------------------------------------------------------------------

def stitch_video_clips(
    clip_paths: List[str],
    output_path: Optional[str] = None,
    width: Optional[int] = None,
    height: Optional[int] = None,
    fps: float = 60.0,
    transition: str = "cut",
    transition_duration: float = 0.4,
    encoder_mode: str = "gpu_nvenc",
    video_bitrate: str = "14M",
    crf: int = 18,
    project_id: Optional[str] = None,
    fit_mode: str = "contain",
    transitions: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Stitches 2+ video clips (e.g., Remotion intro + AutoCaption main video + Remotion outro)
    into a single normalized Rec.709 H.264 / 48 kHz stereo AAC MP4.

    Handles mixed resolutions, anamorphic SAR, mixed framerates, non-zero stream start PTS,
    and silent clips (synthesizes `anullsrc`) cleanly with hard `cut`, uniform `xfade` +
    `acrossfade`, or per-seam `transitions` (`len(clip_paths) - 1`), `fit_mode` (`contain`
    or `cover`), input overwrite collision protection, and GPU `h264_nvenc` with clean CPU
    `libx264` fallback.
    """
    t0 = time.time()
    if not isinstance(clip_paths, (list, tuple)) or len(clip_paths) < 2:
        raise ValueError("stitch_video_clips requires at least 2 clip_paths.")

    norm_trans = str(transition or "cut").strip().lower()
    if norm_trans not in VALID_STITCH_TRANSITIONS:
        raise ValueError(
            f"Invalid transition '{transition}'. Expected one of: {', '.join(VALID_STITCH_TRANSITIONS)}"
        )

    norm_fit = str(fit_mode or "contain").strip().lower()
    if norm_fit not in VALID_FIT_MODES:
        raise ValueError(f"Invalid fit_mode '{fit_mode}'. Expected one of: {', '.join(VALID_FIT_MODES)}")

    n = len(clip_paths)
    if transitions is not None:
        if not isinstance(transitions, (list, tuple)) or len(transitions) != n - 1:
            raise ValueError(
                f"`transitions` must have length {n - 1} (one per seam between {n} clips), got {len(transitions) if isinstance(transitions, (list, tuple)) else type(transitions).__name__}."
            )
        requested_seams: List[str] = []
        for idx_s, raw_t in enumerate(transitions):
            st = str(raw_t or "cut").strip().lower()
            if st not in VALID_STITCH_TRANSITIONS:
                raise ValueError(
                    f"Invalid transition '{raw_t}' at seam {idx_s}. Expected one of: {', '.join(VALID_STITCH_TRANSITIONS)}"
                )
            requested_seams.append(st)
    else:
        requested_seams = [norm_trans] * (n - 1)

    probed: List[Dict[str, Any]] = []
    for raw_p in clip_paths:
        abs_p = os.path.abspath(os.path.expanduser(str(raw_p or "").strip()))
        if not os.path.isfile(abs_p):
            raise FileNotFoundError(f"Stitch input clip not found: {abs_p}")
        info = _probe_video_with_ffprobe(abs_p)
        if not info.get("has_video"):
            raise ValueError(f"Stitch input clip has no video stream: {abs_p}")
        if float(info.get("duration") or 0.0) <= 0.05:
            raise ValueError(f"Stitch input clip has invalid duration ({info.get('duration')}s): {abs_p}")
        probed.append(info)

    raw_w = int(width) if (width is not None and int(width) > 0) else int(probed[0]["width"])
    raw_h = int(height) if (height is not None and int(height) > 0) else int(probed[0]["height"])
    target_w = max(2, raw_w - (raw_w % 2))
    target_h = max(2, raw_h - (raw_h % 2))

    target_fps = float(fps) if (fps is not None and float(fps) > 0) else 60.0
    fps_str = str(int(round(target_fps))) if abs(target_fps - round(target_fps)) < 1e-4 else f"{target_fps:.3f}"

    if output_path and str(output_path).strip():
        abs_out = os.path.abspath(os.path.expanduser(str(output_path).strip()))
    elif project_id and str(project_id).strip():
        proj = require_project(project_id)
        src_path = resolve_project_source_path(proj)
        if src_path:
            abs_out = resolve_default_export_path(
                source_video_path=src_path,
                output_path=None,
                suffix="_stitched",
                ext=".mp4",
                overwrite=False,
            )
        else:
            ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
            abs_out = os.path.abspath(os.path.join(EXPORTS_DIR, f"{proj['id']}_stitched_{ts}.mp4"))
    else:
        ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        abs_out = os.path.abspath(os.path.join(EXPORTS_DIR, f"stitched_{ts}.mp4"))

    # Guard against in-place overwrite of any input clip
    norm_out_cmp = os.path.normcase(os.path.abspath(abs_out))
    for info in probed:
        if os.path.normcase(os.path.abspath(info["path"])) == norm_out_cmp:
            raise ValueError(
                f"Stitch output_path '{abs_out}' matches an input clip path; choose a distinct output_path to avoid overwriting inputs."
            )

    os.makedirs(os.path.dirname(abs_out), exist_ok=True)

    # Quantize every clip duration to exact target_fps frame grid so video/audio/xfade never drift
    clip_durs: List[float] = []
    for info in probed:
        raw_dur = float(info["duration"])
        clip_frames = max(1, int(round(raw_dur * target_fps)))
        clip_durs.append(clip_frames / float(target_fps))

    filter_parts: List[str] = []
    for idx, info in enumerate(probed):
        clip_dur = clip_durs[idx]
        if norm_fit == "cover":
            fit_chain = (
                f"scale='iw*if(gt(sar,0),sar,1)':ih,setsar=1,"
                f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase:force_divisible_by=2,"
                f"crop={target_w}:{target_h}:(iw-ow)/2:(ih-oh)/2"
            )
        else:
            fit_chain = (
                f"scale='iw*if(gt(sar,0),sar,1)':ih,setsar=1,"
                f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:force_divisible_by=2,"
                f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:color=black"
            )

        pad_dur = max(0.25, clip_dur)
        filter_parts.append(
            f"[{idx}:v]{fit_chain},"
            f"setpts=PTS-STARTPTS,fps={fps_str},format=yuv420p,"
            f"tpad=stop_mode=clone:stop_duration={pad_dur:.6f},trim=duration={clip_dur:.6f},"
            f"setpts=PTS-STARTPTS,settb=AVTB[v{idx}]"
        )
        if info.get("has_audio"):
            filter_parts.append(
                f"[{idx}:a]asetpts=PTS-STARTPTS,aresample=48000,"
                f"aformat=sample_fmts=fltp:channel_layouts=stereo,"
                f"apad=whole_dur={clip_dur:.6f},atrim=0:{clip_dur:.6f},asetpts=PTS-STARTPTS[a{idx}]"
            )
        else:
            filter_parts.append(
                f"anullsrc=r=48000:cl=stereo:d={clip_dur:.6f},"
                f"aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a{idx}]"
            )

    req_td = float(transition_duration)
    resolved_seams: List[str] = []
    seam_tds: List[float] = []
    for seam_idx, seam_t in enumerate(requested_seams):
        if seam_t == "cut" or req_td <= 0.0:
            resolved_seams.append("cut")
            seam_tds.append(0.0)
            continue
        pair_min = min(clip_durs[seam_idx], clip_durs[seam_idx + 1])
        max_safe_td = pair_min * 0.4 - 0.005
        if max_safe_td < 0.04:
            _log(
                "WARN",
                f"Clip pair ({pair_min:.3f}s) at seam {seam_idx} too brief for '{seam_t}' xfade; falling back to 'cut'.",
            )
            resolved_seams.append("cut")
            seam_tds.append(0.0)
        else:
            clamped_td = max(0.04, min(req_td, max_safe_td))
            td_frames = max(1, int(round(clamped_td * target_fps)))
            quant_td = min(td_frames / float(target_fps), max_safe_td)
            resolved_seams.append(seam_t)
            seam_tds.append(round(quant_td, 6))

    all_cut = all(s == "cut" for s in resolved_seams)
    if all_cut:
        concat_inputs = "".join(f"[v{i}][a{i}]" for i in range(n))
        filter_parts.append(f"{concat_inputs}concat=n={n}:v=1:a=1[vout][aout]")
        effective_trans = "cut"
        effective_td = 0.0
    else:
        cum_dur = clip_durs[0]
        for idx in range(1, n):
            seam_t = resolved_seams[idx - 1]
            seam_td = seam_tds[idx - 1]
            v_prev = "v0" if idx == 1 else f"xv{idx - 1}"
            v_next = "vout" if idx == n - 1 else f"xv{idx}"
            a_prev = "a0" if idx == 1 else f"xa{idx - 1}"
            a_next = "aout" if idx == n - 1 else f"xa{idx}"
            if seam_t == "cut":
                filter_parts.append(f"[{v_prev}][v{idx}]concat=n=2:v=1:a=0,settb=AVTB[{v_next}]")
                filter_parts.append(f"[{a_prev}][a{idx}]concat=n=2:v=0:a=1[{a_next}]")
                cum_dur = cum_dur + clip_durs[idx]
            else:
                offset = max(0.0, round(cum_dur - seam_td, 6))
                filter_parts.append(
                    f"[{v_prev}][v{idx}]xfade=transition={seam_t}:duration={seam_td:.6f}:offset={offset:.6f},settb=AVTB[{v_next}]"
                )
                filter_parts.append(
                    f"[{a_prev}][a{idx}]acrossfade=d={seam_td:.6f}:c1=tri:c2=tri[{a_next}]"
                )
                cum_dur = offset + clip_durs[idx]

        unique_seams = set(resolved_seams)
        effective_trans = resolved_seams[0] if len(unique_seams) == 1 else "mixed"
        non_zero_tds = [td for td in seam_tds if td > 0.0]
        effective_td = round(non_zero_tds[0], 4) if non_zero_tds else 0.0

    filter_complex = "; ".join(filter_parts)
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()

    def _build_cmd(use_nvenc: bool) -> List[str]:
        cmd = [ffmpeg_exe, "-nostdin", "-y", "-hide_banner", "-loglevel", "error"]
        for info in probed:
            cmd.extend(["-i", info["path"]])
        cmd.extend(["-filter_complex", filter_complex, "-map", "[vout]", "-map", "[aout]"])
        if use_nvenc:
            cmd.extend(
                [
                    "-c:v",
                    "h264_nvenc",
                    "-preset",
                    "p4",
                    "-b:v",
                    str(video_bitrate),
                    "-pix_fmt",
                    "yuv420p",
                    "-colorspace",
                    "bt709",
                    "-color_primaries",
                    "bt709",
                    "-color_trc",
                    "bt709",
                ]
            )
        else:
            cmd.extend(
                [
                    "-c:v",
                    "libx264",
                    "-preset",
                    "medium",
                    "-crf",
                    str(int(crf)),
                    "-pix_fmt",
                    "yuv420p",
                    "-colorspace",
                    "bt709",
                    "-color_primaries",
                    "bt709",
                    "-color_trc",
                    "bt709",
                ]
            )
        cmd.extend(
            [
                "-c:a",
                "aac",
                "-b:a",
                "256k",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-movflags",
                "+faststart",
                abs_out,
            ]
        )
        return cmd

    want_gpu = str(encoder_mode or "gpu_nvenc").strip().lower() == "gpu_nvenc"
    use_nvenc = want_gpu and _check_nvenc_available(ffmpeg_exe)
    encoder_used = "h264_nvenc" if use_nvenc else "libx264"

    _log("REMOTION", f"Stitching {n} clips ({effective_trans}, {norm_fit}, {encoder_used}) -> {abs_out}")
    res = subprocess.run(
        _build_cmd(use_nvenc),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        shell=False,
        timeout=900,
    )

    if (res.returncode != 0 or not os.path.isfile(abs_out) or os.path.getsize(abs_out) == 0) and use_nvenc:
        _log("WARN", f"NVENC stitch failed (exit {res.returncode}); retrying cleanly with CPU libx264...")
        encoder_used = "libx264"
        res = subprocess.run(
            _build_cmd(False),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            shell=False,
            timeout=900,
        )

    if res.returncode != 0 or not os.path.isfile(abs_out) or os.path.getsize(abs_out) == 0:
        if os.path.isfile(abs_out):
            try:
                os.remove(abs_out)
            except OSError:
                pass
        err_tail = ((res.stderr or "") + "\n" + (res.stdout or "")).strip()[-1500:]
        raise RuntimeError(f"FFmpeg clip stitch failed (exit {res.returncode}): {err_tail}")

    final_info = _probe_video_with_ffprobe(abs_out)
    return {
        "status": "completed",
        "output_path": abs_out,
        "clips_count": n,
        "transition": effective_trans,
        "transitions": resolved_seams,
        "transition_duration": effective_td,
        "fit_mode": norm_fit,
        "encoder_used": encoder_used,
        "duration": float(final_info.get("duration") or 0.0),
        "width": int(final_info.get("width") or target_w),
        "height": int(final_info.get("height") or target_h),
        "fps": float(final_info.get("fps") or target_fps),
        "file_size_bytes": int(final_info.get("file_size_bytes") or os.path.getsize(abs_out)),
        "elapsed_seconds": round(time.time() - t0, 2),
    }


# ---------------------------------------------------------------------------
# CLI Entrypoint (`--doctor` and `--bootstrap`)
# ---------------------------------------------------------------------------

def _cli_main(argv: Optional[List[str]] = None) -> int:
    os.environ["AUTOCAPTION_MCP_MODE"] = "1"
    parser = argparse.ArgumentParser(
        description="AutoCaption Opt-In Remotion 4 Sidecar Diagnostic & Bootstrap CLI"
    )
    parser.add_argument(
        "--doctor",
        action="store_true",
        help="Run Remotion sidecar diagnostics and print clean JSON to stdout.",
    )
    parser.add_argument(
        "--bootstrap",
        action="store_true",
        help="Install or refresh the shared Remotion sidecar outside OneDrive.",
    )
    parser.add_argument(
        "--preset",
        choices=VALID_PRESETS,
        default="full",
        help="Sidecar dependency preset ('lean' or 'full', default: 'full').",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Force clean reinstall of sidecar node_modules during --bootstrap.",
    )

    args = parser.parse_args(argv)
    if not args.doctor and not args.bootstrap:
        args.doctor = True

    try:
        if args.bootstrap:
            result = bootstrap_remotion_sidecar(preset=args.preset, force_reinstall=bool(args.force))
        else:
            result = check_remotion_env()
        sys.stdout.write(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        sys.stdout.flush()
        return 0
    except Exception as exc:
        sys.stderr.write(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False) + "\n")
        sys.stderr.flush()
        return 1


if __name__ == "__main__":
    raise SystemExit(_cli_main())
