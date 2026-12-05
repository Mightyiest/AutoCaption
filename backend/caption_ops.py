"""
Granular caption, word, emoji, emphasis, and non-destructive multi-clip timeline operations.
Mirrors frontend/src/engine/clipTimeline.js, emojiEngine.js, and emphasisEngine.js for 1:1 parity
between the AutoCaption UI and the local MCP server.
"""

from __future__ import annotations

import copy
import re
import uuid
from typing import Any, Dict, List, Optional, Tuple

from cleanup_rules import apply_cleanup_rules
from transcriber import chunk_word_tokens, strip_punctuation_token

MIN_CLIP_DURATION = 0.2

_VALID_GRID_MODES = {"auto", "grid", "standard", "custom", "off"}
_VALID_GRID_TEMPLATES = {"bento_editorial", "kinetic_collage", "brutalist_hud", "fullframe_takeover"}


def _sanitize_segment_grid_fields(seg: Dict[str, Any], word_count: int) -> None:
    """Validates and clamps optional per-segment Dynamic Grid override fields in place."""
    if "gridMode" in seg:
        gm = str(seg.get("gridMode") or "").strip().lower()
        if gm in _VALID_GRID_MODES:
            seg["gridMode"] = gm
        else:
            seg.pop("gridMode", None)

    if "gridTemplate" in seg:
        gt = str(seg.get("gridTemplate") or "").strip().lower()
        if gt in _VALID_GRID_TEMPLATES:
            seg["gridTemplate"] = gt
        else:
            seg.pop("gridTemplate", None)

    if "gridSeed" in seg:
        raw_seed = seg.get("gridSeed")
        if raw_seed is None or raw_seed == "":
            seg.pop("gridSeed", None)
        else:
            try:
                seg["gridSeed"] = max(1, min(99999, int(round(float(raw_seed)))))
            except (TypeError, ValueError):
                seg.pop("gridSeed", None)

    if "gridHeroWordIndex" in seg:
        raw_idx = seg.get("gridHeroWordIndex")
        if raw_idx is None or raw_idx == "" or word_count <= 0:
            seg.pop("gridHeroWordIndex", None)
        else:
            try:
                idx = int(float(raw_idx))
                seg["gridHeroWordIndex"] = max(0, min(word_count - 1, idx))
            except (TypeError, ValueError):
                seg.pop("gridHeroWordIndex", None)

# ---------------------------------------------------------------------------
# Emoji & Emphasis Dictionaries (1:1 mirror of emojiEngine.js / emphasisEngine.js)
# ---------------------------------------------------------------------------

EMOJI_DICTIONARY: Dict[str, str] = {
    "fire": "🔥", "lit": "🔥", "burn": "🔥", "flame": "🔥", "hot": "🔥", "blazing": "🔥",
    "mindblown": "🤯", "crazy": "🤯", "insane": "🤯", "shock": "🤯", "shocking": "🤯",
    "dead": "💀", "skull": "💀", "dying": "💀", "hilarious": "🤣", "lol": "😂",
    "love": "❤️", "heart": "❤️", "romantic": "😍", "obsessed": "😍",
    "scared": "😱", "omg": "😱", "wow": "😲", "amazed": "😲", "hyped": "🤩", "hype": "⚡",
    "cool": "😎", "badass": "😎", "vibe": "✨", "magic": "✨",
    "strong": "💪", "gym": "🏋️‍♂️", "workout": "💪", "power": "⚡", "flex": "💪", "beast": "🦍",
    "angry": "😡", "mad": "😡", "hate": "🤬", "cry": "😭", "crying": "😭",
    "clap": "👏", "cheer": "🎉", "celebrate": "🥳", "party": "🎉", "congrats": "🎉", "victory": "✌️",
    "money": "💰", "rich": "💰", "cash": "💵", "dollar": "💵", "dollars": "💵", "bucks": "💵",
    "profit": "💸", "wealth": "💰", "luxury": "💎", "diamond": "💎",
    "revenue": "📈", "crypto": "🪙", "bitcoin": "🪙", "btc": "🪙", "eth": "🪙", "stocks": "📊",
    "hundred": "💯", "million": "🤑", "billion": "👑", "bankrupt": "📉",
    "business": "💼", "sales": "📈", "founder": "🚀", "ceo": "👑",
    "viral": "💥", "views": "👀", "tiktok": "🎵", "youtube": "▶️", "shorts": "⚡",
    "instagram": "📸", "podcast": "🎙️", "creator": "🎥", "studio": "🎙️",
    "rocket": "🚀", "launch": "🚀", "speed": "⚡", "turbo": "🚀", "boost": "🚀",
    "stop": "🛑", "warning": "⚠️", "danger": "⚠️", "alert": "🚨", "mistake": "❌", "error": "❌",
    "target": "🎯", "bullseye": "🎯", "mission": "🎯",
    "secret": "🔒", "locked": "🔒", "hack": "🔓", "cheat": "🔓", "key": "🔑", "unlock": "🔑",
    "winner": "🏆", "trophy": "🏆", "champ": "👑", "champion": "👑", "king": "👑", "queen": "👑",
    "brain": "🧠", "genius": "💡", "blueprint": "📐", "formula": "🧪",
    "crash": "💥", "boom": "💥", "crack": "⚡", "cracks": "⚡", "pain": "🤕", "sudden": "🚨",
    "ai": "🤖", "robot": "🤖", "bot": "🤖", "coding": "💻", "software": "💻", "developer": "👨‍💻",
}

POWER_KEYWORDS = {
    "never", "always", "secret", "mistake", "insane", "massive", "explosive",
    "guaranteed", "free", "urgent", "destroy", "hate", "love", "crazy",
    "worst", "best", "proven", "warning", "danger", "stop", "start",
    "watch", "listen", "remember", "now", "today", "truth", "exposed", "shocking",
    "cheat", "hack", "hidden", "critical", "fatal", "epic", "legendary",
    "unbelievable", "ultimate", "instant", "fast", "quick", "easy", "simple",
    "only", "first", "last", "dead", "alive", "died", "killed", "saved",
    "viral", "billion", "million", "trillion", "hundred", "thousand",
    "huge", "big", "wild", "real", "fake", "proof", "fact", "trap",
    "fail", "failure", "succeed", "success", "rich", "poor", "broke",
    "winner", "champion", "king", "queen", "boss", "beast", "fire",
    "perfect", "genius", "smart", "dumb", "stupid", "impossible", "possible",
    "click", "buy", "grab", "discover", "reveal", "win", "lose", "drop",
    "boost", "grow", "scale", "master", "build", "create", "transform",
    "unlock", "launch", "smash", "crush", "dominate", "quit", "change",
    "avoid", "learn", "fix", "step", "rule", "formula", "blueprint", "trick",
    "tip", "method", "system", "strategy", "solution", "problem",
    "zero", "percent", "double", "triple", "half", "maximum", "minimum",
    "infinite", "forever", "profit", "revenue", "dollar", "cash", "money",
}

STOP_WORDS = {
    "the", "be", "to", "of", "and", "a", "in", "that", "have", "i",
    "it", "for", "not", "on", "with", "he", "as", "you", "do", "at",
    "this", "but", "his", "by", "from", "they", "we", "say", "her", "she",
    "or", "an", "will", "my", "one", "all", "would", "there", "their", "what",
    "so", "up", "out", "if", "about", "who", "get", "which", "go", "me",
    "when", "make", "can", "like", "time", "no", "just", "him", "know", "take",
    "people", "into", "year", "your", "good", "some", "could", "them", "see", "other",
    "than", "then", "now", "look", "only", "come", "its", "over", "think", "also",
}

_OUTER_PUNCT_RE = re.compile(r"^[\s.,!?:;\"'—–\-()\[\]{}/<>~`«»“”‘’]+|[\s.,!?:;\"'—–\-()\[\]{}/<>~`«»“”‘’]+$")


def round_ms(value: Any) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        v = 0.0
    return round(v, 3)


