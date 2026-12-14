import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from app import jobs
from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService


class JobsQueueTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        path = str(Path(self._tmp.name) / "jobs.sqlite")
        init_db(db_path=path)
        self.service = BaselineService(path)
        self.addCleanup(self._tmp.cleanup)
        self.now = datetime(2026, 12, 10, 3, 0, tzinfo=timezone.utc)

    def test_claim_lease_and_two_workers(self) -> None:
        self.service.enqueue_job("demo", {"n": 1}, workspace_id="ws_a")
        first = self.service.claim_job("worker_1")
        second = self.service.claim_job("worker_2")
        self.assertIsNotNone(first)
        self.assertIsNone(second)
        self.assertEqual(first["status"], "running")
        self.assertEqual(first["attempts"], 1)
        self.assertTrue(self.service.heartbeat_job(first["job_id"], "worker_1", progress=50, message="setengah"))
        self.assertFalse(self.service.heartbeat_job(first["job_id"], "worker_2"))
        self.assertTrue(self.service.complete_job(first["job_id"], "worker_1", {"ok": True}))
        done = self.service.get_job(first["job_id"])
        self.assertEqual(done["status"], "succeeded")
        self.assertEqual(done["progress"], 100)
        self.assertEqual(done["result"], {"ok": True})
        self.assertFalse(self.service.complete_job(first["job_id"], "worker_1"))

    def test_expired_lease_recovered_or_failed(self) -> None:
        job = self.service.enqueue_job("demo", max_attempts=1)
        claimed = self.service.claim_job("worker_x")
        self.assertEqual(claimed["job_id"], job["job_id"])
        later = datetime.now(timezone.utc) + timedelta(seconds=120)
        with mock.patch.object(jobs, "utc_now", return_value=later):
            self.assertEqual(self.service.recover_expired_jobs(), 1)
        self.assertEqual(self.service.get_job(job["job_id"])["status"], "failed")

    def test_expired_lease_cannot_be_renewed_or_completed(self) -> None:
        job = self.service.enqueue_job("demo")
        first = self.service.claim_job("worker_1")
        expiry = jobs.parse_iso(first["lease_expires_at"])
        with mock.patch.object(jobs, "utc_now", return_value=expiry):
            self.assertFalse(self.service.heartbeat_job(job["job_id"], "worker_1"))
            self.assertFalse(self.service.complete_job(job["job_id"], "worker_1"))
            self.assertEqual(self.service.fail_job(job["job_id"], "worker_1", "late"), "ignored")
            self.assertEqual(self.service.recover_expired_jobs(), 1)

    def test_worker_renews_lease_while_handler_is_blocked(self) -> None:
        renewed = threading.Event()
        heartbeat = self.service.heartbeat_job

        def signal_renewal(*args, **kwargs):
            result = heartbeat(*args, **kwargs)
            if result:
                renewed.set()
            return result

        @jobs.register_handler("demo.blocking")
        def handler(ctx, payload):
            return {"renewed": renewed.wait(4)}

        self.addCleanup(jobs.HANDLERS.pop, "demo.blocking")
        job = self.service.enqueue_job("demo.blocking")
        worker = jobs.JobWorker(self.service, lease_seconds=6)
        with mock.patch.object(self.service, "heartbeat_job", side_effect=signal_renewal):
            worker.run_once()

        self.assertEqual(self.service.get_job(job["job_id"])["result"], {"renewed": True})

    def test_reclaimed_attempt_is_fenced_within_same_worker(self) -> None:
        worker = jobs.JobWorker(self.service, worker_id="worker_test")
        claims = []

        @jobs.register_handler("demo.reclaimed")
        def handler(ctx, payload):
            claims.append(ctx.worker_id)
            if len(claims) == 2:
                raise jobs.JobCanceled()  # Keep the newer claim open while the old handler returns.
            expiry = jobs.parse_iso(ctx.job["lease_expires_at"])
            with mock.patch.object(jobs, "utc_now", return_value=expiry + timedelta(seconds=1)):
                self.assertEqual(self.service.recover_expired_jobs(), 1)
            worker.run_once()
            return {"stale": True}

        self.addCleanup(jobs.HANDLERS.pop, "demo.reclaimed")
        job = self.service.enqueue_job("demo.reclaimed")
        worker.run_once()
        self.assertEqual(len(claims), 2)
        self.assertNotEqual(*claims)
        self.assertEqual(self.service.get_job(job["job_id"])["status"], "running")

    def test_retry_backoff_and_failure(self) -> None:
        job = self.service.enqueue_job("demo", max_attempts=2)
        claimed = self.service.claim_job("worker_1")
        self.assertEqual(self.service.fail_job(job["job_id"], "worker_1", {"message": "boom"}), "queued")
        queued = self.service.get_job(job["job_id"])
        self.assertEqual(queued["status"], "queued")
        self.assertGreaterEqual(queued["available_at"], datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
        with mock.patch.object(jobs, "utc_now", return_value=datetime.now(timezone.utc) + timedelta(hours=1)):
            self.service.claim_job("worker_1")
        self.assertEqual(self.service.fail_job(job["job_id"], "worker_1", "boom again"), "failed")
        self.assertEqual(self.service.get_job(job["job_id"])["status"], "failed")
        self.assertEqual(self.service.retry_job(job["job_id"])["status"], "queued")

    def test_cancel_and_idempotency(self) -> None:
        first = self.service.enqueue_job("demo", {"a": 1}, idempotency_key="key-1")
        second = self.service.enqueue_job("demo", {"a": 2}, idempotency_key="key-1")
        self.assertEqual(first["job_id"], second["job_id"])
        self.assertEqual(self.service.cancel_job(first["job_id"])["status"], "canceled")
        with self.assertRaises(DomainError):
            self.service.cancel_job(first["job_id"])

    def test_poster_idempotency_is_bound_to_payload_and_actor(self) -> None:
        payload = {"asset_id": "image-a", "actor_id": "owner"}
        first = self.service.enqueue_job("creative.poster_image", payload, workspace_id="ws_a", created_by="owner", idempotency_key="poster-key")
        replay = self.service.enqueue_job("creative.poster_image", payload, workspace_id="ws_a", created_by="owner", idempotency_key="poster-key")
        self.assertEqual(first["job_id"], replay["job_id"])
        for body, actor in (({"asset_id": "image-b", "actor_id": "owner"}, "owner"), (payload, "other")):
            with self.assertRaises(DomainError) as caught:
                self.service.enqueue_job("creative.poster_image", body, workspace_id="ws_a", created_by=actor, idempotency_key="poster-key")
            self.assertEqual(caught.exception.code, "idempotency_conflict")
        other = self.service.enqueue_job("creative.poster_image", payload, workspace_id="ws_b", created_by="owner", idempotency_key="poster-key")
        self.assertNotEqual(first["job_id"], other["job_id"])

    def test_queue_depth_backpressure(self) -> None:
        with mock.patch.object(jobs, "DEFAULT_MAX_QUEUE_DEPTH", 1):
            self.service.enqueue_job("demo")
            with self.assertRaises(DomainError) as caught:
                self.service.enqueue_job("demo")
        self.assertEqual(caught.exception.code, "job_queue_full")

    def test_scheduler_claims_once_per_due_slot(self) -> None:
        past = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.assertTrue(self.service.register_schedule("demo.tick", "demo", 3600, first_run_at=past))
        self.assertFalse(self.service.register_schedule("demo.tick", "demo", 3600))
        fired = self.service.scheduler_tick("scheduler_a")
        self.assertEqual(fired, ["demo.tick"])
        self.assertEqual(self.service.scheduler_tick("scheduler_a"), [])
        queued = [j for j in self.service.list_jobs(kind="demo") if j["created_by"] == "scheduler"]
        self.assertEqual(len(queued), 1)

    def test_daily_schedule_aligns_to_jakarta_midnight(self) -> None:
        # 2026-12-10 10:00 WIB -> jadwal harian berikutnya 2026-12-11 00:00 WIB (17:00 UTC)
        local_ten = datetime(2026, 12, 10, 3, 0, tzinfo=timezone.utc)
        nxt = jobs.next_run_at(86400, local_ten)
        self.assertEqual(nxt.strftime("%Y-%m-%dT%H:%M:%SZ"), "2026-12-10T17:00:00Z")

    def test_worker_runs_handler_and_persists_progress(self) -> None:
        seen = {}

        @jobs.register_handler("demo.work")
        def handler(ctx, payload):
            ctx.progress(40, "langkah")
            seen["job"] = ctx.job_id
            return {"doubled": payload["n"] * 2}

        from app.jobs import HANDLERS
        self.addCleanup(HANDLERS.pop, "demo.work")
        job = self.service.enqueue_job("demo.work", {"n": 21})
        worker = jobs.JobWorker(self.service, worker_id="worker_test")
        self.assertEqual(worker.run_once(), job["job_id"])
        result = self.service.get_job(job["job_id"])
        self.assertEqual(result["status"], "succeeded")
        self.assertEqual(result["result"], {"doubled": 42})
        self.assertEqual(seen["job"], job["job_id"])

    def test_worker_marks_permanent_error(self) -> None:
        @jobs.register_handler("demo.perm")
        def handler(ctx, payload):
            raise jobs.PermanentJobError("tidak bisa diulang")

        from app.jobs import HANDLERS
        self.addCleanup(HANDLERS.pop, "demo.perm")
        job = self.service.enqueue_job("demo.perm")
        jobs.JobWorker(self.service, worker_id="worker_test").run_once()
        failed = self.service.get_job(job["job_id"])
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["error"]["code"], "permanent")

    def test_worker_does_not_expose_exception_secrets(self) -> None:
        secret = "fixture-token-must-not-leak"

        @jobs.register_handler("demo.secret")
        def handler(ctx, payload):
            raise RuntimeError(f"provider Bearer {secret}")

        self.addCleanup(jobs.HANDLERS.pop, "demo.secret")
        job = self.service.enqueue_job("demo.secret")
        with self.assertLogs("app.jobs", level="ERROR") as captured:
            jobs.JobWorker(self.service, worker_id="worker_test").run_once()
        self.assertNotIn(secret, " ".join(captured.output))
        self.assertNotIn(secret, str(self.service.get_job(job["job_id"])["error"]))

        @jobs.register_handler("demo.perm_secret")
        def permanent(ctx, payload):
            raise jobs.PermanentJobError(f"provider Bearer {secret}")

        self.addCleanup(jobs.HANDLERS.pop, "demo.perm_secret")
        job = self.service.enqueue_job("demo.perm_secret")
        jobs.JobWorker(self.service, worker_id="worker_test").run_once()
        self.assertNotIn(secret, str(self.service.get_job(job["job_id"])["error"]))


class JobsHardeningTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        path = str(Path(self._tmp.name) / "jobs.sqlite")
        init_db(db_path=path)
        self.service = BaselineService(path)
        self.addCleanup(self._tmp.cleanup)
        _, self.workspace = self.service.create_workspace({"name": "Toko Uji", "business_type": "goods"})
        self.workspace_id = self.workspace["workspace_id"]

    def _offerings(self):
        return self.service.list_offerings(self.workspace_id, "synthetic_owner")

    def test_bulk_import_real_handler_partial_success_and_retry_idempotent(self) -> None:
        rows = [
            {"name": "Kopi Arabika", "offering_type": "goods", "unit": "kg", "unit_price_idr": 90000},
            {"name": "x", "offering_type": "goods", "unit": "kg", "unit_price_idr": 1},
            {"name": "Teh Melati", "offering_type": "goods", "unit": "kg", "unit_price_idr": 45000},
        ]
        job = self.service.enqueue_job("catalog.bulk_import", {"workspace_id": self.workspace_id, "actor_id": "synthetic_owner", "rows": rows})
        worker = jobs.JobWorker(self.service, worker_id="worker_bulk")
        self.assertEqual(worker.run_once(), job["job_id"])
        done = self.service.get_job(job["job_id"])
        self.assertEqual(done["status"], "succeeded", done)
        self.assertEqual(done["result"]["created"], 2)
        self.assertEqual([item["index"] for item in done["result"]["failed"]], [1])
        self.assertEqual(len(self._offerings()), 2)
        # Klaim ulang pekerjaan yang sama (simulasi crash setelah sukses): idempotency per baris mencegah duplikasi.
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE jobs SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL WHERE job_id = ?",
                         (job["job_id"],))
        worker.run_once()
        self.assertEqual(len(self._offerings()), 2)

    def test_bulk_import_corrects_only_failed_rows(self) -> None:
        valid = {"name": "Kopi Arabika", "offering_type": "goods", "unit": "kg", "unit_price_idr": 90000}
        rows = [valid, {**valid, "name": "x"}]
        job = self.service.enqueue_job("catalog.bulk_import", {
            "workspace_id": self.workspace_id, "actor_id": "synthetic_owner", "rows": rows,
        }, workspace_id=self.workspace_id)
        worker = jobs.JobWorker(self.service, worker_id="correct-import")
        worker.run_once()
        corrected = [{**valid, "name": "Teh Melati"}]
        with self.assertRaises(DomainError):
            self.service.retry_failed_import(self.workspace_id, "synthetic_owner", job["job_id"], corrected_rows=rows)
        retry = self.service.retry_failed_import(
            self.workspace_id, "synthetic_owner", job["job_id"], corrected_rows=corrected,
        )
        worker.run_once()
        replay = self.service.retry_failed_import(
            self.workspace_id, "synthetic_owner", job["job_id"], corrected_rows=corrected,
        )
        self.assertEqual(retry["job_id"], replay["job_id"])
        self.assertEqual(self.service.get_job(retry["job_id"])["result"]["failed"], [])
        self.assertCountEqual([item["name"] for item in self._offerings()], ["Kopi Arabika", "Teh Melati"])

    def test_import_replay_requires_same_rows(self) -> None:
        first = self.service.enqueue_job(
            "catalog.bulk_import", {"rows": [{"name": "Kopi"}]},
            workspace_id=self.workspace_id, idempotency_key="import-replay",
        )
        replay = self.service.enqueue_job(
            "catalog.bulk_import", {"rows": [{"name": "Kopi"}]},
            workspace_id=self.workspace_id, idempotency_key="import-replay",
        )
        self.assertEqual(first["job_id"], replay["job_id"])
        with self.assertRaises(DomainError) as caught:
            self.service.enqueue_job(
                "catalog.bulk_import", {"rows": [{"name": "Teh"}]},
                workspace_id=self.workspace_id, idempotency_key="import-replay",
            )
        self.assertEqual(caught.exception.code, "idempotency_conflict")

    def test_quota_retention_preserves_unresolved_historical_reservation(self) -> None:
        from app import quota

        old = jobs.utc_now() - jobs.timedelta(days=60)
        with self.service._tx(immediate=True) as conn:
            opened = quota.reserve_tx(conn, self.workspace_id, "synthetic_owner", "chat", now=old)
            settled = quota.reserve_tx(conn, self.workspace_id, "synthetic_owner", "image", now=old)
            quota.settle_tx(conn, settled, "committed", now=old)
        self.assertEqual(self.service.purge_settled_ai_quota(), 1)
        with self.service._tx(immediate=True) as conn:
            self.assertEqual([dict(row) for row in conn.execute(
                "SELECT operation, reserved FROM ai_daily_usage"
            )], [{"operation": "chat", "reserved": 1}])
            self.assertTrue(quota.settle_tx(conn, opened, "refunded"))
            self.assertEqual(conn.execute("SELECT reserved FROM ai_daily_usage").fetchone()["reserved"], 0)

    def test_poster_crash_recovery_is_atomic_and_never_resends_ambiguous_dispatch(self) -> None:
        from app import quota
        from app.ai_image import StubImageProvider

        class WorkerStopped(BaseException):
            pass

        for index, stage in enumerate(("reserve", "provider", "finalize", "committed")):
            with self.subTest(stage=stage):
                _, workspace = self.service.create_workspace({"name": f"Poster {stage}", "business_type": "goods"})
                ws = workspace["workspace_id"]
                actor = "synthetic_owner"
                _, offering = self.service.create_offering(
                    ws, actor, {"name": "Kopi", "offering_type": "goods", "unit": "kg", "unit_price_idr": 1000},
                    actor=actor,
                )
                job = self.service.enqueue_job("creative.poster_image", {
                    "workspace_id": ws, "actor_id": actor, "asset_id": f"img_{index:032x}",
                    "offering_id": offering["offering_id"], "style": "studio",
                }, workspace_id=ws)
                worker = jobs.JobWorker(self.service)
                provider = StubImageProvider("valid")
                original = provider.generate
                provider.generate = mock.Mock(side_effect=original)
                if stage == "provider":
                    provider.generate.side_effect = WorkerStopped
                    failure = mock.patch.object(provider, "name", provider.name)
                else:
                    target, function = {
                        "reserve": (quota, "reserve_tx"),
                        "finalize": (jobs, "complete_tx"),
                        "committed": (self.service, "complete_job"),
                    }[stage]
                    failure = mock.patch.object(target, function, side_effect=WorkerStopped)
                with mock.patch("app.service.configured_provider", return_value=provider):
                    with failure, self.assertRaises(WorkerStopped):
                        worker.run_once()
                    later = jobs.utc_now() + timedelta(minutes=2)
                    with mock.patch.object(jobs, "utc_now", return_value=later):
                        self.service.recover_expired_jobs()
                        self.service.recover_expired_jobs()
                        worker.run_once()
                done = self.service.get_job(job["job_id"])
                completed = stage in ("reserve", "committed")
                self.assertEqual(done["status"], "succeeded" if completed else "failed", done)
                self.assertEqual(provider.generate.call_count, 1)
                with self.service._tx(immediate=True) as conn:
                    usage = conn.execute(
                        "SELECT reserved, committed FROM ai_daily_usage WHERE workspace_id = ?", (ws,),
                    ).fetchone()
                    self.assertEqual((usage["reserved"], usage["committed"]), (int(not completed), int(completed)))
                    self.assertIsNone(conn.execute("SELECT 1 FROM poster_dispatches WHERE job_id = ?",
                                                   (job["job_id"],)).fetchone())
                    # Each subtest uses a distinct workspace but the quota is per principal.
                    conn.execute("DELETE FROM ai_daily_usage WHERE workspace_id = ?", (ws,))
                if not completed:
                    self.assertEqual(done["error"]["code"], "poster_outcome_unknown")
                    with self.assertRaises(DomainError):
                        self.service.retry_job(job["job_id"])

    def test_poster_timeout_retains_quota_and_prevents_retry_of_unknown_outcome(self) -> None:
        from app.ai_image import StubImageProvider

        _, offering = self.service.create_offering(
            self.workspace_id, "synthetic_owner",
            {"name": "Kopi Timeout", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 15000},
        )
        job = self.service.enqueue_job("creative.poster_image", {
            "workspace_id": self.workspace_id, "actor_id": "synthetic_owner", "asset_id": f"img_{'d' * 32}",
            "offering_id": offering["offering_id"], "style": "studio",
        }, workspace_id=self.workspace_id)
        provider = StubImageProvider("valid")
        provider.generate = mock.Mock(side_effect=TimeoutError)
        worker = jobs.JobWorker(self.service)
        with mock.patch("app.service.configured_provider", return_value=provider):
            self.assertEqual(worker.run_once(), job["job_id"])
            self.assertIsNone(worker.run_once())
        self.assertEqual(provider.generate.call_count, 1)
        failed = self.service.get_job(job["job_id"])
        self.assertEqual((failed["status"], failed["error"]["code"]), ("failed", "poster_outcome_unknown"))
        with self.assertRaises(DomainError):
            self.service.retry_job(job["job_id"])
        with self.service._tx() as conn:
            usage = conn.execute("SELECT reserved, committed FROM ai_daily_usage WHERE workspace_id = ?", (self.workspace_id,)).fetchone()
            self.assertEqual((usage["reserved"], usage["committed"]), (1, 0))
            reservation = conn.execute("SELECT status FROM ai_quota_reservations WHERE reservation_id = ?", (failed["error"]["reservation_id"],)).fetchone()
            self.assertEqual(reservation["status"], "reserved")
        with self.assertRaises(DomainError) as exhausted:
            self.service.reserve_ai_quota(self.workspace_id, "synthetic_owner", "image")
        self.assertEqual(exhausted.exception.code, "ai_daily_quota_exceeded")
        admin = self.service.provision_admin_user(full_name="Admin", email="quota-review@example.test", password="SandiKuat123!")
        self.service.provision_super_admin(admin["user_id"])
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE ai_quota_reservations SET created_at = ? WHERE reservation_id = ?",
                         ("2000-01-01T00:00:00+00:00", failed["error"]["reservation_id"]))
        args = (admin["user_id"], failed["error"]["reservation_id"], "refunded", "a" * 64)
        self.assertFalse(self.service.reconcile_historical_ai_quota(*args)["changed"])
        self.assertTrue(self.service.reconcile_historical_ai_quota(*args, apply=True)["changed"])
        self.assertFalse(self.service.reconcile_historical_ai_quota(*args, apply=True)["changed"])
        self.assertIsNotNone(self.service.reserve_ai_quota(self.workspace_id, "synthetic_owner", "image"))
        with self.service._tx() as conn:
            audit_rows = conn.execute(
                "SELECT payload_json FROM audit_events WHERE action = 'creative_image.failed' AND entity_id = ?",
                (f"img_{'d' * 32}",),
            ).fetchall()
            self.assertEqual(len(audit_rows), 1)
            self.assertIn("image_provider_timeout", audit_rows[0]["payload_json"])

    def test_poster_pre_billing_unauthorized_refunds_quota_and_logs_safe_audit(self) -> None:
        from app.ai_image import StubImageProvider

        _, offering = self.service.create_offering(
            self.workspace_id, "synthetic_owner",
            {"name": "Kopi Auth", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 15000},
        )
        asset_id = f"img_{'e' * 32}"
        job = self.service.enqueue_job("creative.poster_image", {
            "workspace_id": self.workspace_id, "actor_id": "synthetic_owner", "asset_id": asset_id,
            "offering_id": offering["offering_id"], "style": "studio",
        }, workspace_id=self.workspace_id)
        provider = StubImageProvider("valid")
        provider.generate = mock.Mock(side_effect=DomainError(503, "image_provider_unauthorized", "Kredensial ditolak."))
        worker = jobs.JobWorker(self.service)
        with mock.patch("app.service.configured_provider", return_value=provider):
            self.assertEqual(worker.run_once(), job["job_id"])
        failed = self.service.get_job(job["job_id"])
        self.assertEqual(failed["status"], "queued")  # retryable pre-billing rejection, not poster_outcome_unknown
        with self.service._tx() as conn:
            usage = conn.execute("SELECT reserved, committed FROM ai_daily_usage WHERE workspace_id = ?", (self.workspace_id,)).fetchone()
            self.assertEqual((usage["reserved"], usage["committed"]), (0, 0))
            audit_rows = conn.execute(
                "SELECT payload_json FROM audit_events WHERE action = 'creative_image.failed' AND entity_id = ?",
                (asset_id,),
            ).fetchall()
            self.assertEqual(len(audit_rows), 1)
            self.assertIn("image_provider_unauthorized", audit_rows[0]["payload_json"])

    def test_poster_job_retry_reuses_failed_attempt(self) -> None:
        from app.ai_image import StubImageProvider

        asset_id = "img_" + "a" * 32
        _, offering = self.service.create_offering(
            self.workspace_id, "synthetic_owner",
            {"name": "Kopi", "offering_type": "goods", "unit": "kg", "unit_price_idr": 1000},
            actor="synthetic_owner",
        )
        offering_id = offering["offering_id"]
        provider = StubImageProvider("valid")
        original = provider.generate
        calls = {"n": 0}

        def flaky(prompt):
            published = self.service.get_job(job["job_id"])
            self.assertEqual((published["status"], published["progress"]), ("running", 15))
            self.assertEqual(published["progress_message"], "Menunggu hasil gambar dari penyedia AI")
            calls["n"] += 1
            if calls["n"] == 1:
                raise DomainError(429, "ai_rate_limited", "Coba lagi.")
            return original(prompt)

        provider.generate = flaky
        job = self.service.enqueue_job(
            "creative.poster_image",
            {"workspace_id": self.workspace_id, "actor_id": "synthetic_owner", "asset_id": asset_id,
             "offering_id": offering_id, "style": "studio"},
            workspace_id=self.workspace_id,
        )
        worker = jobs.JobWorker(self.service, worker_id="worker_poster_retry")
        with mock.patch("app.service.configured_provider", return_value=provider):
            self.assertEqual(worker.run_once(), job["job_id"])
            first = self.service.get_job(job["job_id"])
            self.assertEqual(first["status"], "queued", first)
            duplicate = self.service.enqueue_job(
                "creative.poster_image", job["payload"], workspace_id=self.workspace_id,
            )
            self.assertEqual(worker.run_once(), duplicate["job_id"])
            self.assertEqual(self.service.get_job(duplicate["job_id"])["status"], "failed")
            self.assertEqual(calls["n"], 1)
            with self.service._tx(immediate=True) as conn:
                conn.execute("UPDATE jobs SET available_at = ? WHERE job_id = ?",
                             ("2000-01-01T00:00:00Z", job["job_id"]))
            self.assertEqual(worker.run_once(), job["job_id"])
        done = self.service.get_job(job["job_id"])
        self.assertEqual(done["status"], "succeeded", done)
        self.assertEqual(calls["n"], 2)
        self.assertNotIn("preview_data_url", done["result"])

    def test_retry_failed_import_rows_without_duplication(self) -> None:
        rows = [
            {"name": "Kopi Arabika", "offering_type": "goods", "unit": "kg", "unit_price_idr": 90000},
            {"name": "Teh Melati", "offering_type": "goods", "unit": "kg", "unit_price_idr": 45000},
        ]
        real = self.service.create_offering
        calls = {"n": 0}

        def flaky(*args, **kwargs):
            if str(kwargs.get("idempotency_key", "")).endswith(":1") and calls["n"] == 0:
                calls["n"] += 1
                raise DomainError(503, "temporarily_unavailable", "coba lagi")
            return real(*args, **kwargs)

        with mock.patch.object(self.service, "create_offering", side_effect=flaky):
            job = self.service.enqueue_job(
                "catalog.bulk_import",
                {"workspace_id": self.workspace_id, "actor_id": "synthetic_owner", "rows": rows},
                workspace_id=self.workspace_id,
            )
            jobs.JobWorker(self.service, worker_id="worker_retry").run_once()
        done = self.service.get_job(job["job_id"])
        self.assertEqual(done["status"], "succeeded")
        self.assertEqual(done["result"]["created"], 1)
        self.assertEqual([entry["index"] for entry in done["result"]["failed"]], [1])
        self.assertEqual(len(self._offerings()), 1)

        retry = self.service.retry_failed_import(self.workspace_id, "synthetic_owner", job["job_id"])
        self.assertEqual(retry["payload"]["rows"], [rows[1]])
        self.assertEqual(retry["payload"]["row_indexes"], [1])
        replay = self.service.retry_failed_import(self.workspace_id, "synthetic_owner", job["job_id"])
        self.assertEqual(replay["job_id"], retry["job_id"], "klik ganda tidak boleh menggandakan pekerjaan retry")
        jobs.JobWorker(self.service, worker_id="worker_retry").run_once()
        retry_done = self.service.get_job(retry["job_id"])
        self.assertEqual(retry_done["status"], "succeeded", retry_done)
        self.assertEqual(retry_done["result"]["created"], 1)
        self.assertEqual(retry_done["result"]["failed"], [])
        offerings = self._offerings()
        self.assertEqual(len(offerings), 2, "baris sukses pertama tidak boleh terduplikasi")
        self.assertEqual(len({item["name"] for item in offerings}), 2)
        third = self.service.retry_failed_import(self.workspace_id, "synthetic_owner", job["job_id"])
        self.assertEqual(third["job_id"], retry["job_id"])
        with self.assertRaises(DomainError) as caught:
            self.service.retry_failed_import(self.workspace_id, "synthetic_owner", "job_missing")
        self.assertEqual(caught.exception.code, "job_not_found")

    def test_bulk_import_rejects_oversized_payload(self) -> None:
        rows = [{"name": f"Produk {n}", "offering_type": "goods", "unit": "kg", "unit_price_idr": 1000}
                for n in range(jobs.MAX_BULK_IMPORT_ROWS + 1)]
        job = self.service.enqueue_job("catalog.bulk_import", {"workspace_id": self.workspace_id, "actor_id": "synthetic_owner", "rows": rows})
        jobs.JobWorker(self.service, worker_id="worker_bulk").run_once()
        failed = self.service.get_job(job["job_id"])
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["error"]["code"], "permanent")

    def test_poster_job_is_permanent_on_client_error_and_retryable_on_quota(self) -> None:
        with mock.patch.object(self.service, "generate_creative_image", side_effect=DomainError(422, "invalid_image_brief", "bad")):
            job = self.service.enqueue_job("creative.poster_image", {"workspace_id": self.workspace_id, "actor_id": "owner",
                                                                    "asset_id": "a1", "offering_id": "o1", "style": "studio"})
            jobs.JobWorker(self.service, worker_id="worker_img").run_once()
        failed = self.service.get_job(job["job_id"])
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["error"]["code"], "permanent")
        self.assertIn("invalid_image_brief", failed["error"]["message"])
        secret = "fixture_secret_must_not_leak"
        with mock.patch.object(self.service, "generate_creative_image", side_effect=DomainError(422, secret, secret)):
            job = self.service.enqueue_job("creative.poster_image", {"workspace_id": self.workspace_id, "actor_id": "owner",
                                                                    "asset_id": "a2", "offering_id": "o1", "style": "studio"})
            jobs.JobWorker(self.service, worker_id="worker_img").run_once()
        self.assertNotIn(secret, str(self.service.get_job(job["job_id"])["error"]))
        with mock.patch.object(self.service, "generate_creative_image", side_effect=DomainError(429, "ai_quota_exceeded", "limit")):
            job = self.service.enqueue_job("creative.poster_image", {"workspace_id": self.workspace_id, "actor_id": "owner",
                                                                    "asset_id": "a2", "offering_id": "o1", "style": "studio"})
            jobs.JobWorker(self.service, worker_id="worker_img").run_once()
        retryable = self.service.get_job(job["job_id"])
        self.assertEqual(retryable["status"], "queued")
        self.assertEqual(retryable["attempts"], 1)

    def test_postgres_style_shape_get_job_hides_payload_and_is_workspace_scoped(self) -> None:
        job = self.service.enqueue_job("demo", {"secret": "x"}, workspace_id=self.workspace_id)
        fetched = self.service.get_job(job["job_id"])
        self.assertEqual(fetched["workspace_id"], self.workspace_id)
        self.assertEqual(fetched["payload"], {"secret": "x"})
        listed = self.service.list_jobs(workspace_id=self.workspace_id)
        self.assertEqual([row["job_id"] for row in listed], [job["job_id"]])
        self.assertEqual(self.service.list_jobs(status="succeeded"), [])

    def test_schedule_admin_toggle_and_lease_prevents_double_fire(self) -> None:
        past = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.service.register_schedule("demo.tick", "demo", 3600, first_run_at=past)
        with self.service._tx() as conn:
            listed = jobs.list_schedules_tx(conn)
        self.assertEqual(listed[0]["name"], "demo.tick")
        self.assertTrue(listed[0]["enabled"])
        with self.service._tx(immediate=True) as conn:
            jobs.set_schedule_enabled_tx(conn, "demo.tick", False)
        self.assertEqual(self.service.scheduler_tick("scheduler_a"), [])
        with self.service._tx(immediate=True) as conn:
            jobs.set_schedule_enabled_tx(conn, "demo.tick", True)
        # Lease dimiliki scheduler lain -> tidak ada double fire.
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE job_schedules SET lease_owner = 'other', lease_expires_at = ? WHERE name = 'demo.tick'",
                         (jobs.to_iso(datetime.now(timezone.utc) + timedelta(seconds=60)),))
        self.assertEqual(self.service.scheduler_tick("scheduler_a"), [])
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE job_schedules SET lease_owner = NULL, lease_expires_at = NULL WHERE name = 'demo.tick'")
        self.assertEqual(self.service.scheduler_tick("scheduler_a"), ["demo.tick"])

    def test_worker_threads_drain_and_graceful_stop(self) -> None:
        for n in range(4):
            self.service.enqueue_job("demo", {"n": n})
        worker = jobs.JobWorker(self.service, concurrency=2, poll_interval=0.01)
        worker.start()
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and self.service.list_jobs(status="queued"):
            time.sleep(0.02)
        worker.stop(timeout=2)
        self.assertEqual(self.service.list_jobs(status="queued"), [])
        self.assertFalse(worker._threads)

    def test_crash_recovery_requeues_running_job(self) -> None:
        job = self.service.enqueue_job("demo", max_attempts=3)
        self.service.claim_job("worker_dead")
        later = datetime.now(timezone.utc) + timedelta(seconds=120)
        with mock.patch.object(jobs, "utc_now", return_value=later):
            self.assertEqual(self.service.recover_expired_jobs(), 1)
        recovered = self.service.get_job(job["job_id"])
        self.assertEqual(recovered["status"], "queued")
        self.assertIsNone(recovered["lease_owner"])

    def _admin_id(self) -> str:
        admin = self.service.provision_admin_user(full_name="Admin", email="admin@example.test", password="SandiKuat123!")
        self.service.provision_super_admin(admin["user_id"])
        return admin["user_id"]

    def test_admin_jobs_and_schedules_endpoints(self) -> None:
        owner = self._admin_id()
        listing = self.service.list_jobs()
        self.assertIsInstance(listing, list)
        schedules = self.service.list_job_schedules(owner)
        self.assertIsInstance(schedules, list)
        self.service.register_schedule("demo.daily", "demo", 86400)
        updated = self.service.set_job_schedule_enabled(owner, "demo.daily", False)
        self.assertFalse(updated["enabled"])
        with self.assertRaises(DomainError):
            self.service.set_job_schedule_enabled("owner", "missing.schedule", True)
        job = self.service.enqueue_job("demo")
        self.assertEqual(self.service.cancel_job(job["job_id"])["status"], "canceled")

    def test_health_reports_jobs_summary(self) -> None:
        owner = self._admin_id()
        self.service.enqueue_job("demo")
        health = self.service.get_admin_system_health(owner)
        self.assertEqual(health["jobs"]["queued"], 1)
        self.assertEqual(health["worker_monitoring"], "idle")
        first = self.service.claim_job("worker_1", lease_seconds=20)
        self.service.enqueue_job("demo")
        self.service.claim_job("worker_2", lease_seconds=60)

        with mock.patch.object(jobs, "utc_now", return_value=jobs.parse_iso(first["lease_expires_at"])):
            health = self.service.get_admin_system_health(owner)
        self.assertEqual(health["jobs"]["running"], 2)
        self.assertEqual(health["jobs"]["active_leases"], 1)
        self.assertEqual(health["worker_monitoring"], "active")
