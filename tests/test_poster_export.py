"""HTTP acceptance tests for the Creative Studio poster export."""

from __future__ import annotations

import base64
import hashlib
import json
import shutil
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from xml.etree import ElementTree

from app.creative import DEFAULT_ASSETS_DIR, decode_png_rgb
from app.db import db_transaction
from app.server import create_server


class TransparentProductTest(unittest.TestCase):
    def test_snapshot_and_both_formats_keep_transparency(self):
        from io import BytesIO
        from PIL import Image
        from app.creative import LoadedAsset, encode_png_rgb, load_and_verify_asset, normalize_catalog_photo, render_poster_png, render_poster_svg

        image = Image.new("RGBA", (4, 4), (0, 0, 0, 0))
        image.putpixel((1, 1), (255, 0, 0, 128))
        image.putpixel((2, 2), (255, 0, 0, 255))
        raw = BytesIO()
        exif = Image.Exif()
        exif[0x013B] = "private-test-author"
        image.save(raw, format="PNG", icc_profile=b"private-test-profile", exif=exif)
        snapshot = normalize_catalog_photo("data:image/png;base64," + base64.b64encode(raw.getvalue()).decode())
        with Image.open(BytesIO(snapshot)) as normalized:
            self.assertNotIn("icc_profile", normalized.info)
            self.assertEqual(len(normalized.getexif()), 0)
        record = {"asset_id": "photo_test", "title": "Foto", "asset_source": "catalog_photo",
                  "asset_license": "workspace_owned", "license_status": "verified",
                  "attribution_text": "Foto sendiri", "png": snapshot}
        asset = load_and_verify_asset(record, DEFAULT_ASSETS_DIR)
        self.assertIsNotNone(asset.alpha_bytes)
        blue = bytes((0, 0, 255)) * 16
        background = LoadedAsset("bg", "Latar", "image/png", "ai_generated", "internal_use_only",
                                 "verified", "Test", {}, encode_png_rgb(4, 4, blue), "test", 4, 4, blue)
        draft = {"draft_id": "drf_test", "workspace_id": "ws_test", "title": "Poster", "headline": "Promo",
                 "asset_id": "photo_test", "version": 1, "revision_hash": "a" * 64}
        svg = render_poster_svg(draft, asset, "Toko", background=background)
        self.assertIn(base64.b64encode(snapshot), svg)
        png = render_poster_png(draft, asset, "Toko", background=background)
        with Image.open(BytesIO(png)) as result:
            self.assertEqual(result.getpixel((210, 278)), (0, 0, 255))
            self.assertEqual(result.getpixel((270, 340)), (128, 0, 127))
            self.assertEqual(result.getpixel((350, 420)), (255, 0, 0))
        draft["layer_layout"] = {"photo": {"x": 50, "y": 10, "scale": 100}}
        moved = render_poster_png(draft, asset, "Toko", background=background)
        with Image.open(BytesIO(moved)) as result:
            self.assertEqual(result.getpixel((470, 220)), (255, 0, 0))


