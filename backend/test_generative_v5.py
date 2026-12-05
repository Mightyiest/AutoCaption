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
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import imageio_ffmpeg

import font_library
import generative_renderer
import hybrid_headless_renderer
import mcp_server
import project_store
import sfx_synthesizer


def _create_test_mp4(
    path: str,
    duration: float = 1.5,
    width: int = 540,
    height: int = 960,
    fps: int = 12,
    color: str = "#E2E8F0",
    with_audio: bool = True,
) -> None:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ff, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", f"color=c={color}:s={width}x{height}:r={fps}:d={duration}",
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


def _create_large_png(path: str, width: int = 3000, height: int = 1500) -> None:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run(
        [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"color=c=#1E293B:s={width}x{height}:d=0.1",
            "-frames:v", "1", path,
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )


class TestGenerativeSceneV5(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_v5_test_")
        self.projects_dir = os.path.join(self.tmp_dir, "projects")
        os.makedirs(self.projects_dir, exist_ok=True)
        self.p_patch = mock.patch.object(project_store, "PROJECTS_DIR", self.projects_dir)
        self.p_patch.start()

    def tearDown(self):
        self.p_patch.stop()
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def _create_linked_project(self, color: str = "#111827", with_audio: bool = True) -> dict:
        vid_path = os.path.join(self.tmp_dir, "source.mp4")
        _create_test_mp4(vid_path, duration=1.5, width=540, height=960, fps=12, color=color, with_audio=with_audio)
        proj = project_store.create_project_from_video_path(vid_path, title="v5 Test Reel")
        proj["segments"] = [
            {
                "id": "seg-0",
                "start": 0.1,
                "end": 1.3,
                "text": "HELLO WORLD",
                "words": [
                    {"word": "HELLO", "start": 0.1, "end": 0.65},
                    {"word": "WORLD", "start": 0.65, "end": 1.3},
                ],
            }
        ]
        return project_store.save_project(proj)

    def test_vendor_runtime_and_font_faces_css(self):
        gsap_path = os.path.join(generative_renderer.VENDOR_DIR, "gsap.min.js")
        ac_path = os.path.join(generative_renderer.VENDOR_DIR, "ac-runtime.js")
        self.assertTrue(os.path.isfile(gsap_path))
        self.assertTrue(os.path.isfile(ac_path))
        gsap_size = os.path.getsize(gsap_path)
        self.assertGreater(gsap_size, 50000)
        with open(gsap_path, "r", encoding="utf-8", errors="replace") as f:
            gsap_txt = f.read()
        self.assertIn("gsap", gsap_txt)
        self.assertIn("timeline", gsap_txt)
        self.assertIn("ticker", gsap_txt)

        css = font_library.build_font_faces_css(["Montserrat", "Inter"])
        self.assertIn("font-display: block;", css)
        self.assertIn("/static/fonts/Montserrat-", css)
        self.assertIn("font-family: 'Montserrat';", css)

    def test_sfx_cues_and_word_energy_context(self):
        out_wav = os.path.join(self.tmp_dir, "cues.wav")
        res = sfx_synthesizer.generate_sfx_wav(
            {
                "cutSfxEnabled": True,
                "masterGain": 0.5,
                "cues": [
                    {"time": 0.15, "sfx": ["whoosh", "pop"]},
                    {"time": 0.80, "sfx": ["tick"]},
                ],
            },
            duration=1.5,
            out_path=out_wav,
        )
        self.assertEqual(res, out_wav)
        self.assertTrue(os.path.isfile(out_wav))
        with wave.open(out_wav, "rb") as wf:
            self.assertEqual(wf.getframerate(), 48000)
            self.assertEqual(wf.getnchannels(), 2)
            pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype="<i2")
            self.assertGreater(int(np.max(np.abs(pcm))), 500)

        proj = self._create_linked_project(with_audio=True)
        ctx = mcp_server.get_director_context(proj["id"])
        self.assertEqual(ctx["vendorLibraries"], ["/vendor/gsap.min.js", "/vendor/ac-runtime.js", "/vendor/ac-motion.js"])
        self.assertIn("safeZones", ctx)
        self.assertEqual(len(ctx["words"]), 2)
        self.assertEqual([w["index"] for w in ctx["words"]], [0, 1])
        self.assertTrue(all(0.0 <= w["energy"] <= 1.0 for w in ctx["words"]))
        self.assertGreater(max(w["energy"] for w in ctx["words"]), 0.0)

    def test_cdp_transparency_and_deterministic_seeking(self):
        proj = self._create_linked_project()
        pdir = project_store.get_project_dir(proj["id"])
        os.makedirs(pdir, exist_ok=True)
        scene_path = os.path.join(pdir, "scene.html")

        html_src = """<!doctype html>
<html>
<head>
<style>
  html, body { margin: 0; overflow: hidden; background: transparent; }
  @keyframes slideBar {
    from { transform: translateX(0px); }
    to   { transform: translateX(220px); }
  }
  #css-bar {
    position: absolute;
    left: 60px;
    top: 320px;
    width: 120px;
    height: 44px;
    background: #38BDF8;
    animation: slideBar 1s linear forwards;
  }
  #gsap-card {
    position: absolute;
    left: 60px;
    top: 420px;
    width: 240px;
    padding: 16px 20px;
    background: #0F172A;
    color: #FFFFFF;
    font-family: 'Montserrat', sans-serif;
    font-size: 32px;
    font-weight: 800;
  }
</style>
<script src="/vendor/gsap.min.js"></script>
<script src="/vendor/ac-runtime.js"></script>
</head>
<body>
  <div id="css-bar"></div>
  <div id="gsap-card">LOCKED</div>
  <script>
    let TL = null;
    window.initScene = async (ctx) => {
      TL = gsap.timeline({ paused: true });
      TL.fromTo("#gsap-card", { x: 0 }, { x: 180, duration: 1.0, ease: "none" }, 0);
    };
    window.renderAt = (t, state) => {
      acRuntime.seekTime(t);
      if (TL) TL.seek(t, false);
    };
  </script>
</body>
</html>"""
        with open(scene_path, "w", encoding="utf-8") as f:
            f.write(html_src)

        ctx = generative_renderer._build_scene_context(proj)
        server, port = generative_renderer._start_scene_server(pdir, scene_path, ctx)
        try:
            url = f"http://127.0.0.1:{port}/scene/__host.html"
            with generative_renderer._CDPBrowserSession(url, 540, 960) as session:
                png_05_a, _ = session.render_frame_png(0.5)
                png_01, _ = session.render_frame_png(0.1)
                png_05_b, _ = session.render_frame_png(0.5)
        finally:
            server.shutdown()
            server.server_close()

        arr_a = generative_renderer._decode_png_rgba(png_05_a)
        arr_b = generative_renderer._decode_png_rgba(png_05_b)
        arr_01 = generative_renderer._decode_png_rgba(png_01)

        # Real transparency at empty corner pixel
        self.assertEqual(int(arr_a[10, 10, 3]), 0)
        # Opaque pixels exist on animated card & bar
        self.assertGreater(int(np.sum(arr_a[:, :, 3] == 255)), 5000)
        # Out-of-order deterministic seeking (0.5 -> 0.1 -> 0.5 produces identical pixels)
        self.assertTrue(np.array_equal(arr_a, arr_b))
        self.assertFalse(np.array_equal(arr_a, arr_01))

    def test_layout_linter_catches_defects_and_passes_clean_scene(self):
        # Bright video frame so #CBD5E1 without dark backdrop fails WCAG 4.5:1
        proj = self._create_linked_project(color="#F8FAFC")
        bad_html_path = os.path.join(self.tmp_dir, "bad_scene.html")
        with open(bad_html_path, "w", encoding="utf-8") as f:
            f.write("""<!doctype html>
<html><head><style>
  html, body { margin:0; overflow:hidden; background:transparent; }
  .tiny-top { position:absolute; left:60px; top:20px; font-size:14px; color:#CBD5E1; font-family:Montserrat,sans-serif; }
  .face-hit { position:absolute; left:120px; top:320px; width:160px; height:80px; background:#0F172A; color:#FFFFFF; font-size:32px; }
</style></head>
<body>
  <div class="tiny-top">TOO SMALL & TOP UNSAFE & LOW CONTRAST</div>
  <div class="face-hit">FACE HIT</div>
  <script>window.renderAt = () => {};</script>
</body></html>""")

        bad_res = mcp_server.apply_generative_scene(
            project_id=proj["id"],
            html_file_path=bad_html_path,
            fonts=["Montserrat"],
            subject_zones=[{"t0": 0.0, "t1": 2.0, "box": [100, 300, 200, 200]}],
            enable=True,
            run_smoke_check=True,
        )
        smoke_bad = bad_res["smoke_check"]
        self.assertFalse(smoke_bad["ok"])
        joined = "\n".join(smoke_bad["errors"])
        self.assertIn("floor", joined)
        self.assertIn("safe zone", joined)
        self.assertIn("WCAG contrast", joined)
        self.assertIn("subjectZone", joined)

        # Register an oversized asset and verify downscaling + ./assets/<id>.png resolution
        big_img = os.path.join(self.tmp_dir, "big_plate.png")
        _create_large_png(big_img, width=3000, height=1500)
        reg = mcp_server.register_scene_asset(proj["id"], "studio_plate", big_img, role="plate", description="Slate plate")
        self.assertEqual(reg["url"], "./assets/studio_plate.png")
        self.assertEqual(max(reg["width"], reg["height"]), 2048)

        # Clean scene using ./assets/studio_plate.png, >=22px (540/1080 * 44), high contrast, inside safe zone, outside subjectZone
        clean_html_path = os.path.join(self.tmp_dir, "clean_scene.html")
        with open(clean_html_path, "w", encoding="utf-8") as f:
            f.write("""<!doctype html>
<html><head><style>
  html, body { margin:0; overflow:hidden; background:transparent; }
  .card {
    position:absolute; left:54px; top:600px; width:360px; padding:18px;
    background:#0F172A; color:#FFFFFF; font-family:'Montserrat',sans-serif; font-size:32px; font-weight:800;
  }
  .plate { position:absolute; left:54px; top:560px; width:360px; height:24px; object-fit:cover; }
</style></head>
<body>
  <img class="plate" src="./assets/studio_plate.png" alt="plate" />
  <div class="card" id="cap">HELLO WORLD</div>
  <script>
    window.initScene = async (ctx) => {
      await document.fonts.load('800 32px "Montserrat"');
      await document.fonts.ready;
    };
    window.renderAt = (t) => {
      acRuntime.seekTime(t);
    };
  </script>
</body></html>""")

        clean_res = mcp_server.apply_generative_scene(
            project_id=proj["id"],
            html_file_path=clean_html_path,
            fonts=["Montserrat"],
            sfx_cues=[{"time": 0.1, "sfx": ["pop"]}],
            subject_zones=[{"t0": 0.0, "t1": 2.0, "box": [100, 220, 200, 200]}],
            enable=True,
            run_smoke_check=True,
        )
        self.assertTrue(clean_res["smoke_check"]["ok"], f"Unexpected lint errors: {clean_res['smoke_check']['errors']}")
        # Must NOT mutate style.layoutMode
        loaded = project_store.require_project(proj["id"])
        self.assertNotEqual((loaded.get("style") or {}).get("layoutMode"), "generative")

        # list_projects reflects hasGenerativeScene
        listed = project_store.list_projects()
        match = next(p for p in listed if p["id"] == proj["id"])
        self.assertTrue(match["hasGenerativeScene"])

        # Contact sheets: source, grid (+ hero), transition
        src_sheet = mcp_server.contact_sheet(proj["id"], overlay=False, cols=2, rows=2)
        self.assertTrue(os.path.isfile(src_sheet["path"]))
        self.assertTrue(src_sheet["path"].endswith("source_sheet.png"))

        grid_sheet = mcp_server.contact_sheet(proj["id"], overlay=True, mode="grid", cols=2, rows=2, hero_timestamps=[0.5])
        self.assertTrue(os.path.isfile(grid_sheet["path"]))
        self.assertEqual(len(grid_sheet["hero_paths"]), 1)
        self.assertTrue(os.path.isfile(grid_sheet["hero_paths"][0]))

        trans_sheet = mcp_server.contact_sheet(proj["id"], overlay=True, mode="transition", around_t=0.5, step_frames=2)
        self.assertTrue(os.path.isfile(trans_sheet["path"]))
        self.assertEqual(len(trans_sheet["timestamps"]), 8)

    def test_linter_probes_a_b_c_surface_scrim_cutaway_svg(self):
        # Bright #F8FAFC video so dark text over light surface and white text over dark gradient scrim both rely on backing
        proj = self._create_linked_project(color="#F8FAFC")

        # Create a warm paper #F4EFE6 PNG surface asset
        paper_img = os.path.join(self.tmp_dir, "paper_surface.png")
        ff = imageio_ffmpeg.get_ffmpeg_exe()
        subprocess.run(
            [
                ff, "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=#F4EFE6:s=420x120:d=0.1",
                "-frames:v", "1", paper_img,
            ],
            check=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        mcp_server.register_scene_asset(proj["id"], "paper_surface", paper_img, role="surface", description="Warm paper")

        # Probe A + B + C clean scene:
        # - t=0.25: full-frame opaque .cutaway covers subjectZone [120,200,240,240] (Probe B)
        # - t=1.00: passthrough with #111111 text over ./assets/paper_surface.png <img> (Probe A1),
        #           #FFFFFF text over CSS linear-gradient dark scrim (Probe A2),
        #           and full-viewport <svg> drawing only at y=760 outside subjectZone (Probe C)
        clean_probes_html = os.path.join(self.tmp_dir, "probes_clean.html")
        with open(clean_probes_html, "w", encoding="utf-8") as f:
            f.write("""<!doctype html>
<html><head><style>
  html, body { margin:0; overflow:hidden; background:transparent; }
  .cutaway { position:absolute; inset:0; background:#F4EFE6; display:none; }
  .cutaway-title { position:absolute; left:60px; top:300px; font-size:36px; font-weight:800; color:#111111; font-family:Montserrat,sans-serif; }
  .passthrough { position:absolute; inset:0; display:none; }
  .paper-wrap { position:absolute; left:54px; top:520px; width:400px; height:90px; }
  .paper-img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
  .ink-text { position:relative; padding:18px 24px; font-size:30px; font-weight:800; color:#111111; font-family:Montserrat,sans-serif; }
  .scrim-text {
    position:absolute; left:54px; top:635px; box-sizing:border-box; width:380px; padding:16px 22px;
    background:linear-gradient(180deg, rgba(15,23,42,0.92), rgba(15,23,42,0.96));
    color:#FFFFFF; font-size:28px; font-weight:700; font-family:Montserrat,sans-serif;
  }
  svg.hud { position:absolute; inset:0; width:540px; height:960px; pointer-events:none; }
</style></head>
<body>
  <div class="cutaway" id="cut">
    <div class="cutaway-title">FULL TAKEOVER</div>
  </div>
  <div class="passthrough" id="pass">
    <svg class="hud" viewBox="0 0 540 960">
      <rect x="54" y="760" width="380" height="24" fill="#0F172A"></rect>
    </svg>
    <div class="paper-wrap">
      <img class="paper-img" src="./assets/paper_surface.png" alt="paper" />
      <div class="ink-text">INK ON PAPER</div>
    </div>
    <div class="scrim-text">WHITE ON SCRIM</div>
  </div>
  <script>
    window.renderAt = (t) => {
      acRuntime.seekTime(t);
      const isCut = t < 0.6;
      document.getElementById("cut").style.display = isCut ? "block" : "none";
      document.getElementById("pass").style.display = isCut ? "none" : "block";
    };
  </script>
</body></html>""")

        mcp_server.apply_generative_scene(
            project_id=proj["id"],
            html_file_path=clean_probes_html,
            fonts=["Montserrat"],
            subject_zones=[{"t0": 0.0, "t1": 1.5, "box": [120, 200, 240, 240]}],
            enable=True,
            run_smoke_check=False,
        )
        res_clean = generative_renderer.run_scene_smoke_and_lint(proj["id"], sample_timestamps=[0.25, 1.0])
        self.assertTrue(res_clean["ok"], f"False-positive lint errors: {res_clean['errors']}")
        self.assertTrue(res_clean["lint"]["frames"][0]["isCutaway"])
        self.assertFalse(res_clean["lint"]["frames"][1]["isCutaway"])

        # Probe C negative check: full-viewport <svg> drawing an opaque rect INSIDE subjectZone must still be caught
        svg_hit_html = os.path.join(self.tmp_dir, "probe_c_hit.html")
        with open(svg_hit_html, "w", encoding="utf-8") as f:
            f.write("""<!doctype html>
<html><head><style>
  html, body { margin:0; overflow:hidden; background:transparent; }
  svg.hud { position:absolute; inset:0; width:540px; height:960px; }
</style></head>
<body>
  <svg class="hud" viewBox="0 0 540 960">
    <rect x="140" y="220" width="180" height="180" fill="#0F172A"></rect>
  </svg>
  <script>window.renderAt = (t) => acRuntime.seekTime(t);</script>
</body></html>""")
        mcp_server.apply_generative_scene(
            project_id=proj["id"],
            html_file_path=svg_hit_html,
            subject_zones=[{"t0": 0.0, "t1": 1.5, "box": [120, 200, 240, 240]}],
            enable=True,
            run_smoke_check=False,
        )
        res_hit = generative_renderer.run_scene_smoke_and_lint(proj["id"], sample_timestamps=[0.5])
        self.assertFalse(res_hit["ok"])
        self.assertIn("Opaque <svg> overlaps subjectZone", "\n".join(res_hit["errors"]))

    def test_draft_render_with_sfx_and_auto_fallback(self):
        # Silent source video so SFX muxing proves audio stream comes from sfx_cues
        proj = self._create_linked_project(color="#0F172A", with_audio=False)
        clean_html = os.path.join(self.tmp_dir, "render_scene.html")
        with open(clean_html, "w", encoding="utf-8") as f:
            f.write("""<!doctype html>
<html><head><style>
  html, body { margin:0; overflow:hidden; background:transparent; }
  .pill { position:absolute; left:40px; top:300px; padding:12px 18px; background:#0F172A; color:#F8FAFC; font-size:28px; font-family:Montserrat,sans-serif; }
</style></head>
<body>
  <div class="pill" id="w">HELLO</div>
  <script>
    let CTX = null;
    window.initScene = (ctx) => { CTX = ctx; };
    window.renderAt = (t) => {
      acRuntime.seekTime(t);
      const w = acRuntime.getWordAt(CTX, t);
      document.getElementById("w").textContent = w ? (w.word ?? w.text) : "READY";
    };
  </script>
</body></html>""")

        mcp_server.apply_generative_scene(
            project_id=proj["id"],
            html_file_path=clean_html,
            fonts=["Montserrat"],
            sfx_cues=[{"time": 0.2, "sfx": ["whoosh", "pop"]}],
            enable=True,
            run_smoke_check=False,
        )

        draft_out = os.path.join(self.tmp_dir, "draft_v5.mp4")
        res = mcp_server.render_project(
            project_id=proj["id"],
            engine="auto",
            draft=True,
            output_path=draft_out,
            encoder_mode="cpu",
            target_fps=8,
        )
        self.assertEqual(res["engine"], "generative")
        self.assertTrue(res["draft"])
        self.assertTrue(res["sfx_applied"])
        self.assertTrue(res["has_audio"])
        self.assertEqual(res["width"], 270)
        self.assertEqual(res["height"], 480)
        self.assertTrue(os.path.isfile(draft_out))

        # Test engine="auto" fallback to v4 hybrid when generative raises
        fb_out = os.path.join(self.tmp_dir, "fallback_v4.mp4")
        loaded = project_store.require_project(proj["id"])
        with mock.patch.object(hybrid_headless_renderer, "render_generative_video", side_effect=RuntimeError("cdp boom")):
            fb_res = hybrid_headless_renderer.render_video_headless(
                source_video_path=loaded["resolved_source_path"],
                output_video_path=fb_out,
                segments=loaded["segments"],
                style=loaded["style"],
                engine="auto",
                encoder_mode="cpu",
                generative_scene=loaded["generativeScene"],
                project_id=loaded["id"],
            )
        self.assertEqual(fb_res["engine"], "hybrid")
        self.assertEqual(fb_res["fallback_from"], "generative")
        self.assertIn("cdp boom", fb_res["fallback_error"])
        self.assertTrue(os.path.isfile(fb_out))

        # delete_project removes both JSON and projects/<pid>/ directory
        pdir = project_store.get_project_dir(proj["id"])
        self.assertTrue(os.path.isdir(pdir))
        self.assertTrue(project_store.delete_project(proj["id"]))
        self.assertFalse(os.path.isdir(pdir))


if __name__ == "__main__":
    unittest.main()