def _strip_outer_punct(text: str) -> str:
    return _OUTER_PUNCT_RE.sub("", str(text or ""))


def _clean_alnum(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(text or "").lower())


def _clean_kw_token(text: str) -> str:
    return re.sub(r"[^a-z0-9$%]", "", str(text or "").lower())


def _build_word_entry(raw_word: Any, fallback_start: float, fallback_end: float) -> Optional[Dict[str, Any]]:
    if not isinstance(raw_word, dict):
        txt = str(raw_word or "").strip()
        if not txt:
            return None
        return {
            "id": f"w-{uuid.uuid4().hex[:8]}",
            "word": txt,
            "start": round_ms(fallback_start),
            "end": round_ms(max(fallback_start + 0.02, fallback_end)),
            "confidence": 1.0,
        }
    txt = str(raw_word.get("word") if raw_word.get("word") is not None else raw_word.get("text", "")).strip()
    if not txt:
        return None
    start = round_ms(raw_word.get("start", fallback_start))
    end = round_ms(raw_word.get("end", max(start + 0.02, fallback_end)))
    if end < start:
        end = start
    entry = dict(raw_word)
    entry["id"] = str(entry.get("id") or f"w-{uuid.uuid4().hex[:8]}")
    entry["word"] = txt
    entry["start"] = start
    entry["end"] = end
    if "confidence" not in entry:
        entry["confidence"] = 1.0
    return entry