class PosterExportTest(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.db_path = str(Path(temp) / "poster.sqlite3")
        self.assets = Path(temp) / "assets"
        shutil.copytree(DEFAULT_ASSETS_DIR, self.assets)
        server = create_server(port=0, db_path=self.db_path, creative_assets_dir=self.assets)
        self.service = server.service
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_port}"
        self.owner = self.login("actor_a", "dev-a-pass")
        self.other = self.login("actor_b", "dev-b-pass")
        demo = self.item("POST", "/v1/workspaces/demo", self.owner, {}, 201)
        self.ws_id = demo["workspace"]["workspace_id"]
        self.root = f"/v1/workspaces/{self.ws_id}"
        self.draft = self.item("POST", self.root + "/creative-drafts/sample", self.owner, {}, 201)
        self.path = f"{self.root}/creative-drafts/{self.draft['draft_id']}"

    def request(self, method, path, token=None, body=None, headers=None):
        headers = dict(headers or {})
        if token:
            headers["Authorization"] = f"Bearer {token}"
        data = None
        if body is not None:
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.url + path, data=data, headers=headers, method=method)
        try:
            response = urllib.request.urlopen(req)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.code, response.headers, response.read()

    def item(self, method, path, token, body, expected_status):
        status, _, raw = self.request(method, path, token, body)
        self.assertEqual(status, expected_status, raw)
        return json.loads(raw)["item"]

    def login(self, actor_id, passcode):
        return self.item("POST", "/v1/sessions", None, {"actor_id": actor_id, "passcode": passcode}, 201)["token"]

    def preview(self, fmt="svg"):
        return self.item("POST", self.path + "/preview", self.owner, {"format": fmt}, 200)

    def export_payload(self, preview):
        return {
            "format": preview["preview_format"],
            "expected_version": preview["draft"]["version"],
            "expected_revision_hash": preview["draft"]["revision_hash"],
            "preview_sha256": preview["preview_sha256"],
        }

    def assert_error(self, method, path, token, body, status, code):
        actual, _, raw = self.request(method, path, token, body)
        self.assertEqual(actual, status, raw)
        self.assertEqual(json.loads(raw)["code"], code)

    def ledger_snapshot(self):
        tables = ("offerings", "purchases", "sales", "sale_lines", "stock_movements",
                  "cash_movements", "inventory_batches", "inventory_pools")
        with db_transaction(self.db_path) as conn:
            return {table: [tuple(row) for row in conn.execute(f"SELECT * FROM {table}")]
                    for table in tables}

    def test_licensed_preview_and_export_match_for_each_format_without_publish_or_ledger_changes(self):
        ledger = self.ledger_snapshot()
        for fmt in ("svg", "png"):
            with self.subTest(format=fmt):
                preview = self.preview(fmt)
                self.assertEqual(preview["asset"]["asset_license"], "CC0-1.0")
                self.assertIn("MarketStudio Synthetic Sample Asset", preview["asset"]["attribution_text"])
                self.assertEqual(preview["asset"]["asset_source"], "marketstudio_local_sample")
                status, headers, content = self.request("POST", self.path + "/export", self.owner,
                                                        self.export_payload(preview))
                self.assertEqual(status, 200, content[:300])
                self.assertEqual(content, base64.b64decode(preview["preview_data_url"].split(",", 1)[1]))
                self.assertEqual(hashlib.sha256(content).hexdigest(), headers["X-Export-Sha256"])
                self.assertEqual(headers["X-Draft-Version"], str(self.draft["version"]))
                self.assertEqual(headers["X-Draft-Status"], "draft")
                self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
                self.assertTrue(headers["Content-Disposition"].endswith(f'.{fmt}"'))
                if fmt == "svg":
                    root = ElementTree.fromstring(content)
                    metadata = root.find(".//{https://marketstudio.local/ns/poster}poster")
                    self.assertEqual(metadata.attrib["asset_license"], "CC0-1.0")
                    self.assertEqual(metadata.attrib["version"], str(self.draft["version"]))
                else:
                    self.assertEqual(decode_png_rgb(content)[:2], (640, 800))
                    self.assertIn(b"AssetLicense\x00CC0-1.0", content)
        self.assertEqual(self.ledger_snapshot(), ledger)
        persisted = self.item("GET", self.path, self.owner, None, 200)
        self.assertEqual(persisted["status"], "draft")
        self.assertFalse(persisted["published"])
        with db_transaction(self.db_path) as conn:
            actions = [row["action"] for row in conn.execute(
                "SELECT action FROM audit_events WHERE entity_id = ? ORDER BY rowid", (self.draft["draft_id"],)
            )]
        self.assertEqual(actions, ["poster_draft.created", "poster_draft.previewed", "poster_draft.exported",
                                   "poster_draft.previewed", "poster_draft.exported"])

    def test_stale_version_format_and_changed_render_are_rejected(self):
        preview = self.preview()
        export = self.export_payload(preview)
        self.assert_error("POST", self.path + "/export", self.owner, {**export, "format": "png"},
                          409, "preview_required")
        with db_transaction(self.db_path, immediate=True) as conn:
            conn.execute("UPDATE workspaces SET name = ? WHERE workspace_id = ?", ("Nama usaha baru", self.ws_id))
        self.assert_error("POST", self.path + "/export", self.owner, export, 409, "preview_content_changed")
        newer_preview = self.preview()
        self.assertNotEqual(preview["preview_sha256"], newer_preview["preview_sha256"])
        self.assert_error("POST", self.path + "/export", self.owner, export, 409, "preview_content_changed")
        changed = self.item("PATCH", self.path, self.owner, {"headline": "Judul versi kedua"}, 200)
        self.assertEqual(changed["version"], self.draft["version"] + 1)
        self.assert_error("POST", self.path + "/export", self.owner, export, 409, "draft_version_conflict")
        self.assert_error("POST", self.path + "/export", self.owner,
                          {**export, "expected_version": changed["version"],
                           "expected_revision_hash": changed["revision_hash"]}, 409, "preview_required")

    def test_asset_failure_rejects_preview_and_export(self):
        preview = self.preview()
        export = self.export_payload(preview)
        asset_file = self.assets / "bakso-bowl-sample.png"
        asset_file.unlink()
        for method, payload in (("preview", {}), ("export", export)):
            self.assert_error("POST", f"{self.path}/{method}", self.owner, payload, 503, "asset_load_failed")
        asset_file.write_bytes(b"broken PNG")
        self.assert_error("POST", self.path + "/preview", self.owner, {}, 503, "asset_load_failed")
        shutil.copyfile(self.assets / "beras-harvest-sample.png", asset_file)
        self.assert_error("POST", self.path + "/preview", self.owner, {}, 503, "asset_load_failed")
        self.assert_error("POST", self.path + "/preview", self.owner, {"simulate_asset_failure": "unlicensed"},
                          422, "unlicensed_asset")

    def test_workspace_and_draft_access_precede_body_decoding(self):
        routes = [
            ("GET", self.root + "/creative-assets"), ("GET", self.root + "/creative-drafts"),
            ("GET", self.path), ("POST", self.root + "/creative-drafts"),
            ("POST", self.root + "/creative-drafts/sample"), ("PATCH", self.path),
            ("POST", self.path + "/preview"), ("POST", self.path + "/export"),
        ]
        for method, path in routes:
            with self.subTest(method=method, path=path):
                body = None if method == "GET" else b"{"
                self.assert_error(method, path, None, body, 401, "unauthenticated")
                self.assert_error(method, path, self.other, body, 404, "workspace_not_found")
        other_ws = self.item("POST", "/v1/workspaces", self.other, {"name": "Usaha lain"}, 201)
        cross_draft = f"/v1/workspaces/{other_ws['workspace_id']}/creative-drafts/{self.draft['draft_id']}"
        self.assert_error("POST", cross_draft + "/preview", self.other, b"{", 404, "poster_draft_not_found")
        self.assert_error("POST", self.path + "/preview", self.owner, b"{", 422, "invalid_json")

    def test_asset_listing_enforces_membership(self):
        path = self.root + "/creative-assets"
        self.assert_error("GET", path, None, None, 401, "unauthenticated")
        self.assert_error("GET", path, self.other, None, 404, "workspace_not_found")
        status, _, body = self.request("GET", path, self.owner, None)
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body)["items"])


