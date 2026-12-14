"""Antrean pekerjaan durable: claim/lease, retry, progres, scheduler, dan worker."""

from __future__ import annotations

import json
import logging
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo

from app.domain import DomainError

_LOGGER = logging.getLogger(__name__)
UTC = timezone.utc
JAKARTA_TZ = ZoneInfo("Asia/Jakarta")

STATUSES = ("queued", "running", "succeeded", "failed", "canceled")
ACTIVE_STATUSES = ("queued", "running")
DEFAULT_MAX_ATTEMPTS = 3
DEFAULT_LEASE_SECONDS = 60
BACKOFF_BASE_SECONDS = 5
BACKOFF_MAX_SECONDS = 300
DEFAULT_MAX_QUEUE_DEPTH = 1000
TIME_FORMAT = "%Y-%m-%dT%H:%M:%SZ"


def utc_now() -> datetime:
    return datetime.now(UTC)


def to_iso(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime(TIME_FORMAT)


def parse_iso(text: str | None) -> datetime | None:
    if not text:
        return None
    return datetime.strptime(text, TIME_FORMAT).replace(tzinfo=UTC)


def next_run_at(interval_seconds: int, after: datetime) -> datetime:
    """Jadwal berikutnya; interval kelipatan hari disejajarkan ke tengah malam Asia/Jakarta."""
    if interval_seconds <= 0:
        raise ValueError("interval_seconds harus positif")
    if interval_seconds % 86400 == 0:
        days = interval_seconds // 86400
        local = after.astimezone(JAKARTA_TZ)
        base = local.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=days)
        if base <= local:
            base += timedelta(days=days)
        return base.astimezone(UTC)
    return after + timedelta(seconds=interval_seconds)


def _job_dict(row: Any) -> dict[str, Any]:
    data = dict(row)
    for key, target in (("payload_json", "payload"), ("result_json", "result"), ("error_json", "error")):
        raw = data.pop(key, None)
        if raw is None:
            data[target] = None
            continue
        try:
            data[target] = json.loads(raw)
        except (TypeError, ValueError):
            data[target] = raw
    return data


