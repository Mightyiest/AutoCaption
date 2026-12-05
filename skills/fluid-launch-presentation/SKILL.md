---
name: fluid-launch-presentation
description: >-
  Produce fast, fluid Google YouTube Product Launch-style multi-scene 1080p 60fps MP4
  presentations with HyperFrames sub-compositions, overlapping cause-driven transitions,
  live animated data/UI proofs, and Gemini TTS or ElevenLabs voiceover over a BPM groove.
  Use when the user asks for a product launch video, multi-slide motion graphic
  presentation, model/benchmark showdown video, ElevenLabs-voiced launch cut, or
  Google-style launch film without static PowerPoint cuts or header/caption clutter.
---

# Fluid Launch Presentation (Google Keynote Motion Pipeline)

Build multi-scene, 60fps HyperFrames launch films (`~38–55s`) with zero PowerPoint hard cuts, zero header/caption clutter, live motion inside every slide, and pluggable Gemini TTS or ElevenLabs studio narration.

Load [references/overlapping-transitions.md](./references/overlapping-transitions.md) before authoring scene files or root `index.html`.

---

## 1. Non-Negotiable Launch Film Rules

1. **Deliver a real MP4 when a video is requested:** Check configured env keys (`$env:ELEVENLABS_API_KEY` or `$env:GEMINI_API_KEY`) automatically — never ask the user to paste an API key into a browser HTML page when they asked for a rendered video. Never print or log API keys.
2. **Zero persistent chrome:** No top header bar, no persistent corner legend, and no bottom subtitle bar unless the user explicitly asks for captions. Let clean minimal kinetic display copy (`3–10` words/slide, `>= 30px`, `>= 4.5:1` WCAG AA contrast, inside 90% action-safe) carry each frame.
3. **Google launch polarity & visual proofs:** Alternate luminous studio light (`#FFFFFF`, `#FAF9F6`, `#F7F9FC`) with velvet dark beats (`#0A0C12`, `#0F1116`). Replace dense tables or confusing radial charts with dedicated full-frame visual proofs: rolling counters, live cost-compression gauges, self-building wireframe UIs with vector cursor clicks, live terminal speed lines, counter-rotating SVG rings, two-wave overtake bar races, and 50/50 split showdowns.
4. **Explosive 3-second hook (Frame-1 alive):** Never open with a slow dot-orbit wait. Frame 0 starts crisp (`opacity >= 0.85`, clears `first_frame_empty`), delivers 2–3 rapid blur-snap flashes (`0.13s`, `blur(8px) -> 0`) on beat, then launches into Scene 2 via an **Object-Becomes-The-World** zoom.
5. **Zero dead holds:** Keep secondary world motion alive across `[0, SLOT]` (rolling counters, live UI assembly, drifting light auras, orbital rotation, speed streaks) while landed titles stay readable and still until exit.

---

## 2. Audio-First Voiceover Pipeline (Gemini TTS · ElevenLabs · Bring-Your-Own)

Pick the provider requested by the user (or auto-detect from environment variables):

### Provider A — Gemini TTS (Default when `$env:GEMINI_API_KEY` is set)
- **Voice catalog:** Query `GET https://generativelanguage.googleapis.com/v1beta/voices` (verified picks: `Fenrir` energetic launch male, `Alnilam` commanding keynote male, `Puck` upbeat explainer, `Algieba` calm low-pitch corporate male, `Charon` documentary baritone).
- **Primary synthesis:** `POST https://generativelanguage.googleapis.com/v1beta/interactions` with `x-goog-api-key`, `model="gemini-3.8-flash-tts"`, `response_format={"type":"audio","mime_type":"audio/wav","sample_rate":24000}`, and `generation_config={"speech_config":[{"voice": voice}]}`.
- **Uniform timbre fallback guard:** If `3.8` hits its daily rate/quota limit (`429`), synthesize **all** clips uniformly via `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent` (`responseModalities: ["AUDIO"]`, wrapping raw 24kHz Int16 LE mono PCM to WAV) so the narrator's voice never shifts mid-film.

