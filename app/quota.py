"""Kuota harian pemakaian AI: reservasi atomik, penyelesaian, dan override admin."""

from __future__ import annotations

import os
import uuid
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.domain import DomainError

JAKARTA_TZ = ZoneInfo("Asia/Jakarta")
DEFAULT_DAILY_LIMITS: dict[str, int] = {"chat": 30, "image": 1}
OPERATION_LABELS = {"chat": "pesan AI", "image": "poster"}
GLOBAL_PRINCIPAL = "__global__"
GLOBAL_TOKEN_OPERATION = "tokens"
GLOBAL_TOKEN_ENV = "MARKETSTUDIO_AI_GLOBAL_DAILY_TOKEN_LIMIT"


def jakarta_day(now: datetime | None = None) -> str:
    moment = now or datetime.now(JAKARTA_TZ)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=JAKARTA_TZ)
    return moment.astimezone(JAKARTA_TZ).date().isoformat()


def _now_iso(now: datetime | None = None) -> str:
    moment = now or datetime.now(JAKARTA_TZ)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=JAKARTA_TZ)
    return moment.astimezone(JAKARTA_TZ).isoformat(timespec="seconds")


def daily_limit_tx(conn: Any, principal: str, operation: str) -> int | None:
    row = conn.execute(
        "SELECT daily_limit FROM ai_quota_overrides WHERE principal = ? AND operation = ?",
        (principal, operation),
    ).fetchone()
    if row:
        return int(row["daily_limit"])
    return DEFAULT_DAILY_LIMITS.get(operation)


def global_token_limit_tx(conn: Any) -> int | None:
    del conn
    raw = (os.environ.get(GLOBAL_TOKEN_ENV) or "").strip()
    if raw.isdigit() and int(raw) > 0:
        return int(raw)
    return None


def global_token_usage_tx(conn: Any, *, day: str | None = None) -> dict[str, Any]:
    target_day = day or jakarta_day()
    limit = global_token_limit_tx(conn)
    reserved_row = conn.execute(
        "SELECT COALESCE(SUM(tokens), 0) AS reserved_tokens FROM ai_quota_reservations WHERE day = ? AND status = 'reserved'",
        (target_day,),
    ).fetchone()
    committed_row = conn.execute(
        "SELECT COALESCE(SUM(tokens), 0) AS committed_tokens FROM ai_daily_usage WHERE day = ?",
        (target_day,),
    ).fetchone()
    reserved_tokens = int(reserved_row["reserved_tokens"])
    committed_tokens = int(committed_row["committed_tokens"])
    total_tokens = reserved_tokens + committed_tokens
    return {
        "day": target_day,
        "limit": limit,
        "reserved_tokens": reserved_tokens,
        "committed_tokens": committed_tokens,
        "remaining_tokens": None if limit is None else max(0, limit - total_tokens),
    }


def reserve_tx(
    conn: Any,
    workspace_id: str,
    principal: str,
    operation: str,
    *,
    estimated_tokens: int = 0,
    now: datetime | None = None,
) -> str | None:
    """Reserve one AI operation, raising 429 when the daily quota or global token budget is spent.

    Returns the reservation id, or None when usage tracking cannot apply
    (unknown operation). The caller must settle every reservation.
    """
    if operation not in DEFAULT_DAILY_LIMITS:
        return None
    day = jakarta_day(now)
    est = max(0, int(estimated_tokens or 0))
    # Lock order: global token budget first, then per-principal operation quota.
    conn.acquire_write_lock(f"ai_quota:{GLOBAL_PRINCIPAL}:{day}:{GLOBAL_TOKEN_OPERATION}")
    conn.acquire_write_lock(f"ai_quota:{principal}:{day}:{operation}")
    global_limit = global_token_limit_tx(conn)
    if global_limit is not None and est > 0:
        token_usage = global_token_usage_tx(conn, day=day)
        if token_usage["reserved_tokens"] + token_usage["committed_tokens"] + est > global_limit:
            raise DomainError(
                429,
                "ai_global_token_budget_exceeded",
                f"Anggaran token AI harian global ({global_limit}) tidak mencukupi. Pulih setelah tengah malam WIB.",
            )
    limit = daily_limit_tx(conn, principal, operation)
    row = conn.execute(
        "SELECT COALESCE(SUM(reserved), 0) AS reserved, COALESCE(SUM(committed), 0) AS committed FROM ai_daily_usage WHERE principal = ? AND day = ? AND operation = ?",
        (principal, day, operation),
    ).fetchone()
    used = int(row["reserved"]) + int(row["committed"])
    if limit is not None and used >= limit:
        label = OPERATION_LABELS.get(operation, operation)
        raise DomainError(
            429,
            "ai_daily_quota_exceeded",
            f"Kuota harian {label} ({limit}) sudah habis. Kuota pulih setelah tengah malam WIB.",
        )
    timestamp = _now_iso(now)
    conn.execute(
        """INSERT INTO ai_daily_usage (workspace_id, principal, day, operation, reserved, committed, tokens, updated_at)
           VALUES (?, ?, ?, ?, 1, 0, 0, ?)
           ON CONFLICT (workspace_id, principal, day, operation)
           DO UPDATE SET reserved = ai_daily_usage.reserved + 1, updated_at = excluded.updated_at""",
        (workspace_id, principal, day, operation, timestamp),
    )
    reservation_id = f"qres_{uuid.uuid4().hex}"
    conn.execute(
        """INSERT INTO ai_quota_reservations
           (reservation_id, workspace_id, principal, day, operation, status, tokens, created_at)
           VALUES (?, ?, ?, ?, ?, 'reserved', ?, ?)""",
        (reservation_id, workspace_id, principal, day, operation, est, timestamp),
    )
    return reservation_id


