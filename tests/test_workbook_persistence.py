"""Regression tests for the native Univer workbook persistence slice (V3)."""

from __future__ import annotations

import json
import io
import os
import secrets
import tempfile
import unittest
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch

try:
    from fastapi.testclient import TestClient
    from app.v3 import app
except ModuleNotFoundError as exc:
    if exc.name not in {"httpx", "fastapi"}:
        raise
    raise unittest.SkipTest("Install the v3 extra to exercise the FastAPI workbook persistence slice.") from exc

from app.db import db_transaction
from app.migrations import apply_migrations
from app.workbook import MAX_CUSTOM_SHEETS, MAX_WORKBOOK_JSON_BYTES

PG_TEST_URL = os.environ.get("MARKETSTUDIO_TEST_POSTGRES_URL", "").strip()


class WorkbookPersistenceTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.db_path = str(root / "workbook.sqlite")
        self.credentials = {
            "tenant_a": secrets.token_urlsafe(32),
            "tenant_b": secrets.token_urlsafe(32),
        }
        identities = root / "identities.json"
        identities.touch(mode=0o600)
        identities.write_text(json.dumps(self.credentials))
        context = patch.dict(
            os.environ,
            MARKETSTUDIO_ENV="test",
            MARKETSTUDIO_V3_SQLITE=self.db_path,
            MARKETSTUDIO_V3_IDENTITIES=str(identities),
        )
        self.addCleanup(context.stop)
        context.start()
        self.client = self.enterContext(TestClient(app, raise_server_exceptions=False))

    def _headers_for(self, identity: str) -> dict[str, str]:
        res = self.client.post(
            "/v1/sessions",
            json={"actor_id": identity, "passcode": self.credentials[identity]},
        )
        self.assertEqual(res.status_code, 201, res.text)
        return {"X-Session-Token": res.json()["item"]["token"]}

    def _create_workspace(self, headers: dict[str, str], name: str) -> str:
        res = self.client.post("/v1/workspaces", headers=headers, json={"name": name})
        self.assertEqual(res.status_code, 201, res.text)
        return res.json()["item"]["workspace_id"]

    def _ledger_counts(self, workspace_id: str) -> dict[str, int]:
        tables = (
            "offerings",
            "purchases",
            "sales",
            "sale_lines",
            "inventory_batches",
            "inventory_pools",
            "stock_movements",
            "cash_movements",
        )
        with db_transaction(self.db_path) as conn:
            return {
                tbl: int(
                    conn.execute(
                        f"SELECT COUNT(*) AS c FROM {tbl} WHERE workspace_id = ?",
                        (workspace_id,),
                    ).fetchone()["c"]
                )
                for tbl in tables
            }

    def test_official_columns_have_backend_source_and_method(self):
        from app.workbook import build_linked_sheets_metadata

        sheets = build_linked_sheets_metadata()
        self.assertEqual(len(sheets), 8)
        for sheet in sheets:
            self.assertTrue(sheet["source_label"])
            self.assertEqual(len(sheet["columns"]), len(sheet["column_methods"]))
            self.assertTrue(all(sheet["column_methods"]))
        summary = next(sheet for sheet in sheets if sheet["id"] == "ringkasan")
        self.assertEqual(len(summary["value_methods"]), 8)
        self.assertIn("pembalikan", summary["value_methods"][0])

    def test_named_workbooks_keep_independent_revision_data_and_projection(self) -> None:
        owner = self._headers_for("tenant_a")
        outsider = self._headers_for("tenant_b")
        workspace_id = self._create_workspace(owner, "Usaha banyak workbook")
        base = f"/v1/workspaces/{workspace_id}/workbook"
        prior_ledger = self._ledger_counts(workspace_id)
        custom = self.client.post(base + "s", headers=owner, json={"name": "Catatan", "kind": "custom"})
        self.assertEqual(custom.status_code, 201, custom.text)
        workbook_id = custom.json()["item"]["workbook_id"]
        link = base + f"?workbook_id={workbook_id}"
        status = self.client.get(link, headers=owner)
        self.assertEqual(status.status_code, 200, status.text)
        item = status.json()["item"]
        self.assertEqual(item["linked_sheets"], [])
        sheet = item["workbook"]["sheetOrder"][0]
        item["workbook"]["sheets"][sheet]["cellData"] = {"0": {"0": {"v": "Khusus", "t": 1}}}
        save = self.client.put(link, headers=owner, json={"workbook": item["workbook"], "revision": 0})
        self.assertEqual(save.status_code, 200, save.text)
        rename = self.client.put(base + f"s?workbook_id={workbook_id}", headers=owner, json={"name": "Catatan baru"})
        self.assertEqual(rename.status_code, 200, rename.text)
        reread = self.client.get(link, headers=owner).json()["item"]
        self.assertEqual(reread["revision"], 1)
        self.assertEqual(reread["workbook"]["sheets"][sheet]["cellData"]["0"]["0"]["v"], "Khusus")
        default = self.client.get(base, headers=owner).json()["item"]
        self.assertEqual(default["revision"], 0)
        self.assertTrue(default["linked_sheets"])
        self.assertEqual(default["workbook"]["sheets"][sheet]["cellData"], {})
        rows = self.client.get(base + "s", headers=owner).json()["item"]["workbooks"]
        self.assertEqual({row["display_name"] for row in rows}, {"Data Usaha", "Catatan baru"})
        duplicate = self.client.post(base + "s", headers=owner, json={"name": "Salinan", "source_workbook_id": workbook_id})
        self.assertEqual(duplicate.status_code, 201, duplicate.text)
        copy = self.client.get(base, headers=owner, params={"workbook_id": duplicate.json()["item"]["workbook_id"]}).json()["item"]
        self.assertEqual(copy["revision"], 0)
        self.assertEqual(copy["linked_sheets"], [])
        self.assertEqual(copy["workbook"], reread["workbook"])
        other_workspace = self._create_workspace(outsider, "Usaha lain")
        denied_copy = self.client.post(f"/v1/workspaces/{other_workspace}/workbooks", headers=outsider,
                                       json={"name": "Salinan", "source_workbook_id": workbook_id})
        self.assertEqual(denied_copy.status_code, 404)
        self.assertEqual(self.client.get(link, headers=outsider).status_code, 404)
        self.assertEqual(self._ledger_counts(workspace_id), prior_ledger)

    def test_export_escapes_sheet_name_bounds_body_and_checks_tenant(self) -> None:
        headers_a = self._headers_for("tenant_a")
        headers_b = self._headers_for("tenant_b")
        workspace = self._create_workspace(headers_a, "Ekspor")
        path = f"/v1/workspaces/{workspace}/worksheet/export"
        payload = {"snapshot": {"sheetOrder": ["a"], "sheets": {"a": {"name": 'Nama " & <tes>', "cellData": {}}}}}
        self.assertEqual(self.client.post(path, headers=headers_b, json=payload).status_code, 404)
        response = self.client.post(path, headers=headers_a, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            root = ET.fromstring(archive.read("xl/workbook.xml"))
        sheet = root.find(".//{http://schemas.openxmlformats.org/spreadsheetml/2006/main}sheet")
        self.assertIsNotNone(sheet)
        self.assertEqual(sheet.attrib["name"], 'Nama " & <tes>')
        for cell_data in ({"500": {"0": {"v": "x"}}}, {"0": {"52": {"v": "x"}}}, {"9" * 5000: {}}):
            bad = {"snapshot": {"sheetOrder": ["a"], "sheets": {"a": {"name": "A", "cellData": cell_data}}}}
            self.assertEqual(self.client.post(path, headers=headers_a, json=bad).status_code, 422)
        too_large = {"snapshot": {"sheets": {}, "padding": "x" * 1_048_577}}
        self.assertEqual(self.client.post(path, headers=headers_a, json=too_large).status_code, 400)

    def test_manual_workbook_save_and_export_do_not_consume_ai_quota(self) -> None:
        headers = self._headers_for("tenant_a")
        workspace = self._create_workspace(headers, "Kuota Manual")
        service = app.state.service
        service.reserve_ai_quota(workspace, "tenant_a", "chat")
        before = service.get_ai_quota("tenant_a")["usage"]

        path = f"/v1/workspaces/{workspace}/workbook"
        payload = {
            "workbook": {
                "id": "marketstudio-spreadsheet",
                "name": "Data Usaha",
                "sheetOrder": ["lembar-kustom"],
                "sheets": {
                    "lembar-kustom": {
                        "id": "lembar-kustom",
                        "name": "Lembar Kustom",
                        "rowCount": 100,
                        "columnCount": 26,
                        "cellData": {"0": {"0": {"v": "Manual"}}},
                    }
                },
            },
            "revision": 0,
        }
        saved = self.client.put(path, headers=headers, json=payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(self.client.get(path, headers=headers).status_code, 200)
        export_path = f"/v1/workspaces/{workspace}/worksheet/export"
        snapshot = {
            "sheetOrder": ["custom"],
            "sheets": {"custom": {"name": "Lembar", "cellData": {"0": {"0": {"v": "Manual"}}}}},
        }
        self.assertEqual(self.client.post(export_path, headers=headers, json={"snapshot": snapshot}).status_code, 200)
        self.assertEqual(service.get_ai_quota("tenant_a")["usage"], before)

    def test_custom_workbook_dimensions_round_trip_and_validate_bounds(self) -> None:
        headers = self._headers_for("tenant_a")
        workspace = self._create_workspace(headers, "Ukuran kolom dan baris")
        path = f"/v1/workspaces/{workspace}/workbook"
        sheet = {
            "name": "Rencana",
            "rowCount": 4,
            "columnCount": 3,
            "rowData": {"1": {"h": 70, "ia": 0}, "2": {"ah": 32.5, "ia": 1}},
            "columnData": {"0": {"w": 210}},
        }
        workbook = {
            "id": "data-usaha",
            "name": "Data Usaha",
            "sheetOrder": ["custom"],
            "sheets": {"custom": sheet},
        }
        response = self.client.put(path, headers=headers, json={"revision": 0, "workbook": workbook})
        self.assertEqual(response.status_code, 200, response.text)
        loaded = self.client.get(path, headers=headers).json()["item"]["workbook"]["sheets"]["custom"]
        for field in ("rowData", "columnData"):
            self.assertEqual(loaded[field], sheet[field])
        for field, value in (
            ("rowData", {"4": {"h": 50}}),
            ("rowData", {"1": {"h": -1}}),
            ("rowData", {"2": {"ia": True}}),
            ("columnData", {"0": {"w": 100_000}}),
            ("columnData", {"0": {"custom": {"ignored": "value"}}}),
        ):
            with self.subTest(field=field, value=value):
                invalid = {**workbook, "sheets": {"custom": {**sheet, field: value}}}
                response = self.client.put(path, headers=headers, json={"revision": 1, "workbook": invalid})
                self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.client.get(path, headers=headers).json()["item"]["revision"], 1)

    def test_workbook_drawing_resources_round_trip_and_reject_unsafe_images(self) -> None:
        headers = self._headers_for("tenant_a")
        workspace = self._create_workspace(headers, "Gambar")
        path = f"/v1/workspaces/{workspace}/workbook"
        image = "data:image/png;base64," + "A" * 64
        drawing = {"imageSource": image, "transform": {"left": 10, "top": 20, "width": 50, "height": 40}}
        resource = {
            "name": "SHEET_DRAWING_PLUGIN",
            "data": json.dumps({
                "lembar-kustom": {"data": {"d1": drawing}, "order": ["d1"]}
            }),
        }
        base_sheet = {
            "id": "lembar-kustom",
            "name": "Lembar Kustom",
            "rowCount": 10,
            "columnCount": 5,
            "cellData": {},
        }
        payload = {
            "revision": 0,
            "workbook": {
                "id": "marketstudio-spreadsheet",
                "name": "Data Usaha",
                "sheetOrder": ["lembar-kustom"],
                "sheets": {"lembar-kustom": base_sheet},
                "resources": [resource],
            },
        }
        saved = self.client.put(path, headers=headers, json=payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        loaded = self.client.get(path, headers=headers)
        self.assertEqual(loaded.status_code, 200, loaded.text)
        self.assertEqual(loaded.json()["item"]["workbook"]["resources"], [resource])

        svg = {
            "name": "SHEET_DRAWING_PLUGIN",
            "data": json.dumps({"lembar-kustom": {
                "data": {"d1": {"imageSource": "data:image/svg+xml;base64,PHN2Zz4="}}
            }}),
        }
        linked = {
            "name": "SHEET_DRAWING_PLUGIN",
            "data": json.dumps({"ringkasan": {
                "data": {"d1": drawing}
            }}),
        }
        for bad_resource in (svg, linked):
            bad = {
                "revision": 1,
                "workbook": {**payload["workbook"], "resources": [bad_resource]},
            }
            res = self.client.put(path, headers=headers, json=bad)
            self.assertEqual(res.status_code, 422, res.text)

    def test_xlsx_import_round_trips_export_and_skips_reserved_sheets(self) -> None:
        import base64
        import io
        import zipfile

        headers = self._headers_for("tenant_a")
        workspace = self._create_workspace(headers, "Impor XLSX")
        export_path = f"/v1/workspaces/{workspace}/worksheet/export"
        import_path = f"/v1/workspaces/{workspace}/worksheet/import"
        snapshot = {"sheetOrder": ["custom"], "sheets": {"custom": {"name": "Lembar", "cellData": {
            "0": {"0": {"v": "Produk A"}, "1": {"v": 12500}, "2": {"v": True}, "3": {"f": "=1+1", "v": 2}},
        }}}}
        exported = self.client.post(export_path, headers=headers, json={"snapshot": snapshot})
        self.assertEqual(exported.status_code, 200, exported.text)
        imported = self.client.post(
            import_path, headers=headers, json={"file": base64.b64encode(exported.content).decode()}
        )
        self.assertEqual(imported.status_code, 200, imported.text)
        result = imported.json()["item"]
        sheet = result["snapshot"]["sheets"][result["snapshot"]["sheetOrder"][0]]
        self.assertEqual(sheet["name"], "Lembar")
        self.assertEqual(sheet["cellData"]["0"]["0"], {"v": "Produk A"})
        self.assertEqual(sheet["cellData"]["0"]["1"], {"v": 12500})
        self.assertEqual(sheet["cellData"]["0"]["2"], {"v": True})
        self.assertEqual(sheet["cellData"]["0"]["3"], {"f": "=1+1", "v": 2})

        main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
        relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as archive:
            archive.writestr(
                "xl/workbook.xml",
                f'<workbook xmlns="{main}" xmlns:r="{relationships}"><sheets>'
                '<sheet name="Ringkasan" sheetId="1" r:id="rId1"/>'
                '<sheet name="Data" sheetId="2" r:id="rId2"/></sheets></workbook>',
            )
            archive.writestr(
                "xl/_rels/workbook.xml.rels",
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>'
                '<Relationship Id="rId2" Type="worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
            )
            archive.writestr(
                "xl/worksheets/sheet1.xml",
                f'<worksheet xmlns="{main}"><sheetData><row r="1">'
                '<c r="A1" t="inlineStr"><is><t>rahasia</t></is></c></row></sheetData></worksheet>',
            )
            archive.writestr(
                "xl/worksheets/sheet2.xml",
                f'<worksheet xmlns="{main}"><sheetData><row r="1">'
                '<c r="A1"><v>42</v></c>'
                '<c r="B1" t="inlineStr"><is><t>_x0001_awal</t></is></c>'
                '</row></sheetData></worksheet>',
            )
        manual = self.client.post(
            import_path, headers=headers, json={"file": base64.b64encode(buf.getvalue()).decode()}
        )
        self.assertEqual(manual.status_code, 200, manual.text)
        manual_result = manual.json()["item"]
        self.assertEqual(manual_result["snapshot"]["sheetOrder"], ["data"])
        self.assertEqual(manual_result["snapshot"]["sheets"]["data"]["cellData"]["0"]["0"], {"v": 42})
        self.assertEqual(manual_result["snapshot"]["sheets"]["data"]["cellData"]["0"]["1"], {"v": "\x01awal"})
        self.assertTrue(any("Ringkasan" in note for note in manual_result["limitations"]))

        self.assertEqual(self.client.post(import_path, headers=headers, json={"file": "bukan-base64!"}).status_code, 422)
        self.assertEqual(
            self.client.post(
                import_path, headers=headers, json={"file": base64.b64encode(b"bukan zip").decode()}
            ).status_code,
            422,
        )

    def test_xlsx_import_keeps_long_identifiers_as_text(self) -> None:
        import base64
        import io
        import zipfile

        headers = self._headers_for("tenant_a")
        workspace = self._create_workspace(headers, "Impor XLSX identitas")
        import_path = f"/v1/workspaces/{workspace}/worksheet/import"
        main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
        relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as archive:
            archive.writestr(
                "xl/workbook.xml",
                f'<workbook xmlns="{main}" xmlns:r="{relationships}"><sheets>'
                '<sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>',
            )
            archive.writestr(
                "xl/_rels/workbook.xml.rels",
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
            )
            archive.writestr(
                "xl/worksheets/sheet1.xml",
                f'<worksheet xmlns="{main}"><sheetData><row r="1">'
                '<c r="A1"><v>0012345</v></c>'
                '<c r="B1"><v>1234567890123456</v></c>'
                '<c r="C1"><v>12500</v></c>'
                '<c r="D1"><v>12.5</v></c>'
                '</row></sheetData></worksheet>',
            )
        imported = self.client.post(
            import_path, headers=headers, json={"file": base64.b64encode(buf.getvalue()).decode()}
        )
        self.assertEqual(imported.status_code, 200, imported.text)
        result = imported.json()["item"]["snapshot"]
        cells = result["sheets"][result["sheetOrder"][0]]["cellData"]["0"]
        self.assertEqual(cells["0"], {"v": "0012345"})
        self.assertEqual(cells["1"], {"v": "1234567890123456"})
        self.assertEqual(cells["2"], {"v": 12500})
        self.assertEqual(cells["3"], {"v": 12.5})

    def test_xlsx_exports_local_formulas_and_literal_text(self) -> None:
        headers = self._headers_for("tenant_a")
        workspace = self._create_workspace(headers, "Ekspor Formula")
        path = f"/v1/workspaces/{workspace}/worksheet/export"
        snapshot = {"sheetOrder": ["custom"], "sheets": {"custom": {"name": "Lembar", "cellData": {
            "0": {"0": {"v": "=3+4\u0001"}, "1": {"f": "=SUM(2,3)", "v": 5}, "2": {"v": True}},
        }}}}
        response = self.client.post(path, headers=headers, json={"snapshot": snapshot})
        self.assertEqual(response.status_code, 200, response.text)
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            for name in archive.namelist():
                ET.fromstring(archive.read(name))
            root = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        self.assertEqual(root.find(".//s:c[@r='A1']/s:is/s:t", ns).text, "=3+4_x0001_")
        self.assertEqual(root.find(".//s:c[@r='B1']/s:f", ns).text, "SUM(2,3)")
        self.assertEqual(root.find(".//s:c[@r='C1']", ns).attrib["t"], "b")
        cell = snapshot["sheets"]["custom"]["cellData"]["0"]["1"]
        for formula in ('=IMAGE("fixture")', "='[External.xlsx]Sheet'!A1", '=_xlfn.WEBSERVICE("fixture")'):
            cell["f"] = formula
            self.assertEqual(self.client.post(path, headers=headers, json={"snapshot": snapshot}).status_code, 422)
        cell["f"] = "=2+3"
        cell["v"] = float("inf")
        response = self.client.post(path, headers=headers, content=json.dumps({"snapshot": snapshot}))
        self.assertEqual(response.status_code, 422)
        cell["v"] = 5
        snapshot["sheetOrder"].append("duplicate")
        snapshot["sheets"]["duplicate"] = {"name": "lembar", "cellData": {}}
        self.assertEqual(self.client.post(path, headers=headers, json={"snapshot": snapshot}).status_code, 422)
        with db_transaction(self.db_path) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM v3_workbooks").fetchone()["n"], 0)

    def test_two_tenants_isolation_and_authorization(self) -> None:
        headers_a = self._headers_for("tenant_a")
        headers_b = self._headers_for("tenant_b")
        ws_a = self._create_workspace(headers_a, "Usaha Tenant A")
        ws_b = self._create_workspace(headers_b, "Usaha Tenant B")
        path_a = f"/v1/workspaces/{ws_a}/workbook"
        path_b = f"/v1/workspaces/{ws_b}/workbook"

        # Unauthenticated requests fail closed with 401
        self.assertEqual(self.client.get(path_a).status_code, 401)
        self.assertEqual(self.client.put(path_a, json={}).status_code, 401)

        # Tenant A saves custom workbook
        wb_a = {
            "workbook": {
                "id": "marketstudio-spreadsheet",
                "name": "Data Usaha",
                "sheetOrder": ["lembar-kustom"],
                "sheets": {
                    "lembar-kustom": {
                        "id": "lembar-kustom",
                        "name": "Lembar Kustom",
                        "rowCount": 100,
                        "columnCount": 26,
                        "cellData": {"0": {"0": {"v": "Rahasia A", "t": 1}}},
                    }
                },
            },
            "revision": 0,
        }
        save_a = self.client.put(path_a, headers=headers_a, json=wb_a)
        self.assertEqual(save_a.status_code, 200, save_a.text)
        self.assertEqual(save_a.json()["item"], {"revision": 1})

        # Tenant B cannot read or write Tenant A's workbook (404 anti-enumeration)
        self.assertEqual(self.client.get(path_a, headers=headers_b).status_code, 404)
        self.assertEqual(self.client.put(path_a, headers=headers_b, json=wb_a).status_code, 404)

        # Tenant B's own workbook remains clean and independent
        get_b = self.client.get(path_b, headers=headers_b)
        self.assertEqual(get_b.status_code, 200, get_b.text)
        self.assertEqual(get_b.json()["item"]["revision"], 0)
        self.assertEqual(
            get_b.json()["item"]["workbook"]["sheets"]["lembar-kustom"]["cellData"],
            {},
        )

        # Non-owner active member can read (can_edit=False) but cannot write (403)
        app.state.service.add_membership(ws_a, "tenant_b", role="member")
        read_member = self.client.get(path_a, headers=headers_b)
        self.assertEqual(read_member.status_code, 200)
        self.assertFalse(read_member.json()["item"]["can_edit"])
        self.assertEqual(
            read_member.json()["item"]["workbook"]["sheets"]["lembar-kustom"]["cellData"]["0"]["0"]["v"],
            "Rahasia A",
        )
        self.assertEqual(self.client.put(path_a, headers=headers_b, json=wb_a).status_code, 403)

        # Revoked member returns to 404
        app.state.service.revoke_membership(ws_a, "tenant_b")
        self.assertEqual(self.client.get(path_a, headers=headers_b).status_code, 404)
        self.assertEqual(self.client.put(path_a, headers=headers_b, json=wb_a).status_code, 404)

    def test_stale_revision_cas_and_idempotent_retry(self) -> None:
        headers = self._headers_for("tenant_a")
        ws_id = self._create_workspace(headers, "Warung CAS")
        path = f"/v1/workspaces/{ws_id}/workbook"

        payload_a = {
            "workbook": {
                "sheetOrder": ["lembar-kustom"],
                "sheets": {
                    "lembar-kustom": {
                        "id": "lembar-kustom",
                        "name": "Lembar Kustom",
                        "cellData": {"0": {"0": {"v": 100, "t": 2}}},
                    }
                },
            },
            "revision": 0,
        }
        # First save succeeds -> revision 1
        r1 = self.client.put(path, headers=headers, json=payload_a)
        self.assertEqual(r1.status_code, 200, r1.text)
        self.assertEqual(r1.json()["item"], {"revision": 1})

        # Idempotent retry of same payload with revision 0 returns current revision 1
        r1_retry = self.client.put(path, headers=headers, json=payload_a)
        self.assertEqual(r1_retry.status_code, 200, r1_retry.text)
        self.assertEqual(r1_retry.json()["item"], {"revision": 1})

        # Different payload with stale revision 0 fails 409
        payload_b = {
            "workbook": {
                "sheetOrder": ["lembar-kustom"],
                "sheets": {
                    "lembar-kustom": {
                        "id": "lembar-kustom",
                        "name": "Lembar Kustom",
                        "cellData": {"0": {"0": {"v": 200, "t": 2}}},
                    }
                },
            },
            "revision": 0,
        }
        stale = self.client.put(path, headers=headers, json=payload_b)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertEqual(stale.json()["code"], "workbook_conflict")

        # Advancing with revision 1 succeeds -> revision 2
        payload_b["revision"] = 1
        r2 = self.client.put(path, headers=headers, json=payload_b)
        self.assertEqual(r2.status_code, 200, r2.text)
        self.assertEqual(r2.json()["item"], {"revision": 2})

        # ABA stale revision 0 when server is at revision 2 also fails 409 even if payload matches old state A
        payload_a_again = {**payload_a, "revision": 2}
        r3 = self.client.put(path, headers=headers, json=payload_a_again)
        self.assertEqual(r3.status_code, 200, r3.text)
        self.assertEqual(r3.json()["item"], {"revision": 3})

        # Replaying revision 0 against revision 3 (even with matching body) fails 409
        stale_aba = self.client.put(path, headers=headers, json=payload_a)
        self.assertEqual(stale_aba.status_code, 409, stale_aba.text)
        self.assertEqual(stale_aba.json()["code"], "workbook_conflict")

    def test_multi_sheet_formula_cross_sheet_roundtrip_and_restart(self) -> None:
        headers = self._headers_for("tenant_a")
        ws_id = self._create_workspace(headers, "Toko Formula")
        path = f"/v1/workspaces/{ws_id}/workbook"

        # Initial load shows default custom sheet + server-owned read-only linked metadata
        initial = self.client.get(path, headers=headers)
        self.assertEqual(initial.status_code, 200, initial.text)
        init_item = initial.json()["item"]
        self.assertEqual(init_item["revision"], 0)
        self.assertTrue(init_item["can_edit"])
        self.assertEqual(init_item["linked_projections_status"], "complete")
        self.assertEqual(
            [s["id"] for s in init_item["linked_sheets"]],
            ["ringkasan", "produk-jasa", "pembelian", "penjualan", "persediaan", "keuangan", "hpp-costing", "bep"],
        )
        self.assertTrue(all(s["read_only"] and s["server_owned"] for s in init_item["linked_sheets"]))
        self.assertTrue(init_item["linked_sheets"][0]["materialized"])
        self.assertTrue(init_item["linked_sheets"][1]["materialized"])
        self.assertTrue(init_item["linked_sheets"][2]["materialized"])
        self.assertTrue(init_item["linked_sheets"][3]["materialized"])
        self.assertTrue(all(s["materialized"] for s in init_item["linked_sheets"][4:]))

        before_ledger = self._ledger_counts(ws_id)

        multi_sheet = {
            "workbook": {
                "id": "marketstudio-spreadsheet",
                "name": "Data Usaha",
                "sheetOrder": ["lembar-kustom", "skenario-harga", "proyeksi-q1"],
                "styles": {
                    "hdr": {"bl": 1, "cl": {"rgb": "#0F172A"}},
                },
                "sheets": {
                    "lembar-kustom": {
                        "id": "lembar-kustom",
                        "name": "Lembar Kustom",
                        "rowCount": 120,
                        "columnCount": 26,
                        "tabColor": "#0F766E",
                        "cellData": {
                            "0": {
                                "0": {"v": "Modal", "t": 1, "s": "hdr"},
                                "1": {"v": 150000, "t": 2},
                                "2": {"v": True, "t": 3},
                            },
                            "1": {
                                "0": {"f": "=SUM(B1:B1)"},
                                "1": {"f": "=Ringkasan!C2+'Produk & Jasa'!F2"},
                            },
                        },
                    },
                    "skenario-harga": {
                        "id": "skenario-harga",
                        "name": "Skenario Harga",
                        "rowCount": 100,
                        "columnCount": 26,
                        "cellData": {
                            "0": {
                                "0": {"f": "='Lembar Kustom'!B1*1.15", "t": 2},
                                "1": {"f": "=IF(Penjualan!E2>0, Penjualan!E2, 0)"},
                            }
                        },
                    },
                    "proyeksi-q1": {
                        "id": "proyeksi-q1",
                        "name": "Proyeksi Q1",
                        "rowCount": 80,
                        "columnCount": 16,
                        "cellData": {
                            "2": {
                                "3": {"f": "=AVERAGE('Skenario Harga'!A1,'Lembar Kustom'!B1)"},
                            }
                        },
                    },
                },
            },
            "revision": 0,
        }
        saved = self.client.put(path, headers=headers, json=multi_sheet)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["item"], {"revision": 1})

        # Verify zero mutation of Business Studio ledger
        self.assertEqual(self._ledger_counts(ws_id), before_ledger)
        self.assertTrue(all(v == 0 for v in before_ledger.values()))

        # Restart TestClient against same SQLite DB and verify lossless restore
        with TestClient(app, raise_server_exceptions=False) as fresh_client:
            reloaded = fresh_client.get(path, headers=headers)
            self.assertEqual(reloaded.status_code, 200, reloaded.text)
            item = reloaded.json()["item"]
            self.assertEqual(item["revision"], 1)
            self.assertTrue(item["can_edit"])
            wb = item["workbook"]
            self.assertEqual(wb["sheetOrder"], ["lembar-kustom", "skenario-harga", "proyeksi-q1"])
            self.assertEqual(
                wb["sheets"]["lembar-kustom"]["cellData"]["1"]["1"]["f"],
                "=Ringkasan!C2+'Produk & Jasa'!F2",
            )
            self.assertEqual(
                wb["sheets"]["skenario-harga"]["cellData"]["0"]["0"]["f"],
                "='Lembar Kustom'!B1*1.15",
            )
            self.assertEqual(
                wb["sheets"]["skenario-harga"]["cellData"]["0"]["1"]["f"],
                "=IF(Penjualan!E2>0, Penjualan!E2, 0)",
            )
            self.assertEqual(
                wb["sheets"]["proyeksi-q1"]["cellData"]["2"]["3"]["f"],
                "=AVERAGE('Skenario Harga'!A1,'Lembar Kustom'!B1)",
            )
            self.assertEqual(wb["styles"], {"hdr": {"bl": 1, "cl": {"rgb": "#0F172A"}}})

    def test_linked_sheets_read_only_bounded_json_and_legacy_worksheet_preserved(self) -> None:
        headers = self._headers_for("tenant_a")
        ws_id = self._create_workspace(headers, "Toko Validasi")
        wb_path = f"/v1/workspaces/{ws_id}/workbook"
        ws_path = f"/v1/workspaces/{ws_id}/worksheet"

        # Attempting to write any linked business sheet ID or reserved name is rejected (422)
        for bad_id, bad_name in (
            ("penjualan", "Penjualan"),
            ("ringkasan", "Ringkasan"),
            ("custom-1", "Produk & Jasa"),
        ):
            res = self.client.put(
                wb_path,
                headers=headers,
                json={
                    "workbook": {
                        "sheetOrder": [bad_id],
                        "sheets": {
                            bad_id: {
                                "id": bad_id,
                                "name": bad_name,
                                "cellData": {"0": {"0": {"v": "palsu", "t": 1}}},
                            }
                        },
                    },
                    "revision": 0,
                },
            )
            self.assertEqual(res.status_code, 422, res.text)
            self.assertEqual(res.json()["code"], "linked_sheet_read_only")

        # Bounded JSON checks: too many sheets, invalid formula, out-of-bounds cell, non-finite float, oversized JSON
        too_many_ids = [f"sheet-{i}" for i in range(MAX_CUSTOM_SHEETS + 1)]
        res_many = self.client.put(
            wb_path,
            headers=headers,
            json={
                "workbook": {
                    "sheetOrder": too_many_ids,
                    "sheets": {sid: {"id": sid, "name": f"Sheet {sid}"} for sid in too_many_ids},
                },
                "revision": 0,
            },
        )
        self.assertEqual(res_many.status_code, 422, res_many.text)

        for invalid_cell in (
            {"0": {"0": {"f": "SUM(A1:A2)"}}},
            {"100": {"0": {"v": 1}}},
            {"0": {"26": {"v": 1}}},
            {"0": {"0": {"v": [1, 2]}}},
            {"0": {"0": {"extra": "forbidden", "v": 1}}},
        ):
            res_cell = self.client.put(
                wb_path,
                headers=headers,
                json={
                    "workbook": {
                        "sheetOrder": ["lembar-kustom"],
                        "sheets": {
                            "lembar-kustom": {
                                "id": "lembar-kustom",
                                "name": "Lembar Kustom",
                                "rowCount": 100,
                                "columnCount": 26,
                                "cellData": invalid_cell,
                            }
                        },
                    },
                    "revision": 0,
                },
            )
            self.assertEqual(res_cell.status_code, 422, res_cell.text)

        # Oversized workbook JSON (> MAX_WORKBOOK_JSON_BYTES) rejected cleanly
        big_cells = {
            str(r): {"0": {"v": "x" * 2048, "t": 1}}
            for r in range((MAX_WORKBOOK_JSON_BYTES // 2048) + 20)
        }
        res_big = self.client.put(
            wb_path,
            headers=headers,
            json={
                "workbook": {
                    "sheetOrder": ["lembar-kustom"],
                    "sheets": {
                        "lembar-kustom": {
                            "id": "lembar-kustom",
                            "name": "Lembar Kustom",
                            "rowCount": 400,
                            "columnCount": 26,
                            "cellData": big_cells,
                        }
                    },
                },
                "revision": 0,
            },
        )
        self.assertEqual(res_big.status_code, 422, res_big.text)
        self.assertEqual(res_big.json()["code"], "workbook_too_large")

        # Legacy /worksheet client remains completely preserved and isolated from /workbook
        legacy_put = self.client.put(
            ws_path,
            headers=headers,
            json={"cells": {"0": {"0": {"v": "Legacy", "t": 1}}}, "revision": 0},
        )
        self.assertEqual(legacy_put.status_code, 200, legacy_put.text)
        self.assertEqual(legacy_put.json()["item"], {"revision": 1})
        legacy_get = self.client.get(ws_path, headers=headers)
        self.assertEqual(
            legacy_get.json()["item"],
            {"cells": {"0": {"0": {"v": "Legacy", "t": 1}}}, "revision": 1, "can_edit": True},
        )
        wb_get = self.client.get(wb_path, headers=headers)
        self.assertEqual(wb_get.json()["item"]["revision"], 0)
        self.assertEqual(wb_get.json()["item"]["workbook"]["sheets"]["lembar-kustom"]["cellData"], {})

    def test_ringkasan_linked_projection_empty_vs_transactions_refresh_and_no_ledger_mutation(self) -> None:
        headers = self._headers_for("tenant_a")
        ws_res = self.client.post(
            "/v1/workspaces",
            headers=headers,
            json={"name": "Warung Makmur", "timezone": "Asia/Makassar"},
        )
        self.assertEqual(ws_res.status_code, 201, ws_res.text)
        ws_id = ws_res.json()["item"]["workspace_id"]
        wb_path = f"/v1/workspaces/{ws_id}/workbook"
        report_path = f"/v1/workspaces/{ws_id}/reports/daily"

        # 1. Brand-new workspace: Ringkasan reflects valid zero KPIs & workspace timezone
        empty_wb = self.client.get(wb_path, headers=headers)
        self.assertEqual(empty_wb.status_code, 200, empty_wb.text)
        empty_item = empty_wb.json()["item"]
        self.assertEqual(empty_item["linked_projections_status"], "complete")
        ringkasan_empty = next(s for s in empty_item["linked_sheets"] if s["id"] == "ringkasan")
        self.assertTrue(ringkasan_empty["materialized"])
        self.assertTrue(ringkasan_empty["read_only"])
        self.assertTrue(ringkasan_empty["server_owned"])
        self.assertEqual(ringkasan_empty["period"]["timezone"], "Asia/Makassar")
        self.assertEqual(ringkasan_empty["columns"], ["Metrik", "Periode", "Nilai", "Satuan", "Catatan"])
        self.assertEqual(
            [ringkasan_empty["cellData"]["0"][str(i)]["v"] for i in range(5)],
            ["Metrik", "Periode", "Nilai", "Satuan", "Catatan"],
        )
        for row_idx, metric_name in (
            ("1", "Omzet"),
            ("2", "HPP"),
            ("3", "Laba Kotor"),
            ("4", "Kas Masuk"),
            ("5", "Kas Keluar"),
            ("6", "Arus Kas Bersih"),
            ("7", "Nilai Persediaan Akhir"),
        ):
            self.assertEqual(ringkasan_empty["cellData"][row_idx]["0"]["v"], metric_name)
            self.assertEqual(ringkasan_empty["cellData"][row_idx]["2"], {"v": 0, "t": 2})
        self.assertEqual(ringkasan_empty["cellData"]["8"]["0"]["v"], "Status Pajak")
        self.assertEqual(ringkasan_empty["cellData"]["8"]["2"], {"v": "not_assessed", "t": 1})

        # GET /workbook must not persist a workbook row or mutate ledger
        with db_transaction(self.db_path) as conn:
            wb_rows = conn.execute(
                "SELECT COUNT(*) AS c FROM v3_workbooks WHERE workspace_id = ?", (ws_id,)
            ).fetchone()["c"]
        self.assertEqual(int(wb_rows), 0)
        self.assertTrue(all(v == 0 for v in self._ledger_counts(ws_id).values()))

        # 2. Record goods offering + purchase + sale on explicit date, then refresh GET /workbook
        tx_date = "2026-11-28"
        off_res = self.client.post(
            f"/v1/workspaces/{ws_id}/offerings",
            headers=headers,
            json={"name": "Beras Medium", "offering_type": "goods", "unit": "kg", "unit_price_idr": 14500},
        )
        self.assertEqual(off_res.status_code, 201, off_res.text)
        offering_id = off_res.json()["item"]["offering_id"]

        pur_res = self.client.post(
            f"/v1/workspaces/{ws_id}/purchases",
            headers=headers,
            json={"offering_id": offering_id, "qty": "10", "total_cost_idr": 120000, "occurred_at": f"{tx_date}T09:00:00+08:00"},
        )
        self.assertEqual(pur_res.status_code, 201, pur_res.text)

        sale_res = self.client.post(
            f"/v1/workspaces/{ws_id}/sales",
            headers=headers,
            json={
                "lines": [{"offering_id": offering_id, "qty": "2", "total_price_idr": 29000}],
                "occurred_at": f"{tx_date}T10:00:00+08:00",
            },
        )
        self.assertEqual(sale_res.status_code, 201, sale_res.text)

        daily = self.client.get(f"{report_path}?date={tx_date}", headers=headers)
        self.assertEqual(daily.status_code, 200, daily.text)
        report = daily.json()["report"]

        ledger_before_refresh = self._ledger_counts(ws_id)
        refreshed = self.client.get(f"{wb_path}?date={tx_date}", headers=headers)
        self.assertEqual(refreshed.status_code, 200, refreshed.text)
        refreshed_item = refreshed.json()["item"]
        self.assertEqual(refreshed_item["revision"], 0)
        ringkasan = next(s for s in refreshed_item["linked_sheets"] if s["id"] == "ringkasan")
        self.assertEqual(ringkasan["period"], report["period"])
        self.assertEqual(ringkasan["cellData"]["1"]["2"], {"v": report["revenue_idr"], "t": 2})
        self.assertEqual(ringkasan["cellData"]["2"]["2"], {"v": report["cogs_idr"], "t": 2})
        self.assertEqual(ringkasan["cellData"]["3"]["2"], {"v": report["gross_profit_idr"], "t": 2})
        self.assertEqual(ringkasan["cellData"]["4"]["2"], {"v": report["cash_in_idr"], "t": 2})
        self.assertEqual(ringkasan["cellData"]["5"]["2"], {"v": report["cash_out_idr"], "t": 2})
        self.assertEqual(ringkasan["cellData"]["6"]["2"], {"v": report["net_cash_flow_idr"], "t": 2})
        self.assertEqual(
            ringkasan["cellData"]["7"]["2"],
            {"v": report["ending_inventory"]["total_value_idr"], "t": 2},
        )
        inventory = next(sheet for sheet in refreshed_item["linked_sheets"] if sheet["id"] == "persediaan")
        self.assertEqual(inventory["cellData"]["1"]["2"]["v"], 8)
        self.assertEqual(inventory["cellData"]["1"]["4"]["v"], report["ending_inventory"]["total_value_idr"])
        finance = next(sheet for sheet in refreshed_item["linked_sheets"] if sheet["id"] == "keuangan")
        self.assertEqual(finance["cellData"]["1"]["5"]["v"], -120000)
        costing = next(sheet for sheet in refreshed_item["linked_sheets"] if sheet["id"] == "hpp-costing")
        self.assertEqual(costing["cellData"]["1"]["4"]["v"], 12000)
        self.assertEqual(costing["cellData"]["2"]["5"]["v"], 24000)
        with_bep = self.client.get(f"{wb_path}?date={tx_date}&bep_fixed_cost_idr=10000", headers=headers)
        self.assertEqual(with_bep.status_code, 200, with_bep.text)
        bep = next(sheet for sheet in with_bep.json()["item"]["linked_sheets"] if sheet["id"] == "bep")
        # Rp 10,000 fixed costs and Rp 2,500 contribution per unit.
        self.assertEqual(bep["cellData"]["1"]["6"]["v"], 4)
        self.assertEqual(bep["cellData"]["1"]["7"]["v"], 58000)
        self.assertEqual(finance["cellData"]["2"]["5"]["v"], report["net_cash_flow_idr"])
        self.assertEqual(self._ledger_counts(ws_id), ledger_before_refresh)

        # Invalid date matches reports/daily 422 contract
        bad_date = self.client.get(f"{wb_path}?date=28-11-2026", headers=headers)
        self.assertEqual(bad_date.status_code, 422)
        self.assertEqual(bad_date.json()["code"], "invalid_date")

        # Custom sheet CAS PUT continues to work without touching ledger
        custom_save = self.client.put(
            wb_path,
            headers=headers,
            json={
                "workbook": {
                    "sheetOrder": ["lembar-kustom"],
                    "sheets": {
                        "lembar-kustom": {
                            "id": "lembar-kustom",
                            "name": "Lembar Kustom",
                            "cellData": {"0": {"0": {"f": "=Ringkasan!C2*1.1"}}},
                        }
                    },
                },
                "revision": 0,
            },
        )
        self.assertEqual(custom_save.status_code, 200, custom_save.text)
        self.assertEqual(custom_save.json()["item"], {"revision": 1})
        self.assertEqual(self._ledger_counts(ws_id), ledger_before_refresh)

    def test_ringkasan_valid_zero_vs_unavailable_and_tenant_isolation(self) -> None:
        headers_a = self._headers_for("tenant_a")
        headers_b = self._headers_for("tenant_b")
        ws_a = self._create_workspace(headers_a, "Jasa Terbuka A")
        ws_b = self._create_workspace(headers_b, "Kosong Nol B")
        tx_date = "2026-11-29"

        # Tenant A records a service sale without direct_cost_idr -> cogs_status=open, gross_profit=unavailable
        svc_res = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={"name": "Konsultasi Desain", "offering_type": "service", "unit": "sesi", "unit_price_idr": 75000},
        )
        self.assertEqual(svc_res.status_code, 201, svc_res.text)
        svc_id = svc_res.json()["item"]["offering_id"]

        sale_res = self.client.post(
            f"/v1/workspaces/{ws_a}/sales",
            headers=headers_a,
            json={
                "lines": [{"offering_id": svc_id, "qty": "1", "total_price_idr": 75000}],
                "occurred_at": f"{tx_date}T11:00:00+07:00",
            },
        )
        self.assertEqual(sale_res.status_code, 201, sale_res.text)

        wb_a = self.client.get(f"/v1/workspaces/{ws_a}/workbook?date={tx_date}", headers=headers_a)
        self.assertEqual(wb_a.status_code, 200, wb_a.text)
        ring_a = next(s for s in wb_a.json()["item"]["linked_sheets"] if s["id"] == "ringkasan")
        # Omzet is numeric 75000; HPP & Laba Kotor are unavailable (not 0!)
        self.assertEqual(ring_a["cellData"]["1"]["2"], {"v": 75000, "t": 2})
        self.assertEqual(ring_a["cellData"]["2"]["2"], {"v": "Belum tersedia", "t": 1})
        self.assertEqual(ring_a["cellData"]["3"]["2"], {"v": "Belum tersedia", "t": 1})
        # Cash out & ending inventory are valid 0
        self.assertEqual(ring_a["cellData"]["5"]["2"], {"v": 0, "t": 2})
        self.assertEqual(ring_a["cellData"]["7"]["2"], {"v": 0, "t": 2})

        # Tenant isolation: Tenant B cannot read Tenant A's workbook (404)
        self.assertEqual(
            self.client.get(f"/v1/workspaces/{ws_a}/workbook?date={tx_date}", headers=headers_b).status_code,
            404,
        )
        # Tenant B's own Ringkasan has valid 0s, zero leakage from Tenant A
        wb_b = self.client.get(f"/v1/workspaces/{ws_b}/workbook?date={tx_date}", headers=headers_b)
        self.assertEqual(wb_b.status_code, 200, wb_b.text)
        ring_b = next(s for s in wb_b.json()["item"]["linked_sheets"] if s["id"] == "ringkasan")
        self.assertEqual(ring_b["cellData"]["1"]["2"], {"v": 0, "t": 2})
        self.assertEqual(ring_b["cellData"]["2"]["2"], {"v": 0, "t": 2})
        self.assertEqual(ring_b["cellData"]["3"]["2"], {"v": 0, "t": 2})

    def test_ringkasan_mixed_units_inventory_excludes_summed_total_qty(self) -> None:
        headers = self._headers_for("tenant_a")
        ws_id = self._create_workspace(headers, "Toko Unit Campuran")
        tx_date = "2026-11-30"

        kg_off = self.client.post(
            f"/v1/workspaces/{ws_id}/offerings",
            headers=headers,
            json={"name": "Gula Pasir", "offering_type": "goods", "unit": "kg", "unit_price_idr": 16000},
        )
        self.assertEqual(kg_off.status_code, 201, kg_off.text)
        pcs_off = self.client.post(
            f"/v1/workspaces/{ws_id}/offerings",
            headers=headers,
            json={"name": "Minyak Botol", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 20000},
        )
        self.assertEqual(pcs_off.status_code, 201, pcs_off.text)

        self.assertEqual(
            self.client.post(
                f"/v1/workspaces/{ws_id}/purchases",
                headers=headers,
                json={
                    "offering_id": kg_off.json()["item"]["offering_id"],
                    "qty": "2",
                    "total_cost_idr": 24000,
                    "occurred_at": f"{tx_date}T09:00:00+07:00",
                },
            ).status_code,
            201,
        )
        self.assertEqual(
            self.client.post(
                f"/v1/workspaces/{ws_id}/purchases",
                headers=headers,
                json={
                    "offering_id": pcs_off.json()["item"]["offering_id"],
                    "qty": "3",
                    "total_cost_idr": 45000,
                    "occurred_at": f"{tx_date}T09:05:00+07:00",
                },
            ).status_code,
            201,
        )

        wb_res = self.client.get(f"/v1/workspaces/{ws_id}/workbook?date={tx_date}", headers=headers)
        self.assertEqual(wb_res.status_code, 200, wb_res.text)
        ring = next(s for s in wb_res.json()["item"]["linked_sheets"] if s["id"] == "ringkasan")
        inv_row = ring["cellData"]["7"]
        self.assertEqual(inv_row["0"]["v"], "Nilai Persediaan Akhir")
        self.assertEqual(inv_row["2"], {"v": 69000, "t": 2})
        self.assertNotIn("Total kuantitas", inv_row["4"]["v"])
        self.assertNotIn("5", inv_row["4"]["v"])
        for cell in inv_row.values():
            self.assertNotEqual(cell["v"], 5)
            self.assertNotEqual(cell["v"], "5")

    def test_produk_jasa_empty_goods_service_archived_zero_price_truncation_and_isolation(self) -> None:
        headers_a = self._headers_for("tenant_a")
        headers_b = self._headers_for("tenant_b")
        ws_a = self._create_workspace(headers_a, "Katalog Lengkap A")
        ws_b = self._create_workspace(headers_b, "Katalog Kosong B")
        wb_path_a = f"/v1/workspaces/{ws_a}/workbook"
        wb_path_b = f"/v1/workspaces/{ws_b}/workbook"

        # 1. Empty catalog: header only, materialized=True, truncated=False
        empty_res = self.client.get(wb_path_a, headers=headers_a)
        self.assertEqual(empty_res.status_code, 200, empty_res.text)
        pj_empty = next(s for s in empty_res.json()["item"]["linked_sheets"] if s["id"] == "produk-jasa")
        self.assertTrue(pj_empty["materialized"])
        self.assertTrue(pj_empty["read_only"])
        self.assertTrue(pj_empty["server_owned"])
        self.assertEqual(pj_empty["columns"], ["Kode", "Nama", "Jenis", "Satuan", "HPP", "Harga Jual", "Status"])
        self.assertEqual(list(pj_empty["cellData"].keys()), ["0"])
        self.assertEqual(
            [pj_empty["cellData"]["0"][str(i)]["v"] for i in range(7)],
            ["Kode", "Nama", "Jenis", "Satuan", "HPP", "Harga Jual", "Status"],
        )
        self.assertEqual(pj_empty["total_rows"], 0)
        self.assertEqual(pj_empty["returned_rows"], 0)
        self.assertFalse(pj_empty["truncated"])

        # 2. Populate goods (with & without WA), service (with & without estimate), hybrid, zero price, archived
        g_wa_res = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={"name": "Beras Premium", "offering_type": "goods", "unit": "kg", "unit_price_idr": 15000},
        )
        self.assertEqual(g_wa_res.status_code, 201, g_wa_res.text)
        g_wa_id = g_wa_res.json()["item"]["offering_id"]
        self.assertEqual(
            self.client.post(
                f"/v1/workspaces/{ws_a}/purchases",
                headers=headers_a,
                json={"offering_id": g_wa_id, "qty": "10", "total_cost_idr": 120000, "occurred_at": "2026-12-01T08:00:00+07:00"},
            ).status_code,
            201,
        )

        g_nowa_res = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={"name": "Sampel Gratis", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 0},
        )
        self.assertEqual(g_nowa_res.status_code, 201, g_nowa_res.text)
        g_nowa_id = g_nowa_res.json()["item"]["offering_id"]

        svc_est_res = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={
                "name": "Jasa Jahit",
                "offering_type": "service",
                "unit": "potong",
                "unit_price_idr": 50000,
                "service_cost_idr": 18000,
            },
        )
        self.assertEqual(svc_est_res.status_code, 201, svc_est_res.text)
        svc_est_id = svc_est_res.json()["item"]["offering_id"]

        svc_open_res = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={"name": "Konsultasi Gratis", "offering_type": "service", "unit": "sesi", "unit_price_idr": 0},
        )
        self.assertEqual(svc_open_res.status_code, 201, svc_open_res.text)
        svc_open_id = svc_open_res.json()["item"]["offering_id"]
        self.assertEqual(
            self.client.post(
                f"/v1/workspaces/{ws_a}/offerings/{svc_open_id}/archive",
                headers=headers_a,
                json={"reason": "Tidak lagi dijual"},
            ).status_code,
            200,
        )

        hyb_res = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={
                "name": "Paket Ganti Oli",
                "offering_type": "hybrid",
                "unit": "paket",
                "unit_price_idr": 95000,
                "service_cost_idr": 15000,
            },
        )
        self.assertEqual(hyb_res.status_code, 201, hyb_res.text)
        hyb_id = hyb_res.json()["item"]["offering_id"]
        self.assertEqual(
            self.client.post(
                f"/v1/workspaces/{ws_a}/purchases",
                headers=headers_a,
                json={"offering_id": hyb_id, "qty": "2", "total_cost_idr": 100000, "occurred_at": "2026-12-01T08:30:00+07:00"},
            ).status_code,
            201,
        )

        ledger_before = self._ledger_counts(ws_a)
        wb_a = self.client.get(f"{wb_path_a}?date=2026-12-01", headers=headers_a)
        self.assertEqual(wb_a.status_code, 200, wb_a.text)
        item_a = wb_a.json()["item"]
        self.assertEqual(item_a["linked_projections_status"], "complete")
        self.assertEqual(self._ledger_counts(ws_a), ledger_before)

        # Ringkasan & Produk & Jasa both materialized
        ring_a = next(s for s in item_a["linked_sheets"] if s["id"] == "ringkasan")
        self.assertTrue(ring_a["materialized"])
        pj_a = next(s for s in item_a["linked_sheets"] if s["id"] == "produk-jasa")
        self.assertTrue(pj_a["materialized"])
        self.assertEqual(pj_a["total_rows"], 5)
        self.assertEqual(pj_a["returned_rows"], 5)
        self.assertFalse(pj_a["truncated"])

        rows_by_id = {
            pj_a["cellData"][str(i)]["0"]["v"]: pj_a["cellData"][str(i)]
            for i in range(1, 6)
        }
        # Goods with WA cost -> numeric HPP 12000, Harga Jual 15000, Aktif
        self.assertEqual(rows_by_id[g_wa_id]["1"], {"v": "Beras Premium", "t": 1})
        self.assertEqual(rows_by_id[g_wa_id]["2"], {"v": "Barang", "t": 1})
        self.assertEqual(rows_by_id[g_wa_id]["3"], {"v": "kg", "t": 1})
        self.assertEqual(rows_by_id[g_wa_id]["4"], {"v": 12000, "t": 2})
        self.assertEqual(rows_by_id[g_wa_id]["5"], {"v": 15000, "t": 2})
        self.assertEqual(rows_by_id[g_wa_id]["6"], {"v": "Aktif", "t": 1})

        # Goods without WA cost & valid price 0 -> HPP Belum tersedia, Harga Jual numeric 0
        self.assertEqual(rows_by_id[g_nowa_id]["4"], {"v": "Belum tersedia", "t": 1})
        self.assertEqual(rows_by_id[g_nowa_id]["5"], {"v": 0, "t": 2})
        self.assertEqual(rows_by_id[g_nowa_id]["6"], {"v": "Aktif", "t": 1})

        # Service with estimate -> NEVER numeric historical HPP, explicitly labeled Estimasi jasa
        self.assertEqual(rows_by_id[svc_est_id]["2"], {"v": "Jasa", "t": 1})
        self.assertEqual(rows_by_id[svc_est_id]["4"], {"v": "Estimasi jasa: 18000", "t": 1})
        self.assertEqual(rows_by_id[svc_est_id]["5"], {"v": 50000, "t": 2})

        # Archived service with price 0 -> Arsip, HPP Belum tersedia, Harga Jual numeric 0
        self.assertEqual(rows_by_id[svc_open_id]["4"], {"v": "Belum tersedia", "t": 1})
        self.assertEqual(rows_by_id[svc_open_id]["5"], {"v": 0, "t": 2})
        self.assertEqual(rows_by_id[svc_open_id]["6"], {"v": "Arsip", "t": 1})

        # Hybrid with WA (50000) + service estimate (15000) -> Estimasi (WA+Jasa): 65000, not pure numeric HPP
        self.assertEqual(rows_by_id[hyb_id]["2"], {"v": "Kombinasi", "t": 1})
        self.assertEqual(rows_by_id[hyb_id]["4"], {"v": "Estimasi (WA+Jasa): 65000", "t": 1})
        self.assertEqual(rows_by_id[hyb_id]["5"], {"v": 95000, "t": 2})

        # 3. Explicit truncation metadata when bounded
        with patch("app.workbook.MAX_LINKED_DATA_ROWS", 2):
            trunc_res = self.client.get(wb_path_a, headers=headers_a)
        self.assertEqual(trunc_res.status_code, 200, trunc_res.text)
        pj_trunc = next(s for s in trunc_res.json()["item"]["linked_sheets"] if s["id"] == "produk-jasa")
        self.assertTrue(pj_trunc["truncated"])
        self.assertEqual(pj_trunc["total_rows"], 5)
        self.assertEqual(pj_trunc["returned_rows"], 2)
        self.assertEqual(pj_trunc["max_rows"], 2)
        self.assertIn("2 dari 5", pj_trunc["limit_notice"])
        self.assertEqual(set(pj_trunc["cellData"].keys()), {"0", "1", "2"})

        # 4. Tenant isolation: B cannot read A's workbook, and B's own catalog stays empty
        self.assertEqual(self.client.get(wb_path_a, headers=headers_b).status_code, 404)
        wb_b = self.client.get(wb_path_b, headers=headers_b)
        self.assertEqual(wb_b.status_code, 200, wb_b.text)
        pj_b = next(s for s in wb_b.json()["item"]["linked_sheets"] if s["id"] == "produk-jasa")
        self.assertEqual(pj_b["total_rows"], 0)
        self.assertEqual(list(pj_b["cellData"].keys()), ["0"])

    def test_pembelian_penjualan_period_multiline_mixed_zero_null_isolation_cas_and_non_mutation(self) -> None:
        headers_a = self._headers_for("tenant_a")
        headers_b = self._headers_for("tenant_b")
        ws_res = self.client.post(
            "/v1/workspaces",
            headers=headers_a,
            json={"name": "Toko Multi Line", "timezone": "Asia/Makassar"},
        )
        self.assertEqual(ws_res.status_code, 201, ws_res.text)
        ws_a = ws_res.json()["item"]["workspace_id"]
        ws_b = self._create_workspace(headers_b, "Tenant B Terpisah")
        wb_a = f"/v1/workspaces/{ws_a}/workbook"
        wb_b = f"/v1/workspaces/{ws_b}/workbook"

        day1 = "2026-12-01"
        day2 = "2026-12-02"

        # Empty period -> materialized=True, header only, total_rows=0, explicit period/max_rows
        empty_res = self.client.get(f"{wb_a}?date={day1}", headers=headers_a)
        self.assertEqual(empty_res.status_code, 200, empty_res.text)
        empty_sheets = {s["id"]: s for s in empty_res.json()["item"]["linked_sheets"]}
        self.assertTrue(empty_sheets["pembelian"]["materialized"])
        self.assertTrue(empty_sheets["penjualan"]["materialized"])
        self.assertEqual(empty_sheets["pembelian"]["period"], empty_sheets["ringkasan"]["period"])
        self.assertEqual(empty_sheets["penjualan"]["period"], empty_sheets["ringkasan"]["period"])
        self.assertEqual(empty_sheets["pembelian"]["total_rows"], 0)
        self.assertEqual(empty_sheets["penjualan"]["total_rows"], 0)
        self.assertEqual(list(empty_sheets["pembelian"]["cellData"].keys()), ["0"])
        self.assertEqual(list(empty_sheets["penjualan"]["cellData"].keys()), ["0"])

        # Seed offerings: goods (kg), service open HPP (sesi), service zero direct_cost (paket), hybrid (botol)
        g_off = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={"name": "Beras Medium", "offering_type": "goods", "unit": "kg", "unit_price_idr": 15000},
        ).json()["item"]["offering_id"]
        s_open_off = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={"name": "Jasa Antar", "offering_type": "service", "unit": "kali", "unit_price_idr": 10000},
        ).json()["item"]["offering_id"]
        s_zero_off = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={"name": "Konsultasi Gratis", "offering_type": "service", "unit": "sesi", "unit_price_idr": 0},
        ).json()["item"]["offering_id"]
        h_off = self.client.post(
            f"/v1/workspaces/{ws_a}/offerings",
            headers=headers_a,
            json={"name": "Oli Mesin", "offering_type": "hybrid", "unit": "botol", "unit_price_idr": 60000},
        ).json()["item"]["offering_id"]

        # Day 1 purchases (including zero-cost sample purchase & normal purchase)
        p1 = self.client.post(
            f"/v1/workspaces/{ws_a}/purchases",
            headers=headers_a,
            json={"offering_id": g_off, "qty": "10", "total_cost_idr": 120000, "occurred_at": f"{day1}T08:00:00+08:00"},
        )
        self.assertEqual(p1.status_code, 201, p1.text)
        p2 = self.client.post(
            f"/v1/workspaces/{ws_a}/purchases",
            headers=headers_a,
            json={"offering_id": h_off, "qty": "2", "total_cost_idr": 0, "occurred_at": f"{day1}T08:30:00+08:00"},
        )
        self.assertEqual(p2.status_code, 201, p2.text)

        # Day 1 multi-line sale (goods + service open + service zero direct_cost)
        # Note: occurred_at 23:30+08:00 is 15:30Z (still day1 in Asia/Makassar!)
        s1 = self.client.post(
            f"/v1/workspaces/{ws_a}/sales",
            headers=headers_a,
            json={
                "lines": [
                    {"offering_id": g_off, "qty": "2", "total_price_idr": 30000},
                    {"offering_id": s_open_off, "qty": "1", "total_price_idr": 10000},
                    {"offering_id": s_zero_off, "qty": "1", "total_price_idr": 0, "direct_cost_idr": 0},
                ],
                "occurred_at": f"{day1}T23:30:00+08:00",
            },
        )
        self.assertEqual(s1.status_code, 201, s1.text)

        # Day 2 purchase & sale (at 00:30+08:00 -> day2 local, must NOT appear in day1)
        self.assertEqual(
            self.client.post(
                f"/v1/workspaces/{ws_a}/purchases",
                headers=headers_a,
                json={"offering_id": g_off, "qty": "5", "total_cost_idr": 70000, "occurred_at": f"{day2}T00:30:00+08:00"},
            ).status_code,
            201,
        )
        self.assertEqual(
            self.client.post(
                f"/v1/workspaces/{ws_a}/sales",
                headers=headers_a,
                json={
                    "lines": [{"offering_id": h_off, "qty": "1", "total_price_idr": 60000}],
                    "occurred_at": f"{day2}T09:00:00+08:00",
                },
            ).status_code,
            201,
        )
        # Update offering unit price AFTER day1 sale -> day1 historical revenue_idr must remain 30000!
        self.assertEqual(
            self.client.post(
                f"/v1/workspaces/{ws_a}/offerings/{g_off}/pricing",
                headers=headers_a,
                json={"unit_price_idr": 25000, "reason": "Kenaikan harga"},
            ).status_code,
            200,
        )

        ledger_before = self._ledger_counts(ws_a)
        daily_d1 = self.client.get(f"/v1/workspaces/{ws_a}/reports/daily?date={day1}", headers=headers_a).json()["report"]
        wb_d1 = self.client.get(f"{wb_a}?date={day1}", headers=headers_a)
        self.assertEqual(wb_d1.status_code, 200, wb_d1.text)
        sheets_d1 = {s["id"]: s for s in wb_d1.json()["item"]["linked_sheets"]}

        # Period & timezone match Ringkasan
        self.assertEqual(sheets_d1["pembelian"]["period"], daily_d1["period"])
        self.assertEqual(sheets_d1["penjualan"]["period"], daily_d1["period"])

        # Pembelian assertions: 2 rows on day1, local timestamps, units preserved, zero cost numeric 0, no NPWP/actor leak
        pem = sheets_d1["pembelian"]
        self.assertEqual(pem["total_rows"], 2)
        self.assertEqual(pem["returned_rows"], 2)
        self.assertFalse(pem["truncated"])
        self.assertEqual(pem["cellData"]["1"]["0"]["v"], f"{day1} 08:00")
        self.assertEqual(pem["cellData"]["1"]["2"]["v"], "Beras Medium")
        self.assertEqual(pem["cellData"]["1"]["3"], {"v": 10, "t": 2})
        self.assertEqual(pem["cellData"]["1"]["4"], {"v": "kg", "t": 1})
        self.assertEqual(pem["cellData"]["1"]["5"], {"v": 120000, "t": 2})
        self.assertEqual(pem["cellData"]["2"]["4"], {"v": "botol", "t": 1})
        self.assertEqual(pem["cellData"]["2"]["5"], {"v": 0, "t": 2})

        # Penjualan assertions: 3 line-level rows on day1, sum(Omzet) == Ringkasan Omzet (40000, NO double-counting!)
        pen = sheets_d1["penjualan"]
        self.assertEqual(pen["total_rows"], 3)
        self.assertEqual(pen["returned_rows"], 3)
        self.assertFalse(pen["truncated"])
        line_rows = [pen["cellData"][str(i)] for i in range(1, 4)]
        self.assertEqual(sum(r["6"]["v"] for r in line_rows), daily_d1["revenue_idr"])
        self.assertEqual(sum(r["6"]["v"] for r in line_rows), 40000)

        by_name = {r["2"]["v"]: r for r in line_rows}
        # Goods line: historical revenue 30000 (not 50000 after price update), assessed HPP 24000, tax not_assessed
        self.assertEqual(by_name["Beras Medium"]["0"]["v"], f"{day1} 23:30")
        self.assertEqual(by_name["Beras Medium"]["3"]["v"], "Barang")
        self.assertEqual(by_name["Beras Medium"]["5"]["v"], "kg")
        self.assertEqual(by_name["Beras Medium"]["6"], {"v": 30000, "t": 2})
        self.assertEqual(by_name["Beras Medium"]["7"], {"v": 24000, "t": 2})
        self.assertEqual(by_name["Beras Medium"]["8"], {"v": "assessed", "t": 1})
        self.assertEqual(by_name["Beras Medium"]["9"], {"v": "not_assessed", "t": 1})

        # Service open HPP line: HPP is "Belum tersedia" (NEVER 0!), Status HPP "open"
        self.assertEqual(by_name["Jasa Antar"]["3"]["v"], "Jasa")
        self.assertEqual(by_name["Jasa Antar"]["6"], {"v": 10000, "t": 2})
        self.assertEqual(by_name["Jasa Antar"]["7"], {"v": "Belum tersedia", "t": 1})
        self.assertEqual(by_name["Jasa Antar"]["8"], {"v": "open", "t": 1})

        # Service zero direct_cost line: Omzet numeric 0, HPP numeric 0, Status HPP "assessed"
        self.assertEqual(by_name["Konsultasi Gratis"]["6"], {"v": 0, "t": 2})
        self.assertEqual(by_name["Konsultasi Gratis"]["7"], {"v": 0, "t": 2})
        self.assertEqual(by_name["Konsultasi Gratis"]["8"], {"v": "assessed", "t": 1})

        # Period switch to day2 shows only day2 transactions
        wb_d2 = self.client.get(f"{wb_a}?date={day2}", headers=headers_a)
        self.assertEqual(wb_d2.status_code, 200, wb_d2.text)
        sheets_d2 = {s["id"]: s for s in wb_d2.json()["item"]["linked_sheets"]}
        self.assertEqual(sheets_d2["pembelian"]["period"]["date"], day2)
        self.assertEqual(sheets_d2["pembelian"]["total_rows"], 1)
        self.assertEqual(sheets_d2["pembelian"]["cellData"]["1"]["5"], {"v": 70000, "t": 2})
        self.assertEqual(sheets_d2["penjualan"]["total_rows"], 1)
        self.assertEqual(sheets_d2["penjualan"]["cellData"]["1"]["2"]["v"], "Oli Mesin")
        self.assertEqual(sheets_d2["penjualan"]["cellData"]["1"]["3"]["v"], "Kombinasi")
        self.assertEqual(sheets_d2["penjualan"]["cellData"]["1"]["6"], {"v": 60000, "t": 2})
        self.assertEqual(sheets_d2["penjualan"]["cellData"]["1"]["7"], {"v": 0, "t": 2})

        # Explicit row-bound truncation metadata on Penjualan
        with patch("app.workbook.MAX_LINKED_DATA_ROWS", 2):
            trunc_res = self.client.get(f"{wb_a}?date={day1}", headers=headers_a)
        self.assertEqual(trunc_res.status_code, 200, trunc_res.text)
        pen_trunc = next(s for s in trunc_res.json()["item"]["linked_sheets"] if s["id"] == "penjualan")
        self.assertTrue(pen_trunc["truncated"])
        self.assertEqual(pen_trunc["total_rows"], 3)
        self.assertEqual(pen_trunc["returned_rows"], 2)
        self.assertEqual(pen_trunc["max_rows"], 2)
        self.assertIn("2 dari 3", pen_trunc["limit_notice"])

        # No NPWP / actor identity leakage anywhere in Pembelian & Penjualan JSON
        serialized_pp = json.dumps({"pembelian": pem, "penjualan": pen})
        self.assertNotIn("tenant_a", serialized_pp)
        self.assertNotIn("npwp", serialized_pp.lower())

        # Tenant isolation
        self.assertEqual(self.client.get(f"{wb_a}?date={day1}", headers=headers_b).status_code, 404)
        wb_b_res = self.client.get(f"{wb_b}?date={day1}", headers=headers_b).json()["item"]
        sheets_b = {s["id"]: s for s in wb_b_res["linked_sheets"]}
        self.assertEqual(sheets_b["pembelian"]["total_rows"], 0)
        self.assertEqual(sheets_b["penjualan"]["total_rows"], 0)

        # Read-only enforcement & CAS custom formula referencing Pembelian & Penjualan
        for locked_id, locked_name in (("pembelian", "Pembelian"), ("penjualan", "Penjualan")):
            ro_put = self.client.put(
                wb_a,
                headers=headers_a,
                json={
                    "workbook": {
                        "sheetOrder": [locked_id],
                        "sheets": {locked_id: {"id": locked_id, "name": locked_name, "cellData": {}}},
                    },
                    "revision": 0,
                },
            )
            self.assertEqual(ro_put.status_code, 422, ro_put.text)
            self.assertEqual(ro_put.json()["code"], "linked_sheet_read_only")

        cas_put = self.client.put(
            wb_a,
            headers=headers_a,
            json={
                "workbook": {
                    "sheetOrder": ["lembar-kustom"],
                    "sheets": {
                        "lembar-kustom": {
                            "id": "lembar-kustom",
                            "name": "Lembar Kustom",
                            "cellData": {"0": {"0": {"f": "=SUM(Penjualan!G2:G4)-Pembelian!F2"}}},
                        }
                    },
                },
                "revision": 0,
            },
        )
        self.assertEqual(cas_put.status_code, 200, cas_put.text)
        self.assertEqual(cas_put.json()["item"], {"revision": 1})
        self.assertEqual(self._ledger_counts(ws_a), ledger_before)