def normalize_segments(segments: Optional[List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Normalizes segments and recomputes consistent text/start/end from words."""
    if not isinstance(segments, list):
        return []
    out: List[Dict[str, Any]] = []
    for raw_seg in segments:
        if not isinstance(raw_seg, dict):
            continue
        seg_start = round_ms(raw_seg.get("start", 0.0))
        seg_end = round_ms(raw_seg.get("end", seg_start))
        raw_words = raw_seg.get("words")
        norm_words: List[Dict[str, Any]] = []
        if isinstance(raw_words, list) and len(raw_words) > 0:
            for w in raw_words:
                entry = _build_word_entry(w, seg_start, seg_end)
                if entry:
                    norm_words.append(entry)
        else:
            raw_text = str(raw_seg.get("text") or "").strip()
            tokens = [tok for tok in raw_text.split() if tok]
            if tokens:
                span = max(0.05, seg_end - seg_start)
                step = span / len(tokens)
                for idx, tok in enumerate(tokens):
                    w_start = round_ms(seg_start + idx * step)
                    w_end = round_ms(seg_end if idx == len(tokens) - 1 else seg_start + (idx + 1) * step)
                    norm_words.append({
                        "id": f"w-{uuid.uuid4().hex[:8]}",
                        "word": tok,
                        "start": w_start,
                        "end": max(w_start, w_end),
                        "confidence": 1.0,
                    })

        if not norm_words:
            continue

        seg_copy = dict(raw_seg)
        seg_copy["id"] = str(seg_copy.get("id") or f"seg-{uuid.uuid4().hex[:8]}")
        seg_copy["words"] = norm_words
        seg_copy["start"] = round_ms(norm_words[0]["start"])
        seg_copy["end"] = round_ms(max(norm_words[0]["start"], norm_words[-1]["end"]))
        seg_copy["text"] = " ".join(w["word"].strip() for w in norm_words if w["word"].strip())
        if not seg_copy.get("emoji"):
            first_emoji = next((w.get("emoji") for w in norm_words if w.get("emoji")), None)
            if first_emoji:
                seg_copy["emoji"] = first_emoji
        _sanitize_segment_grid_fields(seg_copy, len(norm_words))
        out.append(seg_copy)
    return out


def flatten_words(segments: Optional[List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    words: List[Dict[str, Any]] = []
    for seg in normalize_segments(segments):
        for w in seg.get("words", []):
            words.append(copy.deepcopy(w))
    return words


def _norm_boundary_token(token: str, case_sensitive: bool) -> str:
    stripped = _strip_outer_punct(token)
    core = stripped if stripped else str(token or "").strip()
    return core if case_sensitive else core.lower()


def _rebuild_segment_from_words(seg: Dict[str, Any], words: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    clean = [w for w in words if str(w.get("word") or "").strip()]
    if not clean:
        return None
    updated = dict(seg)
    orig_had_word_emoji = any(isinstance(w, dict) and bool(w.get("emoji")) for w in (seg.get("words") or []))
    updated["words"] = clean
    updated["start"] = round_ms(clean[0]["start"])
    updated["end"] = round_ms(clean[-1]["end"])
    updated["text"] = " ".join(str(w["word"]).strip() for w in clean)
    remaining_emoji = next((w.get("emoji") for w in clean if w.get("emoji")), None)
    if remaining_emoji:
        updated["emoji"] = remaining_emoji
    elif orig_had_word_emoji:
        updated["emoji"] = None
    else:
        updated["emoji"] = seg.get("emoji")
    for stale_key in ("measured_lines", "measured_line_offsets", "measured_word_boxes"):
        updated.pop(stale_key, None)
    if "gridHeroWordIndex" in updated:
        old_words = seg.get("words") or []
        raw_idx = updated.get("gridHeroWordIndex")
        remapped = None
        try:
            old_idx = int(float(raw_idx))
            if 0 <= old_idx < len(old_words):
                old_hero = old_words[old_idx]
                hero_id = old_hero.get("id") if isinstance(old_hero, dict) else None
                if hero_id:
                    remapped = next((i for i, w in enumerate(clean) if w.get("id") == hero_id), None)
        except (TypeError, ValueError):
            remapped = None
        if remapped is not None:
            updated["gridHeroWordIndex"] = remapped
        elif isinstance(raw_idx, (int, float)):
            updated["gridHeroWordIndex"] = max(0, min(len(clean) - 1, int(raw_idx)))
        else:
            updated.pop("gridHeroWordIndex", None)
    _sanitize_segment_grid_fields(updated, len(clean))
    return updated


# ---------------------------------------------------------------------------
# Granular Caption & Word Editing Operations
# ---------------------------------------------------------------------------

def remove_words_by_keyword(
    segments: List[Dict[str, Any]],
    keywords: List[str],
    match_mode: str = "word",
    case_sensitive: bool = False,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Removes words or multi-word phrases matching any keyword in `keywords`."""
    if isinstance(keywords, str):
        keywords = [keywords]
    clean_kws = [str(k).strip() for k in (keywords or []) if str(k).strip()]
    if not clean_kws or not segments:
        return normalize_segments(segments), {"removed_words": 0, "removed_segments": 0}

    rules = [
        {
            "id": f"adhoc-rm-{idx}",
            "type": "remove",
            "pattern": kw,
            "replacement": "",
            "matchMode": match_mode or "word",
            "position": "any",
            "caseSensitive": bool(case_sensitive),
            "enabled": True,
        }
        for idx, kw in enumerate(clean_kws)
    ]
    return apply_cleanup_rules(normalize_segments(segments), rules)


def remove_end_words(
    segments: List[Dict[str, Any]],
    count: int = 1,
    matching_word: Optional[str] = None,
    case_sensitive: bool = False,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """
    Removes word(s) at the very end of the caption transcript.
    - If `matching_word` is given (single word or multi-word phrase like 'thank you'),
      removes it from the end only when the trailing token(s) match (outer punctuation ignored).
      Repeats up to `count` times if `count > 1` (or all trailing matches if `count <= 0`).
    - If `matching_word` is None/empty, removes the last `count` word(s) unconditionally.
    """
    norm = normalize_segments(segments)
    if not norm:
        return [], {"removed_words": 0, "removed_words_list": [], "removed_segments": 0}

    # Build flat index referencing (seg_idx, word_idx)
    flat_refs: List[Tuple[int, int, str]] = []
    for s_idx, seg in enumerate(norm):
        for w_idx, w in enumerate(seg["words"]):
            flat_refs.append((s_idx, w_idx, str(w.get("word") or "").strip()))

    if not flat_refs:
        return [], {"removed_words": 0, "removed_words_list": [], "removed_segments": 0}

    to_drop_indices = set()
    removed_words_list: List[str] = []

    if matching_word and str(matching_word).strip():
        target_tokens = [t for t in str(matching_word).strip().split() if t]
        norm_targets = [_norm_boundary_token(t, case_sensitive) for t in target_tokens]
        m = len(norm_targets)
        max_iters = int(count) if (count is not None and int(count) > 0) else len(flat_refs)
        cursor = len(flat_refs)
        iters = 0
        while iters < max_iters and cursor >= m:
            window = flat_refs[cursor - m:cursor]
            window_norm = [_norm_boundary_token(item[2], case_sensitive) for item in window]
            if window_norm == norm_targets:
                for offset in range(cursor - m, cursor):
                    to_drop_indices.add(offset)
                removed_words_list = [item[2] for item in window] + removed_words_list
                cursor -= m
                iters += 1
            else:
                break
    else:
        n = max(0, int(count if count is not None else 1))
        n = min(n, len(flat_refs))
        for offset in range(len(flat_refs) - n, len(flat_refs)):
            to_drop_indices.add(offset)
            removed_words_list.append(flat_refs[offset][2])

    if not to_drop_indices:
        return norm, {"removed_words": 0, "removed_words_list": [], "removed_segments": 0}

    drop_coords = {(flat_refs[i][0], flat_refs[i][1]) for i in to_drop_indices}
    next_segments: List[Dict[str, Any]] = []
    removed_segments = 0
    for s_idx, seg in enumerate(norm):
        kept = [w for w_idx, w in enumerate(seg["words"]) if (s_idx, w_idx) not in drop_coords]
        rebuilt = _rebuild_segment_from_words(seg, kept)
        if rebuilt:
            next_segments.append(rebuilt)
        else:
            removed_segments += 1

    return next_segments, {
        "removed_words": len(to_drop_indices),
        "removed_words_list": removed_words_list,
        "removed_segments": removed_segments,
    }


def remove_first_words(
    segments: List[Dict[str, Any]],
    count: int = 1,
    matching_word: Optional[str] = None,
    case_sensitive: bool = False,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Removes word(s) at the very beginning of the caption transcript."""
    norm = normalize_segments(segments)
    if not norm:
        return [], {"removed_words": 0, "removed_words_list": [], "removed_segments": 0}

    flat_refs: List[Tuple[int, int, str]] = []
    for s_idx, seg in enumerate(norm):
        for w_idx, w in enumerate(seg["words"]):
            flat_refs.append((s_idx, w_idx, str(w.get("word") or "").strip()))

    if not flat_refs:
        return [], {"removed_words": 0, "removed_words_list": [], "removed_segments": 0}

    to_drop_indices = set()
    removed_words_list: List[str] = []

    if matching_word and str(matching_word).strip():
        target_tokens = [t for t in str(matching_word).strip().split() if t]
        norm_targets = [_norm_boundary_token(t, case_sensitive) for t in target_tokens]
        m = len(norm_targets)
        max_iters = int(count) if (count is not None and int(count) > 0) else len(flat_refs)
        cursor = 0
        iters = 0
        while iters < max_iters and cursor + m <= len(flat_refs):
            window = flat_refs[cursor:cursor + m]
            window_norm = [_norm_boundary_token(item[2], case_sensitive) for item in window]
            if window_norm == norm_targets:
                for offset in range(cursor, cursor + m):
                    to_drop_indices.add(offset)
                    removed_words_list.append(flat_refs[offset][2])
                cursor += m
                iters += 1
            else:
                break
    else:
        n = max(0, int(count if count is not None else 1))
        n = min(n, len(flat_refs))
        for offset in range(0, n):
            to_drop_indices.add(offset)
            removed_words_list.append(flat_refs[offset][2])

    if not to_drop_indices:
        return norm, {"removed_words": 0, "removed_words_list": [], "removed_segments": 0}

    drop_coords = {(flat_refs[i][0], flat_refs[i][1]) for i in to_drop_indices}
    next_segments: List[Dict[str, Any]] = []
    removed_segments = 0
    for s_idx, seg in enumerate(norm):
        kept = [w for w_idx, w in enumerate(seg["words"]) if (s_idx, w_idx) not in drop_coords]
        rebuilt = _rebuild_segment_from_words(seg, kept)
        if rebuilt:
            next_segments.append(rebuilt)
        else:
            removed_segments += 1

    return next_segments, {
        "removed_words": len(to_drop_indices),
        "removed_words_list": removed_words_list,
        "removed_segments": removed_segments,
    }


def remove_words_in_time_range(
    segments: List[Dict[str, Any]],
    start_time: float,
    end_time: float,
    overlap_threshold: float = 0.5,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Removes words falling within [start_time, end_time] seconds."""
    norm = normalize_segments(segments)
    s_t = float(start_time)
    e_t = float(end_time)
    if e_t < s_t:
        s_t, e_t = e_t, s_t

    next_segments: List[Dict[str, Any]] = []
    removed_words = 0
    removed_segments = 0

    for seg in norm:
        kept: List[Dict[str, Any]] = []
        for w in seg["words"]:
            ws = float(w["start"])
            we = float(w["end"])
            dur = max(0.001, we - ws)
            overlap = max(0.0, min(we, e_t) - max(ws, s_t))
            mid = (ws + we) / 2.0
            in_range = (s_t <= mid <= e_t) or ((overlap / dur) >= overlap_threshold)
            if in_range:
                removed_words += 1
            else:
                kept.append(w)
        rebuilt = _rebuild_segment_from_words(seg, kept)
        if rebuilt:
            next_segments.append(rebuilt)
        else:
            removed_segments += 1

    return next_segments, {"removed_words": removed_words, "removed_segments": removed_segments}


def replace_words(
    segments: List[Dict[str, Any]],
    find_text: str,
    replace_text: str,
    match_mode: str = "word",
    case_sensitive: bool = False,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    if not str(find_text or "").strip():
        return normalize_segments(segments), {"replaced_words": 0, "removed_words": 0, "removed_segments": 0}
    rule = {
        "id": "adhoc-replace",
        "type": "replace",
        "pattern": str(find_text).strip(),
        "replacement": str(replace_text or "").strip(),
        "matchMode": match_mode or "word",
        "position": "any",
        "caseSensitive": bool(case_sensitive),
        "enabled": True,
    }
    return apply_cleanup_rules(normalize_segments(segments), [rule])


def edit_segment_text(
    segments: List[Dict[str, Any]],
    new_text: Optional[str] = None,
    segment_id: Optional[str] = None,
    segment_index: Optional[int] = None,
    start: Optional[float] = None,
    end: Optional[float] = None,
) -> Tuple[List[Dict[str, Any]], bool]:
    """Updates a single segment's text and/or start/end timings."""
    norm = normalize_segments(segments)
    target_idx = -1
    if segment_id:
        for i, seg in enumerate(norm):
            if seg.get("id") == segment_id:
                target_idx = i
                break
    if target_idx == -1 and segment_index is not None:
        idx = int(segment_index)
        if 0 <= idx < len(norm):
            target_idx = idx
    if target_idx == -1:
        return norm, False

    seg = copy.deepcopy(norm[target_idx])
    seg_start = round_ms(start) if start is not None else round_ms(seg["start"])
    seg_end = round_ms(end) if end is not None else round_ms(seg["end"])
    if seg_end < seg_start + 0.05:
        seg_end = round_ms(seg_start + 0.05)

    if new_text is not None:
        tokens = [tok for tok in str(new_text).strip().split() if tok]
        if not tokens:
            del norm[target_idx]
            return norm, True
        old_words = seg.get("words", [])
        if len(tokens) == len(old_words) and start is None and end is None:
            new_words = []
            for old_w, tok in zip(old_words, tokens):
                nw = dict(old_w)
                nw["word"] = tok
                new_words.append(nw)
        else:
            span = max(0.05, seg_end - seg_start)
            step = span / len(tokens)
            new_words = []
            for idx, tok in enumerate(tokens):
                ws = round_ms(seg_start + idx * step)
                we = round_ms(seg_end if idx == len(tokens) - 1 else seg_start + (idx + 1) * step)
                base_w = old_words[idx] if idx < len(old_words) else {}
                new_words.append({
                    "id": base_w.get("id") or f"w-{uuid.uuid4().hex[:8]}",
                    "word": tok,
                    "start": ws,
                    "end": max(ws, we),
                    "confidence": base_w.get("confidence", 1.0),
                    **({"emoji": base_w["emoji"]} if base_w.get("emoji") else {}),
                    **({"isEmphasized": base_w["isEmphasized"]} if "isEmphasized" in base_w else {}),
                })
        seg["words"] = new_words
        seg["text"] = " ".join(tokens)
        seg["start"] = round_ms(new_words[0]["start"])
        seg["end"] = round_ms(new_words[-1]["end"])
        _sanitize_segment_grid_fields(seg, len(new_words))
    else:
        # Only shift/rescale timestamps if start/end changed
        old_start = float(seg["start"])
        old_end = float(seg["end"])
        old_span = max(0.001, old_end - old_start)
        new_span = max(0.05, seg_end - seg_start)
        for w in seg["words"]:
            rel_s = (float(w["start"]) - old_start) / old_span
            rel_e = (float(w["end"]) - old_start) / old_span
            w["start"] = round_ms(seg_start + rel_s * new_span)
            w["end"] = round_ms(max(w["start"], seg_start + rel_e * new_span))
        seg["start"] = seg_start
        seg["end"] = seg_end

    norm[target_idx] = seg
    return norm, True


def delete_segment(
    segments: List[Dict[str, Any]],
    segment_id: Optional[str] = None,
    segment_index: Optional[int] = None,
) -> Tuple[List[Dict[str, Any]], bool]:
    norm = normalize_segments(segments)
    target_idx = -1
    if segment_id:
        for i, seg in enumerate(norm):
            if seg.get("id") == segment_id:
                target_idx = i
                break
    if target_idx == -1 and segment_index is not None:
        idx = int(segment_index)
        if 0 <= idx < len(norm):
            target_idx = idx
    if target_idx == -1:
        return norm, False
    del norm[target_idx]
    return norm, True


def strip_punctuation_from_segments(segments: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    norm = normalize_segments(segments)
    out: List[Dict[str, Any]] = []
    for seg in norm:
        new_words = []
        for w in seg["words"]:
            cleaned = strip_punctuation_token(str(w.get("word") or ""))
            if cleaned.strip():
                nw = dict(w)
                nw["word"] = cleaned
                new_words.append(nw)
        rebuilt = _rebuild_segment_from_words(seg, new_words)
        if rebuilt:
            out.append(rebuilt)
    return out


def _has_grid_overrides(seg: Dict[str, Any]) -> bool:
    return any(
        seg.get(k) is not None
        for k in ("gridMode", "gridTemplate", "gridSeed", "gridHeroWordIndex")
    )


def preserve_segment_overrides(
    new_segments: List[Dict[str, Any]],
    old_segments: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Preserves gridMode, gridTemplate, gridSeed, and remapped gridHeroWordIndex across rechunking."""
    if not isinstance(new_segments, list):
        return []
    if not isinstance(old_segments, list) or not old_segments:
        return new_segments

    preserved: List[Dict[str, Any]] = []
    for new_seg in new_segments:
        if not isinstance(new_seg, dict):
            preserved.append(new_seg)
            continue
        new_words = new_seg.get("words") if isinstance(new_seg.get("words"), list) else []
        new_ids = {w.get("id") for w in new_words if isinstance(w, dict) and w.get("id")}
        new_start = float(new_seg.get("start") or 0.0)
        new_end = max(new_start, float(new_seg.get("end") or new_start))

        best_old: Optional[Dict[str, Any]] = None
        best_id_overlap = 0
        best_time_overlap = 0.0

        for old_seg in old_segments:
            if not isinstance(old_seg, dict):
                continue
            old_words = old_seg.get("words") if isinstance(old_seg.get("words"), list) else []
            id_overlap = sum(
                1 for ow in old_words if isinstance(ow, dict) and ow.get("id") and ow.get("id") in new_ids
            ) if new_ids else 0
            old_start = float(old_seg.get("start") or 0.0)
            old_end = max(old_start, float(old_seg.get("end") or old_start))
            time_overlap = max(0.0, min(new_end, old_end) - max(new_start, old_start))

            if id_overlap > 0:
                if id_overlap > best_id_overlap or (
                    id_overlap == best_id_overlap and time_overlap > best_time_overlap
                ):
                    best_old = old_seg
                    best_id_overlap = id_overlap
                    best_time_overlap = time_overlap
            elif best_id_overlap == 0 and time_overlap > max(0.01, best_time_overlap):
                best_old = old_seg
                best_time_overlap = time_overlap

        next_seg = dict(new_seg)
        if best_old and _has_grid_overrides(best_old):
            for key in ("gridMode", "gridTemplate", "gridSeed"):
                if best_old.get(key) is not None:
                    next_seg[key] = best_old[key]

            raw_hero = best_old.get("gridHeroWordIndex")
            old_words = best_old.get("words") if isinstance(best_old.get("words"), list) else []
            if raw_hero is not None and old_words and new_words:
                try:
                    old_idx = int(float(raw_hero))
                except (TypeError, ValueError):
                    old_idx = -1
                if 0 <= old_idx < len(old_words):
                    old_hero = old_words[old_idx]
                    remapped_idx = -1
                    hero_id = old_hero.get("id") if isinstance(old_hero, dict) else None
                    if hero_id:
                        remapped_idx = next(
                            (i for i, w in enumerate(new_words) if isinstance(w, dict) and w.get("id") == hero_id),
                            -1,
                        )
                    if remapped_idx == -1 and isinstance(old_hero, dict):
                        hero_txt = str(old_hero.get("word") or "").strip().lower()
                        hero_start = float(old_hero.get("start") or 0.0)
                        remapped_idx = next(
                            (
                                i
                                for i, w in enumerate(new_words)
                                if isinstance(w, dict)
                                and str(w.get("word") or "").strip().lower() == hero_txt
                                and abs(float(w.get("start") or 0.0) - hero_start) <= 0.05
                            ),
                            -1,
                        )
                    if 0 <= remapped_idx < len(new_words):
                        next_seg["gridHeroWordIndex"] = remapped_idx

        _sanitize_segment_grid_fields(next_seg, len(new_words))
        preserved.append(next_seg)
    return preserved


def rechunk_segments(
    segments: List[Dict[str, Any]],
    max_words: int = 3,
    max_gap: float = 0.35,
    remove_punctuation: bool = False,
) -> List[Dict[str, Any]]:
    """Re-groups all existing words into fresh segments with `max_words` (1..8) while preserving grid overrides."""
    orig_norm = normalize_segments(segments)
    words = flatten_words(orig_norm)
    if not words:
        return []
    safe_max = max(1, min(8, int(max_words or 3)))
    rechunked = chunk_word_tokens(
        words,
        max_words=safe_max,
        max_gap=float(max_gap if max_gap is not None else 0.35),
        remove_punctuation=bool(remove_punctuation),
    )
    preserved = preserve_segment_overrides(rechunked, orig_norm)
    return normalize_segments(preserved)


# ---------------------------------------------------------------------------
# Emoji & Emphasis Helpers
# ---------------------------------------------------------------------------

def _get_stemmed_candidates(word_text: str) -> List[str]:
    clean = _clean_alnum(word_text)
    if not clean:
        return []
    cands = [clean]
    if clean.endswith("ful") and len(clean) > 4:
        cands.append(clean[:-3])
    elif clean.endswith("less") and len(clean) > 5:
        cands.append(clean[:-4])
    if clean.endswith("ly") and len(clean) > 4:
        cands.append(clean[:-2])
    if clean.endswith("ness") and len(clean) > 5:
        root = clean[:-4]
        cands.append(root)
        if root.endswith("i"):
            cands.append(root[:-1] + "y")
    if clean.endswith("ies") and len(clean) > 4:
        cands.append(clean[:-3] + "y")
    elif clean.endswith("es") and len(clean) > 3:
        cands.append(clean[:-2])
        cands.append(clean[:-1])
    elif clean.endswith("s") and len(clean) > 3:
        cands.append(clean[:-1])
    if clean.endswith("ing") and len(clean) > 4:
        cands.append(clean[:-3])
        cands.append(clean[:-3] + "e")
        if len(clean) > 5 and clean[-4] == clean[-5]:
            cands.append(clean[:-4])
    elif clean.endswith("ed") and len(clean) > 4:
        cands.append(clean[:-2])
        cands.append(clean[:-1])
    elif clean.endswith("er") and len(clean) > 4:
        cands.append(clean[:-2])
    return cands


def detect_emoji_for_word(
    word_text: str,
    custom_dictionary: Optional[Dict[str, str]] = None,
    only_custom: bool = False,
) -> Optional[str]:
    cands = _get_stemmed_candidates(word_text)
    if not cands:
        return None
    if isinstance(custom_dictionary, dict) and custom_dictionary:
        norm_dict = {_clean_alnum(k): v for k, v in custom_dictionary.items() if v and _clean_alnum(k)}
        for cand in cands:
            if cand in norm_dict:
                return norm_dict[cand]
        clean_word = cands[0]
        for kw, emo in norm_dict.items():
            if clean_word == kw:
                return emo
            if len(kw) >= 3 and clean_word.startswith(kw):
                return emo
            if len(clean_word) >= 4 and kw.startswith(clean_word):
                return emo
    if only_custom:
        return None
    for cand in cands:
        if cand in EMOJI_DICTIONARY:
            return EMOJI_DICTIONARY[cand]
    return None


def auto_assign_emojis(
    segments: List[Dict[str, Any]],
    overwrite: bool = False,
    custom_dictionary: Optional[Dict[str, str]] = None,
    only_custom: bool = False,
) -> List[Dict[str, Any]]:
    norm = normalize_segments(segments)
    out = []
    for seg in norm:
        seg_emoji = None if overwrite else seg.get("emoji")
        found_new = False
        new_words = []
        for w in seg["words"]:
            nw = dict(w)
            existing = nw.get("emoji")
            if existing and not overwrite:
                if not seg_emoji:
                    seg_emoji = existing
                new_words.append(nw)
                continue
            detected = detect_emoji_for_word(str(nw.get("word") or ""), custom_dictionary, only_custom=only_custom)
            if detected:
                if not seg_emoji or not found_new:
                    seg_emoji = detected
                    found_new = True
                nw["emoji"] = detected
            elif overwrite:
                nw["emoji"] = None
            new_words.append(nw)
        new_seg = dict(seg)
        new_seg["words"] = new_words
        new_seg["emoji"] = seg_emoji
        out.append(new_seg)
    return out


def set_word_emoji(
    segments: List[Dict[str, Any]],
    emoji: Optional[str],
    segment_id: Optional[str] = None,
    segment_index: Optional[int] = None,
    word_index: Optional[int] = None,
    match_word: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], int]:
    """Sets or clears an emoji on targeted word(s) by coordinates or keyword match."""
    norm = normalize_segments(segments)
    changed = 0
    clean_match = _clean_alnum(match_word) if match_word else ""

    for s_idx, seg in enumerate(norm):
        if segment_id and seg.get("id") != segment_id:
            continue
        if segment_index is not None and s_idx != int(segment_index):
            continue
        for w_idx, w in enumerate(seg["words"]):
            if word_index is not None and w_idx != int(word_index):
                continue
            if clean_match and _clean_alnum(w.get("word", "")) != clean_match:
                continue
            w["emoji"] = emoji if emoji else None
            changed += 1
        seg["emoji"] = next((w.get("emoji") for w in seg["words"] if w.get("emoji")), None)
    return norm, changed


def is_power_keyword(
    word_text: str,
    custom_keywords: Optional[List[str]] = None,
    only_custom: bool = False,
) -> bool:
    raw = str(word_text or "").strip()
    clean = _clean_kw_token(raw)
    if not clean:
        return False

    if custom_keywords:
        for k in custom_keywords:
            ck = _clean_kw_token(k)
            if not ck:
                continue
            if clean == ck:
                return True
            if len(ck) >= 3 and clean.startswith(ck):
                return True
            if len(clean) >= 4 and ck.startswith(clean):
                return True

    if only_custom:
        return False

    if clean in POWER_KEYWORDS:
        return True
    if clean.endswith("s") and len(clean) > 3 and clean[:-1] in POWER_KEYWORDS:
        return True
    if clean.endswith("ing") and len(clean) > 4 and clean[:-3] in POWER_KEYWORDS:
        return True
    if clean.endswith("ed") and len(clean) > 4 and clean[:-2] in POWER_KEYWORDS:
        return True
    if re.match(r"^(\$?\d+[\d,.]*[kmb%x]?|#\d+|\d+/\d+)$", clean, re.IGNORECASE):
        return True
    if len(raw) >= 3 and raw == raw.upper() and re.match(r"^[A-Z0-9!]+$", raw):
        return True
    return False


def auto_apply_emphasis(
    segments: List[Dict[str, Any]],
    overwrite: bool = False,
    custom_keywords: Optional[List[str]] = None,
    only_custom: bool = False,
) -> List[Dict[str, Any]]:
    norm = normalize_segments(segments)
    out = []
    for seg in norm:
        seg_has = False
        updated_words = []
        for w in seg["words"]:
            nw = dict(w)
            if "isEmphasized" in nw and nw["isEmphasized"] is not None and not overwrite:
                if nw["isEmphasized"]:
                    seg_has = True
                updated_words.append(nw)
                continue
            emph = is_power_keyword(str(nw.get("word") or ""), custom_keywords=custom_keywords, only_custom=only_custom)
            if emph:
                seg_has = True
            nw["isEmphasized"] = emph
            updated_words.append(nw)

        if not only_custom and not seg_has and updated_words:
            best_idx = -1
            max_len = 0
            for idx, w in enumerate(updated_words):
                w_clean = re.sub(r"[^a-z]", "", str(w.get("word") or "").lower())
                if w_clean not in STOP_WORDS and len(w_clean) > max_len and len(w_clean) >= 4:
                    max_len = len(w_clean)
                    best_idx = idx
            if 0 <= best_idx < len(updated_words):
                updated_words[best_idx]["isEmphasized"] = True

        new_seg = dict(seg)
        new_seg["words"] = updated_words
        out.append(new_seg)
    return out


def set_word_emphasis(
    segments: List[Dict[str, Any]],
    emphasized: bool = True,
    segment_id: Optional[str] = None,
    segment_index: Optional[int] = None,
    word_index: Optional[int] = None,
    match_word: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], int]:
    norm = normalize_segments(segments)
    changed = 0
    clean_match = _clean_alnum(match_word) if match_word else ""

    for s_idx, seg in enumerate(norm):
        if segment_id and seg.get("id") != segment_id:
            continue
        if segment_index is not None and s_idx != int(segment_index):
            continue
        for w_idx, w in enumerate(seg["words"]):
            if word_index is not None and w_idx != int(word_index):
                continue
            if clean_match and _clean_alnum(w.get("word", "")) != clean_match:
                continue
            w["isEmphasized"] = bool(emphasized)
            changed += 1
    return norm, changed


# ---------------------------------------------------------------------------
# Non-Destructive Multi-Clip Video Timeline & Caption Ripple
# (1:1 mirror of frontend/src/engine/clipTimeline.js)
# ---------------------------------------------------------------------------

def create_default_video_clips(source_duration: float) -> List[Dict[str, Any]]:
    safe_dur = float(source_duration or 0.0)
    if safe_dur <= 0:
        return []
    end = round_ms(safe_dur)
    return [
        {
            "id": "clip-0",
            "sourceStart": 0.0,
            "sourceEnd": end,
            "start": 0.0,
            "end": end,
        }
    ]


def normalize_video_clips(clips: Optional[List[Dict[str, Any]]], source_duration: float) -> List[Dict[str, Any]]:
    raw_dur = round_ms(max(0.0, float(source_duration or 0.0)))
    if not isinstance(clips, list) or len(clips) == 0:
        return create_default_video_clips(raw_dur) if raw_dur > 0 else []

    max_bound = raw_dur if raw_dur > 0 else max((float(c.get("sourceEnd") or 0.0) for c in clips if isinstance(c, dict)), default=0.0)
    if max_bound <= 0:
        return []

    min_len = min(MIN_CLIP_DURATION, max_bound)
    normalized: List[Dict[str, Any]] = []
    source_cursor = 0.0
    timeline_cursor = 0.0

    for i, raw_clip in enumerate(clips):
        if not isinstance(raw_clip, dict):
            continue
        s = max(source_cursor, min(max_bound - min_len, float(raw_clip.get("sourceStart") or 0.0)))
        raw_end = raw_clip.get("sourceEnd")
        e = max(s + min_len, min(max_bound, float(raw_end) if raw_end is not None else max_bound))
        s = round_ms(s)
        e = round_ms(e)
        if e - s < min_len - 0.001:
            continue
        clip_dur = round_ms(e - s)
        tl_start = round_ms(timeline_cursor)
        tl_end = round_ms(timeline_cursor + clip_dur)
        normalized.append({
            "id": raw_clip.get("id") or f"clip-{i}-{uuid.uuid4().hex[:4]}",
            "sourceStart": s,
            "sourceEnd": e,
            "start": tl_start,
            "end": tl_end,
        })
        source_cursor = e
        timeline_cursor = tl_end
        if source_cursor >= max_bound - min_len + 0.001:
            break

    if not normalized and max_bound > 0:
        return create_default_video_clips(max_bound)
    return normalized


def get_edited_duration(video_clips: Optional[List[Dict[str, Any]]], source_duration: float = 0.0) -> float:
    if isinstance(video_clips, list) and len(video_clips) > 0:
        return round_ms(max(0.0, float(video_clips[-1].get("end") or 0.0)))
    return round_ms(max(0.0, float(source_duration or 0.0)))


def is_timeline_edited(video_clips: Optional[List[Dict[str, Any]]], source_duration: float) -> bool:
    if not isinstance(video_clips, list) or len(video_clips) == 0:
        return False
    if len(video_clips) > 1:
        return True
    src_dur = float(source_duration or 0.0)
    if src_dur <= 0:
        return False
    first = video_clips[0]
    return (
        abs(float(first.get("sourceStart") or 0.0)) > 0.015
        or abs(float(first.get("sourceEnd") or 0.0) - src_dur) > 0.025
    )


def timeline_to_source_time(
    timeline_time: float,
    video_clips: Optional[List[Dict[str, Any]]],
    source_duration: float = 0.0,
) -> Dict[str, Any]:
    safe_raw = max(0.0, float(source_duration or 0.0))
    if not isinstance(video_clips, list) or len(video_clips) == 0:
        clamped = max(0.0, min(safe_raw, float(timeline_time or 0.0))) if safe_raw > 0 else max(0.0, float(timeline_time or 0.0))
        return {"sourceTime": round_ms(clamped), "clipIndex": 0, "clip": None}

    max_tl = float(video_clips[-1].get("end") or 0.0)
    t = max(0.0, min(max_tl, float(timeline_time or 0.0)))
    for i, clip in enumerate(video_clips):
        if t < float(clip["end"]) - 0.0005 or i == len(video_clips) - 1:
            offset = max(0.0, min(float(clip["end"]) - float(clip["start"]), t - float(clip["start"])))
            return {
                "sourceTime": round_ms(float(clip["sourceStart"]) + offset),
                "clipIndex": i,
                "clip": clip,
            }
    last = video_clips[-1]
    return {"sourceTime": round_ms(last["sourceEnd"]), "clipIndex": len(video_clips) - 1, "clip": last}


def ripple_segments_by_interval_edit(
    segments: List[Dict[str, Any]],
    edit_point_start: float,
    removed_duration: float = 0.0,
    inserted_duration: float = 0.0,
) -> List[Dict[str, Any]]:
    if not isinstance(segments, list) or not segments:
        return []

    edit_at = round_ms(max(0.0, float(edit_point_start)))
    rem = round_ms(max(0.0, float(removed_duration)))
    ins = round_ms(max(0.0, float(inserted_duration)))
    if rem < 0.001 and ins < 0.001:
        return copy.deepcopy(segments)

    if ins > 0:
        out_ins = []
        for seg in segments:
            seg_c = copy.deepcopy(seg)
            if seg_c["end"] <= edit_at + 0.001:
                out_ins.append(seg_c)
            elif seg_c["start"] >= edit_at - 0.001:
                seg_c["start"] = round_ms(seg_c["start"] + ins)
                seg_c["end"] = round_ms(seg_c["end"] + ins)
                if isinstance(seg_c.get("words"), list):
                    for w in seg_c["words"]:
                        w["start"] = round_ms(w["start"] + ins)
                        w["end"] = round_ms(w["end"] + ins)
                out_ins.append(seg_c)
            else:
                if isinstance(seg_c.get("words"), list):
                    for w in seg_c["words"]:
                        if w["end"] <= edit_at + 0.001:
                            continue
                        elif w["start"] >= edit_at - 0.001:
                            w["start"] = round_ms(w["start"] + ins)
                            w["end"] = round_ms(w["end"] + ins)
                        else:
                            w["end"] = round_ms(w["end"] + ins)
                seg_c["end"] = round_ms(seg_c["end"] + ins)
                out_ins.append(seg_c)
        return out_ins

    cut_start = edit_at
    cut_end = round_ms(cut_start + rem)
    updated: List[Dict[str, Any]] = []

    for seg in segments:
        seg_c = copy.deepcopy(seg)
        if seg_c["end"] <= cut_start + 0.001:
            updated.append(seg_c)
            continue
        if seg_c["start"] >= cut_end - 0.001:
            seg_c["start"] = round_ms(max(0.0, seg_c["start"] - rem))
            seg_c["end"] = round_ms(max(0.0, seg_c["end"] - rem))
            if isinstance(seg_c.get("words"), list):
                for w in seg_c["words"]:
                    w["start"] = round_ms(max(0.0, w["start"] - rem))
                    w["end"] = round_ms(max(0.0, w["end"] - rem))
            updated.append(seg_c)
            continue

        words = seg_c.get("words")
        if isinstance(words, list) and words:
            kept_words = []
            for w in words:
                ws = float(w["start"])
                we = float(w["end"])
                if we <= cut_start + 0.001:
                    kept_words.append(w)
                elif ws >= cut_end - 0.001:
                    nw = dict(w)
                    nw["start"] = round_ms(max(0.0, ws - rem))
                    nw["end"] = round_ms(max(0.0, we - rem))
                    kept_words.append(nw)
                else:
                    orig_dur = max(0.001, we - ws)
                    overlap = max(0.0, min(we, cut_end) - max(ws, cut_start))
                    if overlap >= orig_dur * 0.7:
                        continue
                    if ws < cut_start and we <= cut_end:
                        if cut_start - ws >= 0.03:
                            nw = dict(w)
                            nw["end"] = cut_start
                            kept_words.append(nw)
                    elif ws >= cut_start and we > cut_end:
                        if we - cut_end >= 0.03:
                            nw = dict(w)
                            nw["start"] = cut_start
                            nw["end"] = round_ms(we - rem)
                            kept_words.append(nw)
                    elif ws < cut_start and we > cut_end:
                        next_end = round_ms(we - rem)
                        if next_end - ws >= 0.03:
                            nw = dict(w)
                            nw["end"] = next_end
                            kept_words.append(nw)
            rebuilt = _rebuild_segment_from_words(seg_c, kept_words)
            if rebuilt:
                updated.append(rebuilt)
        else:
            ns = float(seg_c["start"])
            ne = float(seg_c["end"])
            if ns < cut_start and ne > cut_end:
                ne = round_ms(ne - rem)
            elif ns < cut_start:
                ne = cut_start
            else:
                ns = cut_start
                ne = round_ms(ne - rem)
            if ne - ns >= 0.05:
                seg_c["start"] = ns
                seg_c["end"] = ne
                updated.append(seg_c)

    return updated


def project_source_segments_to_timeline(
    raw_source_segments: List[Dict[str, Any]],
    video_clips: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    if not isinstance(raw_source_segments, list) or not raw_source_segments:
        return []
    if not isinstance(video_clips, list) or not video_clips:
        return copy.deepcopy(raw_source_segments)

    projected: List[Dict[str, Any]] = []
    seen_ids = set()

    for seg in raw_source_segments:
        words = seg.get("words") if isinstance(seg.get("words"), list) else []
        if not words:
            mid = (float(seg.get("start") or 0.0) + float(seg.get("end") or 0.0)) / 2.0
            clip = next((c for c in video_clips if c["sourceStart"] <= mid <= c["sourceEnd"]), None)
            if not clip:
                continue
            s = round_ms(clip["start"] + (max(clip["sourceStart"], float(seg["start"])) - clip["sourceStart"]))
            e = round_ms(clip["start"] + (min(clip["sourceEnd"], float(seg["end"])) - clip["sourceStart"]))
            if e - s >= 0.04:
                new_seg = copy.deepcopy(seg)
                new_seg["start"] = s
                new_seg["end"] = e
                projected.append(new_seg)
            continue

        current_group: List[Dict[str, Any]] = []
        current_clip_idx = -1

        def flush_group():
            nonlocal current_group
            if not current_group:
                return
            seg_id = seg.get("id") or f"seg-{uuid.uuid4().hex[:8]}"
            if seg_id in seen_ids:
                seg_id = f"seg-{uuid.uuid4().hex[:8]}"
            seen_ids.add(seg_id)
            new_seg = dict(seg)
            new_seg["id"] = seg_id
            new_seg["start"] = current_group[0]["start"]
            new_seg["end"] = current_group[-1]["end"]
            new_seg["text"] = " ".join(str(w.get("word") or "").strip() for w in current_group if str(w.get("word") or "").strip())
            new_seg["emoji"] = next((w.get("emoji") for w in current_group if w.get("emoji")), None)
            new_seg["words"] = current_group
            projected.append(new_seg)
            current_group = []

        for w in words:
            mid = (float(w.get("start") or 0.0) + float(w.get("end") or 0.0)) / 2.0
            clip_idx = next(
                (i for i, c in enumerate(video_clips) if c["sourceStart"] - 0.001 <= mid <= c["sourceEnd"] + 0.001),
                -1,
            )
            if clip_idx == -1:
                flush_group()
                current_clip_idx = -1
                continue
            clip = video_clips[clip_idx]
            clamped_s = max(clip["sourceStart"], min(clip["sourceEnd"], float(w.get("start") or clip["sourceStart"])))
            clamped_e = max(clamped_s, min(clip["sourceEnd"], float(w.get("end") or clamped_s)))
            if clamped_e - clamped_s < 0.015:
                continue
            if clip_idx != current_clip_idx:
                flush_group()
                current_clip_idx = clip_idx
            nw = copy.deepcopy(w)
            nw["start"] = round_ms(clip["start"] + (clamped_s - clip["sourceStart"]))
            nw["end"] = round_ms(clip["start"] + (clamped_e - clip["sourceStart"]))
            current_group.append(nw)
        flush_group()

    return projected


def unproject_timeline_segments_to_source(
    timeline_segments: List[Dict[str, Any]],
    video_clips: List[Dict[str, Any]],
    source_duration: float = 0.0,
) -> List[Dict[str, Any]]:
    if not isinstance(timeline_segments, list) or not timeline_segments:
        return []
    if not isinstance(video_clips, list) or not video_clips:
        return copy.deepcopy(timeline_segments)

    restored: List[Dict[str, Any]] = []
    seen_ids = set()

    for seg in timeline_segments:
        words = seg.get("words") if isinstance(seg.get("words"), list) else []
        if not words:
            ms = timeline_to_source_time(seg["start"], video_clips, source_duration)
            me = timeline_to_source_time(seg["end"], video_clips, source_duration)
            if me["sourceTime"] > ms["sourceTime"]:
                ns = copy.deepcopy(seg)
                ns["start"] = ms["sourceTime"]
                ns["end"] = me["sourceTime"]
                restored.append(ns)
            continue

        current_group: List[Dict[str, Any]] = []
        current_clip_idx = -1

        def flush_group():
            nonlocal current_group
            if not current_group:
                return
            seg_id = seg.get("id") or f"seg-{uuid.uuid4().hex[:8]}"
            if seg_id in seen_ids:
                seg_id = f"seg-{uuid.uuid4().hex[:8]}"
            seen_ids.add(seg_id)
            new_seg = dict(seg)
            new_seg["id"] = seg_id
            new_seg["start"] = current_group[0]["start"]
            new_seg["end"] = current_group[-1]["end"]
            new_seg["text"] = " ".join(str(w.get("word") or "").strip() for w in current_group if str(w.get("word") or "").strip())
            new_seg["emoji"] = next((w.get("emoji") for w in current_group if w.get("emoji")), None)
            new_seg["words"] = current_group
            restored.append(new_seg)
            current_group = []

        for w in words:
            mid_tl = (float(w.get("start") or 0.0) + float(w.get("end") or 0.0)) / 2.0
            mid_map = timeline_to_source_time(mid_tl, video_clips, source_duration)
            clip = mid_map.get("clip")
            if not clip:
                continue
            if mid_map["clipIndex"] != current_clip_idx:
                flush_group()
                current_clip_idx = mid_map["clipIndex"]
            clip_len = float(clip["end"]) - float(clip["start"])
            s_src = round_ms(clip["sourceStart"] + max(0.0, min(clip_len, float(w.get("start") or 0.0) - clip["start"])))
            e_src = round_ms(clip["sourceStart"] + max(0.0, min(clip_len, float(w.get("end") or 0.0) - clip["start"])))
            nw = copy.deepcopy(w)
            nw["start"] = s_src
            nw["end"] = round_ms(max(s_src + 0.01, e_src))
            current_group.append(nw)
        flush_group()

    return restored


def _subtract_interval_from_clips(clips: List[Dict[str, Any]], cut_tl_start: float, cut_tl_end: float) -> List[Dict[str, Any]]:
    """Subtracts a timeline interval [cut_tl_start, cut_tl_end] from normalized video clips."""
    remaining: List[Dict[str, Any]] = []
    for clip in clips:
        cs = float(clip["start"])
        ce = float(clip["end"])
        ss = float(clip["sourceStart"])
        se = float(clip["sourceEnd"])
        # No overlap
        if ce <= cut_tl_start + 0.001 or cs >= cut_tl_end - 0.001:
            remaining.append(dict(clip))
            continue
        # Fully removed
        if cs >= cut_tl_start - 0.001 and ce <= cut_tl_end + 0.001:
            continue
        # Cut is strictly inside this clip -> split into left & right pieces
        if cs < cut_tl_start and ce > cut_tl_end:
            left_dur = round_ms(cut_tl_start - cs)
            right_offset = round_ms(cut_tl_end - cs)
            if left_dur >= MIN_CLIP_DURATION - 0.001:
                remaining.append({
                    "id": clip["id"],
                    "sourceStart": ss,
                    "sourceEnd": round_ms(ss + left_dur),
                })
            if ce - cut_tl_end >= MIN_CLIP_DURATION - 0.001:
                remaining.append({
                    "id": f"clip-{uuid.uuid4().hex[:7]}",
                    "sourceStart": round_ms(ss + right_offset),
                    "sourceEnd": se,
                })
        elif cs < cut_tl_start < ce:
            left_dur = round_ms(cut_tl_start - cs)
            if left_dur >= MIN_CLIP_DURATION - 0.001:
                remaining.append({
                    "id": clip["id"],
                    "sourceStart": ss,
                    "sourceEnd": round_ms(ss + left_dur),
                })
        elif cs < cut_tl_end < ce:
            right_offset = round_ms(cut_tl_end - cs)
            if ce - cut_tl_end >= MIN_CLIP_DURATION - 0.001:
                remaining.append({
                    "id": clip["id"],
                    "sourceStart": round_ms(ss + right_offset),
                    "sourceEnd": se,
                })
    return remaining


def apply_timeline_trim_and_cuts(
    video_clips: Optional[List[Dict[str, Any]]],
    segments: List[Dict[str, Any]],
    source_duration: float,
    *,
    reset_trim: bool = False,
    trim_start_seconds: Optional[float] = None,
    trim_end_seconds: Optional[float] = None,
    keep_start: Optional[float] = None,
    keep_end: Optional[float] = None,
    cut_ranges: Optional[List[Dict[str, float]]] = None,
    keep_ranges: Optional[List[Dict[str, float]]] = None,
    link_captions: bool = True,
) -> Dict[str, Any]:
    """
    Applies non-destructive trims, middle cuts, keep ranges, or reset to a project's video clips
    and ripples linked captions accordingly.
    - `reset_trim=True`: restores full source `[0, source_duration]` and unprojects captions back to source time.
    - `keep_ranges=[{start, end}, ...]` (in raw source seconds): sets exact kept source clips and projects captions.
    - `keep_start` / `keep_end` (in current timeline seconds): trims everything before `keep_start` and after `keep_end`.
    - `trim_start_seconds` / `trim_end_seconds`: removes N seconds from start and/or end of the current edited timeline.
    - `cut_ranges=[{start, end}, ...]` (in current edited timeline seconds): removes middle/arbitrary intervals with caption ripple.
    """
    raw_dur = round_ms(max(0.0, float(source_duration or 0.0)))
    if raw_dur <= 0:
        raise ValueError("Source duration must be positive to trim or cut video.")

    cur_clips = normalize_video_clips(video_clips, raw_dur)
    cur_segments = normalize_segments(segments)

    if reset_trim:
        restored_segments = (
            unproject_timeline_segments_to_source(cur_segments, cur_clips, raw_dur)
            if link_captions and is_timeline_edited(cur_clips, raw_dur)
            else cur_segments
        )
        default_clips = create_default_video_clips(raw_dur)
        return {
            "videoClips": default_clips,
            "segments": restored_segments,
            "editedDuration": get_edited_duration(default_clips, raw_dur),
            "sourceDuration": raw_dur,
            "isEdited": False,
        }

    if keep_ranges is not None:
        if not isinstance(keep_ranges, list) or len(keep_ranges) == 0:
            raise ValueError("keep_ranges must be a non-empty list of {start, end} dicts.")
        # First map existing timeline captions back to source coordinates so projection is lossless
        src_segments = (
            unproject_timeline_segments_to_source(cur_segments, cur_clips, raw_dur)
            if is_timeline_edited(cur_clips, raw_dur)
            else cur_segments
        )
        sorted_keeps = sorted(
            [
                (max(0.0, float(r["start"])), min(raw_dur, float(r["end"])))
                for r in keep_ranges
                if isinstance(r, dict) and float(r.get("end", 0)) > float(r.get("start", 0))
            ],
            key=lambda x: x[0],
        )
        raw_clips = [
            {"id": f"clip-{i}", "sourceStart": round_ms(s), "sourceEnd": round_ms(e)}
            for i, (s, e) in enumerate(sorted_keeps)
            if e - s >= MIN_CLIP_DURATION - 0.001
        ]
        if not raw_clips:
            raise ValueError(f"keep_ranges produced no valid clips of at least {MIN_CLIP_DURATION}s.")
        next_clips = normalize_video_clips(raw_clips, raw_dur)
        next_segments = project_source_segments_to_timeline(src_segments, next_clips) if link_captions else cur_segments
        return {
            "videoClips": next_clips,
            "segments": next_segments,
            "editedDuration": get_edited_duration(next_clips, raw_dur),
            "sourceDuration": raw_dur,
            "isEdited": is_timeline_edited(next_clips, raw_dur),
        }

    # Build list of timeline-space cut intervals to apply
    tl_dur = get_edited_duration(cur_clips, raw_dur)
    intervals_to_cut: List[Tuple[float, float]] = []

    if keep_start is not None:
        ks = max(0.0, min(tl_dur, float(keep_start)))
        if ks > 0.001:
            intervals_to_cut.append((0.0, ks))
    if keep_end is not None:
        ke = max(0.0, min(tl_dur, float(keep_end)))
        if ke < tl_dur - 0.001:
            intervals_to_cut.append((ke, tl_dur))

    if trim_start_seconds is not None and float(trim_start_seconds) > 0.001:
        ts = min(tl_dur, float(trim_start_seconds))
        intervals_to_cut.append((0.0, ts))
    if trim_end_seconds is not None and float(trim_end_seconds) > 0.001:
        te = min(tl_dur, float(trim_end_seconds))
        intervals_to_cut.append((max(0.0, tl_dur - te), tl_dur))

    if cut_ranges:
        for r in cut_ranges:
            if not isinstance(r, dict):
                continue
            cs = max(0.0, min(tl_dur, float(r.get("start", 0.0))))
            ce = max(0.0, min(tl_dur, float(r.get("end", 0.0))))
            if ce > cs + 0.001:
                intervals_to_cut.append((cs, ce))

    if not intervals_to_cut:
        return {
            "videoClips": cur_clips,
            "segments": cur_segments,
            "editedDuration": tl_dur,
            "sourceDuration": raw_dur,
            "isEdited": is_timeline_edited(cur_clips, raw_dur),
        }

    # Merge overlapping intervals
    intervals_to_cut.sort(key=lambda pair: pair[0])
    merged: List[Tuple[float, float]] = []
    for s, e in intervals_to_cut:
        if merged and s <= merged[-1][1] + 0.001:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((round_ms(s), round_ms(e)))

    total_removed = sum(e - s for s, e in merged)
    if tl_dur - total_removed < MIN_CLIP_DURATION - 0.001:
        raise ValueError(
            f"Requested trim/cuts remove {total_removed:.2f}s out of {tl_dur:.2f}s, leaving less than {MIN_CLIP_DURATION}s of video."
        )

    # Apply merged cuts in DESCENDING timeline order so earlier coordinates remain exact!
    next_clips = cur_clips
    next_segments = cur_segments
    for cut_s, cut_e in reversed(merged):
        cut_dur = round_ms(cut_e - cut_s)
        if cut_dur < 0.001:
            continue
        remaining_raw = _subtract_interval_from_clips(next_clips, cut_s, cut_e)
        if not remaining_raw:
            raise ValueError("Requested cut would remove all remaining video clips.")
        next_clips = normalize_video_clips(remaining_raw, raw_dur)
        if link_captions:
            next_segments = ripple_segments_by_interval_edit(next_segments, cut_s, cut_dur, 0.0)

    return {
        "videoClips": next_clips,
        "segments": next_segments,
        "editedDuration": get_edited_duration(next_clips, raw_dur),
        "sourceDuration": raw_dur,
        "isEdited": is_timeline_edited(next_clips, raw_dur),
    }
