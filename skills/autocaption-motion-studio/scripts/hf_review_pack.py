"""
Renders Stage 5 HyperFrames visual review pack: contact sheet grid, full-res heroes,
and 1-frame-apart boundary transition strips into `projects/<id>/previews/hf_*`.

Usage:
  backend/venv/Scripts/python.exe hf_review_pack.py --project <id> --tag v1 --boundaries 2.0,5.5 [--step-frames 1]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import sys
from typing import Any, Dict, List, Optional

def _detect_default_repo() -> str:
    env_repo = os.environ.get("AUTOCAPTION_REPO", "").strip()
    if env_repo and os.path.isfile(os.path.join(env_repo, "backend", "mcp_server.py")):
        return env_repo
    for anchor in (os.getcwd(), os.path.dirname(os.path.abspath(__file__))):
        cur = os.path.abspath(anchor)
        for _ in range(8):
            if os.path.isfile(os.path.join(cur, "backend", "mcp_server.py")):
                return cur
            parent = os.path.dirname(cur)
            if parent == cur:
                break
            cur = parent
    return os.getcwd()


DEFAULT_REPO = _detect_default_repo()
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)


def _parse_floats(raw: str) -> List[float]:
    return [float(x.strip()) for x in raw.split(",") if x.strip()]


def _resolve_project_duration(repo: str, project_id: str, grid_res: Optional[Dict[str, Any]] = None) -> Optional[float]:
    if isinstance(grid_res, dict):
        for key in ("duration", "total_duration"):
            val = grid_res.get(key)
            if isinstance(val, (int, float)) and val > 0:
                return float(val)

    proj_dir = os.path.join(repo, "backend", "storage", "projects", project_id)
    candidates = [
        os.path.join(proj_dir, "hyperframes", "assets", "director_context.json"),
        os.path.join(proj_dir, "project.json"),
        os.path.join(repo, "backend", "storage", "projects", f"{project_id}.json"),
    ]
    for path in candidates:
        if not os.path.isfile(path):
            continue
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        for candidate in (
            data.get("duration"),
            data.get("videoDuration"),
            (data.get("video") or {}).get("duration") if isinstance(data.get("video"), dict) else None,
        ):
            if isinstance(candidate, (int, float)) and candidate > 0:
                return float(candidate)
    return None


def _clamp_boundaries(boundaries: List[float], duration: Optional[float]) -> List[float]:
    if not boundaries:
        return []
    if duration is None or duration <= 0:
        return [round(max(0.1, float(b)), 3) for b in boundaries]

    lo = 0.1 if duration > 0.25 else 0.0
    hi = max(lo, duration - 0.1) if duration > 0.25 else max(0.0, duration - 0.02)
    clamped: List[float] = []
    for raw_b in boundaries:
        val = round(max(lo, min(hi, float(raw_b))), 3)
        if not any(abs(val - prev) < 0.02 for prev in clamped):
            clamped.append(val)
    return clamped


def _copy_if_needed(src: str, dst: str) -> str:
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if os.path.abspath(src) != os.path.abspath(dst):
        shutil.copy2(src, dst)
    return dst


def _extract_hero_paths(res: Dict[str, Any]) -> List[str]:
    paths: List[str] = []
    for item in res.get("heroes") or []:
        if isinstance(item, dict) and item.get("path"):
            paths.append(str(item["path"]))
        elif isinstance(item, str) and item:
            paths.append(item)
    for item in res.get("hero_paths") or []:
        if isinstance(item, str) and item and item not in paths:
            paths.append(item)
    return paths


def _call_snapshot(
    repo: str,
    via_mcp: bool,
    *,
    project_id: str,
    mode: str,
    timestamps: Optional[List[float]] = None,
    around_t: Optional[float] = None,
    step_frames: int = 1,
    cols: int = 4,
    rows: int = 3,
    hero_timestamps: Optional[List[float]] = None,
) -> Dict[str, Any]:
    if via_mcp:
        from mcp_call import call_tool

        args: Dict[str, Any] = {
            "project_id": project_id,
            "mode": mode,
            "step_frames": step_frames,
            "cols": cols,
            "rows": rows,
        }
        if timestamps is not None:
            args["timestamps"] = timestamps
        if around_t is not None:
            args["around_t"] = around_t
        if hero_timestamps is not None:
            args["hero_timestamps"] = hero_timestamps
        return asyncio.run(call_tool(repo, "hyperframes_snapshot", args))

    backend_dir = os.path.join(repo, "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)
    from hyperframes_renderer import snapshot_hyperframes_project

    return snapshot_hyperframes_project(
        project_id=project_id,
        mode=mode,
        timestamps=timestamps,
        around_t=around_t,
        step_frames=step_frames,
        cols=cols,
        rows=rows,
        hero_timestamps=hero_timestamps,
    )


def build_hf_pack(
    repo: str,
    project_id: str,
    tag: str,
    boundaries: List[float],
    timestamps: Optional[List[float]],
    hero_timestamps: Optional[List[float]],
    step_frames: int,
    cols: int,
    rows: int,
    via_mcp: bool = False,
) -> Dict[str, Any]:
    prev_dir = os.path.join(repo, "backend", "storage", "projects", project_id, "previews")
    os.makedirs(prev_dir, exist_ok=True)
    out: Dict[str, Any] = {
        "tag": tag,
        "project_id": project_id,
        "engine": "hyperframes",
        "transitions": {},
    }

    grid = _call_snapshot(
        repo,
        via_mcp,
        project_id=project_id,
        mode="grid",
        timestamps=timestamps,
        cols=cols,
        rows=rows,
        hero_timestamps=hero_timestamps,
    )
    dst_grid = os.path.join(prev_dir, f"hf_contact_sheet_{tag}.png")
    out["grid"] = _copy_if_needed(str(grid["path"]), dst_grid)
    out["grid_timestamps"] = grid.get("timestamps") or []

    heroes: List[str] = []
    for idx, hp in enumerate(_extract_hero_paths(grid), start=1):
        dst_h = os.path.join(prev_dir, f"hf_hero_{tag}_{idx}.png")
        heroes.append(_copy_if_needed(hp, dst_h))
    out["heroes"] = heroes

    duration = _resolve_project_duration(repo, project_id, grid)
    clamped_boundaries = _clamp_boundaries(boundaries, duration)
    if duration is not None:
        out["duration"] = round(duration, 3)

    for b in clamped_boundaries:
        tr = _call_snapshot(
            repo,
            via_mcp,
            project_id=project_id,
            mode="transition",
            around_t=b,
            step_frames=step_frames,
        )
        slug = f"{b:.2f}".replace(".", "")
        dst_tr = os.path.join(prev_dir, f"hf_transition_{tag}_{slug}.png")
        out["transitions"][f"{b:.2f}"] = _copy_if_needed(str(tr["path"]), dst_tr)

    return out


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Render HyperFrames v6 contact sheet grid + hero stills + boundary transition strips."
    )
    parser.add_argument("--repo", default=os.environ.get("AUTOCAPTION_REPO", DEFAULT_REPO))
    parser.add_argument("--project", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--boundaries", default="2.0,5.5,8.5,9.0,10.5,12.5")
    parser.add_argument("--step-frames", type=int, default=1)
    parser.add_argument("--timestamps", "--grid-ts", dest="timestamps", default="")
    parser.add_argument("--heroes", "--hero-ts", dest="heroes", default="")
    parser.add_argument("--cols", type=int, default=4)
    parser.add_argument("--rows", type=int, default=3)
    parser.add_argument(
        "--via-mcp",
        action="store_true",
        help="Invoke hyperframes_snapshot over stdio MCP instead of direct Python import.",
    )
    ns = parser.parse_args()

    res = build_hf_pack(
        repo=ns.repo,
        project_id=ns.project,
        tag=ns.tag,
        boundaries=_parse_floats(ns.boundaries),
        timestamps=_parse_floats(ns.timestamps) if ns.timestamps else None,
        hero_timestamps=_parse_floats(ns.heroes) if ns.heroes else None,
        step_frames=ns.step_frames,
        cols=ns.cols,
        rows=ns.rows,
        via_mcp=ns.via_mcp,
    )
    print(json.dumps(res, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