### Provider B — ElevenLabs TTS (When user requests ElevenLabs or provides `$env:ELEVENLABS_API_KEY`)
- **Voice discovery (optional):** `GET https://api.elevenlabs.io/v1/voices` with header `xi-api-key: os.environ["ELEVENLABS_API_KEY"]` to list the user's personal cloned/library voices, or accept a direct `voice_id` via `$env:ELEVENLABS_VOICE_ID` or prompt.
- **Synthesis:** `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=pcm_24000` (header `xi-api-key`, JSON body: `{"text": text, "model_id": "eleven_multilingual_v2", "voice_settings": {"stability": 0.45, "similarity_boost": 0.78, "style": 0.35}}`; use `"eleven_flash_v2_5"` for ultra-fast draft iteration). Wrap raw 24kHz signed 16-bit LE mono PCM (`pcm_24000`) directly with a WAV header (or request `mp3_44100_128` and resample to 48kHz via `ffmpeg`).
- **Key hygiene:** Read `os.environ["ELEVENLABS_API_KEY"]` inside the synthesis script only; never echo it to stdout or write it into `scene_timings.json` / HTML.

### Provider C — User-Supplied Voiceover Audio
- If the user attaches a local `.wav`/`.mp3` narration track, transcribe word timestamps with Faster-Whisper and lock scene durations + transitions directly to their natural clause boundaries.

### Mixing & Synchronous Timing Export (Shared Across All Providers)
1. **Snappy cadence:** Trim dead silences with `ffmpeg` (`silenceremove=stop_periods=-1:stop_duration=0.11:stop_threshold=-38dB`) + optional pitch-preserving `atempo` (`1.12–1.20` for fast launch cuts, or `1.00–1.06` for calm keynote), verify spoken audio with Whisper, and mix over a 126 BPM electronic groove (ducked `-10 dB` under voice) + seam-locked transition SFX + a `0.35s` `-91 dB` silence beat right before the Verdict. Target `mean_volume` `-15` to `-18 dB`, `max_volume < -1.5 dBFS`.
2. **Synchronous timing contract:** Write BOTH `assets/scene_timings.json` AND `assets/scene_timings.js` (`window.__SCENE_TIMINGS__ = { "<scene-id>": duration, ... };`) with overlapping starts (`scene[k+1].start = scene[k].start + scene[k].duration - overlap[k]`) and load `scene_timings.js` in `<head>` **before** GSAP so every sub-composition aligns its exit to `[SLOT - overlapOut, SLOT]` automatically.

---

## 3. Parallel `/swarm` Blueprint (Recommended for 6+ Scenes)

Split into 4 non-overlapping owners so scenes, audio, and QA run in parallel with zero file collisions:
- **`audio-director`**: Stages `assets/fonts/` + `assets/vendor/` (aliasing `ac-runtime.js` -> `ac-runtime.min.js`), synthesizes voiceover (`Gemini` or `ElevenLabs`) + BPM soundbed (`assets/master_audio.wav`), and writes `scene_timings.json` & `scene_timings.js`.
- **`scenes-early`**: Owns `compositions/scene-01`..`04.html`.
- **`scenes-late`**: Owns `compositions/scene-05`..`08.html`.
- **`qa-renderer`**: Owns `hyperframes.json`, root `index.html`, runs `hyperframes check`, audits mid-scene + mid-seam snapshots, bounces visual fixes to scene owners, and renders final 60fps MP4.

---

## 4. Verification Checklist (Mandatory Before Delivery)

1. `hyperframes check <dir>` passes with **0 errors** across Lint, Runtime, Layout, Motion, Contrast (`100%` WCAG AA), and Audio.
2. **Mid-Seam Snapshot QA:** Capture and visually inspect (`read_file`) every scene midpoint **AND** at least 4 mid-transition overlap instants (`scene[k+1].start + 0.24s`) to confirm zero stray `immediateRender` elements, zero text collisions, and clean visual handoffs.
3. Render `1920x1080 @ 60fps` (`--fps 60 --quality high`), verify streams via `ffprobe` (`60/1 fps`, H.264 + 48kHz stereo AAC) + `ffmpeg -af volumedetect`, and inspect 3–4 frames decoded directly from the final MP4 (including at least 1 mid-transition seam frame).
