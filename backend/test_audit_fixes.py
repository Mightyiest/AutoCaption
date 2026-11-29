import io
import os
import sys
import tempfile
import unittest
import urllib.parse
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi.testclient import TestClient
from app import app, EXPORTS_DIR, FONTS_DIR, sanitize_filename
from renderer import (
    escape_ass_text,
    hex_to_ass_color,
    generate_ass_subtitle,
    _resolve_quality_str,
    normalize_export_clips,
    _build_multi_clip_inputs_and_filter,
    render_captioned_video,
    get_video_stream_info,
)
from transcriber import chunk_word_tokens


class TestAuditFixes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_escape_ass_text(self):
        escaped = escape_ass_text("{hello}\\world\nline2")
        self.assertEqual(escaped, "｛hello｝\\\u2060world\\Nline2")

    def test_hex_to_ass_color_hex_and_rgba(self):
        self.assertEqual(hex_to_ass_color("#FF8800", "00"), "&H000088FF&")
        self.assertEqual(hex_to_ass_color("rgba(255, 0, 128, 0.5)"), "&H808000FF&")

    def test_generate_ass_empty_segments_and_even_dimensions(self):
        ass_text = generate_ass_subtitle(
            [],
            {"fontFamily": "Montserrat"},
            video_width=1081,
            video_height=1921,
        )
        self.assertIn("PlayResX: 1080", ass_text)
        self.assertIn("PlayResY: 1920", ass_text)

    def test_generate_ass_layers_with_hard_shadow(self):
        segments = [
            {
                "id": "seg-1",
                "start": 0.0,
                "end": 1.2,
                "text": "HELLO WORLD",
                "words": [
                    {"id": "w1", "word": "HELLO", "start": 0.0, "end": 0.5},
                    {"id": "w2", "word": "WORLD", "start": 0.6, "end": 1.2},
                ],
                "measured_word_boxes": [
                    {"index": 0, "center_x": -60, "center_y": 0, "width": 100, "height": 40},
                    {"index": 1, "center_x": 60, "center_y": 0, "width": 100, "height": 40},
                ],
            }
        ]
        style = {
            "fontFamily": "Montserrat",
            "backgroundEnabled": True,
            "backgroundColor": "#112233",
            "backgroundOpacity": 85,
            "glowEnabled": True,
            "glowColor": "#00FFFF",
            "glowBlur": 12,
            "strokeWidth": 0,
            "shadowOffsetX": 4,
            "shadowOffsetY": 6,
            "shadowBlur": 0,
            "shadowColor": "rgba(0,0,0,0.8)",
        }
        ass_text = generate_ass_subtitle(segments, style, video_width=1080, video_height=1920)
        self.assertIn("Dialogue: 0,", ass_text)
        self.assertIn("\\p1", ass_text)
        self.assertIn("Dialogue: 1,", ass_text)
        self.assertIn("Dialogue: 2,", ass_text)
        self.assertIn("\\xshad", ass_text)
        self.assertIn("\\yshad", ass_text)

    def test_chunk_word_tokens_punctuation_and_clamp(self):
        words = [
            {"word": "Hello.", "_raw_word": "Hello.", "start": 0.0, "end": 0.4},
            {"word": "World!", "_raw_word": "World!", "start": 0.45, "end": 0.9},
        ]
        segments = chunk_word_tokens(words, max_words=0, remove_punctuation=True)
        self.assertEqual(len(segments), 2)
        self.assertEqual(segments[0]["text"], "Hello")
        self.assertEqual(segments[1]["text"], "World")

    def test_sanitize_filename_strips_traversal(self):
        clean = sanitize_filename("../../evil/name?.mp4", "fallback", ".mp4")
        self.assertNotIn("..", clean)
        self.assertNotIn("/", clean)
        self.assertNotIn("\\", clean)
        self.assertNotIn("?", clean)
        self.assertTrue(clean.endswith(".mp4"))

    def test_media_stream_blocks_non_media_and_handles_ranges(self):
        res_forbidden = self.client.get("/api/media/stream", params={"path": os.path.abspath(__file__)})
        self.assertEqual(res_forbidden.status_code, 403)

        payload_bytes = b"0123456789ABCDEF"
        fd, tmp_path = tempfile.mkstemp(suffix=".mp4")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(payload_bytes)

            res_416 = self.client.get(
                "/api/media/stream",
                params={"path": tmp_path},
                headers={"Range": "bytes=999999-1000000"},
            )
            self.assertEqual(res_416.status_code, 416)
            self.assertEqual(res_416.headers.get("content-range"), f"bytes */{len(payload_bytes)}")

            res_suffix = self.client.get(
                "/api/media/stream",
                params={"path": tmp_path},
                headers={"Range": "bytes=-8"},
            )
            self.assertEqual(res_suffix.status_code, 206)
            self.assertEqual(res_suffix.headers.get("content-length"), "8")
            self.assertEqual(res_suffix.content, payload_bytes[-8:])

            res_head_open = self.client.get(
                "/api/media/stream",
                params={"path": tmp_path},
                headers={"Range": "bytes=0-"},
            )
            self.assertEqual(res_head_open.status_code, 206)
            self.assertEqual(res_head_open.headers.get("accept-ranges"), "bytes")
            self.assertEqual(res_head_open.headers.get("cache-control"), "private, max-age=60")
            self.assertEqual(res_head_open.headers.get("content-range"), f"bytes 0-{len(payload_bytes) - 1}/{len(payload_bytes)}")
            self.assertEqual(res_head_open.content, payload_bytes)

            # Repeated seeks back to beginning (0..3)
            for _ in range(3):
                res_seek_zero = self.client.get(
                    "/api/media/stream",
                    params={"path": tmp_path},
                    headers={"Range": "bytes=0-3"},
                )
                self.assertEqual(res_seek_zero.status_code, 206)
                self.assertEqual(res_seek_zero.content, payload_bytes[:4])
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)

    def test_dependency_install_rejects_unknown_package(self):
        res = self.client.post("/api/dependencies/install", json={"package_id": "invalid_pkg_xyz"})
        self.assertEqual(res.status_code, 400)

    def test_render_accepts_empty_segments(self):
        res = self.client.post(
            "/api/render",
            json={
                "video_filename": "does_not_exist_12345.mp4",
                "segments": [],
                "style": {"fontFamily": "Montserrat"},
                "width": 1080,
                "height": 1920,
            },
        )
        self.assertEqual(res.status_code, 404)

    def test_resolve_quality_str(self):
        self.assertEqual(_resolve_quality_str("crf18"), "18")
        self.assertEqual(_resolve_quality_str("crf20"), "20")
        self.assertEqual(_resolve_quality_str("crf22"), "22")
        self.assertEqual(_resolve_quality_str("crf26"), "26")
        self.assertEqual(_resolve_quality_str("very_high"), "18")
        self.assertEqual(_resolve_quality_str("high"), "22")
        self.assertEqual(_resolve_quality_str("medium"), "26")
        self.assertEqual(_resolve_quality_str(None, "19"), "19")

    def test_batch_save_download_and_zip_roundtrip(self):
        payload = b"fake-mp4-bytes-1234"
        saved_fname = None
        zip_fname = None
        try:
            save_res = self.client.post(
                "/api/batch/save-export",
                files={"file": ("raw.mp4", payload, "video/mp4")},
                data={"filename": "Week 25: #1? (Final)..mp4"},
            )
            self.assertEqual(save_res.status_code, 200)
            save_data = save_res.json()
            saved_fname = save_data["filename"]
            self.assertEqual(saved_fname, "Week 25 #1 (Final).mp4")

            dl_res = self.client.get(f"/api/download/{urllib.parse.quote(saved_fname)}")
            self.assertEqual(dl_res.status_code, 200)
            self.assertEqual(dl_res.content, payload)

            zip_res = self.client.post(
                "/api/batch/zip-exports",
                json={
                    "filenames": [saved_fname, saved_fname],
                    "zip_name": "My Batch: Test?.zip",
                },
            )
            self.assertEqual(zip_res.status_code, 200)
            zip_data = zip_res.json()
            self.assertEqual(zip_data["file_count"], 2)
            zip_fname = zip_data["zip_filename"]

            zip_dl_res = self.client.get(f"/api/download/{urllib.parse.quote(zip_fname)}")
            self.assertEqual(zip_dl_res.status_code, 200)
            with zipfile.ZipFile(io.BytesIO(zip_dl_res.content), "r") as zf:
                names = zf.namelist()
                self.assertEqual(len(names), 2)
                self.assertEqual(len(set(names)), 2)
                for n in names:
                    self.assertEqual(zf.read(n), payload)
        finally:
            for fname in (saved_fname, zip_fname):
                if fname:
                    fpath = os.path.join(EXPORTS_DIR, fname)
                    if os.path.exists(fpath):
                        os.remove(fpath)

    def test_font_library_discovery_and_staging(self):
        lib_res = self.client.get("/api/fonts/library")
        self.assertEqual(lib_res.status_code, 200)
        lib_data = lib_res.json()
        self.assertEqual(lib_data.get("status"), "success")
        counts = lib_data.get("counts", {})
        self.assertGreaterEqual(counts.get("builtin", 0), 7)
        families = lib_data.get("families", [])
        self.assertGreaterEqual(len(families), 7)

        external_fam = next(
            (f for f in families if f.get("source") in ("adobe_cc", "pc_system") and f.get("faces")),
            None,
        )
        if external_fam:
            first_face = external_fam["faces"][0]
            face_id = first_face["face_id"]
            file_res = self.client.get(f"/api/fonts/file/{face_id}")
            self.assertEqual(file_res.status_code, 200)
            self.assertIn(file_res.content[:4], (b"\x00\x01\x00\x00", b"OTTO", b"true"))

            staged_path = None
            try:
                stage_res = self.client.post(
                    "/api/fonts/stage",
                    json={
                        "font_family": external_fam["name"],
                        "font_weight": str(first_face.get("weight", "400")),
                        "font_style": str(first_face.get("style", "normal")),
                    },
                )
                self.assertEqual(stage_res.status_code, 200)
                stage_data = stage_res.json()
                self.assertTrue(stage_data.get("ass_font_name"))
                staged_path = stage_data.get("staged_path")
                if staged_path:
                    self.assertTrue(os.path.isfile(staged_path))

                ass_text = generate_ass_subtitle(
                    [],
                    {
                        "fontFamily": external_fam["name"],
                        "fontWeight": str(first_face.get("weight", "400")),
                        "fontStyle": str(first_face.get("style", "normal")),
                    },
                )
                self.assertIn(f"Style: MainStyle,{stage_data['ass_font_name']},", ass_text)
            finally:
                if staged_path and os.path.isfile(staged_path) and os.path.dirname(staged_path) == FONTS_DIR:
                    try:
                        os.remove(staged_path)
                    except OSError:
                        pass

    def test_inactive_opacity_ass_and_dom_parity(self):
        from dom_renderer import generate_state_html

        segments = [
            {
                "id": "seg-lux",
                "start": 0.0,
                "end": 1.2,
                "text": "Luxury Style",
                "words": [
                    {"id": "w1", "word": "Luxury", "start": 0.0, "end": 0.5},
                    {"id": "w2", "word": "Style", "start": 0.6, "end": 1.2},
                ],
                "measured_word_boxes": [
                    {"index": 0, "center_x": -60, "center_y": 0, "width": 100, "height": 40},
                    {"index": 1, "center_x": 60, "center_y": 0, "width": 100, "height": 40},
                ],
            }
        ]
        style = {
            "fontFamily": "Plus Jakarta Sans",
            "primaryColor": "#FFFFFF",
            "activeColor": "#FFFFFF",
            "inactiveOpacity": 35,
            "strokeEnabled": False,
            "strokeWidth": 0,
        }
        ass_text = generate_ass_subtitle(segments, style, video_width=1080, video_height=1920)
        # 35% opacity -> (1 - 0.35) * 255 = 166 = 0xA6 ASS alpha
        self.assertIn("\\alpha&HA6&", ass_text)

        html_out = generate_state_html(
            style,
            [
                {"text": "Luxury ", "active": True},
                {"text": "Style", "active": False},
            ],
            1080,
            1920,
            1.0,
        )
        self.assertIn("opacity: 0.35;", html_out)
        self.assertIn("opacity: 1.0;", html_out)

    def test_new_presets_font_color_shadow_and_pill_parity(self):
        import subprocess
        import imageio_ffmpeg
        from font_library import resolve_and_stage_font_for_render
        from dom_renderer import get_base64_fonts_css

        # 1. Static TTF weight resolution for new preset families
        cases = [
            (("Inter", "600", "normal"), "Inter SemiBold", 0),
            (("Inter", "700", "normal"), "Inter", -1),
            (("Montserrat", "600", "normal"), "Montserrat SemiBold", 0),
            (("Plus Jakarta Sans", "600", "normal"), "Plus Jakarta Sans SemiBold", 0),
            (("Plus Jakarta Sans", "700", "normal"), "Plus Jakarta Sans", -1),
            (("Outfit", "700", "normal"), "Outfit", -1),
        ]
        for args, expected_name, expected_bold in cases:
            res = resolve_and_stage_font_for_render(*args)
            self.assertEqual(res["ass_font_name"], expected_name, f"Mismatch for {args}")
            self.assertEqual(res["ass_bold_flag"], expected_bold, f"Bold flag mismatch for {args}")

        # 2. Headless Chrome DOM CSS embeds Inter & weight 600
        get_base64_fonts_css.cache_clear()
        fonts_css = get_base64_fonts_css()
        self.assertIn("font-family: 'Inter';", fonts_css)
        self.assertIn("font-weight: 600;", fonts_css)

        # 3. ASS generation parity for apple_keynote (Inter 600, frosted glass pill, soft shadow, fade + inactiveOpacity)
        segments = [
            {
                "id": "seg-apple",
                "start": 0.0,
                "end": 1.5,
                "text": "Apple Keynote",
                "words": [
                    {"id": "w1", "word": "Apple", "start": 0.0, "end": 0.7},
                    {"id": "w2", "word": "Keynote", "start": 0.8, "end": 1.5},
                ],
                "measured_word_boxes": [
                    {"index": 0, "center_x": -120, "center_y": 0, "width": 200, "height": 80},
                    {"index": 1, "center_x": 120, "center_y": 0, "width": 220, "height": 80},
                ],
            }
        ]
        apple_style = {
            "fontFamily": "Inter",
            "fontWeight": "600",
            "fontSize": 34,
            "textTransform": "none",
            "primaryColor": "#F5F5F7",
            "activeColor": "#FFFFFF",
            "inactiveOpacity": 85,
            "strokeEnabled": False,
            "strokeWidth": 0,
            "shadowEnabled": True,
            "shadowColor": "rgba(0,0,0,0.45)",
            "shadowBlur": 14,
            "shadowOffsetX": 0,
            "shadowOffsetY": 4,
            "backgroundEnabled": True,
            "backgroundColor": "#1C1C1E",
            "backgroundOpacity": 76,
            "backgroundPaddingX": 22,
            "backgroundPaddingY": 10,
            "borderRadius": 16,
            "backgroundBorderEnabled": True,
            "backgroundBorderWidth": 1,
            "backgroundBorderColor": "rgba(255,255,255,0.16)",
            "animationType": "fade",
            "positionX": 50,
            "positionY": 50,
        }
        ass_text = generate_ass_subtitle(segments, apple_style, video_width=1080, video_height=1920)
        self.assertIn("Style: MainStyle,Inter SemiBold,", ass_text)
        self.assertNotIn("Montserrat Black", ass_text)
        self.assertIn(",&H8C000000&,", ass_text)  # Respects rgba(0,0,0,0.45) shadow alpha
        self.assertIn("\\1c&H1E1C1C&\\1a&H3D&", ass_text)  # 6-digit pill BGR + explicit \1a
        self.assertIn("\\bord1\\3c&HFFFFFF&\\3a&HD6&", ass_text)  # 6-digit border BGR + explicit \3a
        self.assertNotIn("\\1c&H3D1E1C1C&", ass_text)
        self.assertIn("\\alpha&H26&\\4a&H9D&", ass_text)  # Inactive shadow stays softer than active shadow
        self.assertIn("}Apple", ass_text)  # Preserves mixed case when textTransform == 'none'

        # 4. Real 1-frame FFmpeg pixel check verifying translucent pill (neither solid black ~28 nor transparent 255)
        ff = imageio_ffmpeg.get_ffmpeg_exe()
        fd, ass_path = tempfile.mkstemp(suffix=".ass")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(ass_text)
            esc_ass = ass_path.replace("\\", "/").replace(":", "\\:")
            esc_fonts = FONTS_DIR.replace("\\", "/").replace(":", "\\:")
            raw = subprocess.check_output(
                [
                    ff,
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=white:s=1080x1920:d=0.1",
                    "-vf",
                    f"ass='{esc_ass}':fontsdir='{esc_fonts}'",
                    "-ss",
                    "0.05",
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ],
                timeout=15,
            )
            # Sample pill background inside gap between the two word boxes (center (540, 960))
            idx = (960 * 1080 + 540) * 3
            pill_rgb = list(raw[idx : idx + 3])
            for ch in pill_rgb:
                self.assertGreaterEqual(ch, 55, f"Pill rendered too opaque/black: {pill_rgb}")
                self.assertLessEqual(ch, 115, f"Pill failed to render or too transparent: {pill_rgb}")
        finally:
            if os.path.exists(ass_path):
                os.remove(ass_path)

    def test_luxury_opacity_smooth_spotlight_crossfade(self):
        """Luxury Opacity Spotlight & smooth fade presets crossfade both in and out smoothly."""
        luxury_style = {
            "presetId": "luxury_opacity",
            "fontFamily": "Plus Jakarta Sans",
            "fontWeight": "600",
            "fontSize": 32,
            "primaryColor": "#FFFFFF",
            "activeColor": "#FFFFFF",
            "inactiveOpacity": 35,
            "strokeEnabled": False,
            "shadowEnabled": True,
            "shadowColor": "rgba(0,0,0,0.6)",
            "animationType": "fade",
            "textTransform": "none",
            "position": "bottom",
            "yOffset": 18,
            "letterSpacing": 0.4,
            "lineHeight": 1.32,
        }
        segments_with_boxes = [
            {
                "id": "seg-lux",
                "text": "Silent luxury",
                "start": 0.0,
                "end": 1.2,
                "words": [
                    {"id": "w0", "word": "Silent", "start": 0.0, "end": 0.55},
                    {"id": "w1", "word": "luxury", "start": 0.55, "end": 1.15},
                ],
                "measured_word_boxes": [
                    {"word": "Silent", "start": 0.0, "end": 0.55, "center_x": 450, "center_y": 1500, "width": 180, "height": 56},
                    {"word": "luxury", "start": 0.55, "end": 1.15, "center_x": 650, "center_y": 1500, "width": 190, "height": 56},
                ],
            }
        ]
        ass_lux = generate_ass_subtitle(segments_with_boxes, luxury_style, 1080, 1920, 1080.0)
        # Word 0 starts at 35% opacity (\1a&HA6&) and fades smoothly up to 100% (\1a&H00&) over 160ms
        self.assertIn("\\1a&HA6&", ass_lux)
        self.assertIn("\\t(0,160,\\1a&H00&", ass_lux)
        # When word 1 becomes active, word 0 smoothly fades back down to 35% opacity over 160ms
        self.assertIn("\\t(0,160,\\1a&HA6&\\3a&HA6&", ass_lux)

        # Dual-color crossfade (quiet_luxury): primaryColor <-> activeColor
        quiet_style = {
            **luxury_style,
            "presetId": "quiet_luxury",
            "primaryColor": "#FAF6F0",
            "activeColor": "#D4AF37",
            "inactiveOpacity": 42,
        }
        ass_quiet = generate_ass_subtitle(segments_with_boxes, quiet_style, 1080, 1920, 1080.0)
        self.assertIn("\\c&HF0F6FA&\\t(0,160,\\c&H37AFD4&)", ass_quiet)
        self.assertIn("\\c&H37AFD4&", ass_quiet)
        self.assertIn("\\t(0,160,\\c&HF0F6FA&", ass_quiet)

        # Fallback line-stream mode (no measured_word_boxes) also emits fade-in and fade-out tail tags
        segments_no_boxes = [
            {
                "id": "seg-lux-nobox",
                "text": "Silent luxury",
                "start": 0.0,
                "end": 1.2,
                "words": [
                    {"id": "w0", "word": "Silent", "start": 0.0, "end": 0.55},
                    {"id": "w1", "word": "luxury", "start": 0.55, "end": 1.15},
                ],
            }
        ]
        ass_fallback = generate_ass_subtitle(segments_no_boxes, quiet_style, 1080, 1920, 1080.0)
        self.assertIn("\\c&HF0F6FA&\\t(0,160,\\c&H37AFD4&)", ass_fallback)
        self.assertIn("\\t(0,160,\\c&HF0F6FA&", ass_fallback)

        # Apple Product Film (apple_minimal): 45% opacity (\1a&H8C&) crossfades smoothly up/down
        apple_minimal_style = {
            **luxury_style,
            "presetId": "apple_minimal",
            "fontWeight": "700",
            "inactiveOpacity": 45,
        }
        ass_apple_min = generate_ass_subtitle(segments_with_boxes, apple_minimal_style, 1080, 1920, 1080.0)
        self.assertIn("\\1a&H8C&", ass_apple_min)
        self.assertIn("\\t(0,160,\\1a&H00&", ass_apple_min)
        self.assertIn("\\t(0,160,\\1a&H8C&\\3a&H8C&", ass_apple_min)

    def test_pill_border_radius_clamps_to_capsule_in_ass(self):
        base_style = {
            "presetId": "minimal",
            "fontFamily": "Inter",
            "fontSize": 32,
            "primaryColor": "#FFFFFF",
            "activeColor": "#FFFFFF",
            "backgroundEnabled": True,
            "backgroundColor": "#1c1c1e",
            "backgroundOpacity": 88,
            "backgroundPaddingX": 18,
            "backgroundPaddingY": 10,
            "borderRadius": 999,
        }
        segments = [
            {
                "id": "seg-pill",
                "text": "Capsule Pill",
                "start": 0.0,
                "end": 1.0,
                "measured_word_boxes": [
                    {"index": 0, "word": "Capsule", "center_x": -70, "center_y": 0, "width": 120, "height": 52},
                    {"index": 1, "word": "Pill", "center_x": 70, "center_y": 0, "width": 80, "height": 52},
                ],
                "words": [
                    {"id": "w0", "word": "Capsule", "start": 0.0, "end": 0.5},
                    {"id": "w1", "word": "Pill", "start": 0.5, "end": 1.0},
                ],
            }
        ]
        ass_999 = generate_ass_subtitle(segments, base_style, 1080, 1920, 1080.0)
        ass_500 = generate_ass_subtitle(segments, {**base_style, "borderRadius": 500}, 1080, 1920, 1080.0)
        ass_0 = generate_ass_subtitle(segments, {**base_style, "borderRadius": 0}, 1080, 1920, 1080.0)
        self.assertIn("\\p1", ass_999)
        self.assertEqual(ass_999, ass_500)
        self.assertNotEqual(ass_999, ass_0)

    def test_multi_clip_trim_filter_and_ffmpeg_render(self):
        import subprocess
        import imageio_ffmpeg

        # Unedited single full-length clip returns None (fast path preserved)
        self.assertIsNone(normalize_export_clips([{"sourceStart": 0.0, "sourceEnd": 3.0}], 3.0))
        self.assertIsNone(normalize_export_clips([], 3.0))

        clips = normalize_export_clips(
            [{"sourceStart": 0.2, "sourceEnd": 1.0}, {"sourceStart": 1.8, "sourceEnd": 2.6}],
            3.0,
        )
        self.assertEqual(clips, [(0.2, 1.0), (1.8, 2.6)])

        input_args, filters, v_lbl, a_lbl = _build_multi_clip_inputs_and_filter(
            "dummy.mp4", clips, has_video=True, has_audio=True
        )
        joined = "; ".join(filters)
        self.assertIn("afade=t=out:st=0.792:d=0.008", joined)
        self.assertIn("afade=t=in:st=0:d=0.008", joined)
        self.assertIn("concat=n=2:v=1:a=1[trimmed_v][trimmed_a]", joined)
        self.assertEqual(v_lbl, "trimmed_v")
        self.assertEqual(a_lbl, "trimmed_a")
        self.assertGreaterEqual(input_args.count("-i"), 2)

        # Silent source safety: no :a stream pads emitted when has_audio=False
        _, silent_filters, s_v, s_a = _build_multi_clip_inputs_and_filter(
            "dummy.mp4", clips, has_video=True, has_audio=False
        )
        self.assertIsNone(s_a)
        self.assertEqual(s_v, "trimmed_v")
        self.assertIn("concat=n=2:v=1:a=0[trimmed_v]", "; ".join(silent_filters))

        # End-to-end FFmpeg multi-clip render verification with synthesized 3s MP4 + 440Hz sine audio
        ff = imageio_ffmpeg.get_ffmpeg_exe()
        with tempfile.TemporaryDirectory() as tmpdir:
            src_mp4 = os.path.join(tmpdir, "src_3s.mp4")
            out_mp4 = os.path.join(tmpdir, "trimmed_out.mp4")
            subprocess.run(
                [
                    ff, "-y",
                    "-f", "lavfi", "-i", "color=c=navy:s=320x240:r=30:d=3.0",
                    "-f", "lavfi", "-i", "sine=frequency=440:duration=3.0",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-shortest", src_mp4,
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            render_captioned_video(
                source_video_path=src_mp4,
                output_video_path=out_mp4,
                segments=[
                    {
                        "id": "seg-t",
                        "text": "Trimmed Test",
                        "start": 0.1,
                        "end": 1.4,
                        "words": [
                            {"id": "wt1", "word": "Trimmed", "start": 0.1, "end": 0.7},
                            {"id": "wt2", "word": "Test", "start": 0.7, "end": 1.4},
                        ],
                    }
                ],
                style={
                    "presetId": "default",
                    "fontFamily": "Inter",
                    "fontSize": 32,
                    "primaryColor": "#FFFFFF",
                    "activeColor": "#00FF66",
                },
                video_width=320,
                video_height=240,
                video_duration=1.6,
                encoder_mode="cpu",
                target_fps=30.0,
                video_quality="crf26",
                video_clips=[{"sourceStart": 0.2, "sourceEnd": 1.0}, {"sourceStart": 1.8, "sourceEnd": 2.6}],
            )

            self.assertTrue(os.path.isfile(out_mp4))
            out_dur, _out_fps, out_has_audio = get_video_stream_info(out_mp4)
            self.assertTrue(out_has_audio)
            self.assertLess(abs(out_dur - 1.6), 0.25)


if __name__ == "__main__":
    unittest.main()