def settle_tx(
    conn: Any,
    reservation_id: str | None,
    outcome: str,
    *,
    tokens: int = 0,
    now: datetime | None = None,
) -> bool:
    """Commit (counted usage) or refund (failed/cancelled) a reservation. Idempotent."""
    if not reservation_id:
        return False
    if outcome not in {"committed", "refunded"}:
        raise ValueError("outcome must be 'committed' or 'refunded'")
    row = conn.execute(
        "SELECT workspace_id, principal, day, operation, status FROM ai_quota_reservations WHERE reservation_id = ?",
        (reservation_id,),
    ).fetchone()
    if row is None or row["status"] != "reserved":
        return False
    conn.acquire_write_lock(f"ai_quota:{GLOBAL_PRINCIPAL}:{row['day']}:{GLOBAL_TOKEN_OPERATION}")
    token_count = max(0, int(tokens or 0)) if outcome == "committed" else 0
    updated = conn.execute(
        "UPDATE ai_quota_reservations SET status = ?, tokens = ?, settled_at = ? WHERE reservation_id = ? AND status = 'reserved'",
        (outcome, token_count, _now_iso(now), reservation_id),
    )
    if getattr(updated, "rowcount", 0) != 1:
        return False
    if outcome == "committed":
        conn.execute(
            """UPDATE ai_daily_usage
               SET reserved = reserved - 1, committed = committed + 1, tokens = tokens + ?, updated_at = ?
               WHERE workspace_id = ? AND principal = ? AND day = ? AND operation = ?""",
            (token_count, _now_iso(now), row["workspace_id"], row["principal"], row["day"], row["operation"]),
        )
    else:
        conn.execute(
            """UPDATE ai_daily_usage
               SET reserved = reserved - 1, updated_at = ?
               WHERE workspace_id = ? AND principal = ? AND day = ? AND operation = ?""",
            (_now_iso(now), row["workspace_id"], row["principal"], row["day"], row["operation"]),
        )
    return True


def usage_tx(conn: Any, principal: str, *, day: str | None = None) -> list[dict[str, Any]]:
    target_day = day or jakarta_day()
    rows = conn.execute(
        """SELECT workspace_id, operation, reserved, committed, tokens,
                  SUM(reserved + committed) OVER (PARTITION BY operation) AS total_used
           FROM ai_daily_usage WHERE principal = ? AND day = ? ORDER BY operation, workspace_id""",
        (principal, target_day),
    ).fetchall()
    result = []
    for row in rows:
        limit = daily_limit_tx(conn, principal, row["operation"])
        used = int(row["reserved"]) + int(row["committed"])
        result.append({
            "workspace_id": row["workspace_id"],
            "operation": row["operation"],
            "limit": limit,
            "used": used,
            "remaining": None if limit is None else max(0, limit - int(row["total_used"])),
            "tokens": int(row["tokens"]),
        })
    return result
