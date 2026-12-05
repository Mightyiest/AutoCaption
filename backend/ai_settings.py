"""
Local-Only AI Motion Director Settings & Multi-Provider LLM Client.

Persists provider settings (`mcp`, `openai`, `anthropic`, `gemini`, `openai_compatible`)
locally at `backend/storage/ai_settings.json`, masks API keys on read (`sk-...1234`),
and executes LLM requests via `requests` with a Human-Touch Motion Director system prompt,
strict JSON parsing, 1 automatic repair retry, and `motion_director_store` sanitization.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

import requests

from motion_director_store import (
    ALLOWED_BEAT_MODES,
    ALLOWED_PROVIDERS,
    ALLOWED_SFX,
    ALLOWED_TIER2_LAYERS,
    MOTION_DIRECTION_SCHEMA_VERSION,
    TIER2_LAYER_SCHEMAS,
    sanitize_motion_direction,
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STORAGE_DIR = os.path.join(BASE_DIR, "storage")
AI_SETTINGS_PATH = os.path.join(STORAGE_DIR, "ai_settings.json")

_LOCK = threading.RLock()

DEFAULT_PROVIDER_CONFIGS: Dict[str, Dict[str, str]] = {
    "mcp": {
        "baseUrl": "",
        "model": "autocaption-mcp",
    },
    "openai": {
        "baseUrl": "https://api.openai.com/v1",
        "model": "gpt-4o-mini",
    },
    "anthropic": {
        "baseUrl": "https://api.anthropic.com/v1",
        "model": "claude-3-5-sonnet-latest",
    },
    "gemini": {
        "baseUrl": "https://generativelanguage.googleapis.com/v1beta",
        "model": "gemini-2.5-flash",
    },
    "openai_compatible": {
        "baseUrl": "http://localhost:11434/v1",
        "model": "llama3.2",
    },
}

DEFAULT_SETTINGS: Dict[str, Any] = {
    "provider": "mcp",
    "model": "autocaption-mcp",
    "baseUrl": "",
    "apiKey": "",
    "temperature": 0.4,
}


def mask_api_key(raw_key: Optional[str]) -> str:
    s = str(raw_key or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "*" * len(s)
    prefix = s[:3] if len(s) >= 10 else s[:2]
    suffix = s[-4:]
    return f"{prefix}...{suffix}"


def _is_masked_placeholder(val: Optional[str]) -> bool:
    s = str(val or "").strip()
    if not s:
        return True
    if "..." in s and len(s) <= 16:
        return True
    if set(s) == {"*"}:
        return True
    return False


def _atomic_write_json(path: str, payload: Dict[str, Any]) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp_path = f"{path}.{uuid.uuid4().hex[:6]}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
        os.replace(tmp_path, path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def _load_raw_settings() -> Dict[str, Any]:
    with _LOCK:
        merged = dict(DEFAULT_SETTINGS)
        if os.path.isfile(AI_SETTINGS_PATH):
            try:
                with open(AI_SETTINGS_PATH, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if isinstance(data, dict):
                    merged.update(data)
            except Exception:
                pass
        prov = str(merged.get("provider") or "mcp").strip().lower()
        if prov not in ALLOWED_PROVIDERS:
            prov = "mcp"
        merged["provider"] = prov
        merged["model"] = str(merged.get("model") or DEFAULT_PROVIDER_CONFIGS[prov]["model"]).strip()
        merged["baseUrl"] = str(merged.get("baseUrl") or "").strip()
        merged["apiKey"] = str(merged.get("apiKey") or "").strip()
        try:
            temp = float(merged.get("temperature", 0.4))
        except (TypeError, ValueError):
            temp = 0.4
        merged["temperature"] = max(0.0, min(1.0, temp))
        return merged


def get_ai_settings(mask: bool = True) -> Dict[str, Any]:
    raw = _load_raw_settings()
    if not mask:
        return raw
    key = raw.get("apiKey") or ""
    return {
        "provider": raw["provider"],
        "model": raw["model"],
        "baseUrl": raw["baseUrl"],
        "apiKey": mask_api_key(key),
        "hasApiKey": bool(key),
        "temperature": raw["temperature"],
        "defaults": DEFAULT_PROVIDER_CONFIGS,
    }


def save_ai_settings(update: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(update, dict):
        raise ValueError("AI settings payload must be a JSON object.")

    with _LOCK:
        current = _load_raw_settings()
        prov = str(update.get("provider") or current["provider"] or "mcp").strip().lower()
        if prov not in ALLOWED_PROVIDERS:
            raise ValueError(f"Unsupported provider '{prov}'. Allowed: {', '.join(ALLOWED_PROVIDERS)}")

        model = update.get("model")
        if model is not None:
            model_str = str(model).strip() or DEFAULT_PROVIDER_CONFIGS[prov]["model"]
        else:
            model_str = current.get("model") or DEFAULT_PROVIDER_CONFIGS[prov]["model"]
            if prov != current["provider"] and model_str == DEFAULT_PROVIDER_CONFIGS.get(current["provider"], {}).get("model"):
                model_str = DEFAULT_PROVIDER_CONFIGS[prov]["model"]

        base_url = update.get("baseUrl")
        if base_url is not None:
            base_url_str = str(base_url).strip().rstrip("/")
        else:
            base_url_str = current.get("baseUrl") or ""

        clear_key = bool(update.get("clearApiKey", False))
        incoming_key = update.get("apiKey")
        if clear_key:
            final_key = ""
        elif incoming_key is None or _is_masked_placeholder(str(incoming_key)):
            final_key = current.get("apiKey") or ""
        else:
            final_key = str(incoming_key).strip()

        temp_raw = update.get("temperature", current.get("temperature", 0.4))
        try:
            temp = max(0.0, min(1.0, float(temp_raw)))
        except (TypeError, ValueError):
            temp = 0.4

        to_save = {
            "provider": prov,
            "model": model_str,
            "baseUrl": base_url_str,
            "apiKey": final_key,
            "temperature": round(temp, 2),
        }
        _atomic_write_json(AI_SETTINGS_PATH, to_save)
        return get_ai_settings(mask=True)


def _resolve_effective_config(override: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    stored = _load_raw_settings()
    if not isinstance(override, dict) or not override:
        return stored

    cfg = dict(stored)
    if override.get("provider"):
        prov = str(override["provider"]).strip().lower()
        if prov not in ALLOWED_PROVIDERS:
            raise ValueError(f"Unsupported provider '{prov}'.")
        cfg["provider"] = prov
    prov = cfg["provider"]

    if override.get("model") is not None and str(override["model"]).strip():
        cfg["model"] = str(override["model"]).strip()
    elif not cfg.get("model"):
        cfg["model"] = DEFAULT_PROVIDER_CONFIGS[prov]["model"]

    if override.get("baseUrl") is not None:
        cfg["baseUrl"] = str(override["baseUrl"]).strip().rstrip("/")

    if override.get("clearApiKey"):
        cfg["apiKey"] = ""
    elif override.get("apiKey") is not None and not _is_masked_placeholder(str(override["apiKey"])):
        cfg["apiKey"] = str(override["apiKey"]).strip()

    if override.get("temperature") is not None:
        try:
            cfg["temperature"] = max(0.0, min(1.0, float(override["temperature"])))
        except (TypeError, ValueError):
            pass

    return cfg


def _get_base_url(cfg: Dict[str, Any]) -> str:
    prov = cfg["provider"]
    raw = str(cfg.get("baseUrl") or "").strip().rstrip("/")
    return raw or DEFAULT_PROVIDER_CONFIGS[prov]["baseUrl"]


def _call_openai_chat(
    cfg: Dict[str, Any],
    messages: List[Dict[str, str]],
    max_tokens: int = 2400,
    timeout: float = 60.0,
) -> str:
    base_url = _get_base_url(cfg)
    url = f"{base_url}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if cfg.get("apiKey"):
        headers["Authorization"] = f"Bearer {cfg['apiKey']}"

    payload: Dict[str, Any] = {
        "model": cfg["model"] or DEFAULT_PROVIDER_CONFIGS[cfg["provider"]]["model"],
        "messages": messages,
        "temperature": cfg.get("temperature", 0.4),
        "max_tokens": max_tokens,
    }
    if cfg["provider"] == "openai":
        payload["response_format"] = {"type": "json_object"}

    resp = requests.post(url, headers=headers, json=payload, timeout=timeout)
    if resp.status_code >= 400:
        raise RuntimeError(f"{cfg['provider']} HTTP {resp.status_code}: {resp.text[:400]}")
    data = resp.json()
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError(f"{cfg['provider']} returned no choices.")
    return str(((choices[0] or {}).get("message") or {}).get("content") or "")


def _call_anthropic_messages(
    cfg: Dict[str, Any],
    system_prompt: str,
    messages: List[Dict[str, str]],
    max_tokens: int = 2400,
    timeout: float = 60.0,
) -> str:
    base_url = _get_base_url(cfg)
    url = f"{base_url}/messages"
    headers = {
        "Content-Type": "application/json",
        "x-api-key": cfg.get("apiKey") or "",
        "anthropic-version": "2023-06-01",
    }
    payload = {
        "model": cfg["model"] or DEFAULT_PROVIDER_CONFIGS["anthropic"]["model"],
        "system": system_prompt,
        "messages": messages,
        "temperature": cfg.get("temperature", 0.4),
        "max_tokens": max_tokens,
    }
    resp = requests.post(url, headers=headers, json=payload, timeout=timeout)
    if resp.status_code >= 400:
        raise RuntimeError(f"anthropic HTTP {resp.status_code}: {resp.text[:400]}")
    data = resp.json()
    parts = data.get("content") or []
    texts = [str(p.get("text") or "") for p in parts if isinstance(p, dict) and p.get("type") == "text"]
    if not texts:
        raise RuntimeError("anthropic returned empty content.")
    return "\n".join(texts)


def _call_gemini_generate(
    cfg: Dict[str, Any],
    system_prompt: str,
    user_prompt: str,
    max_tokens: int = 2400,
    timeout: float = 60.0,
) -> str:
    base_url = _get_base_url(cfg)
    model = cfg["model"] or DEFAULT_PROVIDER_CONFIGS["gemini"]["model"]
    if not model.startswith("models/"):
        model_path = f"models/{model}"
    else:
        model_path = model
    url = f"{base_url}/{model_path}:generateContent"
    params = {"key": cfg.get("apiKey") or ""}
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": cfg.get("temperature", 0.4),
            "maxOutputTokens": max_tokens,
            "responseMimeType": "application/json",
        },
    }
    resp = requests.post(url, params=params, json=payload, timeout=timeout)
    if resp.status_code >= 400:
        raise RuntimeError(f"gemini HTTP {resp.status_code}: {resp.text[:400]}")
    data = resp.json()
    cands = data.get("candidates") or []
    if not cands:
        raise RuntimeError("gemini returned no candidates.")
    parts = ((cands[0] or {}).get("content") or {}).get("parts") or []
    texts = [str(p.get("text") or "") for p in parts if isinstance(p, dict) and "text" in p]
    if not texts:
        raise RuntimeError("gemini returned empty candidate parts.")
    return "\n".join(texts)


def test_ai_connection(override_settings: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Tests connectivity for the configured (or overridden) AI provider using `requests`."""
    t0 = time.time()
    cfg = _resolve_effective_config(override_settings)
    prov = cfg["provider"]
    model = cfg["model"] or DEFAULT_PROVIDER_CONFIGS[prov]["model"]

    if prov == "mcp":
        return {
            "ok": True,
            "provider": "mcp",
            "model": model,
            "message": "Zero-key MCP mode active. Antigravity / Claude Code can call get_director_context and apply_motion_direction directly.",
            "latencyMs": 0,
        }

    if prov in ("openai", "anthropic", "gemini") and not cfg.get("apiKey"):
        return {
            "ok": False,
            "provider": prov,
            "model": model,
            "message": f"API key is required for provider '{prov}'.",
            "latencyMs": int((time.time() - t0) * 1000),
        }

    try:
        base_url = _get_base_url(cfg)
        if prov in ("openai", "openai_compatible"):
            headers = {}
            if cfg.get("apiKey"):
                headers["Authorization"] = f"Bearer {cfg['apiKey']}"
            r = requests.get(f"{base_url}/models", headers=headers, timeout=12.0)
            if r.status_code >= 400:
                # Fallback lightweight chat completion check
                _call_openai_chat(
                    cfg,
                    [{"role": "user", "content": 'Reply with {"ok":true}'}],
                    max_tokens=16,
                    timeout=15.0,
                )
        elif prov == "anthropic":
            _call_anthropic_messages(
                cfg,
                "Reply with valid JSON only.",
                [{"role": "user", "content": '{"ping": true}'}],
                max_tokens=16,
                timeout=15.0,
            )
        elif prov == "gemini":
            r = requests.get(f"{base_url}/models", params={"key": cfg.get("apiKey") or ""}, timeout=12.0)
            if r.status_code >= 400:
                raise RuntimeError(f"gemini HTTP {r.status_code}: {r.text[:300]}")

        latency = int((time.time() - t0) * 1000)
        return {
            "ok": True,
            "provider": prov,
            "model": model,
            "message": f"Connected to {prov} ({model}) in {latency}ms.",
            "latencyMs": latency,
        }
    except Exception as exc:
        latency = int((time.time() - t0) * 1000)
        return {
            "ok": False,
            "provider": prov,
            "model": model,
            "message": str(exc),
            "latencyMs": latency,
        }


