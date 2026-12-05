"""
Renders Stage 5 visual review pack: composited grid, full-res heroes, and 1 transition strip
per boundary timestamp (`step_frames` apart), copied to `previews/<tag>_*.png`.
Usage:
  python review_pack.py --project <id> --tag v3 --boundaries 2.0,5.5,8.5,9.0,10.5,12.5 [--step-frames 1]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import sys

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
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mcp_call import call_tool


def _parse_floats(raw: str) -> list[float]:
    return [float(x.strip()) for x in raw.split(",") if x.strip()]


async def build_pack(repo: str, project_id: str, tag: str, boundaries: list[float], grid_ts: list[float] | None, hero_ts: list[float] | None, step_frames: int) -> dict:
    prev_dir = os.path.join(repo, "backend", "storage", "projects", project_id, "previews")
    os.makedirs(prev_dir, exist_ok=True)
    out: dict = {"tag": tag, "project_id": project_id, "transitions": {}}

    grid_args: dict = {
        "project_id": project_id,
        "overlay": True,
        "mode": "grid",
        "cols": 4,
        "rows": 3,
        "include_safe_zones": True,
    }
    if grid_ts:
        grid_args["timestamps"] = grid_ts
    if hero_ts:
        grid_args["hero_timestamps"] = hero_ts

    grid = await call_tool(repo, "contact_sheet", grid_args)
    dst_grid = os.path.join(prev_dir, f"{tag}_grid.png")
    shutil.copy2(grid["path"], dst_grid)
    out["grid"] = dst_grid

    heroes = []
    for idx, hp in enumerate(grid.get("hero_paths") or [], start=1):
        dst_h = os.path.join(prev_dir, f"{tag}_hero_{idx}.png")
        shutil.copy2(hp, dst_h)
        heroes.append(dst_h)
    out["heroes"] = heroes

    for b in boundaries:
        tr = await call_tool(
            repo,
            "contact_sheet",
            {
                "project_id": project_id,
                "overlay": True,
                "mode": "transition",
                "around_t": b,
                "step_frames": step_frames,
            },
        )
        slug = f"{b:.2f}".replace(".", "")
        dst_tr = os.path.join(prev_dir, f"{tag}_trans_{slug}.png")
        shutil.copy2(tr["path"], dst_tr)
        out["transitions"][f"{b:.2f}"] = dst_tr

    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Render v5 grid + hero + boundary transition strips.")
    parser.add_argument("--repo", default=os.environ.get("AUTOCAPTION_REPO", DEFAULT_REPO))
    parser.add_argument("--project", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--boundaries", default="2.0,5.5,8.5,9.0,10.5,12.5")
    parser.add_argument("--grid-ts", default="")
    parser.add_argument("--hero-ts", default="")
    parser.add_argument("--step-frames", type=int, default=1)
    ns = parser.parse_args()

    res = asyncio.run(
        build_pack(
            repo=ns.repo,
            project_id=ns.project,
            tag=ns.tag,
            boundaries=_parse_floats(ns.boundaries),
            grid_ts=_parse_floats(ns.grid_ts) if ns.grid_ts else None,
            hero_ts=_parse_floats(ns.hero_ts) if ns.hero_ts else None,
            step_frames=ns.step_frames,
        )
    )
    print(json.dumps(res, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
