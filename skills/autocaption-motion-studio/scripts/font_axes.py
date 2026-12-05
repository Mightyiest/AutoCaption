"""
Inspects OpenType `fvar` variable axes, face weights, and font sources for given family names.
Usage:
  backend/venv/Scripts/python.exe font_axes.py [--repo <path>] "Please Display VF" "Modulator Text Var"
"""

from __future__ import annotations

import argparse
import json
import os
import struct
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


def read_fvar_axes(font_path: str) -> list[dict]:
    if not font_path or not os.path.isfile(font_path):
        return []
    with open(font_path, "rb") as f:
        data = f.read()
    if len(data) < 12:
        return []
    num_tables = struct.unpack(">H", data[4:6])[0]
    for i in range(num_tables):
        off = 12 + i * 16
        if off + 16 > len(data):
            break
        if data[off : off + 4] == b"fvar":
            t_off = struct.unpack(">I", data[off + 8 : off + 12])[0]
            axes_off, _, axis_cnt, axis_sz = struct.unpack(">HHHH", data[t_off + 4 : t_off + 12])
            axes = []
            for a in range(axis_cnt):
                ao = t_off + axes_off + a * axis_sz
                tag = data[ao : ao + 4].decode("ascii", errors="replace")
                mn, df, mx = struct.unpack(">iii", data[ao + 4 : ao + 16])
                axes.append({
                    "tag": tag,
                    "min": round(mn / 65536.0, 2),
                    "default": round(df / 65536.0, 2),
                    "max": round(mx / 65536.0, 2),
                })
            return axes
    return []


def main() -> None:
    parser = argparse.ArgumentParser(description="Inspect OpenType variable axes and weights of AutoCaption fonts.")
    parser.add_argument("--repo", default=os.environ.get("AUTOCAPTION_REPO", DEFAULT_REPO))
    parser.add_argument("families", nargs="+")
    ns = parser.parse_args()

    backend_dir = os.path.join(ns.repo, "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

    from font_library import get_font_catalog, get_font_face_file

    cat = get_font_catalog()
    by_name = {f["name"].lower(): f for f in (cat.get("families") or []) if f.get("name")}
    result = {}

    for req in ns.families:
        fam = by_name.get(req.lower())
        if not fam:
            result[req] = {"found": False}
            continue
        faces_out = []
        axes_merged = []
        seen_tags = set()
        for fc in fam.get("faces") or []:
            fid = fc.get("face_id")
            axes = []
            if fid:
                info = get_font_face_file(fid)
                if info:
                    axes = read_fvar_axes(info[0])
            for ax in axes:
                if ax["tag"] not in seen_tags:
                    seen_tags.add(ax["tag"])
                    axes_merged.append(ax)
            faces_out.append({
                "weight": fc.get("weight"),
                "style": fc.get("style"),
                "subfamily": fc.get("subfamily"),
                "is_variable": bool(fc.get("is_variable")),
                "axes": axes,
            })
        result[fam["name"]] = {
            "found": True,
            "source": fam.get("source"),
            "is_variable": bool(fam.get("is_variable")),
            "axes": axes_merged,
            "faces": faces_out,
        }

    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