def _build_director_system_prompt() -> str:
    return f"""You are the AutoCaption Human-Craft AI Motion Director.
Your job is to choreograph a video's caption timeline into a cohesive, studio-grade `{MOTION_DIRECTION_SCHEMA_VERSION}` JSON blueprint.

### HUMAN-TOUCH CREATIVE PRINCIPLES (CRITICAL)
1. **Hook-Then-Breathe Restraint**:
   - Never apply loud boxes, neon effects, or maximalist grids to every single beat.
   - Open with a deliberate high-craft hook (`editorial_cluster`, `striped_hero`, `bracket_reel`, or `dynamic_grid`), then intentionally **breathe** with calm negative-space pullbacks (`minimal_story` or `quiet_luxury`) so emphasis actually hits.
2. **Semantic Font Roles**:
   - `UnifrakturMaguntia` (Blackletter): reserve strictly for 1-2 luminous emotional hero nouns (`"Angels"`, `"Joy"`, `"Soul"`) inside `editorial_cluster`. Never use for body copy.
   - `Playfair Display` (Serif Regular/Italic/Bold): editorial authority, quiet luxury sentences, selective italic emphasis (`one day.`), and calm pullbacks.
   - `Inter`: clean neutral micro-connectors (`"If the"`, `"of"`, `"that was set"`).
   - `JetBrains Mono`: precision telemetry, counters (`06 / 08`), indices, and SMPTE/BPM metadata.
3. **Cutaway Beat Cadence & Transparency Rules**:
   - **Transparent Overlays** (`editorial_cluster`, `minimal_story`, `dynamic_grid`): render over the real underlying video with zero opaque full-frame boxes. Place `editorial_cluster` in the chest zone (~52-68% Y, never covering faces).
   - **Cutaway Slates** (`striped_hero`, `project_counter`, `chart_callout`, `accent_punch`, `quiet_luxury`, `bracket_reel`, `editorial_outro`): deliberate opaque/semi-opaque graphic interruptions for numbers, stats, dramatic contrast shifts, or outros.
4. **Cut SFX Restraint**:
   - Trigger `whoosh`, `pop`, or `tick` ONLY on true visual cutaways or high-impact transitions (`sfx: []` on calm pullbacks). Allowed SFX: {ALLOWED_SFX}.
5. **Strict Output Schema**:
   - Return ONLY one raw JSON object (no markdown fences, no commentary).
   - `schemaVersion`: "{MOTION_DIRECTION_SCHEMA_VERSION}"
   - `audio`: {{"cutSfxEnabled": boolean, "masterGain": 0.0..1.0}}
   - `tier2Enabled`: boolean
   - `chrome`: {{"type": "none" | "slide_dots", "dots": 1..12, "activeColor": "#FFD93D", "progressLine": boolean}}
   - `background`: {{"type": "video_passthrough" | "portrait_ken_burns", "zoomFrom": 1.0, "zoomTo": 1.052, "panY": -8}}
   - `beats`: monotonic non-overlapping array covering transcript segments. Each beat has:
     - `id`, `label`, `start` (float sec), `end` (float sec), `segmentId` (matching input segment id if applicable)
     - `mode`: one of {ALLOWED_BEAT_MODES}
     - `sfx`: subset of {ALLOWED_SFX}
     - `transition`: {{"style": "luxury_editorial"|"char_slit_ae"|"silk_camera"|"chromatic_snap"|"cut"|"fade", "duration": 0.34, "blurPx": 6.5}}
     - Optional `tier2` declarative layer (NO code/scripts): `layerType` in {ALLOWED_TIER2_LAYERS}, `params` matching: {json.dumps(TIER2_LAYER_SCHEMAS)}
     - Mode-specific declarative fields:
       * `editorial_cluster`: `anchorX`, `anchorY`, `lines` (array of `{{text, font, size, color, colorTo, xOffset, yOffset, glow}}` or `{{inline: [...]}}`)
       * `minimal_story`: `anchorX`, `anchorY`, `phrases` (`[{{text, start, end}}]`)
       * `dynamic_grid`: `gridTemplate`, `gridFontPack`, `gridChoreography`, `gridSeed`
       * `striped_hero`: `bg`, `stripeColor`, `eyebrow`, `headlineLeft`, `headlineRight`, `accentColor`
       * `project_counter`: `bg`, `topLabel`, `totalSegments`, `filledSegments`, `bigNum`, `totalNum`, `projectTitle`, `pillLabel`, `desc`
       * `chart_callout`: `bg`, `calloutTop`, `calloutSub`, `bars` (`[{{label, value, peak, tag}}]`)
       * `accent_punch`: `bg`, `inkColor`, `mainText`, `subLabel`
       * `quiet_luxury`: `bg`, `segments` (`[{{text, italic}}]`)
       * `bracket_reel`: `bg`, `inkColor`, `topLeft`, `topRight`, `prefix`, `bracketWord`, `suffix`
       * `editorial_outro`: `bg`, `inkColor`, `periodColor`, `brandWord`, `subtitle`, `ringText`
"""


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    txt = str(raw_text or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt, flags=re.IGNORECASE)
        txt = re.sub(r"\s*```$", "", txt)
    try:
        parsed = json.loads(txt)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass

    start = txt.find("{")
    end = txt.rfind("}")
    if start != -1 and end > start:
        candidate = txt[start : end + 1]
        parsed = json.loads(candidate)
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("LLM response did not contain a valid JSON object.")


