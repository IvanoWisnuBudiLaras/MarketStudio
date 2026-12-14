"""Offering photo storage: server persistence, authorization, and validation (V3)."""

from __future__ import annotations

import base64
import json
import os
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    from fastapi.testclient import TestClient
    from app.v3 import app
except ModuleNotFoundError as exc:
    if exc.name not in {"httpx", "fastapi"}:
        raise
    raise unittest.SkipTest("Install the v3 extra to exercise the FastAPI offering photo slice.") from exc

ORIGINAL = "data:image/png;base64," + base64.b64encode(b"original-image-bytes").decode()
PREVIEW = "data:image/webp;base64," + base64.b64encode(b"preview-image-bytes").decode()


class OfferingPhotoTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.credentials = {"tenant_a": secrets.token_urlsafe(32), "tenant_b": secrets.token_urlsafe(32)}
        identities = root / "identities.json"
        identities.touch(mode=0o600)
        identities.write_text(json.dumps(self.credentials))
        context = patch.dict(
            os.environ,
            MARKETSTUDIO_ENV="test",
            MARKETSTUDIO_V3_SQLITE=str(root / "photos.sqlite"),
            MARKETSTUDIO_V3_IDENTITIES=str(identities),
        )
        self.addCleanup(context.stop)
        context.start()
        self.client = self.enterContext(TestClient(app, raise_server_exceptions=False))
        self.headers_a = self._login("tenant_a")
        self.headers_b = self._login("tenant_b")
        self.workspace = self._workspace(self.headers_a)
        self.offering = self._offering(self.headers_a, self.workspace)

    def _login(self, identity: str) -> dict[str, str]:
        res = self.client.post("/v1/sessions", json={"actor_id": identity, "passcode": self.credentials[identity]})
        self.assertEqual(res.status_code, 201, res.text)
        return {"X-Session-Token": res.json()["item"]["token"]}

    def _workspace(self, headers: dict[str, str]) -> str:
        res = self.client.post("/v1/workspaces", headers=headers, json={"name": "Foto Usaha"})
        self.assertEqual(res.status_code, 201, res.text)
        return res.json()["item"]["workspace_id"]

    def _offering(self, headers: dict[str, str], workspace: str) -> str:
        res = self.client.post(
            f"/v1/workspaces/{workspace}/offerings",
            headers=headers,
            json={"name": "Kopi Susu", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 18000},
        )
        self.assertEqual(res.status_code, 201, res.text)
        return res.json()["item"]["offering_id"]

    def _photo_path(self, workspace: str | None = None, offering: str | None = None) -> str:
        return f"/v1/workspaces/{workspace or self.workspace}/offerings/{offering or self.offering}/photo"

    def test_round_trip_preserves_original_and_preview(self) -> None:
        res = self.client.put(self._photo_path(), headers=self.headers_a, json={"original_data_url": ORIGINAL, "preview_data_url": PREVIEW})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["item"]["preview_data_url"], PREVIEW)

        listed = self.client.get(f"/v1/workspaces/{self.workspace}/offerings/photos", headers=self.headers_a)
        self.assertEqual(listed.status_code, 200, listed.text)
        self.assertEqual(listed.json()["items"], [{"offering_id": self.offering, "preview_data_url": PREVIEW, "updated_at": res.json()["item"]["updated_at"]}])

        fetched = self.client.get(self._photo_path(), headers=self.headers_a)
        self.assertEqual(fetched.status_code, 200, fetched.text)
        self.assertEqual(fetched.json()["item"]["original_data_url"], ORIGINAL)
        self.assertEqual(fetched.json()["item"]["preview_data_url"], PREVIEW)

        replacement = "data:image/jpeg;base64," + base64.b64encode(b"new-preview").decode()
        res = self.client.put(self._photo_path(), headers=self.headers_a, json={"original_data_url": ORIGINAL, "preview_data_url": replacement})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(self.client.get(self._photo_path(), headers=self.headers_a).json()["item"]["preview_data_url"], replacement)

        deleted = self.client.delete(self._photo_path(), headers=self.headers_a)
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertTrue(deleted.json()["item"]["deleted"])
        self.assertEqual(self.client.get(self._photo_path(), headers=self.headers_a).status_code, 404)

    def test_rejects_unsafe_or_oversized_data_urls(self) -> None:
        for payload in (
            {"original_data_url": "javascript:alert(1)", "preview_data_url": PREVIEW},
            {"original_data_url": ORIGINAL, "preview_data_url": "data:image/svg+xml;base64,PHN2Zz4="},
            {"original_data_url": "data:image/png;base64,!!!", "preview_data_url": PREVIEW},
            {"original_data_url": ORIGINAL, "preview_data_url": "data:image/png;base64," + "A" * 500_001},
        ):
            res = self.client.put(self._photo_path(), headers=self.headers_a, json=payload)
            self.assertEqual(res.status_code, 422, res.text)
        self.assertEqual(self.client.get(self._photo_path(), headers=self.headers_a).status_code, 404)

    def test_tenant_isolation_and_missing_offering(self) -> None:
        res = self.client.put(self._photo_path(), headers=self.headers_a, json={"original_data_url": ORIGINAL, "preview_data_url": PREVIEW})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(self.client.get(self._photo_path(), headers=self.headers_b).status_code, 404)
        self.assertEqual(self.client.get(f"/v1/workspaces/{self.workspace}/offerings/photos", headers=self.headers_b).status_code, 404)
        self.assertEqual(self.client.put(self._photo_path(), headers=self.headers_b, json={"original_data_url": ORIGINAL, "preview_data_url": PREVIEW}).status_code, 404)
        self.assertEqual(self.client.delete(self._photo_path(), headers=self.headers_b).status_code, 404)
        self.assertEqual(self.client.get(self._photo_path(), headers=self.headers_a).json()["item"]["original_data_url"], ORIGINAL)

        missing = self._photo_path(offering="off_missing")
        self.assertEqual(self.client.put(missing, headers=self.headers_a, json={"original_data_url": ORIGINAL, "preview_data_url": PREVIEW}).status_code, 404)


if __name__ == "__main__":
    unittest.main()