def _fetch_job(conn: Any, job_id: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
    if row is None:
        raise DomainError(404, "job_not_found", "Pekerjaan tidak ditemukan.")
    return _job_dict(row)


def active_catalog_import_tx(conn: Any, workspace_id: str, actor_id: str) -> dict[str, Any] | None:
    row = conn.execute(
        """SELECT * FROM jobs WHERE workspace_id = ? AND kind = 'catalog.bulk_import'
           AND created_by = ? AND status IN ('queued', 'running')
           ORDER BY created_at, job_id LIMIT 1""",
        (workspace_id, actor_id),
    ).fetchone()
    return _job_dict(row) if row else None


def enqueue_tx(
    conn: Any,
    *,
    kind: str,
    payload: dict[str, Any] | None = None,
    workspace_id: str = "",
    created_by: str = "system",
    idempotency_key: str | None = None,
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    available_at: datetime | None = None,
    max_depth: int | None = None,
    single_active_import: bool = False,
    now: datetime | None = None,
) -> dict[str, Any]:
    moment = now or utc_now()
    if not isinstance(kind, str) or not kind.strip():
        raise DomainError(422, "invalid_job", "Jenis pekerjaan tidak valid.")
    if single_active_import:
        conn.acquire_write_lock(f"catalog-import:{workspace_id}:{created_by}")
    # Serialize admission with idempotency lookup and queue-depth check.
    conn.acquire_write_lock("jobs:admission")
    if idempotency_key is not None:
        existing = conn.execute(
            "SELECT * FROM jobs WHERE workspace_id = ? AND kind = ? AND idempotency_key = ?",
            (workspace_id, kind, idempotency_key),
        ).fetchone()
        if existing is not None:
            result = _job_dict(existing)
            if kind in {"catalog.bulk_import", "creative.poster_image"} and (
                result["payload"] != (payload or {}) or result["created_by"] != created_by
            ):
                raise DomainError(409, "idempotency_conflict", "Kunci pekerjaan sudah digunakan untuk pengiriman berbeda.")
            return result
    if single_active_import and active_catalog_import_tx(conn, workspace_id, created_by):
        raise DomainError(409, "catalog_import_active", "Impor katalog masih berjalan. Tunggu sampai pekerjaan selesai.")
    depth = conn.execute(
        "SELECT COUNT(*) AS c FROM jobs WHERE status IN ('queued', 'running')"
    ).fetchone()["c"]
    limit = DEFAULT_MAX_QUEUE_DEPTH if max_depth is None else int(max_depth)
    if int(depth) >= limit:
        raise DomainError(429, "job_queue_full", "Antrean pekerjaan penuh. Coba lagi nanti.")
    job_id = "job_" + uuid.uuid4().hex
    stamp = to_iso(moment)
    inserted = conn.execute(
        """INSERT INTO jobs (job_id, workspace_id, kind, payload_json, status, attempts, max_attempts,
               available_at, progress, progress_message, idempotency_key, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, 0, '', ?, ?, ?, ?)
           ON CONFLICT (workspace_id, kind, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING""",
        (
            job_id, workspace_id or "", kind, json.dumps(payload or {}), int(max_attempts),
            to_iso(available_at or moment), idempotency_key, created_by, stamp, stamp,
        ),
    )
    if not inserted.rowcount and idempotency_key is not None:
        existing = conn.execute(
            "SELECT * FROM jobs WHERE workspace_id = ? AND kind = ? AND idempotency_key = ?",
            (workspace_id, kind, idempotency_key),
        ).fetchone()
        if existing is not None:
            result = _job_dict(existing)
            if kind in {"catalog.bulk_import", "creative.poster_image"} and (
                result["payload"] != (payload or {}) or result["created_by"] != created_by
            ):
                raise DomainError(409, "idempotency_conflict", "Kunci pekerjaan sudah digunakan untuk pengiriman berbeda.")
            return result
    return _fetch_job(conn, job_id)


def claim_tx(
    conn: Any,
    worker_id: str,
    *,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
    now: datetime | None = None,
) -> dict[str, Any] | None:
    """Ambil satu pekerjaan siap jalan dengan lease; aman untuk beberapa worker."""
    moment = now or utc_now()
    conn.acquire_write_lock("jobs:claim")
    row = conn.execute(
        """SELECT job_id FROM jobs WHERE status = 'queued' AND available_at <= ?
           ORDER BY available_at, created_at LIMIT 1""",
        (to_iso(moment),),
    ).fetchone()
    if row is None:
        return None
    updated = conn.execute(
        """UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_owner = ?,
               lease_expires_at = ?, heartbeat_at = ?, updated_at = ?
           WHERE job_id = ? AND status = 'queued'""",
        (
            worker_id, to_iso(moment + timedelta(seconds=lease_seconds)), to_iso(moment),
            to_iso(moment), row["job_id"],
        ),
    )
    if int(updated.rowcount) != 1:
        return None
    return _fetch_job(conn, row["job_id"])


def heartbeat_tx(
    conn: Any,
    job_id: str,
    worker_id: str,
    *,
    progress: int | None = None,
    message: str | None = None,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
    now: datetime | None = None,
) -> bool:
    moment = now or utc_now()
    sets = ["heartbeat_at = ?", "lease_expires_at = ?", "updated_at = ?"]
    params: list[Any] = [
        to_iso(moment), to_iso(moment + timedelta(seconds=lease_seconds)), to_iso(moment),
    ]
    if progress is not None:
        sets.append("progress = ?")
        params.append(max(0, min(100, int(progress))))
    if message is not None:
        sets.append("progress_message = ?")
        params.append(str(message)[:200])
    params += [job_id, worker_id, to_iso(moment)]
    result = conn.execute(
        f"UPDATE jobs SET {', '.join(sets)} WHERE job_id = ? AND lease_owner = ? "
        "AND status = 'running' AND lease_expires_at > ?",
        params,
    )
    return int(result.rowcount) == 1


def complete_tx(
    conn: Any,
    job_id: str,
    worker_id: str,
    result: dict[str, Any] | None = None,
    *,
    now: datetime | None = None,
) -> bool:
    moment = now or utc_now()
    updated = conn.execute(
        """UPDATE jobs SET status = 'succeeded', progress = 100, result_json = ?, error_json = NULL,
               lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
           WHERE job_id = ? AND lease_owner = ? AND status = 'running' AND lease_expires_at > ?""",
        (json.dumps(result) if result is not None else None, to_iso(moment), job_id, worker_id, to_iso(moment)),
    )
    return int(updated.rowcount) == 1


def fail_tx(
    conn: Any,
    job_id: str,
    worker_id: str,
    error: dict[str, Any] | str,
    *,
    retryable: bool = True,
    now: datetime | None = None,
) -> str:
    """Catat kegagalan; kembalikan status baru ('queued', 'failed', atau 'ignored')."""
    moment = now or utc_now()
    stamp = to_iso(moment)
    row = conn.execute(
        """SELECT attempts, max_attempts FROM jobs
           WHERE job_id = ? AND lease_owner = ? AND status = 'running' AND lease_expires_at > ?""",
        (job_id, worker_id, stamp),
    ).fetchone()
    if row is None:
        return "ignored"
    ownership = (job_id, worker_id, row["attempts"], stamp)
    payload = error if isinstance(error, dict) else {"message": str(error)[:300]}
    serialized = json.dumps(payload)
    if retryable and int(row["attempts"]) < int(row["max_attempts"]):
        delay = min(BACKOFF_MAX_SECONDS, BACKOFF_BASE_SECONDS * (2 ** max(0, int(row["attempts"]) - 1)))
        updated = conn.execute(
            """UPDATE jobs SET status = 'queued', available_at = ?, lease_owner = NULL,
                   lease_expires_at = NULL, error_json = ?, updated_at = ?
               WHERE job_id = ? AND lease_owner = ? AND attempts = ?
                   AND status = 'running' AND lease_expires_at > ?""",
            (to_iso(moment + timedelta(seconds=delay)), serialized, stamp, *ownership),
        )
        return "queued" if updated.rowcount == 1 else "ignored"
    updated = conn.execute(
        """UPDATE jobs SET status = 'failed', lease_owner = NULL, lease_expires_at = NULL,
               error_json = ?, updated_at = ?
           WHERE job_id = ? AND lease_owner = ? AND attempts = ?
               AND status = 'running' AND lease_expires_at > ?""",
        (serialized, stamp, *ownership),
    )
    return "failed" if updated.rowcount == 1 else "ignored"


def recover_expired_tx(conn: Any, *, now: datetime | None = None) -> int:
    """Kembalikan pekerjaan dengan lease kedaluwarsa ke antrean (atau gagalkan bila habis percobaan)."""
    stamp = to_iso(now or utc_now())
    expired = conn.execute(
        """UPDATE jobs
           SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
               error_json = CASE WHEN attempts >= max_attempts THEN ? ELSE error_json END,
               lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
           WHERE status = 'running' AND lease_expires_at <= ?
           RETURNING job_id, kind""",
        (json.dumps({"code": "lease_expired"}), stamp, stamp),
    ).fetchall()
    for job in expired:
        if job["kind"] == "creative.poster_image":
            reconcile_interrupted_poster_tx(conn, job["job_id"], stamp)
    return len(expired)


def reconcile_interrupted_poster_tx(conn: Any, job_id: str, stamp: str) -> bool:
    """Keep quota reserved for an unknown provider outcome pending reconciliation."""
    dispatch = conn.execute(
        """DELETE FROM poster_dispatches WHERE job_id = ?
           RETURNING workspace_id, asset_id, reservation_id""",
        (job_id,),
    ).fetchone()
    if not dispatch:
        return False
    conn.execute(
        """UPDATE jobs SET status = CASE WHEN status = 'canceled' THEN status ELSE 'failed' END,
               error_json = ?, updated_at = ?
           WHERE job_id = ?""",
        (json.dumps({"code": "poster_outcome_unknown", "reservation_id": dispatch["reservation_id"], "message":
                     "Hasil provider belum dapat dipastikan."}), stamp, job_id),
    )
    conn.execute(
        """UPDATE creative_image_attempts SET status = 'cancelled'
           WHERE workspace_id = ? AND asset_id = ? AND status = 'pending'""",
        (dispatch["workspace_id"], dispatch["asset_id"]),
    )
    return True


def cancel_tx(conn: Any, job_id: str, *, now: datetime | None = None) -> dict[str, Any]:
    moment = now or utc_now()
    row = conn.execute("SELECT status FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
    if row is None:
        raise DomainError(404, "job_not_found", "Pekerjaan tidak ditemukan.")
    if row["status"] not in ACTIVE_STATUSES:
        raise DomainError(409, "job_not_cancelable", "Pekerjaan sudah selesai dan tidak bisa dibatalkan.")
    updated = conn.execute(
        """UPDATE jobs SET status = 'canceled', lease_owner = NULL, lease_expires_at = NULL,
               updated_at = ? WHERE job_id = ? AND status IN ('queued', 'running')""",
        (to_iso(moment), job_id),
    )
    if updated.rowcount:
        reconcile_interrupted_poster_tx(conn, job_id, to_iso(moment))
    return _fetch_job(conn, job_id)


def retry_tx(conn: Any, job_id: str, *, now: datetime | None = None) -> dict[str, Any]:
    moment = now or utc_now()
    row = conn.execute("SELECT status, error_json FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
    if row is None:
        raise DomainError(404, "job_not_found", "Pekerjaan tidak ditemukan.")
    if json.loads(row["error_json"] or "{}").get("code") == "poster_outcome_unknown":
        raise DomainError(409, "poster_outcome_unknown", "Hasil provider belum dapat dipastikan.")
    if row["status"] not in ("failed", "canceled"):
        raise DomainError(409, "job_not_retryable", "Hanya pekerjaan gagal atau dibatalkan yang bisa diulang.")
    conn.execute(
        """UPDATE jobs SET status = 'queued', attempts = 0, available_at = ?, error_json = NULL,
               lease_owner = NULL, lease_expires_at = NULL, progress = 0, progress_message = '',
               updated_at = ? WHERE job_id = ?""",
        (to_iso(moment), to_iso(moment), job_id),
    )
    return _fetch_job(conn, job_id)


def list_jobs_tx(
    conn: Any,
    *,
    workspace_id: str | None = None,
    status: str | None = None,
    kind: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[dict[str, Any]]:
    where: list[str] = []
    params: list[Any] = []
    if workspace_id is not None:
        where.append("workspace_id = ?")
        params.append(workspace_id)
    if status is not None:
        if status not in STATUSES:
            raise DomainError(422, "invalid_job_status", "Status pekerjaan tidak dikenal.")
        where.append("status = ?")
        params.append(status)
    if kind is not None:
        where.append("kind = ?")
        params.append(kind)
    clause = f" WHERE {' AND '.join(where)}" if where else ""
    bounded = max(1, min(200, int(limit)))
    rows = conn.execute(
        f"SELECT * FROM jobs{clause} ORDER BY created_at DESC, job_id DESC LIMIT ? OFFSET ?",
        (*params, bounded, max(0, int(offset))),
    ).fetchall()
    return [_job_dict(row) for row in rows]


def get_job_tx(conn: Any, job_id: str) -> dict[str, Any]:
    return _fetch_job(conn, job_id)


def list_schedules_tx(conn: Any) -> list[dict[str, Any]]:
    rows = conn.execute(
        """SELECT name, kind, interval_seconds, next_run_at, last_run_at, enabled,
                  lease_owner, lease_expires_at, updated_at FROM job_schedules ORDER BY name"""
    ).fetchall()
    return [{**dict(row), "enabled": bool(row["enabled"])} for row in rows]


def set_schedule_enabled_tx(conn: Any, name: str, enabled: bool, *, now: datetime | None = None) -> dict[str, Any]:
    moment = now or utc_now()
    changed = conn.execute(
        "UPDATE job_schedules SET enabled = ?, updated_at = ? WHERE name = ?",
        (1 if enabled else 0, to_iso(moment), name),
    )
    if not changed.rowcount:
        raise DomainError(404, "schedule_not_found", "Jadwal tidak ditemukan.")
    row = conn.execute("SELECT * FROM job_schedules WHERE name = ?", (name,)).fetchone()
    return {**dict(row), "enabled": bool(row["enabled"])}


def register_schedule_tx(
    conn: Any,
    *,
    name: str,
    kind: str,
    interval_seconds: int,
    payload: dict[str, Any] | None = None,
    first_run_at: datetime | None = None,
    now: datetime | None = None,
) -> bool:
    moment = now or utc_now()
    if interval_seconds <= 0:
        raise DomainError(422, "invalid_schedule", "Interval jadwal harus positif.")
    if conn.execute("SELECT 1 FROM job_schedules WHERE name = ?", (name,)).fetchone() is not None:
        return False
    conn.execute(
        """INSERT INTO job_schedules (name, kind, interval_seconds, payload_json, next_run_at, enabled, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)""",
        (
            name, kind, int(interval_seconds), json.dumps(payload or {}),
            to_iso(first_run_at or next_run_at(int(interval_seconds), moment)), to_iso(moment),
        ),
    )
    return True


def scheduler_tick_tx(
    conn: Any,
    owner: str,
    *,
    now: datetime | None = None,
    lease_seconds: int = 30,
) -> list[str]:
    """Jalankan jadwal yang jatuh tempo; aman dari overlap dan restart berkat lease di DB."""
    moment = now or utc_now()
    conn.acquire_write_lock("jobs:scheduler")
    due = conn.execute(
        "SELECT * FROM job_schedules WHERE enabled = 1 AND next_run_at <= ? ORDER BY name",
        (to_iso(moment),),
    ).fetchall()
    fired: list[str] = []
    for row in due:
        claimed = conn.execute(
            """UPDATE job_schedules SET lease_owner = ?, lease_expires_at = ?, updated_at = ?
               WHERE name = ? AND (lease_owner IS NULL OR lease_expires_at IS NULL OR lease_expires_at < ?)""",
            (
                owner, to_iso(moment + timedelta(seconds=lease_seconds)), to_iso(moment),
                row["name"], to_iso(moment),
            ),
        )
        if int(claimed.rowcount) != 1:
            continue
        enqueue_tx(
            conn,
            kind=row["kind"],
            payload=json.loads(row["payload_json"] or "{}"),
            created_by="scheduler",
            idempotency_key=f"schedule:{row['name']}:{row['next_run_at']}",
            now=moment,
        )
        conn.execute(
            """UPDATE job_schedules SET last_run_at = ?, next_run_at = ?, lease_owner = NULL,
                   lease_expires_at = NULL, updated_at = ? WHERE name = ?""",
            (
                row["next_run_at"], to_iso(next_run_at(int(row["interval_seconds"]), moment)),
                to_iso(moment), row["name"],
            ),
        )
        fired.append(row["name"])
    return fired


class JobCanceled(Exception):
    """Dibatalkan lewat antrean; handler berhenti tanpa menandai gagal."""


class PermanentJobError(Exception):
    """Kegagalan yang tidak berguna diulang."""

    def __init__(self, message: str, *, public: bool = False) -> None:
        super().__init__(message)
        self.public = public


class JobContext:
    def __init__(self, service: Any, job: dict[str, Any], worker_id: str, lease_seconds: int) -> None:
        self.service = service
        self.job = job
        self.worker_id = worker_id
        self.lease_seconds = lease_seconds

    @property
    def job_id(self) -> str:
        return self.job["job_id"]

    def progress(self, percent: int, message: str = "") -> None:
        ok = self.service.heartbeat_job(
            self.job_id, self.worker_id, progress=percent, message=message, lease_seconds=self.lease_seconds,
        )
        if not ok:
            raise JobCanceled()

    def raise_if_canceled(self) -> None:
        if self.service.get_job(self.job_id)["status"] != "running":
            raise JobCanceled()


Handler = Callable[[JobContext, dict[str, Any]], Any]
HANDLERS: dict[str, Handler] = {}


def register_handler(kind: str) -> Callable[[Handler], Handler]:
    def decorator(fn: Handler) -> Handler:
        HANDLERS[kind] = fn
        return fn
    return decorator


@register_handler("ai_quota.cleanup")
def _ai_quota_cleanup(ctx: JobContext, payload: dict[str, Any]) -> dict[str, Any]:
    days = int(payload.get("older_than_days", 30))
    ctx.progress(10, "Membersihkan riwayat kuota AI")
    removed = ctx.service.purge_settled_ai_quota(days)
    ctx.progress(100, f"{removed} baris dibersihkan")
    return {"removed": removed}


@register_handler("backup.create")
def _backup_create(ctx: JobContext, payload: dict[str, Any]) -> dict[str, Any]:
    ctx.progress(5, "Menyiapkan backup")
    result = ctx.service.run_backup_job()
    ctx.progress(100, "Backup selesai")
    return result


class JobWorker:
    """Worker in-process: klaim pekerjaan dari antrean DB, jalankan handler, jaga lease."""

    def __init__(
        self,
        service: Any,
        *,
        worker_id: str | None = None,
        concurrency: int = 1,
        lease_seconds: int = DEFAULT_LEASE_SECONDS,
        poll_interval: float = 1.0,
    ) -> None:
        self.service = service
        self.worker_id = worker_id or f"worker_{uuid.uuid4().hex[:12]}"
        self.concurrency = max(1, int(concurrency))
        self.lease_seconds = lease_seconds
        self.poll_interval = poll_interval
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []

    def _renew_lease(self, ctx: JobContext, done: threading.Event) -> None:
        while not done.wait(self.lease_seconds / 3):
            try:
                renewed = self.service.heartbeat_job(ctx.job_id, ctx.worker_id, lease_seconds=self.lease_seconds)
            except Exception as exc:
                _LOGGER.error("Job %s lease renewal failed (%s)", ctx.job_id, type(exc).__name__)
                continue
            if not renewed:
                return

    def run_once(self) -> str | None:
        # Fresh lease identity on each claim, even within the same worker process.
        lease_owner = f"{self.worker_id}:{uuid.uuid4().hex}"
        job = self.service.claim_job(lease_owner, lease_seconds=self.lease_seconds)
        if job is None:
            return None
        handler = HANDLERS.get(job["kind"])
        if handler is None:
            self.service.fail_job(
                job["job_id"], lease_owner, {"code": "unknown_kind"}, retryable=False,
            )
            return job["job_id"]
        ctx = JobContext(self.service, job, lease_owner, self.lease_seconds)
        done = threading.Event()
        renewal = threading.Thread(target=self._renew_lease, args=(ctx, done), daemon=True)
        renewal.start()
        try:
            result = handler(ctx, job["payload"] or {})
        except JobCanceled:
            return job["job_id"]
        except PermanentJobError as exc:
            self.service.fail_job(
                job["job_id"], lease_owner,
                {"code": "permanent", "message": str(exc)[:300] if exc.public else "Pekerjaan tidak dapat diproses."}, retryable=False,
            )
        except Exception as exc:  # noqa: BLE001 - kegagalan handler apa pun dicatat ke antrean
            _LOGGER.error("Job %s (%s) gagal (%s)", job["job_id"], job["kind"], type(exc).__name__)
            self.service.fail_job(
                job["job_id"], lease_owner, {"code": "handler_error", "message": "Pekerjaan gagal. Coba lagi atau hubungi administrator."},
            )
        else:
            self.service.complete_job(
                job["job_id"], lease_owner, result if isinstance(result, dict) else None,
            )
        finally:
            done.set()
        return job["job_id"]

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                worked = self.run_once()
            except Exception as exc:  # noqa: BLE001 - worker tidak boleh mati karena satu kesalahan
                _LOGGER.error("Worker loop error (%s)", type(exc).__name__)
                worked = False
            if not worked:
                self._stop.wait(self.poll_interval)

    def start(self) -> None:
        for index in range(self.concurrency):
            thread = threading.Thread(
                target=self._loop, name=f"{self.worker_id}-{index}", daemon=True,
            )
            thread.start()
            self._threads.append(thread)

    def stop(self, timeout: float = 5.0) -> None:
        self._stop.set()
        for thread in self._threads:
            thread.join(timeout)
        self._threads.clear()


class JobScheduler:
    """Loop scheduler in-process; kepemilikan jadwal dijaga lease DB."""

    def __init__(self, service: Any, *, owner: str | None = None, poll_interval: float = 5.0) -> None:
        self.service = service
        self.owner = owner or f"scheduler_{uuid.uuid4().hex[:12]}"
        self.poll_interval = poll_interval
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def run_once(self) -> list[str]:
        return self.service.scheduler_tick(self.owner)

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.run_once()
            except Exception as exc:  # noqa: BLE001
                _LOGGER.error("Scheduler loop error (%s)", type(exc).__name__)
            self._stop.wait(self.poll_interval)

    def start(self) -> None:
        self._thread = threading.Thread(target=self._loop, name=self.owner, daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 5.0) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout)
            self._thread = None


def register_default_schedules(service: Any) -> None:
    """Daftarkan jadwal sistem (idempoten) untuk pemulihan lease dan pembersihan kuota."""
    service.register_schedule(
        "jobs.recover_expired", "jobs.recover_expired", 60, {},
    )
    service.register_schedule(
        "ai_quota.cleanup", "ai_quota.cleanup", 86400, {"older_than_days": 30},
    )


@register_handler("jobs.recover_expired")
def _recover_expired(ctx: JobContext, payload: dict[str, Any]) -> dict[str, Any]:
    count = ctx.service.recover_expired_jobs()
    return {"recovered": count}

MAX_BULK_IMPORT_ROWS = 500

@register_handler("catalog.bulk_import")
def _catalog_bulk_import(ctx: JobContext, payload: dict[str, Any]) -> dict[str, Any]:
    """Impor katalog massal: baris independen sukses/gagal terpisah, retry aman berkat idempotency."""
    workspace_id = payload.get("workspace_id")
    actor_id = payload.get("actor_id")
    rows = payload.get("rows")
    if not isinstance(workspace_id, str) or not isinstance(actor_id, str):
        raise PermanentJobError("payload workspace/aktor tidak valid", public=True)
    if not isinstance(rows, list) or not rows or len(rows) > MAX_BULK_IMPORT_ROWS:
        raise PermanentJobError(f"rows wajib 1..{MAX_BULK_IMPORT_ROWS} baris", public=True)
    prefix = payload.get("idempotency_prefix")
    row_indexes = payload.get("row_indexes")
    if prefix is not None and (not isinstance(prefix, str) or not prefix):
        raise PermanentJobError("idempotency_prefix tidak valid", public=True)
    if row_indexes is not None and (
        not isinstance(row_indexes, list)
        or len(row_indexes) != len(rows)
        or not all(isinstance(value, int) and value >= 0 for value in row_indexes)
    ):
        raise PermanentJobError("row_indexes tidak valid", public=True)
    key_prefix = prefix or f"job:{ctx.job_id}:"
    created: list[str] = []
    failed: list[dict[str, Any]] = []
    step = max(1, len(rows) // 20)
    for index, row in enumerate(rows):
        original_index = row_indexes[index] if row_indexes is not None else index
        try:
            if not isinstance(row, dict):
                raise DomainError(422, "validation_error", "Baris harus berupa objek.")
            _status, item = ctx.service.create_offering(
                workspace_id, actor_id, row, idempotency_key=f"{key_prefix}{original_index}", actor=actor_id,
            )
            created.append(item["offering_id"])
        except DomainError as exc:
            message = " ".join(exc.field_errors.values()) or exc.message
            failed.append({"index": index, "code": exc.code, "message": message[:300]})
        if index % step == 0 or index + 1 == len(rows):
            ctx.progress(int((index + 1) * 100 / len(rows)), f"{index + 1}/{len(rows)} baris diproses")
    return {"created": len(created), "failed": failed, "offering_ids": created}

@register_handler("creative.poster_image")
def _creative_poster_image(ctx: JobContext, payload: dict[str, Any]) -> dict[str, Any]:
    """Generasi poster AI via layanan kreatif resmi (kuota, audit dan provenance tetap di jalur domain)."""
    workspace_id = payload.get("workspace_id")
    actor_id = payload.get("actor_id")
    asset_id = payload.get("asset_id")
    offering_id = payload.get("offering_id")
    style = payload.get("style")
    if not all(isinstance(value, str) and value for value in (workspace_id, actor_id, asset_id, offering_id, style)):
        raise PermanentJobError("payload gambar poster tidak valid", public=True)
    from app.ai_config import maybe_refresh_ai_config_cache

    maybe_refresh_ai_config_cache(ctx.service)
    ctx.progress(5, "Menyiapkan brief poster")
    brief = {"offering_id": offering_id, "style": style}
    if "background_effects" in payload:
        brief["background_effects"] = payload["background_effects"]
        if "background_instructions" in payload:
            brief["background_instructions"] = payload["background_instructions"]
    try:
        if reference := payload.get("automatic_draft"):
            brief["background_instructions"] = ctx.service.poster_automatic_direction(
                workspace_id, actor_id, offering_id, reference["draft_id"], reference["version"],
            )
        result = ctx.service.generate_creative_image(
            workspace_id, actor_id, asset_id, brief,
            retry_failed=True, job_claim=(ctx.job_id, ctx.worker_id),
        )
    except DomainError as exc:
        if 400 <= exc.status_code < 500 and exc.status_code != 429:
            safe_codes = {"invalid_image_brief", "invalid_poster_effects", "invalid_poster_instructions",
                          "poster_version_conflict", "offering_not_found", "workspace_not_found", "feature_forbidden"}
            code = exc.code if exc.code in safe_codes else "validation_error"
            raise PermanentJobError(f"Permintaan tidak dapat diproses ({code}).", public=True) from exc
        raise
    return {key: value for key, value in result.items() if key != "preview_data_url"}
