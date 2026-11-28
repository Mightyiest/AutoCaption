"""
Pure SRT & WebVTT Subtitle Exporter for AutoCaption Studio.
Honors edited words, timestamps, optional text transforms, and edited timeline duration/trims.
"""

from typing import Any, Dict, List, Optional, Tuple


def _format_timestamp(seconds: float, ms_sep: str = ",") -> str:
    safe = max(0.0, float(seconds or 0.0))
    total_ms = int(round(safe * 1000.0))
    ms = total_ms % 1000
    total_s = total_ms // 1000
    s = total_s % 60
    total_m = total_s // 60
    m = total_m % 60
    h = total_m // 60
    return f"{h:02d}:{m:02d}:{s:02d}{ms_sep}{ms:03d}"


def format_srt_timestamp(seconds: float) -> str:
    return _format_timestamp(seconds, ",")


def format_vtt_timestamp(seconds: float) -> str:
    return _format_timestamp(seconds, ".")


def _apply_transform(text: str, text_transform: str) -> str:
    tf = str(text_transform or "none").strip().lower()
    if tf == "uppercase":
        return text.upper()
    if tf == "lowercase":
        return text.lower()
    if tf == "capitalize":
        return " ".join(tok[:1].upper() + tok[1:] if tok else tok for tok in text.split(" "))
    return text


def _build_cues(
    segments: List[Dict[str, Any]],
    text_transform: str = "none",
    max_duration: Optional[float] = None,
) -> List[Tuple[float, float, str]]:
    if not isinstance(segments, list):
        return []

    cues: List[Tuple[float, float, str]] = []
    max_dur = float(max_duration) if (max_duration is not None and float(max_duration) > 0) else None

    for seg in segments:
        if not isinstance(seg, dict):
            continue
        words = seg.get("words")
        if isinstance(words, list) and words:
            valid_words = [w for w in words if isinstance(w, dict) and str(w.get("word") or w.get("text") or "").strip()]
            if not valid_words:
                continue
            text = " ".join(str(w.get("word") or w.get("text") or "").strip() for w in valid_words)
            start = float(valid_words[0].get("start", seg.get("start", 0.0)) or 0.0)
            end = float(valid_words[-1].get("end", seg.get("end", start + 0.5)) or (start + 0.5))
        else:
            text = str(seg.get("text") or "").strip()
            if not text:
                continue
            start = float(seg.get("start", 0.0) or 0.0)
            end = float(seg.get("end", start + 0.5) or (start + 0.5))

        start = max(0.0, start)
        if max_dur is not None:
            if start >= max_dur - 0.01:
                continue
            end = min(end, max_dur)
        if end <= start:
            end = start + 0.05
            if max_dur is not None:
                end = min(end, max_dur)
        if end - start < 0.01:
            continue

        formatted_text = _apply_transform(text, text_transform)
        cues.append((round(start, 3), round(end, 3), formatted_text))

    cues.sort(key=lambda c: (c[0], c[1]))
    return cues


def generate_srt(
    segments: List[Dict[str, Any]],
    text_transform: str = "none",
    max_duration: Optional[float] = None,
) -> Tuple[str, int]:
    cues = _build_cues(segments, text_transform=text_transform, max_duration=max_duration)
    blocks: List[str] = []
    for idx, (start, end, text) in enumerate(cues, start=1):
        blocks.append(f"{idx}\n{format_srt_timestamp(start)} --> {format_srt_timestamp(end)}\n{text}")
    content = ("\n\n".join(blocks) + "\n") if blocks else ""
    return content, len(cues)


def generate_vtt(
    segments: List[Dict[str, Any]],
    text_transform: str = "none",
    max_duration: Optional[float] = None,
) -> Tuple[str, int]:
    cues = _build_cues(segments, text_transform=text_transform, max_duration=max_duration)
    blocks: List[str] = []
    for start, end, text in cues:
        safe_text = text.replace("-->", "--&gt;")
        blocks.append(f"{format_vtt_timestamp(start)} --> {format_vtt_timestamp(end)}\n{safe_text}")
    if blocks:
        return "WEBVTT\n\n" + "\n\n".join(blocks) + "\n", len(cues)
    return "WEBVTT\n", 0
