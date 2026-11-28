import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(BACKEND_DIR)
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import imageio_ffmpeg
from fastapi.testclient import TestClient

import app as autocaption_app
import cleanup_rules
import presets_store
from caption_ops import (
    apply_timeline_trim_and_cuts,
    auto_apply_emphasis,
    auto_assign_emojis,
    delete_segment,
    edit_segment_text,
    rechunk_segments,
    remove_end_words,
    remove_first_words,
    remove_words_by_keyword,
    remove_words_in_time_range,
    replace_words,
    set_word_emoji,
    set_word_emphasis,
    strip_punctuation_from_segments,
)
from hybrid_headless_renderer import HEADLESS_HTML_PATH, is_frontend_dist_stale
from project_store import (
    EXPORTS_DIR,
    PROJECTS_DIR,
    UPLOADS_DIR,
    resolve_default_export_path,
)
from renderer import generate_ass_subtitle
from subtitle_exporter import format_srt_timestamp, format_vtt_timestamp, generate_srt, generate_vtt


def _create_test_mp4(path: str, duration: float = 3.0, width: int = 540, height: int = 960, fps: int = 24) -> None:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run(
        [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"color=c=#101828:s={width}x{height}:r={fps}:d={duration}",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}",
            "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "96k",
            path,
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )


