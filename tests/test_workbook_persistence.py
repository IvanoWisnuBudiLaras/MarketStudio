"""Regression tests for the native Univer workbook persistence slice (V3)."""

from __future__ import annotations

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
        self.assertEqual(init_item["linked_projections_status"], "deferred")
        self.assertEqual(
            [s["id"] for s in init_item["linked_sheets"]],
            ["ringkasan", "produk-jasa", "pembelian", "penjualan", "persediaan", "keuangan"],
        )
        self.assertTrue(all(s["read_only"] and s["server_owned"] and not s["materialized"] for s in init_item["linked_sheets"]))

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

            # Initial load reflects PostgreSQL runtime & deferred linked projections
            init_res = client.get(path_a, headers=headers_a)
            self.assertEqual(init_res.status_code, 200, init_res.text)
            self.assertEqual(init_res.json()["item"]["revision"], 0)
            self.assertEqual(init_res.json()["item"]["linked_projections_status"], "deferred")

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
