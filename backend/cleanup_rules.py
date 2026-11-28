"""
Persistent Disk-Backed Transcript Cleanup Rules & Application Engine.
Supports auto-replace and remove-word/blocklist rules (with word/exact/contains/regex matching
and optional start/end/any position filtering) shared across Editor, Batch Mode, and MCP.
"""

import copy
import datetime
import json
import os
import re
import threading
import uuid
from typing import Any, Dict, List, Optional, Tuple

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STORAGE_DIR = os.path.join(BASE_DIR, "storage")
CLEANUP_RULES_PATH = os.path.join(STORAGE_DIR, "cleanup_rules.json")

os.makedirs(STORAGE_DIR, exist_ok=True)

_LOCK = threading.RLock()
_PUNCT_STRIP_CHARS = " \t\r\n.,!?:;\"'—–-()[]{}/<>~`«»“”‘’"


def _atomic_write_json(path: str, payload: Any) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp_path = f"{path}.{uuid.uuid4().hex[:6]}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
        os.replace(tmp_path, path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def normalize_rule(rule: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    if not isinstance(rule, dict):
        return None
    pattern = str(rule.get("pattern") or "").strip()
    if not pattern:
        return None
    rtype = str(rule.get("type") or rule.get("action") or "remove").strip().lower()
    if rtype not in ("remove", "replace"):
        rtype = "remove"
    match_mode = str(rule.get("matchMode") or rule.get("match_mode") or "word").strip().lower()
    if match_mode not in ("word", "exact", "contains", "regex"):
        match_mode = "word"
    position = str(rule.get("position") or "any").strip().lower()
    if position not in ("any", "start", "end"):
        position = "any"
    rid = str(rule.get("id") or "").strip() or f"clean_{uuid.uuid4().hex[:8]}"
    return {
        "id": rid,
        "type": rtype,
        "pattern": pattern,
        "replacement": str(rule.get("replacement") or "") if rtype == "replace" else "",
        "matchMode": match_mode,
        "position": position,
        "caseSensitive": bool(rule.get("caseSensitive", rule.get("case_sensitive", False))),
        "enabled": bool(rule.get("enabled", True)),
        "createdAt": rule.get("createdAt") or datetime.datetime.now().isoformat(),
    }


def load_cleanup_rules(rules_path: Optional[str] = None) -> List[Dict[str, Any]]:
    target = rules_path or CLEANUP_RULES_PATH
    with _LOCK:
        if not os.path.isfile(target):
            return []
        try:
            with open(target, "r", encoding="utf-8") as f:
                raw = json.load(f)
        except Exception:
            return []
        items = raw.get("rules", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        out: List[Dict[str, Any]] = []
        seen = set()
        for item in items:
            norm = normalize_rule(item)
            if norm and norm["id"] not in seen:
                seen.add(norm["id"])
                out.append(norm)
        return out


def save_cleanup_rules(rules: List[Dict[str, Any]], rules_path: Optional[str] = None) -> List[Dict[str, Any]]:
    target = rules_path or CLEANUP_RULES_PATH
    with _LOCK:
        cleaned: List[Dict[str, Any]] = []
        seen = set()
        for r in rules or []:
            norm = normalize_rule(r)
            if norm and norm["id"] not in seen:
                seen.add(norm["id"])
                cleaned.append(norm)
        _atomic_write_json(
            target,
            {
                "version": 1,
                "updatedAt": datetime.datetime.now().isoformat(),
                "rules": cleaned,
            },
        )
        return cleaned


def add_cleanup_rule(
    rule_type: str,
    pattern: str,
    replacement: str = "",
    match_mode: str = "word",
    position: str = "any",
    case_sensitive: bool = False,
    enabled: bool = True,
    rules_path: Optional[str] = None,
) -> Dict[str, Any]:
    norm = normalize_rule({
        "type": rule_type,
        "pattern": pattern,
        "replacement": replacement,
        "matchMode": match_mode,
        "position": position,
        "caseSensitive": case_sensitive,
        "enabled": enabled,
    })
    if not norm:
        raise ValueError("Cleanup rule pattern cannot be empty.")
    with _LOCK:
        rules = load_cleanup_rules(rules_path=rules_path)
        rules.insert(0, norm)
        save_cleanup_rules(rules, rules_path=rules_path)
        return norm


def update_cleanup_rule(rule_id: str, patch: Dict[str, Any], rules_path: Optional[str] = None) -> Dict[str, Any]:
    with _LOCK:
        rules = load_cleanup_rules(rules_path=rules_path)
        for i, r in enumerate(rules):
            if r["id"] == rule_id:
                merged = {**r, **(patch or {}), "id": rule_id}
                norm = normalize_rule(merged)
                if not norm:
                    raise ValueError("Cleanup rule pattern cannot be empty.")
                rules[i] = norm
                save_cleanup_rules(rules, rules_path=rules_path)
                return norm
        raise KeyError(f"Cleanup rule '{rule_id}' not found.")


def delete_cleanup_rule(rule_id: str, rules_path: Optional[str] = None) -> bool:
    with _LOCK:
        rules = load_cleanup_rules(rules_path=rules_path)
        remaining = [r for r in rules if r["id"] != rule_id]
        if len(remaining) == len(rules):
            return False
        save_cleanup_rules(remaining, rules_path=rules_path)
        return True


def _split_affix_punct(token: str) -> Tuple[str, str, str]:
    raw = str(token or "")
    lead_len = 0
    while lead_len < len(raw) and raw[lead_len] in _PUNCT_STRIP_CHARS:
        lead_len += 1
    trail_idx = len(raw)
    while trail_idx > lead_len and raw[trail_idx - 1] in _PUNCT_STRIP_CHARS:
        trail_idx -= 1
    return raw[:lead_len], raw[lead_len:trail_idx], raw[trail_idx:]


def _token_matches_single(raw_word: str, pattern: str, match_mode: str, case_sensitive: bool) -> bool:
    lead, core, trail = _split_affix_punct(raw_word)
    _, pat_core, _ = _split_affix_punct(pattern)
    if match_mode == "regex":
        flags = 0 if case_sensitive else re.IGNORECASE
        try:
            return bool(re.search(pattern, raw_word, flags))
        except re.error:
            return False
    if match_mode == "exact":
        a, b = raw_word.strip(), pattern.strip()
        return a == b if case_sensitive else a.lower() == b.lower()
    if match_mode == "contains":
        a, b = raw_word, pattern
        return (b in a) if case_sensitive else (b.lower() in a.lower())
    # Default: "word" mode compares punctuation-stripped core (or full token if pattern has punctuation)
    pat_cmp = pattern.strip() if (not pat_core or pat_core != pattern.strip()) else pat_core
    word_cmp = raw_word.strip() if pat_cmp != pat_core else core
    if not word_cmp:
        return False
    return word_cmp == pat_cmp if case_sensitive else word_cmp.lower() == pat_cmp.lower()


def _replace_single_word(word_obj: Dict[str, Any], rule: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = str(word_obj.get("word") or "")
    lead, core, trail = _split_affix_punct(raw)
    rep = str(rule.get("replacement") or "").strip()
    match_mode = rule["matchMode"]
    case_sensitive = rule["caseSensitive"]
    pattern = rule["pattern"]

    if match_mode == "regex":
        flags = 0 if case_sensitive else re.IGNORECASE
        try:
            new_str = re.sub(pattern, rep, raw, flags=flags).strip()
        except re.error:
            return [word_obj]
    elif match_mode == "contains":
        flags = 0 if case_sensitive else re.IGNORECASE
        new_str = re.sub(re.escape(pattern), rep, raw, flags=flags).strip()
    elif match_mode == "exact":
        new_str = rep
    else:
        # Preserve surrounding punctuation if replacement does not already supply it
        if rep:
            rep_has_trail = rep[-1] in _PUNCT_STRIP_CHARS
            rep_has_lead = rep[0] in _PUNCT_STRIP_CHARS
            new_str = f"{'' if rep_has_lead else lead}{rep}{'' if rep_has_trail else trail}".strip()
        else:
            new_str = ""

    if not new_str:
        return []

    tokens = [t for t in new_str.split() if t]
    if len(tokens) == 1:
        updated = dict(word_obj)
        updated["word"] = tokens[0]
        return [updated]

    # 1-to-N proportional timestamp split
    w_start = float(word_obj.get("start") or 0.0)
    w_end = max(w_start + 0.05, float(word_obj.get("end") or (w_start + 0.2)))
    total_dur = w_end - w_start
    total_chars = sum(max(1, len(t)) for t in tokens)
    cur = w_start
    out = []
    for idx, tok in enumerate(tokens):
        dur = total_dur * (max(1, len(tok)) / total_chars)
        nxt = w_end if idx == len(tokens) - 1 else round(cur + dur, 3)
        out.append({
            "id": word_obj.get("id") if idx == 0 else f"w-{uuid.uuid4().hex[:8]}",
            "word": tok,
            "start": round(cur, 3),
            "end": round(max(cur + 0.02, nxt), 3),
            "confidence": word_obj.get("confidence", 0.99),
            **({"emoji": word_obj["emoji"]} if idx == 0 and word_obj.get("emoji") else {}),
            **({"isEmphasized": word_obj["isEmphasized"]} if "isEmphasized" in word_obj else {}),
        })
        cur = nxt
    return out


def _rebuild_segments_from_tagged_words(
    tagged_words: List[Tuple[str, Dict[str, Any]]],
    orig_seg_meta: Dict[str, Dict[str, Any]],
    orig_seg_had_word_emoji: Optional[Dict[str, bool]] = None,
) -> List[Dict[str, Any]]:
    grouped: List[Tuple[str, List[Dict[str, Any]]]] = []
    seg_lookup: Dict[str, int] = {}

    for seg_id, w in tagged_words:
        if seg_id in seg_lookup:
            grouped[seg_lookup[seg_id]][1].append(w)
        else:
            seg_lookup[seg_id] = len(grouped)
            grouped.append((seg_id, [w]))

    rebuilt: List[Dict[str, Any]] = []
    for seg_id, words in grouped:
        if not words:
            continue
        meta = dict(orig_seg_meta.get(seg_id, {}))
        meta["id"] = seg_id
        meta["start"] = round(float(words[0].get("start", meta.get("start", 0.0))), 3)
        meta["end"] = round(float(words[-1].get("end", meta.get("end", meta["start"] + 0.1))), 3)
        meta["text"] = " ".join(str(w.get("word") or "").strip() for w in words if str(w.get("word") or "").strip())
        word_emoji = next((w.get("emoji") for w in words if w.get("emoji")), None)
        if word_emoji:
            meta["emoji"] = word_emoji
        elif orig_seg_had_word_emoji and orig_seg_had_word_emoji.get(seg_id):
            meta["emoji"] = None
        elif "emoji" in meta and not meta["emoji"]:
            meta["emoji"] = None
        meta["words"] = words
        # Clear stale DOM measurements since text changed
        for stale_key in ("measured_lines", "measured_line_offsets", "measured_word_boxes"):
            meta.pop(stale_key, None)
        rebuilt.append(meta)
    return rebuilt


def apply_cleanup_rules(
    segments: List[Dict[str, Any]],
    rules: Optional[List[Dict[str, Any]]] = None,
) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    """
    Applies a list of cleanup rules sequentially across word-timed caption segments.
    Returns (cleaned_segments, stats_dict).
    """
    if not isinstance(segments, list) or not segments:
        return [], {"removed_words": 0, "replaced_words": 0, "rules_applied": 0}

    active_rules = [norm for r in (rules or []) if (norm := normalize_rule(r)) and norm["enabled"]]
    if not active_rules:
        return copy.deepcopy(segments), {"removed_words": 0, "replaced_words": 0, "rules_applied": 0}

    # Build flat tagged word stream preserving original segment grouping
    orig_seg_meta: Dict[str, Dict[str, Any]] = {}
    orig_seg_had_word_emoji: Dict[str, bool] = {}
    stream: List[Tuple[str, Dict[str, Any]]] = []

    for s_idx, seg in enumerate(segments):
        if not isinstance(seg, dict):
            continue
        seg_id = str(seg.get("id") or f"seg-{s_idx}")
        orig_seg_meta[seg_id] = {k: v for k, v in seg.items() if k != "words"}
        words = seg.get("words")
        if isinstance(words, list) and words:
            orig_seg_had_word_emoji[seg_id] = any(isinstance(w, dict) and bool(w.get("emoji")) for w in words)
            for w in words:
                if isinstance(w, dict) and str(w.get("word") or "").strip():
                    stream.append((seg_id, copy.deepcopy(w)))
        elif str(seg.get("text") or "").strip():
            tokens = str(seg["text"]).strip().split()
            s_start = float(seg.get("start") or 0.0)
            s_end = max(s_start + 0.1, float(seg.get("end") or (s_start + 1.0)))
            step = (s_end - s_start) / max(1, len(tokens))
            for idx, tok in enumerate(tokens):
                stream.append((
                    seg_id,
                    {
                        "id": f"w-{uuid.uuid4().hex[:8]}",
                        "word": tok,
                        "start": round(s_start + idx * step, 3),
                        "end": round(s_start + (idx + 1) * step, 3),
                        "confidence": 1.0,
                    },
                ))

    total_removed = 0
    total_replaced = 0
    rules_matched = 0

    for rule in active_rules:
        if not stream:
            break
        match_mode = rule["matchMode"]
        position = rule["position"]
        case_sensitive = rule["caseSensitive"]
        pattern = rule["pattern"]
        pat_tokens = [t for t in pattern.split() if t] if match_mode != "regex" else [pattern]
        span_len = len(pat_tokens)
        if span_len == 0:
            continue

        matched_this_rule = False
        new_stream: List[Tuple[str, Dict[str, Any]]] = []
        i = 0
        n = len(stream)

        while i < n:
            can_match_here = True
            if position == "start" and i != 0:
                can_match_here = False
            elif position == "end" and (i + span_len != n):
                can_match_here = False
            elif i + span_len > n:
                can_match_here = False

            if can_match_here:
                if span_len == 1:
                    is_match = _token_matches_single(str(stream[i][1].get("word") or ""), pattern, match_mode, case_sensitive)
                else:
                    is_match = all(
                        _token_matches_single(str(stream[i + k][1].get("word") or ""), pat_tokens[k], match_mode, case_sensitive)
                        for k in range(span_len)
                    )
            else:
                is_match = False

            if is_match:
                matched_this_rule = True
                if rule["type"] == "remove":
                    total_removed += span_len
                    i += span_len
                    continue
                else:
                    # Replace span
                    first_seg_id, first_w = stream[i]
                    last_w = stream[i + span_len - 1][1]
                    if span_len == 1:
                        replacements = _replace_single_word(first_w, rule)
                    else:
                        # Merge span bounds and preserve leading/trailing punct
                        lead, _, _ = _split_affix_punct(str(first_w.get("word") or ""))
                        _, _, trail = _split_affix_punct(str(last_w.get("word") or ""))
                        merged_word = dict(first_w)
                        merged_word["end"] = last_w.get("end", first_w.get("end"))
                        merged_word["word"] = f"{lead}PLACEHOLDER{trail}"
                        rep_rule = dict(rule)
                        rep_rule["matchMode"] = "word"
                        replacements = _replace_single_word(merged_word, rep_rule)
                    for rw in replacements:
                        new_stream.append((first_seg_id, rw))
                    total_replaced += span_len
                    i += span_len
                    continue

            new_stream.append(stream[i])
            i += 1

        if matched_this_rule:
            rules_matched += 1
        stream = new_stream

    rebuilt = _rebuild_segments_from_tagged_words(stream, orig_seg_meta, orig_seg_had_word_emoji)
    return rebuilt, {
        "removed_words": total_removed,
        "replaced_words": total_replaced,
        "rules_applied": rules_matched,
    }
