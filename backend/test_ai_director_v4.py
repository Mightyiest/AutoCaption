import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import wave
from unittest import mock

import numpy as np

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(BACKEND_DIR)
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import imageio_ffmpeg
from fastapi.testclient import TestClient

import ai_settings
import app as autocaption_app
import mcp_server
import motion_director_store
import presets_store
import project_store
import renderer
import sfx_synthesizer


def _make_fake_response(status_code: int = 200, json_data=None, text: str = ""):
    resp = mock.MagicMock()
    resp.status_code = status_code
    resp.text = text or (json.dumps(json_data) if json_data is not None else "")
    resp.json.return_value = json_data if json_data is not None else {}
    return resp


def _create_tiny_mp4(path: str, duration: float = 2.0, with_audio: bool = True) -> None:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ff, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", f"color=c=#101828:s=360x640:r=24:d={duration}",
    ]
    if with_audio:
        cmd.extend(["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}"])
    cmd.extend(["-c:v", "libx264", "-pix_fmt", "yuv420p"])
    if with_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "96k"])
    else:
        cmd.append("-an")
    cmd.append(path)
    subprocess.run(cmd, check=True, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


class TestMotionDirectorStore(unittest.TestCase):
    def test_demo_blueprints_and_monotonic_normalization(self):
        for reel in ("editorial_hook", "kinetic_slides", "quiet_luxury_reel"):
            md = motion_director_store.create_demo_motion_direction(reel)
            self.assertEqual(md["schemaVersion"], motion_director_store.MOTION_DIRECTION_SCHEMA_VERSION)
            self.assertGreaterEqual(len(md["beats"]), 4)
            # Round-trip sanitize
            rt = motion_director_store.sanitize_motion_direction(md)
            self.assertEqual(rt["beats"], md["beats"])

        # Overlapping & out-of-order beats + invalid mode + invalid sfx
        dirty = {
            "schemaVersion": "wrong",
            "provider": "unknown_provider",
            "audio": {"cutSfxEnabled": True, "masterGain": 9.9},
            "beats": [
                {"id": "b2", "start": 1.0, "end": 3.0, "mode": "bad_mode", "sfx": ["whoosh", "explosion", "pop"]},
                {"id": "b1", "start": 0.0, "end": 1.5, "mode": "minimal_story", "sfx": "tick"},
            ],
        }
        clean = motion_director_store.sanitize_motion_direction(dirty, {"duration": 2.5})
        self.assertEqual(clean["schemaVersion"], motion_director_store.MOTION_DIRECTION_SCHEMA_VERSION)
        self.assertEqual(clean["provider"], "mcp")
        self.assertEqual(clean["audio"]["masterGain"], 1.0)
        self.assertEqual([b["id"] for b in clean["beats"]], ["b1", "b2"])
        self.assertEqual(clean["beats"][0]["sfx"], ["tick"])
        # b2 start clamped from 1.0 -> 1.5 (prev_end), end clamped to duration 2.5
        self.assertEqual(clean["beats"][1]["start"], 1.5)
        self.assertEqual(clean["beats"][1]["end"], 2.5)
        self.assertEqual(clean["beats"][1]["mode"], "editorial_cluster")
        self.assertEqual(clean["beats"][1]["sfx"], ["whoosh", "pop"])

    def test_tier2_sandbox_validation_and_script_rejection(self):
        # Valid Tier-2 layer clamps numeric params cleanly
        valid_t2 = motion_director_store.sanitize_tier2_layer({
            "layerType": "concentric_ring",
            "params": {"ringText": "<b>CRAFT</b>", "radiusRef": 9999, "speed": 50, "opacity": 2.0},
        })
        self.assertIsNotNone(valid_t2)
        self.assertEqual(valid_t2["layerType"], "concentric_ring")
        self.assertEqual(valid_t2["params"]["ringText"], "CRAFT")
        self.assertEqual(valid_t2["params"]["radiusRef"], 900.0)
        self.assertEqual(valid_t2["params"]["speed"], 5.0)
        self.assertEqual(valid_t2["params"]["opacity"], 1.0)

        # Reject unsafe code keys / script payloads / unknown layer types
        self.assertIsNone(motion_director_store.sanitize_tier2_layer({
            "layerType": "concentric_ring",
            "params": {"ringText": "<script>alert(1)</script>"},
        }))
        self.assertIsNone(motion_director_store.sanitize_tier2_layer({
            "layerType": "concentric_ring",
            "params": {"code": "eval('bad')"},
        }))
        self.assertIsNone(motion_director_store.sanitize_tier2_layer({
            "layerType": "arbitrary_js_canvas",
            "params": {},
        }))

        # custom_scene beat with invalid tier2 falls back safely & strips tier2
        md = motion_director_store.sanitize_motion_direction({
            "beats": [
                {
                    "id": "x1",
                    "start": 0.0,
                    "end": 1.5,
                    "mode": "custom_scene",
                    "tier2": {"layerType": "concentric_ring", "params": {"ringText": "javascript:alert(1)"}},
                }
            ]
        })
        self.assertEqual(md["beats"][0]["mode"], "editorial_cluster")
        self.assertNotIn("tier2", md["beats"][0])


class TestSfxSynthesizer(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_sfx_")

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_disabled_returns_none_and_enabled_writes_48khz_stereo_peaks(self):
        out_wav = os.path.join(self.tmp_dir, "sfx.wav")
        md_off = {
            "audio": {"cutSfxEnabled": False, "masterGain": 0.5},
            "beats": [{"id": "b1", "start": 0.5, "end": 1.5, "sfx": ["whoosh"]}],
        }
        self.assertIsNone(sfx_synthesizer.generate_sfx_wav(md_off, 3.0, out_wav))
        self.assertFalse(os.path.exists(out_wav))

        md_on = {
            "audio": {"cutSfxEnabled": True, "masterGain": 0.6},
            "beats": [
                {"id": "b1", "start": 0.5, "end": 1.5, "sfx": ["whoosh"]},
                {"id": "b2", "start": 1.5, "end": 2.2, "sfx": ["pop"]},
                {"id": "b3", "start": 2.2, "end": 3.0, "sfx": ["tick"]},
            ],
        }
        res_path = sfx_synthesizer.generate_sfx_wav(md_on, 3.0, out_wav)
        self.assertEqual(res_path, out_wav)
        self.assertTrue(os.path.isfile(out_wav))

        with wave.open(out_wav, "rb") as wf:
            self.assertEqual(wf.getnchannels(), 2)
            self.assertEqual(wf.getsampwidth(), 2)
            self.assertEqual(wf.getframerate(), 48000)
            frames = wf.readframes(wf.getnframes())

        pcm = np.frombuffer(frames, dtype="<i2").reshape(-1, 2)
        # Before first beat at 0.5s (0.0s .. 0.45s) should be completely silent
        silent_slice = pcm[: int(0.45 * 48000)]
        self.assertEqual(int(np.max(np.abs(silent_slice))), 0)

        # Peaks at 0.5s (whoosh), 1.5s (pop), 2.2s (tick)
        whoosh_slice = pcm[int(0.5 * 48000) : int(0.75 * 48000)]
        pop_slice = pcm[int(1.5 * 48000) : int(1.6 * 48000)]
        tick_slice = pcm[int(2.2 * 48000) : int(2.25 * 48000)]
        self.assertGreater(int(np.max(np.abs(whoosh_slice))), 500)
        self.assertGreater(int(np.max(np.abs(pop_slice))), 1000)
        self.assertGreater(int(np.max(np.abs(tick_slice))), 1000)


class TestAiSettingsAndEndpoints(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_ai_")
        self.tmp_settings_path = os.path.join(self.tmp_dir, "ai_settings.json")
        self.client = TestClient(autocaption_app.app)

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_key_masking_preservation_and_explicit_clear(self):
        with mock.patch.object(ai_settings, "AI_SETTINGS_PATH", self.tmp_settings_path):
            # Initial read defaults to mcp
            res0 = self.client.get("/api/ai/settings")
            self.assertEqual(res0.status_code, 200)
            self.assertEqual(res0.json()["provider"], "mcp")
            self.assertFalse(res0.json()["hasApiKey"])

            # Save OpenAI key -> masked on response
            res1 = self.client.put(
                "/api/ai/settings",
                json={"provider": "openai", "model": "gpt-4o-mini", "apiKey": "sk-proj-secret1234"},
            )
            self.assertEqual(res1.status_code, 200)
            body1 = res1.json()
            self.assertEqual(body1["apiKey"], "sk-...1234")
            self.assertTrue(body1["hasApiKey"])
            self.assertNotIn("secret", body1["apiKey"])

            # Updating with masked placeholder or empty string preserves raw key
            res2 = self.client.put(
                "/api/ai/settings",
                json={"provider": "openai", "model": "gpt-4o", "apiKey": "sk-...1234"},
            )
            self.assertEqual(res2.status_code, 200)
            self.assertEqual(ai_settings.get_ai_settings(mask=False)["apiKey"], "sk-proj-secret1234")

            res3 = self.client.put(
                "/api/ai/settings",
                json={"provider": "openai", "model": "gpt-4o", "apiKey": ""},
            )
            self.assertEqual(res3.status_code, 200)
            self.assertEqual(ai_settings.get_ai_settings(mask=False)["apiKey"], "sk-proj-secret1234")

            # Explicit clear removes key
            res4 = self.client.put(
                "/api/ai/settings",
                json={"clearApiKey": True},
            )
            self.assertEqual(res4.status_code, 200)
            self.assertFalse(res4.json()["hasApiKey"])
            self.assertEqual(ai_settings.get_ai_settings(mask=False)["apiKey"], "")

    def test_mocked_openai_anthropic_gemini_and_repair_retry(self):
        sample_segments = [
            {"id": "seg-1", "start": 0.0, "end": 1.6, "text": "If the Angels", "words": []},
            {"id": "seg-2", "start": 1.6, "end": 3.4, "text": "was set before Him", "words": []},
        ]
        valid_json = json.dumps({
            "schemaVersion": "autocaption.motion_director.v4",
            "audio": {"cutSfxEnabled": True, "masterGain": 0.45},
            "tier2Enabled": False,
            "beats": [
                {"id": "b1", "label": "Hook", "start": 0.0, "end": 1.6, "segmentId": "seg-1", "mode": "editorial_cluster", "sfx": []},
                {"id": "b2", "label": "Breathe", "start": 1.6, "end": 3.4, "segmentId": "seg-2", "mode": "minimal_story", "sfx": ["whoosh"]},
            ],
        })

        with mock.patch.object(ai_settings, "AI_SETTINGS_PATH", self.tmp_settings_path):
            # 1. OpenAI (first call malformed -> automatic 1-repair retry succeeds)
            ai_settings.save_ai_settings({"provider": "openai", "model": "gpt-4o-mini", "apiKey": "sk-test-9999"})
            with mock.patch("ai_settings.requests.post") as mock_post, mock.patch("ai_settings.requests.get") as mock_get:
                mock_get.return_value = _make_fake_response(200, {"data": [{"id": "gpt-4o-mini"}]})
                t_res = self.client.post("/api/ai/test")
                self.assertEqual(t_res.status_code, 200)
                self.assertTrue(t_res.json()["ok"])

                mock_post.side_effect = [
                    _make_fake_response(200, {"choices": [{"message": {"content": "NOT VALID JSON {"}}]}),
                    _make_fake_response(200, {"choices": [{"message": {"content": valid_json}}]}),
                ]
                d_res = self.client.post("/api/ai/direct", json={"segments": sample_segments, "prompt": "Editorial hook"})
                self.assertEqual(d_res.status_code, 200, d_res.text)
                self.assertEqual(mock_post.call_count, 2)
                md = d_res.json()["motionDirection"]
                self.assertEqual(md["provider"], "openai")
                self.assertEqual(len(md["beats"]), 2)

            # 2. Anthropic
            ai_settings.save_ai_settings({"provider": "anthropic", "model": "claude-3-5-sonnet-latest", "apiKey": "sk-ant-7777"})
            with mock.patch("ai_settings.requests.post") as mock_post:
                mock_post.return_value = _make_fake_response(200, {"content": [{"type": "text", "text": valid_json}]})
                d_res = self.client.post("/api/ai/direct", json={"segments": sample_segments, "prompt": "Editorial hook"})
                self.assertEqual(d_res.status_code, 200, d_res.text)
                self.assertEqual(d_res.json()["motionDirection"]["provider"], "anthropic")

            # 3. Gemini
            ai_settings.save_ai_settings({"provider": "gemini", "model": "gemini-2.5-flash", "apiKey": "AIzaSyTest8888"})
            with mock.patch("ai_settings.requests.post") as mock_post:
                mock_post.return_value = _make_fake_response(
                    200,
                    {"candidates": [{"content": {"parts": [{"text": valid_json}]}}]},
                )
                d_res = self.client.post("/api/ai/direct", json={"segments": sample_segments, "prompt": "Editorial hook"})
                self.assertEqual(d_res.status_code, 200, d_res.text)
                self.assertEqual(d_res.json()["motionDirection"]["provider"], "gemini")

    def test_render_endpoint_blocks_legacy_ass_dom_for_grid_and_director(self):
        for lm in ("dynamic_grid", "ai_director"):
            res = self.client.post(
                "/api/render",
                json={
                    "video_filename": "nonexistent.mp4",
                    "segments": [],
                    "style": {"layoutMode": lm},
                    "engine_type": "ass",
                },
            )
            self.assertEqual(res.status_code, 400)
            self.assertIn("hybrid", res.json()["detail"].lower())


class TestPresetsParityAndRendererAndMcpV4(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_v4_mcp_")

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_presets_store_v4_parity(self):
        json_path = os.path.join(REPO_ROOT, "frontend", "src", "engine", "builtinPresets.json")
        with open(json_path, "r", encoding="utf-8") as f:
            raw_json = json.load(f)

        builtins = presets_store.get_builtin_presets()
        self.assertEqual([p["id"] for p in builtins], [p["id"] for p in raw_json["presets"]])
        sanitized_hi = presets_store.sanitize_style({"maxWordsPerSegment": 99, "layoutMode": "ai_director"})
        self.assertEqual(sanitized_hi["maxWordsPerSegment"], 8)
        self.assertEqual(sanitized_hi["layoutMode"], "ai_director")
        sanitized_bad = presets_store.sanitize_style({"maxWordsPerSegment": 0, "layoutMode": "bogus"})
        self.assertEqual(sanitized_bad["maxWordsPerSegment"], 1)
        self.assertEqual(sanitized_bad["layoutMode"], "standard")

    def test_renderer_sfx_amix_disables_stream_copy(self):
        src_mp4 = os.path.join(self.tmp_dir, "src.mp4")
        sfx_wav = os.path.join(self.tmp_dir, "sfx.wav")
        out_mp4 = os.path.join(self.tmp_dir, "out.mp4")
        _create_tiny_mp4(src_mp4, duration=1.5, with_audio=True)
        md = {
            "audio": {"cutSfxEnabled": True, "masterGain": 0.5},
            "beats": [{"id": "b1", "start": 0.4, "end": 1.2, "sfx": ["pop"]}],
        }
        sfx_synthesizer.generate_sfx_wav(md, 1.5, sfx_wav)

        captured_cmds = []

        def fake_run(cmd, **kwargs):
            captured_cmds.append(cmd)
            proc = mock.MagicMock()
            proc.returncode = 0
            return (proc, [], 36, 24.0, "1x", 36, False)

        with mock.patch.object(renderer, "_run_ffmpeg_with_progress", side_effect=fake_run):
            renderer.render_hybrid_overlay_video(
                source_video_path=src_mp4,
                overlay_webm_path=src_mp4,
                output_video_path=out_mp4,
                video_width=360,
                video_height=640,
                video_duration=1.5,
                encoder_mode="cpu",
                sfx_wav_path=sfx_wav,
            )

        self.assertEqual(len(captured_cmds), 1)
        cmd_str = " ".join(captured_cmds[0])
        self.assertNotIn("-c:a copy", cmd_str)
        self.assertIn("amix=inputs=2:duration=first:dropout_transition=0:normalize=0", cmd_str)
        self.assertIn("-c:a aac", cmd_str)

    def test_renderer_real_ffmpeg_sfx_amix_with_and_without_source_audio(self):
        ff = imageio_ffmpeg.get_ffmpeg_exe()
        overlay_webm = os.path.join(self.tmp_dir, "overlay.webm")
        subprocess.run(
            [
                ff, "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=black@0.0:s=360x640:r=24:d=1.2,format=yuva420p",
                "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p",
                overlay_webm,
            ],
            check=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        sfx_wav = os.path.join(self.tmp_dir, "sfx.wav")
        md = {
            "audio": {"cutSfxEnabled": True, "masterGain": 0.65},
            "beats": [{"id": "b1", "start": 0.3, "end": 1.0, "sfx": ["whoosh", "pop"]}],
        }
        sfx_synthesizer.generate_sfx_wav(md, 1.2, sfx_wav)

        for with_audio in (True, False):
            src_mp4 = os.path.join(self.tmp_dir, f"src_{with_audio}.mp4")
            out_mp4 = os.path.join(self.tmp_dir, f"out_{with_audio}.mp4")
            _create_tiny_mp4(src_mp4, duration=1.2, with_audio=with_audio)

            renderer.render_hybrid_overlay_video(
                source_video_path=src_mp4,
                overlay_webm_path=overlay_webm,
                output_video_path=out_mp4,
                video_width=360,
                video_height=640,
                video_duration=1.2,
                encoder_mode="cpu",
                sfx_wav_path=sfx_wav,
            )
            info = project_store.probe_media_full(out_mp4)
            self.assertTrue(info["has_video"])
            self.assertTrue(info["has_audio"], f"Expected AAC audio stream when with_audio={with_audio}")
            self.assertGreater(info["file_size_bytes"], 3000)

    def test_render_hybrid_endpoint_accepts_motion_direction_and_cleans_temp_sfx(self):
        src_mp4 = os.path.join(self.tmp_dir, "hybrid_src.mp4")
        _create_tiny_mp4(src_mp4, duration=1.5, with_audio=True)
        client = TestClient(autocaption_app.app)

        md_payload = json.dumps({
            "schemaVersion": "autocaption.motion_director.v4",
            "audio": {"cutSfxEnabled": True, "masterGain": 0.5},
            "beats": [{"id": "b1", "start": 0.3, "end": 1.2, "mode": "editorial_cluster", "sfx": ["pop"]}],
        })

        with mock.patch.object(autocaption_app, "render_hybrid_overlay_video") as mock_render:
            res = client.post(
                "/api/render-hybrid",
                files={"file": ("overlay.webm", b"\x1a\x45\xdf\xa3" + b"\x00" * 128, "video/webm")},
                data={
                    "video_filename": "hybrid_src.mp4",
                    "linked_path": src_mp4,
                    "output_dir": self.tmp_dir,
                    "output_filename": "hybrid_out.mp4",
                    "width": "360",
                    "height": "640",
                    "fps": "24",
                    "encoder_mode": "cpu",
                    "video_duration": "1.5",
                    "motion_direction": md_payload,
                },
            )
            self.assertEqual(res.status_code, 200, res.text)
            body = res.json()
            self.assertTrue(body["sfx_applied"])
            mock_render.assert_called_once()
            passed_sfx = mock_render.call_args.kwargs.get("sfx_wav_path")
            self.assertIsNotNone(passed_sfx)
            # Temp WAV and overlay WebM must be cleaned up by _do_hybrid_render_task finally block
            self.assertFalse(os.path.exists(passed_sfx))

    def test_project_store_and_mcp_director_tools(self):
        src_mp4 = os.path.join(self.tmp_dir, "mcp_v4_clip.mp4")
        _create_tiny_mp4(src_mp4, duration=2.0, with_audio=True)

        created = project_store.create_project_from_video_path(src_mp4, title="MCP v4 Director Test")
        pid = created["id"]
        try:
            mcp_server.edit_captions(
                project_id=pid,
                replace_all_segments=[
                    {
                        "id": "seg-1",
                        "start": 0.0,
                        "end": 1.0,
                        "text": "If the Angels",
                        "words": [
                            {"id": "w1", "word": "If", "start": 0.0, "end": 0.3},
                            {"id": "w2", "word": "the", "start": 0.3, "end": 0.5},
                            {"id": "w3", "word": "Angels", "start": 0.5, "end": 1.0},
                        ],
                    },
                    {
                        "id": "seg-2",
                        "start": 1.0,
                        "end": 2.0,
                        "text": "in the present.",
                        "words": [
                            {"id": "w4", "word": "in", "start": 1.0, "end": 1.3},
                            {"id": "w5", "word": "the", "start": 1.3, "end": 1.6},
                            {"id": "w6", "word": "present.", "start": 1.6, "end": 2.0},
                        ],
                    },
                ],
            )

            ctx = mcp_server.get_director_context(pid)
            self.assertEqual(ctx["project_id"], pid)
            self.assertIn("editorial_cluster", ctx["allowedBeatModes"])
            self.assertIn("concentric_ring", ctx["allowedTier2Layers"])
            self.assertEqual(len(ctx["segments"]), 2)

            demo = motion_director_store.create_demo_motion_direction("editorial_hook", segments=ctx["segments"], duration=2.0)
            applied = mcp_server.apply_motion_direction(pid, demo)
            self.assertEqual(applied["status"], "applied")
            self.assertEqual(applied["layoutMode"], "ai_director")

            t2_res = mcp_server.generate_custom_scene_spec(
                project_id=pid,
                beat_id=demo["beats"][0]["id"],
                layer_type="corner_viewfinders",
                params={"color": "#FF4422", "inset": 40},
                enable_tier2=True,
            )
            self.assertTrue(t2_res["tier2Enabled"])
            self.assertEqual(t2_res["beat"]["tier2"]["layerType"], "corner_viewfinders")

            # Verify render_project routes ass -> hybrid & forwards motionDirection + SFX
            with mock.patch("hybrid_headless_renderer.generate_transparent_caption_webm_headless") as mock_webm, \
                 mock.patch("hybrid_headless_renderer.render_hybrid_overlay_video") as mock_comp, \
                 mock.patch("hybrid_headless_renderer.probe_media_full") as mock_probe:
                mock_probe.side_effect = [
                    {"duration": 2.0, "width": 360, "height": 640, "fps": 24.0, "is_audio_only": False, "has_audio": True, "file_size_bytes": 1000},
                    {"duration": 2.0, "width": 360, "height": 640, "fps": 24.0, "is_audio_only": False, "has_audio": True, "file_size_bytes": 5000},
                ]
                mock_webm.return_value = {"overlay_bytes": 1234, "elapsed_seconds": 0.1}
                out_path = os.path.join(self.tmp_dir, "mocked_out.mp4")
                res = mcp_server.render_project(project_id=pid, engine="ass", output_path=out_path, overwrite=True)
                self.assertEqual(res["engine"], "hybrid")
                self.assertTrue(res["sfx_applied"])
                self.assertIsNotNone(mock_webm.call_args.kwargs.get("motion_direction"))
                self.assertIsNotNone(mock_comp.call_args.kwargs.get("sfx_wav_path"))
        finally:
            project_store.delete_project(pid)

    def test_motion_director_store_resolves_roles_and_autostacks_lines(self):
        md = motion_director_store.sanitize_motion_direction({
            "beats": [
                {
                    "id": "b1",
                    "start": 0.0,
                    "end": 2.0,
                    "mode": "editorial_cluster",
                    "anchorX": 0.5,
                    "anchorY": 0.62,
                    "anchorXPercent": 50,
                    "anchorYPercent": 62,
                    "align": "center",
                    "lines": [
                        {"text": "If the", "role": "quiet", "size": 34},
                        {"text": "Angels", "role": "blackletter", "size": 92},
                        {"text": "spoke in MCP", "role": "serif", "size": 44},
                    ],
                }
            ]
        })
        b = md["beats"][0]
        self.assertEqual(b["anchorX"], 0.5)
        self.assertEqual(b["anchorXPercent"], 50)
        self.assertEqual(b["anchorYPercent"], 62)
        self.assertEqual(b["align"], "center")
        self.assertEqual(b["lines"][0]["font"], "Inter")
        self.assertEqual(b["lines"][1]["font"], "UnifrakturMaguntia")
        self.assertTrue(b["lines"][1]["glow"])
        self.assertEqual(b["lines"][2]["font"], "Playfair Display")
        self.assertEqual(b["lines"][0]["yOffset"], 0.0)
        self.assertGreater(b["lines"][1]["yOffset"], b["lines"][0]["yOffset"])
        self.assertGreater(b["lines"][2]["yOffset"], b["lines"][1]["yOffset"])


if __name__ == "__main__":
    unittest.main()
