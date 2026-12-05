import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import imageio_ffmpeg

import generative_renderer
import hybrid_headless_renderer
import hyperframes_renderer
import mcp_server
import project_store


def _create_test_mp4(
    path: str,
    duration: float = 1.5,
    width: int = 540,
    height: int = 960,
    fps: int = 30,
    with_audio: bool = True,
    source_filter: str = "testsrc2",
) -> None:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    if source_filter == "testsrc2":
        v_input = f"testsrc2=s={width}x{height}:r={fps}:d={duration}"
    else:
        v_input = f"color=c={source_filter}:s={width}x{height}:r={fps}:d={duration}"
    cmd = [
        ff, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", v_input,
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


def _create_test_png(path: str, width: int = 640, height: int = 360, color: str = "#1E293B") -> None:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run(
        [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", f"color=c={color}:s={width}x{height}:d=0.1",
            "-frames:v", "1", path,
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )


def _extract_frame_png(video_path: str, timestamp: float, out_png_path: str) -> None:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run(
        [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-ss", f"{max(0.0, float(timestamp)):.3f}",
            "-i", video_path,
            "-frames:v", "1",
            out_png_path,
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )


class TestHyperFramesV6(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="autocaption_v6_test_")
        self.projects_dir = os.path.join(self.tmp_dir, "projects")
        os.makedirs(self.projects_dir, exist_ok=True)
        self.p_patch = mock.patch.object(project_store, "PROJECTS_DIR", self.projects_dir)
        self.p_patch.start()

    def tearDown(self):
        self.p_patch.stop()
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def _create_linked_project(
        self,
        *,
        duration: float = 1.5,
        width: int = 540,
        height: int = 960,
        fps: int = 30,
        with_audio: bool = True,
        source_filter: str = "testsrc2",
    ) -> dict:
        vid_path = os.path.join(self.tmp_dir, "source.mp4")
        _create_test_mp4(
            vid_path,
            duration=duration,
            width=width,
            height=height,
            fps=fps,
            with_audio=with_audio,
            source_filter=source_filter,
        )
        proj = project_store.create_project_from_video_path(vid_path, title="v6 HyperFrames Test")
        proj["segments"] = [
            {
                "id": "seg-0",
                "start": 0.05,
                "end": 0.72,
                "text": "HELLO STUDIO",
                "words": [
                    {"word": "HELLO", "start": 0.05, "end": 0.36},
                    {"word": "STUDIO", "start": 0.36, "end": 0.72},
                ],
            },
            {
                "id": "seg-1",
                "start": 0.75,
                "end": 1.42,
                "text": "MOTION V6",
                "words": [
                    {"word": "MOTION", "start": 0.75, "end": 1.08},
                    {"word": "V6", "start": 1.08, "end": 1.42},
                ],
            },
        ]
        return project_store.save_project(proj)

    def test_hyperframes_env_and_cli_discovery(self):
        env = hyperframes_renderer.check_hyperframes_env()
        self.assertTrue(env["available"], f"HyperFrames not available: {env}")
        self.assertTrue(env["doctor_ok"], f"HyperFrames doctor failed: {env.get('doctor_output')}")
        self.assertIsInstance(env["cli"], list)
        self.assertGreaterEqual(len(env["cli"]), 1)
        for part in env["cli"]:
            self.assertTrue(os.path.isfile(part), f"CLI path does not exist: {part}")
        self.assertTrue(bool(env["version"]))

    def test_workspace_scaffold_fonts_and_sync_context(self):
        proj = self._create_linked_project(duration=1.5, width=540, height=960, fps=30, with_audio=True)
        pid = proj["id"]

        fake_png = os.path.join(self.tmp_dir, "plate_src.png")
        _create_test_png(fake_png, width=640, height=360, color="#0F172A")
        reg = mcp_server.register_scene_asset(
            project_id=pid,
            asset_id="hero_plate",
            file_path=fake_png,
            role="plate",
            description="Test plate asset",
        )
        self.assertEqual(reg["status"], "registered")

        init_res = mcp_server.init_hyperframes_project(
            project_id=pid,
            fonts=["Montserrat", "JetBrains Mono"],
            target_fps=60,
        )
        ws_dir = init_res["workspace_dir"]
        self.assertTrue(os.path.isdir(ws_dir))

        hf_json = os.path.join(ws_dir, "hyperframes.json")
        index_html = os.path.join(ws_dir, "index.html")
        ctx_json = os.path.join(ws_dir, "assets", "director_context.json")
        ctx_js = os.path.join(ws_dir, "assets", "director_context.js")
        fonts_css = os.path.join(ws_dir, "assets", "fonts", "fonts.css")
        media_png = os.path.join(ws_dir, "assets", "media", "hero_plate.png")
        src_video = os.path.join(ws_dir, "assets", "source_video.mp4")

        for req_path in (hf_json, index_html, ctx_json, ctx_js, fonts_css, media_png, src_video):
            self.assertTrue(os.path.isfile(req_path), f"Missing expected workspace file: {req_path}")

        for vname in ("gsap.min.js", "ac-runtime.min.js", "ac-motion.js", "ac-hf-bridge.js"):
            vp = os.path.join(ws_dir, "assets", "vendor", vname)
            self.assertTrue(os.path.isfile(vp), f"Missing staged vendor file: {vp}")

        with open(ctx_js, "r", encoding="utf-8") as f:
            ctx_js_txt = f.read().strip()
        self.assertTrue(ctx_js_txt.startswith("window.__AC_CTX__ = "))
        parsed_ctx = json.loads(ctx_js_txt[len("window.__AC_CTX__ = ") :].rstrip(";"))
        self.assertEqual(parsed_ctx["project_id"], pid)
        self.assertEqual(len(parsed_ctx["words"]), 4)
        self.assertEqual([w["index"] for w in parsed_ctx["words"]], [0, 1, 2, 3])
        self.assertTrue(all("energy" in w for w in parsed_ctx["words"]))
        self.assertGreater(max(float(w["energy"]) for w in parsed_ctx["words"]), 0.0)

        with open(fonts_css, "r", encoding="utf-8") as f:
            css_txt = f.read()
        self.assertIn("Montserrat", css_txt)
        self.assertIn("JetBrains Mono", css_txt)
        font_files = [
            fn for fn in os.listdir(os.path.join(ws_dir, "assets", "fonts"))
            if fn.lower().endswith((".ttf", ".otf", ".woff2"))
        ]
        self.assertGreaterEqual(len(font_files), 2)

    def test_auto_routing_precedence_and_fallback(self):
        proj = self._create_linked_project(duration=1.2, width=540, height=960, fps=24, with_audio=True)
        pid = proj["id"]

        # Enable generativeScene first
        gen_html = os.path.join(self.tmp_dir, "gen_scene.html")
        with open(gen_html, "w", encoding="utf-8") as f:
            f.write(
                "<!doctype html><html><body style='margin:0;background:transparent;'>"
                "<div style='position:absolute;left:48px;top:600px;background:#0F172A;color:#FFF;font-size:28px;'>GEN</div>"
                "<script>window.renderAt=()=>{};</script></body></html>"
            )
        mcp_server.apply_generative_scene(
            project_id=pid,
            html_file_path=gen_html,
            fonts=["Montserrat"],
            enable=True,
            run_smoke_check=False,
        )

        # Initialize HF workspace and apply HF scene with enable=True -> must disable generativeScene.enabled
        mcp_server.init_hyperframes_project(project_id=pid, fonts=["Montserrat"], target_fps=30)
        hf_html = os.path.join(self.tmp_dir, "hf_route_test.html")
        with open(hf_html, "w", encoding="utf-8") as f:
            f.write(
                """<!doctype html>
<html>
<head>
  <link rel="stylesheet" href="./assets/fonts/fonts.css" />
  <script src="./assets/director_context.js"></script>
  <script src="./assets/vendor/gsap.min.js"></script>
  <script src="./assets/vendor/ac-runtime.min.js"></script>
  <script src="./assets/vendor/ac-motion.js"></script>
  <script src="./assets/vendor/ac-hf-bridge.js"></script>
</head>
<body style="margin:0;width:540px;height:960px;background:#0F172A;">
  <div id="root" data-composition-id="main" data-start="0" data-duration="1.2" data-width="540" data-height="960" data-fps="30">
    <div id="cap" style="position:absolute;left:60px;top:400px;color:#F8FAFC;font-family:'Montserrat',sans-serif;font-size:36px;">ROUTE</div>
  </div>
  <script>
    const tl = window.acHF.bindRenderLoop("main", 1.2, function () {});
    window.__timelines = window.__timelines || {};
    window.__timelines["main"] = tl;
    tl.seek(0);
  </script>
</body>
</html>"""
            )
        apply_res = mcp_server.apply_hyperframes_scene(
            project_id=pid,
            html_file_path=hf_html,
            fonts=["Montserrat"],
            enable=True,
            run_check=False,
        )
        self.assertTrue(apply_res["hyperframesScene"]["enabled"])
        reloaded = project_store.require_project(pid)
        self.assertFalse(reloaded["generativeScene"]["enabled"])

        # 1. Verify hyperframes > generative > hybrid precedence under engine="auto"
        out_prec = os.path.join(self.tmp_dir, "out_prec.mp4")

        def _fake_hf_render(source_video_path, output_video_path, project_id, **kwargs):
            shutil.copy2(source_video_path, output_video_path)
            return {
                "status": "completed",
                "engine": "hyperframes",
                "draft": True,
                "output_format": "mp4",
                "output_path": output_video_path,
                "sfx_applied": False,
            }

        both_gs = dict(reloaded["generativeScene"], enabled=True)
        with mock.patch.object(hybrid_headless_renderer, "render_hyperframes_video", side_effect=_fake_hf_render) as m_hf, \
             mock.patch.object(hybrid_headless_renderer, "render_generative_video") as m_gen:
            prec_res = hybrid_headless_renderer.render_video_headless(
                source_video_path=reloaded["resolved_source_path"],
                output_video_path=out_prec,
                segments=reloaded["segments"],
                style=reloaded["style"],
                engine="auto",
                encoder_mode="cpu",
                generative_scene=both_gs,
                hyperframes_scene=reloaded["hyperframesScene"],
                project_id=pid,
            )
        self.assertEqual(m_hf.call_count, 1)
        self.assertEqual(m_gen.call_count, 0)
        self.assertEqual(prec_res["engine"], "hyperframes")

        # 2. Verify graceful fallback hyperframes -> generative when generative is enabled
        out_fb_gen = os.path.join(self.tmp_dir, "out_fb_gen.mp4")

        def _fake_gen_render(source_video_path, output_video_path, project_id, **kwargs):
            shutil.copy2(source_video_path, output_video_path)
            return {"status": "completed", "engine": "generative", "sfx_applied": False}

        with mock.patch.object(hybrid_headless_renderer, "render_hyperframes_video", side_effect=RuntimeError("hf cli boom")), \
             mock.patch.object(hybrid_headless_renderer, "render_generative_video", side_effect=_fake_gen_render):
            fb_gen_res = hybrid_headless_renderer.render_video_headless(
                source_video_path=reloaded["resolved_source_path"],
                output_video_path=out_fb_gen,
                segments=reloaded["segments"],
                style=reloaded["style"],
                engine="auto",
                encoder_mode="cpu",
                generative_scene=both_gs,
                hyperframes_scene=reloaded["hyperframesScene"],
                project_id=pid,
            )
        self.assertEqual(fb_gen_res["engine"], "generative")
        self.assertEqual(fb_gen_res["fallback_from"], "hyperframes")
        self.assertIn("hf cli boom", fb_gen_res["fallback_error"])

        # 3. Verify graceful fallback hyperframes -> hybrid when generative is disabled
        out_fb_hyb = os.path.join(self.tmp_dir, "out_fb_hyb.mp4")
        with mock.patch.object(hybrid_headless_renderer, "render_hyperframes_video", side_effect=RuntimeError("hf render crash")), \
             mock.patch.object(hybrid_headless_renderer, "generate_transparent_caption_webm_headless", return_value={"frames": 10}), \
             mock.patch.object(hybrid_headless_renderer, "render_hybrid_overlay_video", side_effect=lambda **kw: shutil.copy2(kw["source_video_path"], kw["output_video_path"])):
            fb_hyb_res = hybrid_headless_renderer.render_video_headless(
                source_video_path=reloaded["resolved_source_path"],
                output_video_path=out_fb_hyb,
                segments=reloaded["segments"],
                style=reloaded["style"],
                engine="auto",
                encoder_mode="cpu",
                generative_scene=reloaded["generativeScene"],
                hyperframes_scene=reloaded["hyperframesScene"],
                project_id=pid,
            )
        self.assertEqual(fb_hyb_res["engine"], "hybrid")
        self.assertEqual(fb_hyb_res["fallback_from"], "hyperframes")
        self.assertIn("hf render crash", fb_hyb_res["fallback_error"])

    def test_live_e2e_talking_head_motion_captions_render(self):
        proj = self._create_linked_project(
            duration=1.5,
            width=540,
            height=960,
            fps=30,
            with_audio=True,
            source_filter="testsrc2",
        )
        pid = proj["id"]
        mcp_server.init_hyperframes_project(project_id=pid, fonts=["Montserrat"], target_fps=30)

        # Bespoke split-screen talking-head + kinetic Montserrat typography composition
        bespoke_html = os.path.join(self.tmp_dir, "bespoke_v6.html")
        with open(bespoke_html, "w", encoding="utf-8") as f:
            f.write(
                """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>AutoCaption v6 E2E</title>
  <link rel="stylesheet" href="./assets/fonts/fonts.css" />
  <script src="./assets/director_context.js"></script>
  <script src="./assets/vendor/gsap.min.js"></script>
  <script src="./assets/vendor/ac-runtime.min.js"></script>
  <script src="./assets/vendor/ac-motion.js"></script>
  <script src="./assets/vendor/ac-hf-bridge.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 540px;
      height: 960px;
      overflow: hidden;
      background: #0B1120;
      font-family: 'Montserrat', sans-serif;
    }
    #root {
      position: relative;
      width: 540px;
      height: 960px;
      overflow: hidden;
      background: #0B1120;
    }
    #speaker-card {
      position: absolute;
      overflow: hidden;
      border-radius: 22px;
      border: 3px solid #38BDF8;
      background: #0F172A;
      z-index: 2;
    }
    #speaker-video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    #caption-panel {
      position: absolute;
      left: 48px;
      width: 396px;
      top: 520px;
      padding: 18px 22px;
      border-radius: 18px;
      background: #0F172A;
      border: 2px solid #38BDF8;
      z-index: 3;
    }
    #kicker {
      font-family: 'Montserrat', sans-serif;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #38BDF8;
      margin-bottom: 10px;
    }
    #headline {
      font-family: 'Montserrat', sans-serif;
      font-size: 38px;
      font-weight: 800;
      line-height: 1.15;
      color: #F8FAFC;
      margin: 0;
    }
    #word-line {
      margin-top: 12px;
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .word-chip {
      font-family: 'Montserrat', sans-serif;
      font-size: 24px;
      font-weight: 800;
      padding: 6px 12px;
      border-radius: 10px;
      background: #1E293B;
      color: #E2E8F0;
    }
    .word-chip.active {
      background: #38BDF8;
      color: #0B1120;
    }
  </style>
</head>
<body>
  <div id="root" data-composition-id="main" data-start="0" data-duration="1.5" data-width="540" data-height="960" data-fps="30">
    <div id="speaker-card">
      <video id="speaker-video" class="clip" src="./assets/source_video.mp4" data-start="0" data-duration="1.5" data-track-index="0" playsinline data-has-audio="true"></video>
    </div>
    <div id="caption-panel" data-layout-allow-caption-zone="true">
      <div id="kicker">AUTOCAPTION V6</div>
      <div id="headline">KINETIC ENGINE</div>
      <div id="word-line"></div>
    </div>
  </div>
  <script>
    (function () {
      const ctx = window.acHF.getContext();
      const subj = (ctx.subjectZones && ctx.subjectZones[0]) || { t0: 0, t1: 1.5, box: [110, 140, 320, 320] };
      const layout = window.acHF.layoutCardTransform(subj, ctx.width || 540, ctx.height || 960);

      const cardEl = document.getElementById("speaker-card");
      const splitTop = Math.max(150, layout.split.speakerRect.y + 150);
      const splitW = Math.min(396, layout.split.speakerRect.w - 96);
      const splitH = Math.max(220, Math.min(330, layout.split.speakerRect.h - 170));
      cardEl.style.left = "48px";
      cardEl.style.top = splitTop + "px";
      cardEl.style.width = splitW + "px";
      cardEl.style.height = splitH + "px";

      const headlineEl = document.getElementById("headline");
      const chars = window.acMotion.splitChars(headlineEl);

      const wordLineEl = document.getElementById("word-line");
      const words = Array.isArray(ctx.words) ? ctx.words : [];
      const chipEls = words.map(function (w) {
        const span = document.createElement("span");
        span.className = "word-chip";
        span.textContent = w.word || w.text || "";
        wordLineEl.appendChild(span);
        return span;
      });

      const tl = window.acHF.bindRenderLoop("main", ctx.duration || 1.5, function (t, state) {
        window.acMotion.revealChars(chars, t, -0.35, { stagger: 0.012, dur: 0.28, freq: 3.0, damping: 0.6 });
        const aw = state.activeWord;
        for (let i = 0; i < chipEls.length; i++) {
          const isCur = aw && Number(aw.index) === i;
          chipEls[i].className = isCur ? "word-chip active" : "word-chip";
        }
      });
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = tl;
      tl.seek(0);
    })();
  </script>
</body>
</html>"""
            )

        apply_res = mcp_server.apply_hyperframes_scene(
            project_id=pid,
            html_file_path=bespoke_html,
            fonts=["Montserrat"],
            subject_zones=[{"t0": 0.0, "t1": 1.5, "box": [110, 140, 320, 320]}],
            target_fps=30,
            enable=True,
            run_check=True,
        )
        check = apply_res["check"]
        self.assertTrue(check["ok"], f"hyperframes check failed: {check}")
        self.assertEqual(len(check["errors"]), 0, f"Unexpected check errors: {check['errors']}")

        snap_res = mcp_server.hyperframes_snapshot(
            project_id=pid,
            mode="grid",
            cols=2,
            rows=2,
            hero_timestamps=[0.8],
        )
        self.assertEqual(snap_res["status"], "ok")
        self.assertTrue(os.path.isfile(snap_res["path"]))
        self.assertGreater(os.path.getsize(snap_res["path"]), 5000)
        with open(snap_res["path"], "rb") as f:
            snap_rgba = generative_renderer._decode_png_rgba(f.read())
        self.assertGreater(float(np.std(snap_rgba[:, :, :3])), 10.0)

        out_mp4 = os.path.join(self.tmp_dir, "e2e_hyperframes_v6.mp4")
        render_res = mcp_server.render_project(
            project_id=pid,
            engine="auto",
            target_fps=30,
            draft=True,
            output_path=out_mp4,
        )
        self.assertEqual(render_res["status"], "completed")
        self.assertEqual(render_res["engine"], "hyperframes")
        self.assertGreater(render_res["width"], 0)
        self.assertGreater(render_res["height"], 0)
        self.assertTrue(render_res["has_audio"])
        self.assertGreater(render_res["file_size_bytes"], 10000)
        self.assertTrue(os.path.isfile(out_mp4))

        # Extract a frame from the rendered MP4 and verify visual content is non-blank
        frame_png = os.path.join(self.tmp_dir, "rendered_frame.png")
        _extract_frame_png(out_mp4, 0.8, frame_png)
        self.assertTrue(os.path.isfile(frame_png))
        with open(frame_png, "rb") as f:
            frame_rgba = generative_renderer._decode_png_rgba(f.read())
        self.assertGreater(float(np.std(frame_rgba[:, :, :3])), 10.0)


if __name__ == "__main__":
    unittest.main()
