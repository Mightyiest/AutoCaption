"""
Dense mechanical DOM/WCAG/safe-zone/subject-zone + random-seek determinism linter.
Usage:
  backend/venv/Scripts/python.exe dense_lint.py --project <id> [--step 0.5] [--extra 2.0,5.5] [--determinism]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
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


def main() -> None:
    parser = argparse.ArgumentParser(description="Dense mechanical + determinism lint for generative scenes.")
    parser.add_argument("--repo", default=os.environ.get("AUTOCAPTION_REPO", DEFAULT_REPO))
    parser.add_argument("--project", required=True)
    parser.add_argument("--step", type=float, default=0.5)
    parser.add_argument("--extra", default="")
    parser.add_argument("--determinism", action="store_true")
    ns = parser.parse_args()

    backend_dir = os.path.join(ns.repo, "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

    from generative_renderer import (
        _CDPBrowserSession,
        _build_scene_context,
        _start_scene_server,
        run_scene_smoke_and_lint,
    )
    from project_store import get_project_dir, require_project

    proj = require_project(ns.project)
    dur = float(proj.get("duration") or proj.get("sourceDuration") or 2.0)

    ts = []
    t = 0.05
    step = max(0.05, float(ns.step))
    while t < dur - 0.02:
        ts.append(round(t, 4))
        t += step

    if ns.extra:
        for part in ns.extra.split(","):
            part = part.strip()
            if not part:
                continue
            val = float(part)
            for off in (-0.05, 0.0, 0.05):
                cand = round(max(0.0, min(dur - 0.01, val + off)), 4)
                ts.append(cand)

    sample_ts = sorted(set(ts))
    lint_res = run_scene_smoke_and_lint(ns.project, sample_timestamps=sample_ts)

    det_report = None
    errors = list(lint_res.get("errors") or [])

    if ns.determinism:
        pdir = get_project_dir(proj["id"])
        gs = proj.get("generativeScene") or {}
        scene_path = os.path.join(pdir, str(gs.get("entryFile") or "scene.html"))
        ctx = _build_scene_context(proj)
        w, h = ctx["width"], ctx["height"]

        pairs = [
            (min(dur - 0.02, 4.2), 1.0),
            (min(dur - 0.02, 9.05), min(dur - 0.02, 2.0)),
            (min(dur - 0.02, 13.8), 0.3),
        ]
        pair_results = []
        server, port = _start_scene_server(pdir, scene_path, ctx)
        try:
            host_url = f"http://127.0.0.1:{port}/scene/__host.html"
            with _CDPBrowserSession(host_url, w, h) as session:
                for ta, tb in pairs:
                    p1, _ = session.render_frame_png(ta, with_lint=False)
                    _p2, _ = session.render_frame_png(tb, with_lint=False)
                    p3, _ = session.render_frame_png(ta, with_lint=False)
                    h1 = hashlib.sha256(p1).hexdigest()
                    h3 = hashlib.sha256(p3).hexdigest()
                    matched = (h1 == h3)
                    pair_results.append({"t_a": ta, "t_b": tb, "sha256_before": h1, "sha256_after": h3, "match": matched})
                    if not matched:
                        errors.append(f"Determinism check failed for seek pattern ({ta} -> {tb} -> {ta}): {h1} != {h3}")
        finally:
            server.shutdown()
            server.server_close()

        det_report = {"passed": all(r["match"] for r in pair_results), "pairs": pair_results}

    out = {
        "ok": len(errors) == 0,
        "project_id": ns.project,
        "checked_count": len(sample_ts),
        "sample_timestamps": sample_ts,
        "errors": errors,
        "warnings": lint_res.get("warnings") or [],
        "determinism": det_report,
    }
    print(json.dumps(out, indent=2, ensure_ascii=False))
    if not out["ok"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
