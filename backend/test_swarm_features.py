import os
import sys
import time
import json
import types
import shutil
import tempfile
import threading
import subprocess
import unittest
from unittest.mock import patch

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import imageio_ffmpeg
from fastapi.testclient import TestClient

import transcriber
import app as backend_app


def _make_fake_segment(start: float, end: float, text: str):
    words = []
    tokens = text.split()
    dur = max(0.05, (end - start) / max(1, len(tokens)))
    for idx, tok in enumerate(tokens):
        w_start = start + idx * dur
        w_end = min(end, w_start + dur)
        words.append(types.SimpleNamespace(word=tok, start=w_start, end=w_end, probability=0.95))
    return types.SimpleNamespace(start=start, end=end, text=text, words=words)


def _generate_test_media(tmpdir: str):
    """Uses bundled imageio-ffmpeg to create tiny real MP4 files (1 with audio tone, 1 silent video-only)."""
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    av_mp4 = os.path.join(tmpdir, "sample_av.mp4")
    silent_mp4 = os.path.join(tmpdir, "sample_silent.mp4")

    subprocess.run(
        [
            ffmpeg, "-nostdin", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", "color=c=blue:s=320x240:d=2.5:r=10",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=2.5:sample_rate=16000",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
            "-c:a", "aac", "-shortest", av_mp4,
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=30,
    )

    subprocess.run(
        [
            ffmpeg, "-nostdin", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", "color=c=red:s=320x240:d=1.5:r=10",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
            "-an", silent_mp4,
        ],
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=30,
    )
    return av_mp4, silent_mp4


class FakeWhisperModel:
    def __init__(self, segments, duration=12.0, language="en", prob=0.985, delay_per_seg=0.0):
        self._segments = segments
        self._duration = duration
        self._language = language
        self._prob = prob
        self._delay = delay_per_seg
        self.device = "cuda"
        self.compute_type = "float16"
        self.yielded_count = 0
        self.closed = False

    def transcribe(self, audio_path, **kwargs):
        info = types.SimpleNamespace(
            duration=self._duration,
            language=self._language,
            language_probability=self._prob,
        )

        def _gen():
            try:
                for seg in self._segments:
                    if self._delay > 0:
                        time.sleep(self._delay)
                    self.yielded_count += 1
                    yield seg
            finally:
                self.closed = True

        return _gen(), info


class TestSwarmFeatures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmpdir = tempfile.mkdtemp(prefix="autocaption_test_")
        cls.av_mp4, cls.silent_mp4 = _generate_test_media(cls.tmpdir)
        cls.client = TestClient(backend_app.app)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmpdir, ignore_errors=True)

    def test_01_legacy_transcribe_media_parity(self):
        """MCP / sync callers calling transcribe_media() with legacy 5 args get exact return shape."""
        fake_segs = [
            _make_fake_segment(0.0, 2.0, "Hello world from"),
            _make_fake_segment(2.1, 4.0, "AutoCaption Studio."),
        ]
        fake_model = FakeWhisperModel(fake_segs, duration=4.5, language="en", prob=0.991)

        with patch.object(transcriber, "get_whisper_model", return_value=fake_model):
            res = transcriber.transcribe_media(
                file_path=self.av_mp4,
                model_name="base",
                language="en",
                max_words_per_segment=3,
                remove_punctuation=False,
            )

        self.assertEqual(
            set(res.keys()),
            {"language", "language_probability", "duration", "segments", "total_words", "elapsed_seconds"},
        )
        self.assertEqual(res["language"], "en")
        self.assertAlmostEqual(res["language_probability"], 0.991, places=3)
        self.assertEqual(res["duration"], 4.5)
        self.assertEqual(res["total_words"], 5)
        self.assertGreaterEqual(len(res["segments"]), 2)

    def test_02_async_transcribe_start_progress_result(self):
        """POST /api/transcribe-start -> incremental /api/transcribe-progress?since_seq=N -> /api/transcribe-result."""
        fake_segs = [
            _make_fake_segment(0.0, 3.0, "First spoken line"),
            _make_fake_segment(3.2, 6.5, "Second spoken line"),
            _make_fake_segment(6.8, 10.0, "Final spoken line"),
        ]
        fake_model = FakeWhisperModel(fake_segs, duration=10.0, language="en", prob=0.978, delay_per_seg=0.08)

        with patch.object(transcriber, "get_whisper_model", return_value=fake_model):
            start_res = self.client.post(
                "/api/transcribe-start",
                json={
                    "video_filename": os.path.basename(self.av_mp4),
                    "linked_path": self.av_mp4,
                    "model_name": "base",
                    "language": None,
                    "max_words_per_segment": 3,
                    "remove_punctuation": False,
                },
            )
            self.assertEqual(start_res.status_code, 200, start_res.text)
            start_data = start_res.json()
            job_id = start_data["job_id"]
            self.assertTrue(job_id.startswith("tr_"))

            seen_seq = 0
            collected_lines = []
            last_prog = None
            deadline = time.time() + 15.0
            while time.time() < deadline:
                p_res = self.client.get(f"/api/transcribe-progress/{job_id}", params={"since_seq": seen_seq})
                self.assertEqual(p_res.status_code, 200)
                prog = p_res.json()
                last_prog = prog
                # Progress payload must never inline heavy final word segments
                self.assertNotIn("segments", prog)
                for ln in prog.get("new_lines", []):
                    self.assertGreater(ln["seq"], seen_seq)
                    collected_lines.append(ln)
                seen_seq = max(seen_seq, prog.get("latest_seq", 0))
                if prog["status"] in ("done", "error", "cancelled"):
                    break
                time.sleep(0.04)

            self.assertIsNotNone(last_prog)
            self.assertEqual(last_prog["status"], "done", f"Unexpected final status: {last_prog}")
            self.assertEqual(last_prog["percent"], 100.0)
            self.assertEqual(last_prog["language"], "en")
            self.assertAlmostEqual(last_prog["language_probability"], 0.978, places=3)
            self.assertEqual(len(collected_lines), 3)
            self.assertEqual(collected_lines[0]["text"], "First spoken line")
            self.assertEqual(collected_lines[-1]["text"], "Final spoken line")

            res_resp = self.client.get(f"/api/transcribe-result/{job_id}")
            self.assertEqual(res_resp.status_code, 200)
            result = res_resp.json()
            self.assertEqual(result["total_words"], 9)
            self.assertEqual(len(result["segments"]), 3)

    def test_03_cancel_during_extracting_audio(self):
        """POST /api/transcribe-cancel aborts FFmpeg extraction cleanly and marks job cancelled."""
        extraction_started = threading.Event()
        real_extract = transcriber.extract_audio

        def slow_extract(video_path, output_wav_path, **kwargs):
            extraction_started.set()
            stop_ev = kwargs.get("stop_event")
            for _ in range(100):
                if stop_ev and stop_ev.is_set():
                    raise transcriber.TranscriptionCancelledError("Cancelled in extraction")
                time.sleep(0.02)
            return real_extract(video_path, output_wav_path, **kwargs)

        with patch.object(transcriber, "extract_audio", side_effect=slow_extract):
            start_res = self.client.post(
                "/api/transcribe-start",
                json={
                    "video_filename": os.path.basename(self.av_mp4),
                    "linked_path": self.av_mp4,
                    "model_name": "base",
                },
            )
            self.assertEqual(start_res.status_code, 200)
            job_id = start_res.json()["job_id"]
            self.assertTrue(extraction_started.wait(timeout=5.0))

            cancel_res = self.client.post(f"/api/transcribe-cancel/{job_id}")
            self.assertEqual(cancel_res.status_code, 200)

            deadline = time.time() + 5.0
            final_status = None
            while time.time() < deadline:
                p = self.client.get(f"/api/transcribe-progress/{job_id}").json()
                final_status = p["status"]
                if final_status == "cancelled":
                    break
                time.sleep(0.03)

            self.assertEqual(final_status, "cancelled")
            r = self.client.get(f"/api/transcribe-result/{job_id}")
            self.assertEqual(r.status_code, 410)

    def test_04_cancel_during_transcribing(self):
        """POST /api/transcribe-cancel aborts mid-generator without CPU retry and releases _TRANSCRIBE_LOCK."""
        first_yielded = threading.Event()

        class SlowCancelModel:
            def __init__(self):
                self.device = "cuda"
                self.compute_type = "float16"
                self.call_count = 0
                self.yielded = 0

            def transcribe(self, audio_path, **kwargs):
                self.call_count += 1
                info = types.SimpleNamespace(duration=120.0, language="en", language_probability=0.99)

                def _gen():
                    for i in range(20):
                        self.yielded += 1
                        yield _make_fake_segment(i * 5.0, (i + 1) * 5.0, f"Segment number {i}")
                        first_yielded.set()
                        time.sleep(0.08)

                return _gen(), info

        slow_model = SlowCancelModel()

        with patch.object(transcriber, "get_whisper_model", return_value=slow_model):
            start_res = self.client.post(
                "/api/transcribe-start",
                json={
                    "video_filename": os.path.basename(self.av_mp4),
                    "linked_path": self.av_mp4,
                    "model_name": "base",
                },
            )
            self.assertEqual(start_res.status_code, 200)
            job_id = start_res.json()["job_id"]
            self.assertTrue(first_yielded.wait(timeout=8.0))

            c_res = self.client.post(f"/api/transcribe-cancel/{job_id}")
            self.assertEqual(c_res.status_code, 200)

            deadline = time.time() + 5.0
            final_status = None
            while time.time() < deadline:
                p = self.client.get(f"/api/transcribe-progress/{job_id}").json()
                final_status = p["status"]
                if final_status == "cancelled":
                    break
                time.sleep(0.04)

            self.assertEqual(final_status, "cancelled")
            # Must NOT retry on CPU fallback when cancelled
            self.assertEqual(slow_model.call_count, 1)
            self.assertLess(slow_model.yielded, 20)
            # Lock must be released
            acquired = transcriber._TRANSCRIBE_LOCK.acquire(timeout=1.0)
            self.assertTrue(acquired)
            if acquired:
                transcriber._TRANSCRIBE_LOCK.release()

    def test_05_silent_video_handling(self):
        """Silent / audio-less video completes cleanly with empty segments and no division-by-zero."""
        start_res = self.client.post(
            "/api/transcribe-start",
            json={
                "video_filename": os.path.basename(self.silent_mp4),
                "linked_path": self.silent_mp4,
                "model_name": "base",
            },
        )
        self.assertEqual(start_res.status_code, 200)
        job_id = start_res.json()["job_id"]

        deadline = time.time() + 10.0
        final_prog = None
        while time.time() < deadline:
            final_prog = self.client.get(f"/api/transcribe-progress/{job_id}").json()
            if final_prog["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.05)

        self.assertEqual(final_prog["status"], "done")
        self.assertEqual(final_prog["percent"], 100.0)

        result = self.client.get(f"/api/transcribe-result/{job_id}").json()
        self.assertEqual(result["segments"], [])
        self.assertEqual(result["total_words"], 0)
        self.assertGreater(result["duration"], 0.0)

    def test_06_media_waveform_normal_silent_and_cache(self):
        """GET /api/media/waveform returns normalized peaks + disk cache hit, and clean empty payload for silent files."""
        r1 = self.client.get("/api/media/waveform", params={"path": self.av_mp4, "bins": 200})
        self.assertEqual(r1.status_code, 200, r1.text)
        d1 = r1.json()
        self.assertTrue(d1["has_audio"])
        self.assertFalse(d1["cached"])
        self.assertEqual(d1["bins"], 200)
        self.assertEqual(len(d1["peaks"]), 200)
        self.assertGreater(max(d1["peaks"]), 0.5)
        self.assertLessEqual(max(d1["peaks"]), 1.0)
        self.assertGreaterEqual(min(d1["peaks"]), 0.0)

        # Second call hits disk cache
        r2 = self.client.get("/api/media/waveform", params={"path": self.av_mp4, "bins": 200})
        self.assertEqual(r2.status_code, 200)
        d2 = r2.json()
        self.assertTrue(d2["cached"])
        self.assertEqual(d2["peaks"], d1["peaks"])

        # Silent file returns clean empty response
        rs = self.client.get("/api/media/waveform", params={"path": self.silent_mp4, "bins": 200})
        self.assertEqual(rs.status_code, 200)
        ds = rs.json()
        self.assertFalse(ds["has_audio"])
        self.assertEqual(ds["peaks"], [])
        self.assertEqual(ds["bins"], 0)

    def test_07_projects_summary_stripping_and_compact_save(self):
        """GET /api/projects strips segments unless ?include_segments=true; POST writes compact JSON."""
        test_pid = f"test_proj_{int(time.time() * 1000)}"
        proj_path = os.path.join(backend_app.PROJECTS_DIR, f"{test_pid}.json")
        try:
            payload = {
                "id": test_pid,
                "title": "Swarm Unit Test Project",
                "duration": 10.0,
                "segments": [
                    {"id": "s1", "start": 0.0, "end": 1.0, "text": "Hello world", "words": [{"word": "Hello"}, {"word": "world"}]}
                ],
            }
            save_res = self.client.post("/api/projects", json=payload)
            self.assertEqual(save_res.status_code, 200)
            self.assertTrue(os.path.isfile(proj_path))

            # Compact JSON has no pretty-print indentation newlines
            with open(proj_path, "r", encoding="utf-8") as f:
                raw_text = f.read()
            self.assertNotIn("\n  ", raw_text)

            # Summary listing omits segments but populates linesCount & wordsCount & captionSnippet
            list_res = self.client.get("/api/projects")
            self.assertEqual(list_res.status_code, 200)
            projs = list_res.json()["projects"]
            summary = next((p for p in projs if p.get("id") == test_pid), None)
            self.assertIsNotNone(summary)
            self.assertNotIn("segments", summary)
            self.assertEqual(summary["linesCount"], 1)
            self.assertEqual(summary["wordsCount"], 2)
            self.assertEqual(summary["captionSnippet"], "Hello world")

            # include_segments=true includes full segments
            full_list_res = self.client.get("/api/projects", params={"include_segments": "true"})
            self.assertEqual(full_list_res.status_code, 200)
            full_entry = next((p for p in full_list_res.json()["projects"] if p.get("id") == test_pid), None)
            self.assertIsNotNone(full_entry)
            self.assertEqual(len(full_entry["segments"]), 1)

            # GET /api/projects/{id} still returns full segments
            single_res = self.client.get(f"/api/projects/{test_pid}")
            self.assertEqual(single_res.status_code, 200)
            self.assertEqual(len(single_res.json()["segments"]), 1)
        finally:
            if os.path.exists(proj_path):
                try:
                    os.remove(proj_path)
                except Exception:
                    pass

    def test_08_thumbnail_width_scaling_and_stream_cache_header(self):
        """GET /api/media/thumbnail?width=144 scales JPEG cleanly; /api/media/stream sets private max-age=60."""
        thumb_res = self.client.get("/api/media/thumbnail", params={"path": self.av_mp4, "width": 144, "time_offset": 0.1})
        self.assertEqual(thumb_res.status_code, 200, thumb_res.text)
        self.assertEqual(thumb_res.headers.get("content-type"), "image/jpeg")
        jpeg_bytes = thumb_res.content
        self.assertGreater(len(jpeg_bytes), 200)

        # Verify actual decoded JPEG width via FFmpeg probe on temp file
        tmp_jpg = os.path.join(self.tmpdir, "thumb_144.jpg")
        with open(tmp_jpg, "wb") as f:
            f.write(jpeg_bytes)
        probe = backend_app.probe_media_file(tmp_jpg)
        self.assertEqual(probe["width"], 144)

        stream_res = self.client.get("/api/media/stream", params={"path": self.av_mp4})
        self.assertEqual(stream_res.status_code, 200)
        self.assertIn("private, max-age=60", stream_res.headers.get("cache-control", ""))


if __name__ == "__main__":
    unittest.main()