def _count_bright_pixels(video_path: str, timestamp: float = 0.8) -> int:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    res = subprocess.run(
        [
            ff, "-hide_banner", "-loglevel", "error",
            "-ss", f"{timestamp:.3f}", "-i", video_path,
            "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    raw = res.stdout
    return sum(1 for i in range(0, len(raw), 3) if raw[i] > 160 or raw[i + 1] > 160 or raw[i + 2] > 160)


class TestPhaseAFeatures(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_phase_a_")
        self.client = TestClient(autocaption_app.app)

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_shared_builtin_presets_parity(self):
        json_path = os.path.join(REPO_ROOT, "frontend", "src", "engine", "builtinPresets.json")
        self.assertTrue(os.path.isfile(json_path))
        with open(json_path, "r", encoding="utf-8") as f:
            raw_json = json.load(f)

        builtins = presets_store.get_builtin_presets()
        self.assertEqual(len(builtins), len(raw_json["presets"]))
        self.assertEqual([p["id"] for p in builtins], [p["id"] for p in raw_json["presets"]])
        self.assertGreaterEqual(len(builtins), 14)

        # Alias compatibility: 'beast' -> 'mrbeast'
        alias_match = presets_store.get_preset_by_id("beast")
        self.assertIsNotNone(alias_match)
        self.assertEqual(alias_match["id"], "mrbeast")

    def test_custom_presets_crud_import_export_and_adobe_font_rest(self):
        tmp_presets = os.path.join(self.tmp_dir, "custom_presets.json")
        with mock.patch.object(presets_store, "CUSTOM_PRESETS_PATH", tmp_presets):
            # Create custom preset using Adobe CC / PC font like Alphabet Soup
            create_res = self.client.post(
                "/api/presets/custom",
                json={
                    "name": "Alphabet Soup Studio",
                    "description": "Custom Adobe CC font style",
                    "category": "Custom",
                    "style": {
                        "fontFamily": "Alphabet Soup",
                        "fontSize": 48,
                        "wordSpacing": 10,
                        "letterSpacing": 0.5,
                        "primaryColor": "#FFFFFF",
                        "activeColor": "#FFE600",
                        "backgroundEnabled": True,
                        "backgroundColor": "#111827",
                        "backgroundOpacity": 90,
                        "positionY": 76,
                    },
                },
            )
            self.assertEqual(create_res.status_code, 200, create_res.text)
            created = create_res.json()["preset"]
            pid = created["id"]
            self.assertTrue(created["isCustom"])
            self.assertEqual(created["style"]["fontFamily"], "Alphabet Soup")
            self.assertEqual(created["style"]["fontSize"], 48)

            # List all presets -> built-ins + new custom
            list_res = self.client.get("/api/presets")
            self.assertEqual(list_res.status_code, 200)
            data = list_res.json()
            self.assertEqual(len(data["custom"]), 1)
            self.assertEqual(data["custom"][0]["id"], pid)

            # Lookup by case-insensitive name
            by_name = presets_store.get_preset_by_id("alphabet soup studio")
            self.assertIsNotNone(by_name)
            self.assertEqual(by_name["id"], pid)

            # Rename & update
            upd_res = self.client.put(
                f"/api/presets/custom/{pid}",
                json={"name": "Alphabet Soup Pro", "style": {**created["style"], "fontSize": 52}},
            )
            self.assertEqual(upd_res.status_code, 200)
            self.assertEqual(upd_res.json()["preset"]["name"], "Alphabet Soup Pro")
            self.assertEqual(upd_res.json()["preset"]["style"]["fontSize"], 52)

            # Duplicate built-in preset
            dup_res = self.client.post("/api/presets/hormozi/duplicate", json={"name": "My Hormozi Clone"})
            self.assertEqual(dup_res.status_code, 200)
            dup_id = dup_res.json()["preset"]["id"]
            self.assertTrue(dup_res.json()["preset"]["isCustom"])

            # Export JSON bundle
            exp_res = self.client.get("/api/presets/custom/export")
            self.assertEqual(exp_res.status_code, 200)
            exported_bundle = exp_res.json()
            self.assertEqual(len(exported_bundle["presets"]), 2)

            # Delete both then re-import bundle
            self.assertEqual(self.client.delete(f"/api/presets/custom/{pid}").status_code, 200)
            self.assertEqual(self.client.delete(f"/api/presets/custom/{dup_id}").status_code, 200)
            self.assertEqual(len(self.client.get("/api/presets").json()["custom"]), 0)

            imp_res = self.client.post("/api/presets/custom/import", json=exported_bundle)
            self.assertEqual(imp_res.status_code, 200)
            self.assertEqual(len(imp_res.json()["imported"]), 2)
            self.assertEqual(len(self.client.get("/api/presets").json()["custom"]), 2)

    def test_cleanup_rules_crud_and_edge_cases(self):
        tmp_rules = os.path.join(self.tmp_dir, "cleanup_rules.json")
        with mock.patch.object(cleanup_rules, "CLEANUP_RULES_PATH", tmp_rules):
            r1 = self.client.post(
                "/api/cleanup-rules",
                json={"type": "remove", "pattern": "um", "matchMode": "word", "position": "any"},
            )
            self.assertEqual(r1.status_code, 200)
            r2 = self.client.post(
                "/api/cleanup-rules",
                json={"type": "remove", "pattern": "subscribe", "matchMode": "word", "position": "end"},
            )
            self.assertEqual(r2.status_code, 200)
            r3 = self.client.post(
                "/api/cleanup-rules",
                json={"type": "replace", "pattern": "auto caption", "replacement": "AutoCaption Pro", "matchMode": "word"},
            )
            self.assertEqual(r3.status_code, 200)
            # Invalid regex must not crash rule application
            r4 = self.client.post(
                "/api/cleanup-rules",
                json={"type": "remove", "pattern": "[unclosed", "matchMode": "regex"},
            )
            self.assertEqual(r4.status_code, 200)

            segs = [
                {
                    "id": "s1",
                    "start": 0.0,
                    "end": 2.4,
                    "text": "Um try auto caption, subscribe!",
                    "words": [
                        {"id": "w1", "word": "Um", "start": 0.0, "end": 0.3},
                        {"id": "w2", "word": "try", "start": 0.3, "end": 0.6},
                        {"id": "w3", "word": "auto", "start": 0.6, "end": 1.0},
                        {"id": "w4", "word": "caption,", "start": 1.0, "end": 1.6},
                        {"id": "w5", "word": "subscribe!", "start": 1.6, "end": 2.4},
                    ],
                }
            ]
            apply_res = self.client.post("/api/cleanup-rules/apply", json={"segments": segs})
            self.assertEqual(apply_res.status_code, 200)
            out_segs = apply_res.json()["segments"]
            self.assertEqual(len(out_segs), 1)
            self.assertEqual(out_segs[0]["text"], "try AutoCaption Pro,")
            self.assertEqual(len(out_segs[0]["words"]), 3)

            # Empty segments safety
            empty_res = self.client.post("/api/cleanup-rules/apply", json={"segments": []})
            self.assertEqual(empty_res.status_code, 200)
            self.assertEqual(empty_res.json()["segments"], [])

            # Delete a rule
            rid = r1.json()["rule"]["id"]
            self.assertEqual(self.client.delete(f"/api/cleanup-rules/{rid}").status_code, 200)
            self.assertEqual(len(self.client.get("/api/cleanup-rules").json()["rules"]), 3)

    def test_srt_and_vtt_export_carry_and_trim_clamp(self):
        self.assertEqual(format_srt_timestamp(1.9999), "00:00:02,000")
        self.assertEqual(format_vtt_timestamp(1.9999), "00:00:02.000")

        segs = [
            {
                "id": "s1",
                "start": 0.2,
                "end": 1.5,
                "text": "STALE TEXT",
                "words": [
                    {"id": "w1", "word": "Fresh", "start": 0.2, "end": 0.8},
                    {"id": "w2", "word": "words", "start": 0.8, "end": 1.5},
                ],
            },
            {
                "id": "s2",
                "start": 1.8,
                "end": 3.5,
                "text": "Trimmed cue",
                "words": [
                    {"id": "w3", "word": "Trimmed", "start": 1.8, "end": 2.3},
                    {"id": "w4", "word": "cue", "start": 2.3, "end": 3.5},
                ],
            },
            {
                "id": "s3",
                "start": 4.0,
                "end": 5.0,
                "text": "Past end",
                "words": [{"id": "w5", "word": "Past", "start": 4.0, "end": 5.0}],
            },
        ]
        srt, srt_count = generate_srt(segs, max_duration=2.5)
        self.assertEqual(srt_count, 2)
        self.assertIn("Fresh words", srt)
        self.assertNotIn("STALE TEXT", srt)
        self.assertIn("00:00:01,800 --> 00:00:02,500", srt)
        self.assertNotIn("Past", srt)

        vtt_res = self.client.post("/api/subtitles/export", json={"segments": segs, "format": "vtt", "max_duration": 2.5})
        self.assertEqual(vtt_res.status_code, 200)
        self.assertEqual(vtt_res.headers.get("X-Cue-Count"), "2")
        self.assertTrue(vtt_res.text.startswith("WEBVTT"))
        self.assertIn("00:00:01.800 --> 00:00:02.500", vtt_res.text)

        bad_res = self.client.post("/api/subtitles/export", json={"segments": segs, "format": "ass"})
        self.assertEqual(bad_res.status_code, 400)

    def test_headless_ass_pill_fallback_without_dom_boxes(self):
        pill_style = {
            **presets_store.get_preset_by_id("hormozi")["style"],
            "backgroundEnabled": True,
            "backgroundColor": "#0F172A",
            "backgroundOpacity": 85,
            "borderRadius": 14,
            "backgroundPaddingX": 18,
            "backgroundPaddingY": 8,
        }
        segs = [
            {
                "id": "s1",
                "start": 0.2,
                "end": 1.6,
                "text": "HELLO PILL",
                "words": [
                    {"id": "w1", "word": "HELLO", "start": 0.2, "end": 0.9},
                    {"id": "w2", "word": "PILL", "start": 0.9, "end": 1.6},
                ],
            }
        ]
        ass = generate_ass_subtitle(segs, pill_style, video_width=1080, video_height=1920, preview_metrics=None)
        self.assertIn("Dialogue: 0,", ass)
        self.assertIn("\\p1}", ass)


class TestCaptionOpsAndProjectStore(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_ops_")

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_word_editing_operations(self):
        segs = [
            {
                "id": "s1",
                "start": 0.0,
                "end": 2.0,
                "text": "Hey um welcome everyone!",
                "words": [
                    {"id": "w1", "word": "Hey", "start": 0.0, "end": 0.4},
                    {"id": "w2", "word": "um", "start": 0.4, "end": 0.7},
                    {"id": "w3", "word": "welcome", "start": 0.7, "end": 1.3},
                    {"id": "w4", "word": "everyone!", "start": 1.3, "end": 2.0},
                ],
            },
            {
                "id": "s2",
                "start": 2.1,
                "end": 4.0,
                "text": "Fire secret thank you.",
                "words": [
                    {"id": "w5", "word": "Fire", "start": 2.1, "end": 2.6},
                    {"id": "w6", "word": "secret", "start": 2.6, "end": 3.1},
                    {"id": "w7", "word": "thank", "start": 3.1, "end": 3.5},
                    {"id": "w8", "word": "you.", "start": 3.5, "end": 4.0},
                ],
            },
        ]

        # Remove leading 'hey'
        segs, st = remove_first_words(segs, count=1, matching_word="hey")
        self.assertEqual(st["removed_words"], 1)
        self.assertEqual(segs[0]["text"], "um welcome everyone!")

        # Remove trailing multi-word phrase 'thank you'
        segs, st = remove_end_words(segs, count=1, matching_word="thank you")
        self.assertEqual(st["removed_words"], 2)
        self.assertEqual(segs[1]["text"], "Fire secret")

        # Non-matching trailing word should not remove anything
        segs, st = remove_end_words(segs, count=1, matching_word="subscribe")
        self.assertEqual(st["removed_words"], 0)

        # Unconditional remove last 1 word ('secret')
        segs, st = remove_end_words(segs, count=1)
        self.assertEqual(st["removed_words"], 1)
        self.assertEqual(segs[1]["text"], "Fire")

        # Remove keyword 'um'
        segs, _ = remove_words_by_keyword(segs, ["um"])
        self.assertEqual(segs[0]["text"], "welcome everyone!")

        # Replace word
        segs, _ = replace_words(segs, "everyone", "creators")
        self.assertEqual(segs[0]["text"], "welcome creators!")

        # Strip punctuation
        segs = strip_punctuation_from_segments(segs)
        self.assertEqual(segs[0]["text"], "welcome creators")

        # Auto emoji & emphasis
        segs = auto_assign_emojis(segs)
        self.assertEqual(segs[1]["words"][0].get("emoji"), "🔥")
        segs = auto_apply_emphasis(segs)
        self.assertTrue(segs[1]["words"][0].get("isEmphasized"))

        # Manual overrides + rechunk + time range removal
        segs, changed = set_word_emoji(segs, "🚀", match_word="welcome")
        self.assertEqual(changed, 1)
        segs, changed = set_word_emphasis(segs, True, match_word="creators")
        self.assertEqual(changed, 1)

        rechunked = rechunk_segments(segs, max_words=2, max_gap=1.0)
        self.assertEqual(len(rechunked), 2)

        segs, st = remove_words_in_time_range(rechunked, 2.0, 3.0)
        self.assertEqual(st["removed_words"], 1)
        self.assertEqual(len(segs), 1)

        # Edit segment text & delete segment
        segs, ok = edit_segment_text(segs, new_text="Hello world", segment_index=0)
        self.assertTrue(ok)
        self.assertEqual(segs[0]["text"], "Hello world")
        segs, ok = delete_segment(segs, segment_index=0)
        self.assertTrue(ok)
        self.assertEqual(segs, [])

    def test_timeline_trim_middle_cut_and_reset(self):
        segs = [
            {
                "id": "s1",
                "start": 0.5,
                "end": 1.5,
                "text": "Intro line",
                "words": [
                    {"id": "w1", "word": "Intro", "start": 0.5, "end": 1.0},
                    {"id": "w2", "word": "line", "start": 1.0, "end": 1.5},
                ],
            },
            {
                "id": "s2",
                "start": 2.5,
                "end": 3.5,
                "text": "Cut middle",
                "words": [
                    {"id": "w3", "word": "Cut", "start": 2.5, "end": 3.0},
                    {"id": "w4", "word": "middle", "start": 3.0, "end": 3.5},
                ],
            },
            {
                "id": "s3",
                "start": 5.0,
                "end": 6.0,
                "text": "Outro line",
                "words": [
                    {"id": "w5", "word": "Outro", "start": 5.0, "end": 5.5},
                    {"id": "w6", "word": "line", "start": 5.5, "end": 6.0},
                ],
            },
        ]

        # Cut [2.0, 4.0] out of a 10.0s video -> 2 clips, duration 8.0s, s2 dropped, s3 rippled to [3.0, 4.0]
        res = apply_timeline_trim_and_cuts(
            video_clips=None,
            segments=segs,
            source_duration=10.0,
            cut_ranges=[{"start": 2.0, "end": 4.0}],
            link_captions=True,
        )
        self.assertEqual(res["editedDuration"], 8.0)
        self.assertEqual(len(res["videoClips"]), 2)
        self.assertEqual([s["text"] for s in res["segments"]], ["Intro line", "Outro line"])
        self.assertAlmostEqual(res["segments"][1]["start"], 3.0, places=2)
        self.assertAlmostEqual(res["segments"][1]["end"], 4.0, places=2)

        # Reset trim restores full 10.0s & maps Outro line back to [5.0, 6.0]
        restored = apply_timeline_trim_and_cuts(
            video_clips=res["videoClips"],
            segments=res["segments"],
            source_duration=10.0,
            reset_trim=True,
            link_captions=True,
        )
        self.assertEqual(restored["editedDuration"], 10.0)
        self.assertFalse(restored["isEdited"])
        self.assertAlmostEqual(restored["segments"][1]["start"], 5.0, places=2)

        # Over-cutting raises ValueError
        with self.assertRaises(ValueError):
            apply_timeline_trim_and_cuts(None, segs, 10.0, trim_start_seconds=9.95)

    def test_default_export_path_deduplication_and_source_protection(self):
        src = os.path.join(self.tmp_dir, "my_clip.mp4")
        with open(src, "wb") as f:
            f.write(b"fake")

        # Default next to source video
        p1 = resolve_default_export_path(src)
        self.assertEqual(p1, os.path.abspath(os.path.join(self.tmp_dir, "my_clip_captioned.mp4")))

        # Create p1 -> deduplicates to _2
        with open(p1, "wb") as f:
            f.write(b"render1")
        p2 = resolve_default_export_path(src)
        self.assertEqual(p2, os.path.abspath(os.path.join(self.tmp_dir, "my_clip_captioned_2.mp4")))

        # Passing source itself as output_path MUST NOT overwrite source
        p_guard = resolve_default_export_path(src, output_path=src, overwrite=True)
        self.assertNotEqual(os.path.abspath(p_guard).lower(), os.path.abspath(src).lower())

        # Internal upload falls back to EXPORTS_DIR
        internal_src = os.path.join(UPLOADS_DIR, "internal_probe_test.mp4")
        p_int = resolve_default_export_path(internal_src)
        self.assertEqual(os.path.dirname(os.path.abspath(p_int)), os.path.abspath(EXPORTS_DIR))

    def test_frontend_dist_staleness_check(self):
        self.assertTrue(os.path.isfile(HEADLESS_HTML_PATH))
        self.assertFalse(is_frontend_dist_stale())
        # Simulate newer engine file mtime -> stale == True
        with mock.patch("hybrid_headless_renderer._get_latest_frontend_engine_mtime", return_value=os.path.getmtime(HEADLESS_HTML_PATH) + 100.0):
            self.assertTrue(is_frontend_dist_stale())
        # Simulate missing dist file -> stale == True
        with mock.patch("hybrid_headless_renderer.HEADLESS_HTML_PATH", os.path.join(self.tmp_dir, "missing.html")):
            self.assertTrue(is_frontend_dist_stale())


class TestMcpStdioEndToEnd(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_mcp_e2e_")

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_live_mcp_stdio_full_studio_workflow_and_hybrid_render(self):
        """
        Spawns the real standalone `backend/mcp_server.py` over Stdio JSON-RPC via the official
        MCP Python client SDK and executes an end-to-end studio pipeline including:
          - Zero-stdout-pollution JSON-RPC handshake
          - Tool discovery
          - Custom preset creation (with pill styling)
          - Project creation synced to backend/storage/projects/
          - Granular word editing (remove keyword + remove trailing word at end)
          - Non-destructive video trim with caption ripple
          - SRT & VTT export next to source video
          - Real headless `hybrid` (Canvas 2D WebM alpha + FFmpeg NVENC) MP4 render next to source video
          - Real `ass` render verifying auto-deduplicated `_captioned_2.mp4` + visible burned pixels
          - Full cleanup of test preset & project
        """
        from mcp import ClientSession
        from mcp.client.stdio import StdioServerParameters, stdio_client

        src_mp4 = os.path.join(self.tmp_dir, "studio_sample.mp4")
        _create_test_mp4(src_mp4, duration=3.0, width=540, height=960, fps=24)

        def _parse_tool_result(res) -> dict:
            self.assertFalse(getattr(res, "isError", False), f"MCP tool returned error: {res}")
            if getattr(res, "structuredContent", None) and isinstance(res.structuredContent, dict):
                return res.structuredContent
            texts = [c.text for c in (res.content or []) if hasattr(c, "text") and c.text]
            self.assertTrue(texts, f"Empty MCP tool result: {res}")
            return json.loads(texts[0])

        async def _run_e2e():
            server_params = StdioServerParameters(
                command=sys.executable,
                args=[os.path.join(BACKEND_DIR, "mcp_server.py")],
                env={
                    **os.environ,
                    "AUTOCAPTION_MCP_MODE": "1",
                    "PYTHONUNBUFFERED": "1",
                },
            )
            created_project_id = None
            created_preset_id = None
            created_rule_id = None

            async with stdio_client(server_params) as (read_stream, write_stream):
                async with ClientSession(read_stream, write_stream) as session:
                    await session.initialize()

                    tools_resp = await session.list_tools()
                    tool_names = {t.name for t in tools_resp.tools}
                    expected_tools = {
                        "list_presets", "get_preset", "save_custom_preset", "delete_custom_preset",
                        "list_fonts", "probe_media", "list_projects", "get_project", "delete_project",
                        "create_project_from_video", "transcribe_project", "get_captions", "edit_captions",
                        "list_cleanup_rules", "add_cleanup_rule", "delete_cleanup_rule",
                        "apply_style", "trim_or_cut_video", "export_subtitles",
                        "render_project", "quick_caption_and_render",
                    }
                    self.assertTrue(expected_tools.issubset(tool_names), f"Missing tools: {expected_tools - tool_names}")

                    try:
                        # 1. Discover presets & fonts (including Adobe CC if installed) & probe media
                        presets_data = _parse_tool_result(await session.call_tool("list_presets", {}))
                        self.assertGreaterEqual(presets_data["builtin_count"], 14)

                        fonts_data = _parse_tool_result(await session.call_tool("list_fonts", {"query": "Montserrat"}))
                        self.assertGreaterEqual(fonts_data["total_matched"], 1)

                        # Prefer Adobe CC 'Alphabet Soup' if present on machine to verify live Adobe CC font loading!
                        adobe_query = _parse_tool_result(await session.call_tool("list_fonts", {"query": "Alphabet Soup"}))
                        test_font_family = "Alphabet Soup" if adobe_query["total_matched"] > 0 else "Montserrat"

                        probe_data = _parse_tool_result(await session.call_tool("probe_media", {"file_path": src_mp4}))
                        self.assertEqual(probe_data["width"], 540)
                        self.assertEqual(probe_data["height"], 960)
                        self.assertAlmostEqual(probe_data["duration"], 3.0, delta=0.2)

                        # 2. Save a custom preset with pill backdrop + Adobe CC font (if installed)
                        custom_preset_name = "MCP_E2E_Test_Pill_Style"
                        p_res = _parse_tool_result(
                            await session.call_tool(
                                "save_custom_preset",
                                {
                                    "name": custom_preset_name,
                                    "base_preset_id": "hormozi",
                                    "style": {
                                        "fontFamily": test_font_family,
                                        "fontSize": 44,
                                        "primaryColor": "#FFFFFF",
                                        "activeColor": "#FFE600",
                                        "backgroundEnabled": True,
                                        "backgroundColor": "#111827",
                                        "backgroundOpacity": 88,
                                        "borderRadius": 14,
                                        "positionY": 65,
                                    },
                                },
                            )
                        )
                        created_preset_id = p_res["preset"]["id"]
                        got_preset = _parse_tool_result(
                            await session.call_tool("get_preset", {"preset_id_or_name": custom_preset_name})
                        )
                        self.assertEqual(got_preset["preset"]["style"]["fontFamily"], test_font_family)

                        # 2b. Test persistent cleanup rules tools over MCP
                        rule_res = _parse_tool_result(
                            await session.call_tool(
                                "add_cleanup_rule",
                                {"action": "replace", "pattern": "creators", "replacement": "Builders"},
                            )
                        )
                        created_rule_id = rule_res["rule"]["id"]
                        rules_list = _parse_tool_result(await session.call_tool("list_cleanup_rules", {}))
                        self.assertTrue(any(r["id"] == created_rule_id for r in rules_list["rules"]))

                        # 3. Create project linked to raw local MP4 & verify project discovery tools
                        proj_res = _parse_tool_result(
                            await session.call_tool(
                                "create_project_from_video",
                                {
                                    "video_path": src_mp4,
                                    "title": "MCP E2E Smoke Clip",
                                    "preset_id": "mrbeast",
                                },
                            )
                        )
                        created_project_id = proj_res["project_id"]
                        proj_json_path = os.path.join(PROJECTS_DIR, f"{created_project_id}.json")
                        self.assertTrue(os.path.isfile(proj_json_path))

                        projs_list = _parse_tool_result(await session.call_tool("list_projects", {}))
                        self.assertTrue(any(p["id"] == created_project_id for p in projs_list["projects"]))
                        got_proj = _parse_tool_result(
                            await session.call_tool("get_project", {"project_id": created_project_id})
                        )
                        self.assertEqual(got_proj["project"]["id"], created_project_id)

                        # Apply our custom preset via apply_style tool
                        styled = _parse_tool_result(
                            await session.call_tool(
                                "apply_style",
                                {"project_id": created_project_id, "preset_id_or_name": custom_preset_name},
                            )
                        )
                        self.assertEqual(styled["activePresetId"], created_preset_id)
                        self.assertEqual(styled["style"]["fontFamily"], test_font_family)

                        # 4. Populate segments and test surgical word edits + saved cleanup rule application
                        raw_segs = [
                            {
                                "id": "seg-1",
                                "start": 0.4,
                                "end": 1.6,
                                "text": "Welcome um creators",
                                "words": [
                                    {"id": "w1", "word": "Welcome", "start": 0.4, "end": 0.8},
                                    {"id": "w2", "word": "um", "start": 0.8, "end": 1.0},
                                    {"id": "w3", "word": "creators", "start": 1.0, "end": 1.6},
                                ],
                            },
                            {
                                "id": "seg-2",
                                "start": 1.7,
                                "end": 2.7,
                                "text": "Watch now subscribe",
                                "words": [
                                    {"id": "w4", "word": "Watch", "start": 1.7, "end": 2.0},
                                    {"id": "w5", "word": "now", "start": 2.0, "end": 2.3},
                                    {"id": "w6", "word": "subscribe", "start": 2.3, "end": 2.7},
                                ],
                            },
                        ]
                        _parse_tool_result(
                            await session.call_tool(
                                "edit_captions",
                                {"project_id": created_project_id, "replace_all_segments": raw_segs},
                            )
                        )

                        edited_res = _parse_tool_result(
                            await session.call_tool(
                                "edit_captions",
                                {
                                    "project_id": created_project_id,
                                    "apply_saved_cleanup_rules": True,
                                    "remove_keywords": ["um"],
                                    "remove_end_matching_word": "subscribe",
                                },
                            )
                        )
                        self.assertEqual(edited_res["after"]["wordsCount"], 4)
                        joined_text = " ".join(s["text"] for s in edited_res["segments"])
                        self.assertEqual(joined_text, "Welcome Builders Watch now")

                        # 5. Trim start by 0.3s and end by 0.4s -> edited duration ~2.3s, captions rippled -0.3s
                        trim_res = _parse_tool_result(
                            await session.call_tool(
                                "trim_or_cut_video",
                                {
                                    "project_id": created_project_id,
                                    "trim_start_seconds": 0.3,
                                    "trim_end_seconds": 0.4,
                                    "link_captions": True,
                                },
                            )
                        )
                        self.assertAlmostEqual(trim_res["editedDuration"], 2.3, delta=0.05)

                        caps_after_trim = _parse_tool_result(
                            await session.call_tool("get_captions", {"project_id": created_project_id})
                        )
                        self.assertAlmostEqual(caps_after_trim["segments"][0]["start"], 0.1, delta=0.05)

                        # 6. Export SRT & VTT next to source video
                        srt_res = _parse_tool_result(
                            await session.call_tool("export_subtitles", {"project_id": created_project_id, "format": "srt"})
                        )
                        self.assertTrue(os.path.isfile(srt_res["output_path"]))
                        self.assertEqual(os.path.dirname(srt_res["output_path"]), os.path.abspath(self.tmp_dir))
                        self.assertIn("Welcome Builders", srt_res["content"])
                        self.assertNotIn("subscribe", srt_res["content"])

                        vtt_res = _parse_tool_result(
                            await session.call_tool("export_subtitles", {"project_id": created_project_id, "format": "vtt"})
                        )
                        self.assertTrue(os.path.isfile(vtt_res["output_path"]))
                        self.assertTrue(vtt_res["content"].startswith("WEBVTT"))

                        # 7. Real headless HYBRID render (default engine!) with Adobe CC font next to source video
                        hybrid_res = _parse_tool_result(
                            await session.call_tool(
                                "render_project",
                                {"project_id": created_project_id},
                            )
                        )
                        self.assertEqual(hybrid_res["engine"], "hybrid")
                        self.assertEqual(
                            os.path.abspath(hybrid_res["output_path"]),
                            os.path.abspath(os.path.join(self.tmp_dir, "studio_sample_captioned.mp4")),
                        )
                        self.assertTrue(os.path.isfile(hybrid_res["output_path"]))
                        self.assertGreater(hybrid_res["file_size_bytes"], 5000)
                        self.assertTrue(hybrid_res["has_audio"])
                        self.assertAlmostEqual(hybrid_res["duration"], 2.3, delta=0.25)

                        hybrid_bright = _count_bright_pixels(hybrid_res["output_path"], timestamp=0.5)
                        self.assertGreater(
                            hybrid_bright,
                            500,
                            f"Expected visible hybrid-rendered caption pixels, got {hybrid_bright}",
                        )

                        # 8. Real ASS draft render -> verifies deduplicated _captioned_2.mp4 & visible pixels
                        ass_res = _parse_tool_result(
                            await session.call_tool(
                                "render_project",
                                {"project_id": created_project_id, "engine": "ass"},
                            )
                        )
                        self.assertEqual(ass_res["engine"], "ass")
                        self.assertEqual(
                            os.path.abspath(ass_res["output_path"]),
                            os.path.abspath(os.path.join(self.tmp_dir, "studio_sample_captioned_2.mp4")),
                        )
                        self.assertTrue(os.path.isfile(ass_res["output_path"]))
                        ass_bright = _count_bright_pixels(ass_res["output_path"], timestamp=0.5)
                        self.assertGreater(
                            ass_bright,
                            300,
                            f"Expected visible ASS-rendered caption pixels, got {ass_bright}",
                        )
                    finally:
                        if created_project_id:
                            try:
                                await session.call_tool("delete_project", {"project_id": created_project_id})
                            except Exception:
                                pass
                        if created_preset_id:
                            try:
                                await session.call_tool("delete_custom_preset", {"preset_id": created_preset_id})
                            except Exception:
                                pass
                        if created_rule_id:
                            try:
                                await session.call_tool("delete_cleanup_rule", {"rule_id": created_rule_id})
                            except Exception:
                                pass

        asyncio.run(_run_e2e())


class TestReviewRegressionFixes(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_review_reg_")

    def tearDown(self):
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_ui_project_brightness_scale_and_is_emphasized_rules(self):
        """
        Regression test for Fatal Bugs #1 & #2:
        - UI projects store videoBrightness=100, videoContrast=100 (percentage scale).
          MCP render_project must normalize to 1.0 so source video pixels are NOT destroyed to solid black.
        - MCP-created projects must default to videoBrightness=100, videoContrast=100, activePresetId='default'
          so opening them in AutoCaption Web UI does not dim them to 1% brightness.
        - UI customKeywordRules use 'isEmphasized: True'; both mcp_server and hybrid_headless_renderer must honor it.
        """
        import mcp_server
        import project_store

        # Create a brightly colored green source video (#209060) so black-crush is immediately obvious
        src_mp4 = os.path.join(self.tmp_dir, "bright_green_ui_proj.mp4")
        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
        subprocess.run(
            [
                ffmpeg_exe, "-y",
                "-f", "lavfi", "-i", "color=c=#209060:s=360x640:r=24:d=1.2",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=1.2",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
                src_mp4,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        # 1. Verify MCP-created project schema defaults to UI-compatible 100/100 and 'default'
        created = project_store.create_project_from_video_path(src_mp4, title="UI Schema Check")
        pid = created["id"]
        try:
            self.assertEqual(created["videoBrightness"], 100)
            self.assertEqual(created["videoContrast"], 100)
            self.assertEqual(created["activePresetId"], "default")
            self.assertFalse(created["style"]["autoEmojiEnabled"])
            self.assertFalse(created["style"]["autoEmphasisEnabled"])

            # Simulate Web UI customKeywordRules using `isEmphasized: True`
            created["customKeywordRules"] = [
                {"id": "k1", "keyword": "builders", "emoji": "🚀", "isEmphasized": True}
            ]
            created["segments"] = [
                {
                    "id": "seg-1",
                    "start": 0.1,
                    "end": 1.0,
                    "text": "Hello builders",
                    "words": [
                        {"id": "w1", "word": "Hello", "start": 0.1, "end": 0.5},
                        {"id": "w2", "word": "builders", "start": 0.5, "end": 1.0},
                    ],
                }
            ]
            project_store.save_project(created)

            # Verify _extract_keyword_rules honors `isEmphasized`
            cdict, cemph = mcp_server._extract_keyword_rules(created)
            self.assertEqual(cdict.get("builders"), "🚀")
            self.assertIn("builders", cemph)

            # Verify _normalize_picture_multiplier handles both UI percentage (100 -> 1.0) and legacy multiplier (1.0 -> 1.0)
            self.assertEqual(mcp_server._normalize_picture_multiplier(100), 1.0)
            self.assertEqual(mcp_server._normalize_picture_multiplier(125), 1.25)
            self.assertEqual(mcp_server._normalize_picture_multiplier(1.0), 1.0)
            self.assertEqual(mcp_server._normalize_picture_multiplier(None), 1.0)

            # Render via MCP render_project (both hybrid and ass) and verify green background is preserved!
            for eng in ("hybrid", "ass"):
                out_mp4 = os.path.join(self.tmp_dir, f"rendered_green_{eng}.mp4")
                res = mcp_server.render_project(
                    project_id=pid,
                    engine=eng,
                    output_path=out_mp4,
                    overwrite=True,
                )
                self.assertTrue(os.path.isfile(res["output_path"]))

                frame_raw = subprocess.run(
                    [
                        ffmpeg_exe, "-hide_banner", "-loglevel", "error",
                        "-ss", "0.5", "-i", out_mp4,
                        "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
                    ],
                    check=True,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                ).stdout
                idx = (20 * 360 + 20) * 3
                r, g, b = frame_raw[idx], frame_raw[idx + 1], frame_raw[idx + 2]
                self.assertGreater(g, 90, f"[{eng}] Background green pixel was crushed to black/dark: RGB=({r},{g},{b})")
                self.assertLess(r, 90, f"[{eng}] Unexpected red channel in green background: RGB=({r},{g},{b})")
        finally:
            project_store.delete_project(pid)

    def test_save_custom_preset_update_preserves_badge_and_description(self):
        import mcp_server
        import presets_store

        orig_path = presets_store.CUSTOM_PRESETS_PATH
        presets_store.CUSTOM_PRESETS_PATH = os.path.join(self.tmp_dir, "custom_presets.json")
        try:
            created = mcp_server.save_custom_preset(
                name="My Brand Style",
                base_preset_id="hormozi",
                description="Keep this description",
                badge="ADOBE",
                style={"fontSize": 42},
            )
            pid = created["preset"]["id"]
            self.assertEqual(created["preset"]["badge"], "ADOBE")
            self.assertEqual(created["preset"]["description"], "Keep this description")

            # Update style only without passing badge/description -> must NOT clobber them
            updated = mcp_server.save_custom_preset(
                name="My Brand Style",
                preset_id=pid,
                style={"fontSize": 48},
            )
            self.assertEqual(updated["preset"]["badge"], "ADOBE")
            self.assertEqual(updated["preset"]["description"], "Keep this description")
            self.assertEqual(updated["preset"]["style"]["fontSize"], 48)
        finally:
            presets_store.CUSTOM_PRESETS_PATH = orig_path

    def test_orphaned_emoji_cleanup_pure_punct_guard_and_vtt_arrow_escape(self):
        import cleanup_rules
        import caption_ops
        import subtitle_exporter

        segs_emoji = [
            {
                "id": "s1",
                "start": 0.0,
                "end": 1.0,
                "text": "Hello fire",
                "emoji": "🔥",
                "words": [
                    {"id": "w1", "word": "Hello", "start": 0.0, "end": 0.5},
                    {"id": "w2", "word": "fire", "start": 0.5, "end": 1.0, "emoji": "🔥"},
                ],
            }
        ]
        cleaned, _ = cleanup_rules.apply_cleanup_rules(
            segs_emoji,
            [{"id": "r1", "type": "remove", "pattern": "fire", "matchMode": "word", "position": "any", "enabled": True}],
        )
        self.assertEqual(cleaned[0]["text"], "Hello")
        self.assertIsNone(cleaned[0]["emoji"])

        after_end, _ = caption_ops.remove_end_words(segs_emoji, count=1, matching_word="fire")
        self.assertEqual(after_end[0]["text"], "Hello")
        self.assertIsNone(after_end[0]["emoji"])

        # Pure punctuation token '...' must NOT falsely match '!!!'
        punct_segs = [
            {
                "id": "sp",
                "start": 0.0,
                "end": 1.0,
                "text": "Wait !!!",
                "words": [
                    {"id": "wp1", "word": "Wait", "start": 0.0, "end": 0.5},
                    {"id": "wp2", "word": "!!!", "start": 0.5, "end": 1.0},
                ],
            }
        ]
        kept_segs, info = caption_ops.remove_end_words(punct_segs, count=1, matching_word="...")
        self.assertEqual(info["removed_words"], 0)
        self.assertEqual(kept_segs[0]["text"], "Wait !!!")

        # VTT cue text containing '-->' must be escaped
        vtt_text, count = subtitle_exporter.generate_vtt(
            [{"id": "sv", "start": 0.0, "end": 1.0, "text": "Step A --> Step B", "words": []}],
            text_transform="uppercase",
        )
        self.assertEqual(count, 1)
        self.assertIn("STEP A --&gt; STEP B", vtt_text)


if __name__ == "__main__":
    unittest.main()
