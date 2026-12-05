"""
Motion QA video critic via Gemini Interactions API (`google.genai` system Python).
Watches actual rendered MP4s at high temporal sampling fps instead of static stills alone.
Usage (system python):
  python video_critic.py --mode round1|ab --video A.mp4 [--video-b B.mp4] --brief <brief.md> [--model gemini-4-hydrogen] [--fps 4.0] --out <report.md>
Environment overrides:
  AUTOCAPTION_CRITIC_MODEL          Default primary model (default: gemini-4-hydrogen)
  AUTOCAPTION_CRITIC_FALLBACK_MODEL Secondary fallback model on error/timeout (default: gemini-2.5-pro)
"""

from __future__ import annotations

import argparse
import json
import os
import sys

from google import genai


def _upload_and_wait(client: genai.Client, path: str):
    f_obj = client.files.upload(file=path)
    import time
    for _ in range(30):
        state = getattr(getattr(f_obj, "state", None), "name", None) or str(getattr(f_obj, "state", ""))
        if "ACTIVE" in state.upper() or state == "":
            break
        if "FAILED" in state.upper():
            raise RuntimeError(f"File upload failed for {path}: {state}")
        time.sleep(1.5)
        f_obj = client.files.get(name=f_obj.name)
    return f_obj


def _call_critic_with_timeout(client: genai.Client, model: str, inputs: list, timeout_s: float = 45.0) -> str:
    import threading
    res: dict = {}
    def _worker():
        try:
            res["val"] = client.interactions.create(model=model, input=inputs, timeout=timeout_s)
        except Exception as exc:
            res["err"] = exc
    th = threading.Thread(target=_worker, daemon=True)
    th.start()
    th.join(timeout=timeout_s + 3.0)
    if th.is_alive():
        raise TimeoutError(f"Interactions call to '{model}' exceeded {timeout_s:.0f}s")
    if "err" in res:
        raise res["err"]
    interaction = res.get("val")
    txt = getattr(interaction, "output_text", None) or ""
    if not str(txt).strip():
        raise RuntimeError(f"Empty output_text from model '{model}' (status={getattr(interaction, 'status', None)})")
    return str(txt).strip()


def main() -> None:
    default_model = os.environ.get("AUTOCAPTION_CRITIC_MODEL", "").strip() or "gemini-4-hydrogen"
    fallback_model = os.environ.get("AUTOCAPTION_CRITIC_FALLBACK_MODEL", "").strip() or "gemini-2.5-pro"

    parser = argparse.ArgumentParser(description="Run isolated Creative Director video critic via Gemini Interactions API.")
    parser.add_argument("--mode", choices=["round1", "ab"], required=True)
    parser.add_argument("--video", required=True)
    parser.add_argument("--video-b", default=None)
    parser.add_argument("--brief", required=True)
    parser.add_argument("--model", default=default_model)
    parser.add_argument("--fallback-model", default=fallback_model)
    parser.add_argument("--fps", type=float, default=4.0)
    parser.add_argument("--out", required=True)
    ns = parser.parse_args()

    if ns.mode == "ab" and not ns.video_b:
        print("Error: --video-b is required in ab mode", file=sys.stderr)
        sys.exit(2)

    with open(ns.brief, "r", encoding="utf-8") as f:
        brief_text = f.read()

    client = genai.Client(http_options={"timeout": 55000})
    print(f"[video_critic] Uploading {os.path.basename(ns.video)}...", file=sys.stderr, flush=True)
    up_a = _upload_and_wait(client, ns.video)

    up_b = None
    if ns.mode == "ab":
        if not os.path.isfile(ns.video_b):
            print(f"Error: video-b not found: {ns.video_b}", file=sys.stderr, flush=True)
            sys.exit(2)
        print(f"[video_critic] Uploading {os.path.basename(ns.video_b)}...", file=sys.stderr, flush=True)
        up_b = _upload_and_wait(client, ns.video_b)

    def build_inputs(sample_fps: float) -> list:
        if ns.mode == "round1":
            return [
                {"type": "text", "text": brief_text},
                {
                    "type": "video",
                    "uri": up_a.uri,
                    "mime_type": getattr(up_a, "mime_type", None) or "video/mp4",
                    "processing": {"type": "static", "fps": sample_fps},
                },
            ]
        return [
            {"type": "text", "text": brief_text},
            {"type": "text", "text": "Video A"},
            {
                "type": "video",
                "uri": up_a.uri,
                "mime_type": getattr(up_a, "mime_type", None) or "video/mp4",
                "processing": {"type": "static", "fps": sample_fps},
            },
            {"type": "text", "text": "Video B"},
            {
                "type": "video",
                "uri": up_b.uri,
                "mime_type": getattr(up_b, "mime_type", None) or "video/mp4",
                "processing": {"type": "static", "fps": sample_fps},
            },
        ]

    secondary = ns.fallback_model
    if secondary == ns.model:
        secondary = "gemini-2.5-pro" if ns.model != "gemini-2.5-pro" else "gemini-2.5-flash"

    attempts = [
        (ns.model, float(ns.fps)),
        (secondary, min(float(ns.fps), 3.0)),
    ]
    last_err = None
    used_model = None
    used_fps = None
    report_text = ""

    for m, f_rate in attempts:
        try:
            print(f"[video_critic] Trying {m} @ {f_rate}fps...", file=sys.stderr, flush=True)
            report_text = _call_critic_with_timeout(client, m, build_inputs(f_rate), timeout_s=45.0)
            used_model = m
            used_fps = f_rate
            break
        except Exception as exc:
            last_err = exc
            print(f"[video_critic] Attempt failed ({m} @ {f_rate}fps): {exc}", file=sys.stderr, flush=True)

    if not report_text:
        print(json.dumps({"ok": False, "error": str(last_err)}), file=sys.stderr, flush=True)
        os._exit(2)

    os.makedirs(os.path.dirname(os.path.abspath(ns.out)), exist_ok=True)
    with open(ns.out, "w", encoding="utf-8") as f:
        f.write(report_text + "\n")

    print(json.dumps({"ok": True, "mode": ns.mode, "model": used_model, "fps": used_fps, "out": os.path.abspath(ns.out)}, indent=2))


if __name__ == "__main__":
    main()
