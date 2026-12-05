"""
Writes bespoke word-level segment scripts directly into an AutoCaption project.
Usage:
  backend/venv/Scripts/python.exe set_script.py --project <id> --script <path.json>
"""

from __future__ import annotations

import argparse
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
    parser = argparse.ArgumentParser(description="Set structured segments + word timestamps on an AutoCaption project.")
    parser.add_argument("--repo", default=os.environ.get("AUTOCAPTION_REPO", DEFAULT_REPO))
    parser.add_argument("--project", required=True)
    parser.add_argument("--script", required=True)
    ns = parser.parse_args()

    backend_dir = os.path.join(ns.repo, "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

    from project_store import require_project, save_project

    with open(ns.script, "r", encoding="utf-8") as f:
        raw_segs = json.load(f)

    proj = require_project(ns.project)
    segs = []
    w_idx = 0
    for s_idx, item in enumerate(raw_segs):
        words = []
        for w in item.get("words") or []:
            if isinstance(w, (list, tuple)):
                txt, ws, we = str(w[0]), float(w[1]), float(w[2])
            else:
                txt = str(w.get("word") or w.get("text") or "")
                ws = float(w["start"])
                we = float(w["end"])
            words.append({"word": txt, "text": txt, "start": ws, "end": we, "index": w_idx})
            w_idx += 1
        segs.append({
            "id": f"seg-{s_idx}",
            "start": float(item["start"]),
            "end": float(item["end"]),
            "text": str(item.get("text") or " ".join(x["word"] for x in words)),
            "words": words,
        })

    proj["segments"] = segs
    saved = save_project(proj)
    print(json.dumps({
        "ok": True,
        "project_id": saved["id"],
        "linesCount": saved["linesCount"],
        "wordsCount": saved["wordsCount"],
    }, indent=2))


if __name__ == "__main__":
    main()