def _invoke_provider(cfg: Dict[str, Any], system_prompt: str, messages: List[Dict[str, str]]) -> str:
    prov = cfg["provider"]
    if prov in ("openai", "openai_compatible"):
        full_msgs = [{"role": "system", "content": system_prompt}, *messages]
        return _call_openai_chat(cfg, full_msgs)
    if prov == "anthropic":
        return _call_anthropic_messages(cfg, system_prompt, messages)
    if prov == "gemini":
        combined_user = "\n\n".join(m["content"] for m in messages if m.get("role") == "user")
        return _call_gemini_generate(cfg, system_prompt, combined_user)
    raise ValueError(f"Provider '{prov}' cannot be invoked over HTTP.")


def direct_motion_with_llm(
    segments: List[Dict[str, Any]],
    prompt: str,
    style: Optional[Dict[str, Any]] = None,
    video_info: Optional[Dict[str, Any]] = None,
    settings_override: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Calls the configured LLM provider with the Human-Touch Motion Director prompt,
    parses strict JSON (with 1 automatic repair retry on parse/empty-beats failure),
    and sanitizes the resulting blueprint via `motion_director_store`.
    """
    cfg = _resolve_effective_config(settings_override)
    prov = cfg["provider"]
    if prov == "mcp":
        raise ValueError(
            "Active AI provider is 'mcp' (Zero-Key MCP Bridge). Configure an API provider in "
            "Settings -> AI Motion Director, or ask your MCP client to call `get_director_context` + `apply_motion_direction`."
        )
    if prov in ("openai", "anthropic", "gemini") and not cfg.get("apiKey"):
        raise ValueError(f"Missing API key for provider '{prov}'. Add it in Settings -> AI Motion Director.")

    vinfo = video_info if isinstance(video_info, dict) else {}
    inferred_dur = float(vinfo.get("duration") or 0.0)
    if inferred_dur <= 0 and isinstance(segments, list) and segments:
        inferred_dur = max(float(s.get("end") or 0.0) for s in segments if isinstance(s, dict))

    compact_segments = []
    for i, seg in enumerate((segments or [])[:80]):
        if not isinstance(seg, dict):
            continue
        compact_segments.append({
            "id": seg.get("id") or f"seg-{i+1}",
            "start": round(float(seg.get("start") or 0.0), 3),
            "end": round(float(seg.get("end") or 0.0), 3),
            "text": str(seg.get("text") or "").strip(),
            "words": [
                {
                    "word": str(w.get("word") or "").strip(),
                    "start": round(float(w.get("start") or 0.0), 3),
                    "end": round(float(w.get("end") or 0.0), 3),
                    **({"isEmphasized": True} if w.get("isEmphasized") else {}),
                }
                for w in (seg.get("words") or [])[:12]
                if isinstance(w, dict)
            ],
        })

    compact_style = {}
    if isinstance(style, dict):
        for k in ("layoutMode", "gridTemplate", "gridFontPack", "fontFamily", "primaryColor", "activeColor"):
            if k in style:
                compact_style[k] = style[k]

    user_context = {
        "creativePrompt": str(prompt or "Direct this video with human-craft editorial pacing and restraint.").strip(),
        "video": {
            "width": int(vinfo.get("width") or 1080),
            "height": int(vinfo.get("height") or 1920),
            "aspectRatio": vinfo.get("aspectRatio") or vinfo.get("aspect_ratio") or "9:16",
            "duration": round(inferred_dur, 3),
        },
        "currentStyle": compact_style,
        "segments": compact_segments,
    }

    system_prompt = _build_director_system_prompt()
    messages: List[Dict[str, str]] = [
        {
            "role": "user",
            "content": f"Direct a {MOTION_DIRECTION_SCHEMA_VERSION} JSON blueprint for this project:\n{json.dumps(user_context, ensure_ascii=False)}",
        }
    ]

    raw_response = _invoke_provider(cfg, system_prompt, messages)
    parsed: Optional[Dict[str, Any]] = None
    last_err: Optional[Exception] = None

    for attempt in range(2):
        try:
            candidate = _extract_json_object(raw_response)
            if not isinstance(candidate.get("beats"), list) or len(candidate["beats"]) == 0:
                raise ValueError("JSON object must contain a non-empty 'beats' array.")
            parsed = candidate
            break
        except Exception as exc:
            last_err = exc
            if attempt == 0:
                messages.append({"role": "assistant", "content": raw_response[:3000]})
                messages.append({
                    "role": "user",
                    "content": (
                        f"Your previous output could not be parsed as valid `{MOTION_DIRECTION_SCHEMA_VERSION}` JSON "
                        f"({exc}). Repair it and reply with ONLY a single valid JSON object containing non-empty `beats`."
                    ),
                })
                raw_response = _invoke_provider(cfg, system_prompt, messages)

    if parsed is None:
        raise ValueError(f"Failed to parse valid motionDirection JSON after repair retry: {last_err}")

    if not parsed.get("prompt"):
        parsed["prompt"] = user_context["creativePrompt"]
    parsed["provider"] = prov

    return sanitize_motion_direction(
        parsed,
        {
            "duration": inferred_dur if inferred_dur > 0 else None,
            "provider": prov,
        },
    )