@unittest.skipUnless(PG_TEST_URL, "Set MARKETSTUDIO_TEST_POSTGRES_URL to run live PostgreSQL 17 integration tests")
class PostgresWorkbookRuntimeTest(unittest.TestCase):
    """Optional live PostgreSQL 17 runtime contract test for FastAPI workbook persistence."""

    def setUp(self) -> None:
        self.pg_url = PG_TEST_URL
        apply_migrations(self.pg_url)

        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        suffix = secrets.token_hex(6)
        self.tenant_a = f"pg_wb_a_{suffix}"
        self.tenant_b = f"pg_wb_b_{suffix}"
        self.credentials = {
            self.tenant_a: secrets.token_urlsafe(32),
            self.tenant_b: secrets.token_urlsafe(32),
        }
        identities = root / "identities.json"
        identities.touch(mode=0o600)
        identities.write_text(json.dumps(self.credentials))

        env_updates = {
            "MARKETSTUDIO_ENV": "test",
            "MARKETSTUDIO_DB_BACKEND": "postgres",
            "DATABASE_URL": self.pg_url,
            "MARKETSTUDIO_V3_IDENTITIES": str(identities),
        }
        context = patch.dict(os.environ, env_updates)
        self.addCleanup(context.stop)
        context.start()
        for stray in ("MARKETSTUDIO_V3_SQLITE", "MARKETSTUDIO_DATABASE_URL"):
            os.environ.pop(stray, None)

        self._created_workspaces: list[str] = []
        self.addCleanup(self._cleanup_test_rows)

    def _cleanup_test_rows(self) -> None:
        with db_transaction(database_url=self.pg_url) as conn:
            for ws_id in self._created_workspaces:
                conn.execute("DELETE FROM workspaces WHERE workspace_id = ?", (ws_id,))
            conn.execute(
                "DELETE FROM sessions WHERE actor_id IN (?, ?)",
                (self.tenant_a, self.tenant_b),
            )

    def _headers_for(self, client: TestClient, identity: str) -> dict[str, str]:
        res = client.post(
            "/v1/sessions",
            json={"actor_id": identity, "passcode": self.credentials[identity]},
        )
        self.assertEqual(res.status_code, 201, res.text)
        return {"X-Session-Token": res.json()["item"]["token"]}

    def test_pg_fastapi_workbook_cas_isolation_restart_and_no_ledger_mutation(self) -> None:
        payload = {
            "workbook": {
                "sheetOrder": ["lembar-kustom", "skenario-pg"],
                "sheets": {
                    "lembar-kustom": {
                        "id": "lembar-kustom",
                        "name": "Lembar Kustom",
                        "cellData": {"0": {"0": {"v": 25000, "t": 2}, "1": {"f": "=Ringkasan!C2"}}},
                    },
                    "skenario-pg": {
                        "id": "skenario-pg",
                        "name": "Skenario PG",
                        "cellData": {"0": {"0": {"f": "='Lembar Kustom'!A1*2", "t": 2}}},
                    },
                },
            },
            "revision": 0,
        }

        with TestClient(app, raise_server_exceptions=False) as client:
            headers_a = self._headers_for(client, self.tenant_a)
            headers_b = self._headers_for(client, self.tenant_b)
            ws_res = client.post(
                "/v1/workspaces",
                headers=headers_a,
                json={"name": f"PG Usaha {self.tenant_a[-6:]}"},
            )
            self.assertEqual(ws_res.status_code, 201, ws_res.text)
            ws_a = ws_res.json()["item"]["workspace_id"]
            self._created_workspaces.append(ws_a)
            path_a = f"/v1/workspaces/{ws_a}/workbook"

            # Initial load materializes linked projections against PostgreSQL
            init_res = client.get(path_a, headers=headers_a)
            self.assertEqual(init_res.status_code, 200, init_res.text)
            self.assertEqual(init_res.json()["item"]["revision"], 0)
            self.assertEqual(init_res.json()["item"]["linked_projections_status"], "complete")

            # Cross-tenant denial (404 on GET & PUT)
            self.assertEqual(client.get(path_a, headers=headers_b).status_code, 404)
            self.assertEqual(client.put(path_a, headers=headers_b, json=payload).status_code, 404)

            # Save multi-sheet custom workbook with cross-sheet formulas
            saved = client.put(path_a, headers=headers_a, json=payload)
            self.assertEqual(saved.status_code, 200, saved.text)
            self.assertEqual(saved.json()["item"], {"revision": 1})

            # Idempotent replay & stale CAS rejection
            replay = client.put(path_a, headers=headers_a, json=payload)
            self.assertEqual(replay.status_code, 200, replay.text)
            self.assertEqual(replay.json()["item"], {"revision": 1})

            stale_payload = {
                "workbook": {
                    "sheetOrder": ["lembar-kustom"],
                    "sheets": {"lembar-kustom": {"id": "lembar-kustom", "name": "Lembar Kustom", "cellData": {}}},
                },
                "revision": 0,
            }
            stale_res = client.put(path_a, headers=headers_a, json=stale_payload)
            self.assertEqual(stale_res.status_code, 409, stale_res.text)
            self.assertEqual(stale_res.json()["code"], "workbook_conflict")

            # Linked business sheet write rejected
            linked_attempt = {
                "workbook": {
                    "sheetOrder": ["penjualan"],
                    "sheets": {"penjualan": {"id": "penjualan", "name": "Penjualan", "cellData": {"0": {"0": {"v": 999}}}}},
                },
                "revision": 1,
            }
            linked_res = client.put(path_a, headers=headers_a, json=linked_attempt)
            self.assertEqual(linked_res.status_code, 422, linked_res.text)
            self.assertEqual(linked_res.json()["code"], "linked_sheet_read_only")

            # Non-owner member read-only (403 on PUT) then revoked (404)
            app.state.service.add_membership(ws_a, self.tenant_b, role="member")
            self.assertFalse(client.get(path_a, headers=headers_b).json()["item"]["can_edit"])
            self.assertEqual(client.put(path_a, headers=headers_b, json=stale_payload).status_code, 403)
            app.state.service.revoke_membership(ws_a, self.tenant_b)
            self.assertEqual(client.get(path_a, headers=headers_b).status_code, 404)
            self.assertEqual(client.put(path_a, headers=headers_b, json=stale_payload).status_code, 404)

            # Ledger remains empty
            with db_transaction(database_url=self.pg_url) as conn:
                for tbl in (
                    "offerings",
                    "purchases",
                    "sales",
                    "sale_lines",
                    "inventory_batches",
                    "inventory_pools",
                    "stock_movements",
                    "cash_movements",
                ):
                    cnt = int(
                        conn.execute(f"SELECT COUNT(*) AS c FROM {tbl} WHERE workspace_id = ?", (ws_a,)).fetchone()["c"]
                    )
                    self.assertEqual(cnt, 0)

        # Cold restart FastAPI app against same PostgreSQL 17 database and verify roundtrip
        with TestClient(app, raise_server_exceptions=False) as fresh_client:
            reloaded = fresh_client.get(path_a, headers=headers_a)
            self.assertEqual(reloaded.status_code, 200, reloaded.text)
            item = reloaded.json()["item"]
            self.assertEqual(item["revision"], 1)
            self.assertEqual(item["workbook"]["sheets"]["lembar-kustom"]["cellData"]["0"]["1"]["f"], "=Ringkasan!C2")
            self.assertEqual(item["workbook"]["sheets"]["skenario-pg"]["cellData"]["0"]["0"]["f"], "='Lembar Kustom'!A1*2")
