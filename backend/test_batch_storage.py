import io
import json
import os
import shutil
import sys
import tempfile
import unittest
import urllib.parse
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import app as app_module
from fastapi.testclient import TestClient
from app import app, EXPORTS_DIR, UPLOADS_DIR


class TestBatchStorageAndDirectExport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_save_batch_export_to_custom_output_dir_leaves_backend_exports_empty(self):
        temp_dir = tempfile.mkdtemp(prefix="autocaption_out_")
        fname = f"direct_export_{os.getpid()}.mp4"
        payload = b"\x00\x00\x00\x1cftypisomcustom-dir-bytes"
        backend_copy = os.path.join(EXPORTS_DIR, fname)
        try:
            res = self.client.post(
                "/api/batch/save-export",
                files={"file": (fname, io.BytesIO(payload), "video/mp4")},
                data={"filename": fname, "output_dir": temp_dir},
            )
            self.assertEqual(res.status_code, 200, res.text)
            data = res.json()
            self.assertTrue(data.get("saved_to_custom_dir"))
            self.assertEqual(data.get("filename"), fname)
            expected_path = os.path.join(temp_dir, fname)
            self.assertEqual(os.path.normpath(data.get("saved_path")), os.path.normpath(expected_path))
            self.assertTrue(os.path.isfile(expected_path))
            with open(expected_path, "rb") as f:
                self.assertEqual(f.read(), payload)
            self.assertFalse(os.path.exists(backend_copy))
        finally:
            if os.path.exists(backend_copy):
                os.remove(backend_copy)
            shutil.rmtree(temp_dir, ignore_errors=True)

    def test_download_with_delete_after_removes_export_only(self):
        exp_fname = f"temp_exp_{os.getpid()}.mp4"
        up_fname = f"keep_up_{os.getpid()}.mp4"
        exp_payload = b"temp-export-payload-xyz"
        up_payload = b"keep-upload-payload-abc"
        exp_path = os.path.join(EXPORTS_DIR, exp_fname)
        up_path = os.path.join(UPLOADS_DIR, up_fname)

        try:
            with open(exp_path, "wb") as f:
                f.write(exp_payload)
            with open(up_path, "wb") as f:
                f.write(up_payload)

            res_exp = self.client.get(f"/api/download/{urllib.parse.quote(exp_fname)}?delete_after=1")
            self.assertEqual(res_exp.status_code, 200)
            self.assertEqual(res_exp.content, exp_payload)
            self.assertFalse(os.path.exists(exp_path), "Temporary export should be deleted after download")

            res_up = self.client.get(f"/api/download/{urllib.parse.quote(up_fname)}?delete_after=1")
            self.assertEqual(res_up.status_code, 200)
            self.assertEqual(res_up.content, up_payload)
            self.assertTrue(os.path.exists(up_path), "Source upload must NEVER be deleted by delete_after=1")
        finally:
            for p in (exp_path, up_path):
                if os.path.exists(p):
                    os.remove(p)

    def test_cleanup_exports_endpoint_and_traversal_guard(self):
        exp_fname = f"cleanup_me_{os.getpid()}.mp4"
        exp_path = os.path.join(EXPORTS_DIR, exp_fname)
        gitkeep_path = os.path.join(EXPORTS_DIR, ".gitkeep")
        up_fname = f"outside_upload_{os.getpid()}.mp4"
        up_path = os.path.join(UPLOADS_DIR, up_fname)

        try:
            with open(exp_path, "wb") as f:
                f.write(b"12345")
            with open(up_path, "wb") as f:
                f.write(b"67890")
            gitkeep_existed = os.path.exists(gitkeep_path)

            res = self.client.post(
                "/api/batch/cleanup-exports",
                json={"filenames": [exp_fname, ".gitkeep", f"../uploads/{up_fname}"]},
            )
            self.assertEqual(res.status_code, 200, res.text)
            data = res.json()
            self.assertEqual(data["deleted_count"], 1)
            self.assertEqual(data["freed_bytes"], 5)
            self.assertFalse(os.path.exists(exp_path))
            self.assertTrue(os.path.exists(up_path))
            if gitkeep_existed:
                self.assertTrue(os.path.exists(gitkeep_path))
        finally:
            for p in (exp_path, up_path):
                if os.path.exists(p):
                    os.remove(p)

    def test_storage_stats_and_cleanup_preserves_project_uploads(self):
        sandbox = tempfile.mkdtemp(prefix="autocaption_storage_test_")
        tmp_projects = os.path.join(sandbox, "projects")
        tmp_uploads = os.path.join(sandbox, "uploads")
        tmp_exports = os.path.join(sandbox, "exports")
        os.makedirs(tmp_projects, exist_ok=True)
        os.makedirs(tmp_uploads, exist_ok=True)
        os.makedirs(tmp_exports, exist_ok=True)

        pid = f"test-storage-proj-{os.getpid()}"
        proj_path = os.path.join(tmp_projects, f"{pid}.json")
        ref_up_name = f"ref_upload_{os.getpid()}.mp4"
        unused_up_name = f"unused_upload_{os.getpid()}.mp4"
        exp_name = f"stale_export_{os.getpid()}.mp4"

        ref_up_path = os.path.join(tmp_uploads, ref_up_name)
        unused_up_path = os.path.join(tmp_uploads, unused_up_name)
        exp_path = os.path.join(tmp_exports, exp_name)

        try:
            with open(ref_up_path, "wb") as f:
                f.write(b"R" * 1024)
            with open(unused_up_path, "wb") as f:
                f.write(b"U" * 2048)
            with open(exp_path, "wb") as f:
                f.write(b"E" * 4096)
            with open(proj_path, "w", encoding="utf-8") as f:
                json.dump({"id": pid, "title": "Storage Test", "videoFilename": ref_up_name}, f)

            with (
                mock.patch.object(app_module, "PROJECTS_DIR", tmp_projects),
                mock.patch.object(app_module, "UPLOADS_DIR", tmp_uploads),
                mock.patch.object(app_module, "EXPORTS_DIR", tmp_exports),
                mock.patch.object(app_module, "STORAGE_DIR", sandbox),
            ):
                stats_res = self.client.get("/api/storage/stats")
                self.assertEqual(stats_res.status_code, 200, stats_res.text)
                stats = stats_res.json()
                self.assertEqual(stats["exports"]["bytes"], 4096)
                self.assertEqual(stats["unused_uploads"]["bytes"], 2048)

                clean_res = self.client.post(
                    "/api/storage/cleanup",
                    json={"targets": ["exports", "unused_uploads"]},
                )
                self.assertEqual(clean_res.status_code, 200, clean_res.text)
                clean_data = clean_res.json()
                self.assertEqual(clean_data["freed_bytes"], 4096 + 2048)
                self.assertFalse(os.path.exists(exp_path))
                self.assertFalse(os.path.exists(unused_up_path))
                self.assertTrue(os.path.exists(ref_up_path), "Referenced project upload must be preserved")
        finally:
            shutil.rmtree(sandbox, ignore_errors=True)

    def test_render_rejects_relative_output_dir(self):
        up_fname = f"rel_test_src_{os.getpid()}.mp4"
        up_path = os.path.join(UPLOADS_DIR, up_fname)
        try:
            with open(up_path, "wb") as f:
                f.write(b"\x00\x00\x00\x1cftypisom")
            res = self.client.post(
                "/api/render",
                json={
                    "video_filename": up_fname,
                    "segments": [],
                    "style": {"presetId": "default"},
                    "width": 1080,
                    "height": 1920,
                    "output_dir": "relative/folder",
                },
            )
            self.assertEqual(res.status_code, 400, res.text)
        finally:
            if os.path.exists(up_path):
                os.remove(up_path)


if __name__ == "__main__":
    unittest.main()
