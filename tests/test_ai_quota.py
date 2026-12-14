import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from app import quota
from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService

class AIQuotaTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        path = str(Path(self._tmp.name) / "quota.sqlite")
        init_db(db_path=path)
        self.service = BaselineService(path)
        self.addCleanup(self._tmp.cleanup)

    def test_historical_reconciliation_requires_verified_outcome_and_preserves_worker_dispatch(self):
        owner = self.service.provision_admin_user(full_name="Operator", email="operator@example.test", password="SandiUji123!")
        admin_id = owner["user_id"]
        self.service.provision_super_admin(admin_id)
        reservation = self.service.reserve_ai_quota("ws_a", "actor_a", "chat")
        args = (admin_id, reservation, "committed", "a" * 64)
        with self.assertRaises(DomainError) as recent:
            self.service.reconcile_historical_ai_quota(*args, tokens=42, apply=True)
        self.assertEqual(recent.exception.code, "reservation_not_historical")
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE ai_quota_reservations SET created_at = ? WHERE reservation_id = ?",
                         ("2020-01-01T00:00:00+07:00", reservation))
        with self.assertRaises(DomainError):
            self.service.reconcile_historical_ai_quota("actor_a", *args[1:], tokens=42, apply=True)
        with self.assertRaises(DomainError):
            self.service.reconcile_historical_ai_quota(admin_id, reservation, "committed", "no-evidence", apply=True)
        self.assertEqual(self.service.reconcile_historical_ai_quota(*args, tokens=42)["status"], "reserved")
        job = self.service.enqueue_job("creative.poster_image", {}, workspace_id="ws_a")
        with self.service._tx(immediate=True) as conn:
            conn.execute("INSERT INTO poster_dispatches (job_id, workspace_id, asset_id, reservation_id) VALUES (?, ?, ?, ?)",
                         (job["job_id"], "ws_a", "img_fixture", reservation))
        with self.assertRaises(DomainError) as linked:
            self.service.reconcile_historical_ai_quota(*args, tokens=42, apply=True)
        self.assertEqual(linked.exception.code, "reservation_has_dispatch")
        with self.service._tx(immediate=True) as conn:
            conn.execute("DELETE FROM poster_dispatches WHERE job_id = ?", (job["job_id"],))
        from app.admin_cli import main
        from contextlib import redirect_stdout
        from io import StringIO
        import json

        command = ["--backend", "sqlite", "--db-path", self.service.db_config.target, "reconcile-ai-quota",
                   "--admin-id", admin_id, "--reservation-id", reservation, "--outcome", "committed",
                   "--evidence-sha256", "a" * 64, "--tokens", "42", "--apply"]
        stdout = StringIO()
        with redirect_stdout(stdout):
            self.assertEqual(main(command), 0)
        self.assertTrue(json.loads(stdout.getvalue())["changed"])
        self.assertFalse(self.service.reconcile_historical_ai_quota(*args, tokens=42, apply=True)["changed"])
        with self.service._tx() as conn:
            usage = conn.execute("SELECT reserved, committed, tokens FROM ai_daily_usage").fetchone()
            self.assertEqual((usage["reserved"], usage["committed"], usage["tokens"]), (0, 1, 42))
            audit = conn.execute("SELECT payload_json FROM audit_events WHERE action = 'system.ai_quota_reconciled'").fetchall()
            self.assertEqual(len(audit), 1)
            self.assertIn("a" * 64, audit[0]["payload_json"])

    def test_default_daily_limits_enforced(self) -> None:
        for _ in range(quota.DEFAULT_DAILY_LIMITS["chat"]):
            self.service.settle_ai_quota(self.service.reserve_ai_quota("ws_a", "actor_a", "chat"), "committed")
        with self.assertRaises(DomainError) as caught:
            self.service.reserve_ai_quota("ws_a", "actor_a", "chat")
        self.assertEqual(caught.exception.status_code, 429)
        self.assertEqual(caught.exception.code, "ai_daily_quota_exceeded")

        reservation = self.service.reserve_ai_quota("ws_a", "actor_a", "image")
        self.assertIsNotNone(reservation)
        with self.assertRaises(DomainError):
            self.service.reserve_ai_quota("ws_a", "actor_a", "image")

    def test_refund_restores_quota_and_settle_is_idempotent(self) -> None:
        reservation = self.service.reserve_ai_quota("ws_a", "actor_a", "image")
        self.assertTrue(self.service.settle_ai_quota(reservation, "refunded"))
        self.assertFalse(self.service.settle_ai_quota(reservation, "refunded"))
        self.assertFalse(self.service.settle_ai_quota(reservation, "committed"))
        replacement = self.service.reserve_ai_quota("ws_a", "actor_a", "image")
        self.assertIsNotNone(replacement)
        usage = self.service.get_ai_quota("actor_a")["usage"]
        self.assertEqual(usage[0]["used"], 1)
        self.assertEqual(usage[0]["remaining"], 0)

    def test_committed_tokens_accumulate_for_reconciliation(self) -> None:
        first = self.service.reserve_ai_quota("ws_a", "actor_a", "chat")
        self.assertTrue(self.service.settle_ai_quota(first, "committed", 120))
        second = self.service.reserve_ai_quota("ws_b", "actor_a", "chat")
        self.assertTrue(self.service.settle_ai_quota(second, "committed", 30))
        usage = self.service.get_ai_quota("actor_a")["usage"]
        self.assertEqual(sum(row["tokens"] for row in usage), 150)
        self.assertEqual(sum(row["used"] for row in usage), 2)

    def test_remaining_is_shared_across_workspaces_for_each_operation(self) -> None:
        first = self.service.reserve_ai_quota("ws_a", "actor_a", "chat")
        self.service.settle_ai_quota(first, "committed")
        self.service.reserve_ai_quota("ws_b", "actor_a", "chat")
        self.service.reserve_ai_quota("ws_b", "actor_a", "image")

        usage = self.service.get_ai_quota("actor_a")["usage"]
        self.assertEqual(
            [(row["operation"], row["workspace_id"], row["used"], row["remaining"]) for row in usage],
            [("chat", "ws_a", 1, 28), ("chat", "ws_b", 1, 28), ("image", "ws_b", 1, 0)],
        )

    def test_admin_override_changes_limit_and_can_reset(self) -> None:
        admin = self.service.provision_admin_user(full_name="Admin", email="admin@example.test", password="SandiKuat123!")
        self.service.provision_super_admin(admin["user_id"])
        principal = admin["user_id"]
        payload = {"principal": principal, "operation": "chat", "daily_limit": 2, "reason": "Uji batas", "confirmed": True}
        result = self.service.update_ai_quota_override(principal, payload, "req-1")
        self.assertEqual(result["daily_limit"], 2)
        for _ in range(2):
            self.service.settle_ai_quota(self.service.reserve_ai_quota("ws_a", principal, "chat"), "committed")
        with self.assertRaises(DomainError):
            self.service.reserve_ai_quota("ws_a", principal, "chat")
        admin_view = self.service.get_ai_quota_admin(principal, principal)
        self.assertEqual(admin_view["overrides"][0]["daily_limit"], 2)
        self.assertEqual(admin_view["usage"][0]["remaining"], 0)
        reset = self.service.update_ai_quota_override(principal, {**payload, "daily_limit": None}, "req-2")
        self.assertIsNone(reset["daily_limit"])
        self.assertEqual(self.service.get_ai_quota(principal)["usage"][0]["limit"], quota.DEFAULT_DAILY_LIMITS["chat"])

    def test_override_payload_validation(self) -> None:
        admin = self.service.provision_admin_user(full_name="Admin", email="admin2@example.test", password="SandiKuat123!")
        self.service.provision_super_admin(admin["user_id"])
        principal = admin["user_id"]
        base = {"principal": principal, "operation": "chat", "daily_limit": 5, "reason": "Uji", "confirmed": True}
        for bad in ({"confirmed": False}, {"daily_limit": 0}, {"daily_limit": True}, {"operation": "video"},
                    {"reason": ""}, {"principal": ""}):
            with self.subTest(bad=bad), self.assertRaises(DomainError):
                self.service.update_ai_quota_override(principal, {**base, **bad}, "req-x")
        with self.assertRaises(DomainError) as caught:
            self.service.update_ai_quota_override("bukan_admin", base, "req-y")
        self.assertEqual(caught.exception.status_code, 403)

    def test_jakarta_day_boundary(self) -> None:
        self.assertEqual(quota.jakarta_day(datetime(2026, 1, 1, 16, 59, tzinfo=timezone.utc)), "2026-01-01")
        self.assertEqual(quota.jakarta_day(datetime(2026, 1, 1, 17, 0, tzinfo=timezone.utc)), "2026-01-02")

if __name__ == "__main__":
    unittest.main()