class PosterLongTextAndUnicodeTest(unittest.TestCase):
    def test_long_text_and_unicode_wrap_consistently_in_svg_and_png(self):
        from io import BytesIO
        from PIL import Image
        from app.creative import (
            DEFAULT_ASSETS_DIR,
            _fit_text_block,
            load_and_verify_asset,
            render_poster_png,
            render_poster_svg,
        )

        asset_file = DEFAULT_ASSETS_DIR / "bakso-bowl-sample.png"
        record = {
            "asset_id": "asset_bakso_bowl_v1",
            "title": "Mangkuk Bakso",
            "asset_source": "marketstudio_local_sample",
            "asset_license": "CC0-1.0",
            "license_status": "verified",
            "attribution_text": "MarketStudio Synthetic Sample Asset — CC0-1.0 Public Domain",
            "png": asset_file.read_bytes(),
        }
        asset = load_and_verify_asset(record, DEFAULT_ASSETS_DIR)
        long_ws = "Warung Bakso Sapi Spesial Pak Slamet Jaya Abadi"
        long_title = "Promo Bundling Bakso Urat Jumbo + Es Teh Manis Segar — Spesial Akhir Pekan"
        long_headline = "Hemat 25% untuk Pemesanan Paket Keluarga & Arisan Kantor Hari Ini"
        long_price = "Rp 1.250.000 / paket (Hemat 25%)"
        long_cta = "Pesan Sekarang via WhatsApp Resmi"
        long_caption = "“Cita rasa kaldu sapi asli” • Siap antar area kota — Bebas bahan pengawet & halal 100%."
        draft = {
            "draft_id": "drf_long",
            "workspace_id": "ws_long",
            "title": long_title,
            "headline": long_headline,
            "price_label": long_price,
            "cta_text": long_cta,
            "caption": long_caption,
            "asset_id": "asset_bakso_bowl_v1",
            "version": 3,
            "revision_hash": "b" * 64,
            "layer_layout": {"title": {"x": 8, "y": 15, "scale": 100}},
        }

        svg_bytes = render_poster_svg(draft, asset, long_ws)
        png_bytes = render_poster_png(draft, asset, long_ws)

        svg_root = ElementTree.fromstring(svg_bytes)
        svg_text = " ".join("".join(el.itertext()) for el in svg_root.iter())
        for full_value in (long_ws, long_price, long_cta):
            self.assertIn(full_value, svg_text)
        self.assertIn("“Cita rasa kaldu sapi asli” • Siap antar area kota —", svg_text)

        title_lines, _ = _fit_text_block(long_title, max_width_px=560, base_font_size=28, min_font_size=16, max_lines=2, bold=True)
        self.assertLessEqual(len(title_lines), 2)
        self.assertTrue("Pekan" in " ".join(title_lines))

        with Image.open(BytesIO(png_bytes)) as img:
            self.assertEqual(img.size, (640, 800))
            self.assertEqual(img.mode, "RGB")

    def test_layer_dimensions_persist_and_export_consistently(self):
        with tempfile.TemporaryDirectory() as temp:
            db_path = str(Path(temp) / "p08.sqlite3")
            assets = Path(temp) / "assets"
            shutil.copytree(DEFAULT_ASSETS_DIR, assets)
            server = create_server(port=0, db_path=db_path, creative_assets_dir=assets)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                url = f"http://127.0.0.1:{server.server_port}"
                def call(method, path, token=None, body=None):
                    headers = {"Content-Type": "application/json"}
                    if token:
                        headers["Authorization"] = f"Bearer {token}"
                    req = urllib.request.Request(
                        url + path,
                        data=json.dumps(body).encode() if body is not None else None,
                        headers=headers,
                        method=method,
                    )
                    try:
                        resp = urllib.request.urlopen(req)
                    except urllib.error.HTTPError as err:
                        resp = err
                    with resp:
                        raw_body = resp.read()
                        return resp.code, json.loads(raw_body) if path.endswith("/export") is False or resp.code >= 400 else raw_body
                _, sess = call("POST", "/v1/sessions", body={"actor_id": "actor_a", "passcode": "dev-a-pass"})
                token = sess["item"]["token"]
                _, demo = call("POST", "/v1/workspaces/demo", token, {})
                ws_id = demo["item"]["workspace"]["workspace_id"]
                _, sample = call("POST", f"/v1/workspaces/{ws_id}/creative-drafts/sample", token, {})
                draft = sample["item"]
                dpath = f"/v1/workspaces/{ws_id}/creative-drafts/{draft['draft_id']}"
                custom_layers = {
                    "headline": {"x": 12, "y": 26, "scale": 115, "width": 55, "height": 18},
                    "cta": {"x": 35, "y": 64, "scale": 100, "width": 52, "height": 12},
                    "photo": {"x": 14, "y": 36, "scale": 95, "width": 70, "height": 34},
                }
                code, saved = call("PATCH", dpath, token, {
                    "title": draft["title"],
                    "headline": draft["headline"],
                    "caption": draft["caption"],
                    "expected_version": draft["version"],
                    "layer_layout": custom_layers,
                })
                self.assertEqual(code, 200, saved)
                _, reloaded = call("GET", dpath, token)
                self.assertEqual(reloaded["item"]["layer_layout"], custom_layers)
                for fmt in ("svg", "png"):
                    pcode, prev = call("POST", dpath + "/preview", token, {"format": fmt})
                    self.assertEqual(pcode, 200)
                    ecode, _ = call("POST", dpath + "/export", token, {
                        "format": fmt,
                        "expected_version": prev["item"]["draft"]["version"],
                        "expected_revision_hash": prev["item"]["draft"]["revision_hash"],
                        "preview_sha256": prev["item"]["preview_sha256"],
                    })
                    self.assertEqual(ecode, 200)
                bad_code, _ = call("PATCH", dpath, token, {
                    "title": draft["title"],
                    "headline": draft["headline"],
                    "caption": draft["caption"],
                    "expected_version": prev["item"]["draft"]["version"],
                    "layer_layout": {"headline": {"x": 10, "y": 10, "scale": 100, "width": 5}},
                })
                self.assertEqual(bad_code, 422)
            finally:
                server.shutdown()
                thread.join()
                server.server_close()
