"""Private demo access and connection metadata."""
from datetime import datetime, timedelta, timezone
import hashlib
from ipaddress import ip_address, ip_network
import secrets

from app.domain import DomainError


PURGE_INTERVAL_SECONDS = 60
SESSION_DIGEST_PREFIX = "demo_sha256:"
INVITE_PREFIX = "demo_invite_"
INVITE_DIGEST_PREFIX = "demo_invite_sha256:"


def session_digest(token):
    return SESSION_DIGEST_PREFIX + hashlib.sha256(token.encode()).hexdigest()


def reset_token_key(token):
    if token.startswith(INVITE_DIGEST_PREFIX):
        raise DomainError(404, "token_not_found", "Token reset password tidak valid atau tidak ditemukan.")
    if token.startswith(INVITE_PREFIX):
        return INVITE_DIGEST_PREFIX + hashlib.sha256(token.encode()).hexdigest()
    return token


def demo_account(conn, user_id):
    return conn.execute("SELECT * FROM private_demo_accounts WHERE user_id = ?", (user_id,)).fetchone()


def require_demo_access(demo, *, status_code=403):
    now = datetime.now(timezone.utc).isoformat()
    if demo and (not demo["seeded_at"] or not demo["expires_at"] or demo["expires_at"] <= now):
        raise DomainError(status_code, "demo_access_expired", "Akses akun demo belum diberikan atau sudah berakhir.")


def connection_metadata(ip, user_agent):
    try:
        address = str(ip_address(ip))
    except ValueError:
        address = None
    agent = user_agent[:512].lower()
    # Store only recognized browser and platform labels from the user agent.
    browser = next((name for marker, name in (
        ("edg", "Edge"), ("opr/", "Opera"), ("firefox", "Firefox"), ("fxios", "Firefox"),
        ("chrom", "Chrome"), ("crios", "Chrome"), ("safari", "Safari"),
    ) if marker in agent), "Browser tidak diketahui")
    platform = next((name for marker, name in (
        ("android", "Android"), ("ipad", "iPad"), ("iphone", "iPhone"),
        ("windows", "Windows"), ("macintosh", "macOS"), ("linux", "Linux"),
    ) if marker in agent), "Perangkat tidak diketahui")
    return address, f"{browser} · {platform}" if agent else None


def _mask_ip(value):
    if not value:
        return None
    address = ip_address(value)
    return str(ip_network((address, 24 if address.version == 4 else 48), strict=False))


def purge_connection_metadata(service):
    cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    with service._tx() as conn:
        conn.execute("""
            UPDATE sessions SET demo_ip = NULL, demo_user_agent = NULL, demo_last_activity = NULL
            WHERE created_at <= ? AND (demo_ip IS NOT NULL OR demo_user_agent IS NOT NULL OR demo_last_activity IS NOT NULL)
        """, (cutoff,))


def list_accounts(service, principal):
    if service.backend != "postgres":
        with service._tx() as conn:
            service._assert_super_admin_tx(conn, principal)
        return []
    with service._tx() as conn:
        service._assert_super_admin_tx(conn, principal)
        now = datetime.now(timezone.utc)
        rows = conn.execute("""
            SELECT d.slot, d.user_id, u.full_name, u.status, d.reviewer,
                   d.assigned_at, d.expires_at, d.workspace_id, d.seeded_at,
                   w.name AS workspace_name, w.business_type,
                   (SELECT MAX(s.created_at) FROM sessions s
                    WHERE s.actor_id = d.user_id AND s.demo_session_id IS NOT NULL
                      AND s.created_at > ?) AS last_login,
                   (SELECT MAX(s.demo_last_activity) FROM sessions s
                    WHERE s.actor_id = d.user_id AND s.created_at > ?) AS last_activity
            FROM private_demo_accounts d JOIN users u ON u.user_id = d.user_id
            LEFT JOIN workspaces w ON w.workspace_id = d.workspace_id
            ORDER BY d.slot
        """, ((now - timedelta(days=30)).isoformat(),) * 2).fetchall()
        return [
            {**dict(row), "assignment_status": (
                "preparing" if not row["seeded_at"] else
                "unassigned" if not row["expires_at"] else
                "expired" if row["expires_at"] <= now.isoformat() else "assigned"
            )}
            for row in rows
        ]


def _get_account(service, conn, principal, user_id, *, lock=False):
    service._assert_super_admin_tx(conn, principal)
    if service.backend == "postgres":
        suffix = " FOR UPDATE OF u" if lock else ""
        row = conn.execute("""
            SELECT d.*, u.email, u.full_name, u.status
            FROM private_demo_accounts d JOIN users u ON u.user_id = d.user_id
            WHERE d.user_id = ?
        """ + suffix, (user_id,)).fetchone()
        if row:
            return row
    raise DomainError(404, "demo_not_found", "Akun demo tidak ditemukan.")


def _audit(conn, principal, user_id, action, request_id, **details):
    from app.service import _record_audit
    _record_audit(conn, "system", principal, "security.demo_" + action, "user", user_id,
                  {"request_id": request_id, **details})


def account_activity(service, principal, user_id, request_id):
    now = datetime.now(timezone.utc)
    with service._tx() as conn:
        account = _get_account(service, conn, principal, user_id)
        sessions = conn.execute("""
            SELECT demo_session_id AS id, created_at, demo_last_activity AS last_activity,
                   demo_ip, demo_user_agent
            FROM sessions WHERE actor_id = ? AND demo_session_id IS NOT NULL
                AND revoked_at IS NULL AND created_at > ?
            ORDER BY created_at DESC, demo_session_id LIMIT 100
        """, (user_id, (now - timedelta(days=7)).isoformat())).fetchall()
        events = conn.execute("""
            SELECT event_id, action, created_at FROM audit_events
            WHERE workspace_id = 'system' AND entity_type = 'user' AND entity_id = ?
              AND action LIKE 'security.demo_%'
              AND action NOT IN ('security.demo_ip_revealed', 'security.demo_activity_viewed')
            ORDER BY created_at DESC, event_id DESC LIMIT 20
        """, (user_id,)).fetchall()
        available = account["status"] == "active" and (account["expires_at"] or "") > now.isoformat()
        return {"sessions": [
            {"id": s["id"], "created_at": s["created_at"], "last_activity": s["last_activity"],
             "masked_ip": _mask_ip(s["demo_ip"]), "user_agent": s["demo_user_agent"]}
            for s in sessions
        ] if available else [], "events": [dict(e) for e in events]}


def reveal_ip(service, principal, user_id, session_id, request_id):
    cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    with service._tx() as conn:
        _get_account(service, conn, principal, user_id)
        row = conn.execute("""
            SELECT demo_ip FROM sessions
            WHERE actor_id = ? AND demo_session_id = ? AND created_at > ?
        """, (user_id, session_id, cutoff)).fetchone()
        if not row or not row["demo_ip"]:
            raise DomainError(404, "demo_ip_unavailable", "Alamat IP tidak tersedia.")
        _audit(conn, principal, user_id, "ip_revealed", request_id, session_id=session_id)
        return {"ip": row["demo_ip"]}


def manage_account(service, principal, user_id, data, request_id):
    from app.service import _hash_password, _utc_now

    action = data.get("action")
    now = datetime.now(timezone.utc)
    if action not in ("assign", "end", "enable", "disable", "revoke_session", "revoke_all", "reset"):
        raise DomainError(422, "invalid_demo_action", "Tindakan akun demo tidak valid.")
    if action == "assign":
        reviewer = data.get("reviewer")
        try:
            expires = datetime.fromisoformat(data.get("expires_at", ""))
            valid_expiry = expires.tzinfo is not None and expires > now
        except (TypeError, ValueError):
            valid_expiry = False
        if not isinstance(reviewer, str) or not 1 <= len(reviewer.strip()) <= 120 or not valid_expiry:
            raise DomainError(422, "invalid_demo_assignment", "Isi identitas reviewer dan waktu berakhir yang valid.")
    if action == "revoke_session":
        session_id = data.get("session_id")
        if not isinstance(session_id, str) or len(session_id) != 32:
            raise DomainError(422, "invalid_demo_session", "ID sesi demo tidak valid.")
    if action == "reset":
        with service._tx() as conn:
            _get_account(service, conn, principal, user_id)
        service._enforce_rate_limits((f"demo_reset:{user_id}", 4, 300, 900))

    result = {"ok": True}
    audit = {}
    with service._tx(immediate=True) as conn:
        account = _get_account(service, conn, principal, user_id, lock=True)
        if action == "assign":
            if not account["seeded_at"]:
                raise DomainError(409, "demo_unready", "Dataset workspace demo belum siap.")
            expiry = expires.astimezone(timezone.utc).isoformat()
            audit = {"reviewer": reviewer.strip(), "assigned_at": now.isoformat(), "expires_at": expiry}
            conn.execute("""
                UPDATE private_demo_accounts SET reviewer = ?, assigned_at = ?, expires_at = ? WHERE user_id = ?
            """, (audit["reviewer"], audit["assigned_at"], expiry, user_id))
        elif action == "end":
            if not account["assigned_at"]:
                return result
            audit = {key: account[key] for key in ("reviewer", "assigned_at", "expires_at")}
            conn.execute("""
                UPDATE private_demo_accounts SET reviewer = NULL, assigned_at = NULL, expires_at = NULL WHERE user_id = ?
            """, (user_id,))
        elif action in ("enable", "disable"):
            status = "active" if action == "enable" else "suspended"
            conn.execute("UPDATE users SET status = ?, updated_at = ? WHERE user_id = ?", (status, _utc_now(), user_id))
        elif action == "reset":
            require_demo_access(account)
            if account["status"] != "active":
                raise DomainError(409, "demo_suspended", "Aktifkan akun sebelum mengirim reset.")
            _invalidate_reset_tokens(conn, user_id, now.isoformat())
            invitation = INVITE_PREFIX + secrets.token_urlsafe(32)
            expiry = min(account["expires_at"], (now + timedelta(hours=1)).isoformat())
            conn.execute("""
                INSERT INTO password_reset_tokens (token, user_id, expires_at, consumed_at, created_at)
                VALUES (?, ?, ?, NULL, ?)
            """, (reset_token_key(invitation), user_id, expiry, now.isoformat()))
            result.update(invitation=invitation, expires_at=expiry, email=account["email"])
        if action in ("assign", "end", "disable", "reset"):
            conn.execute("UPDATE users SET password_hash = ?, updated_at = ? WHERE user_id = ?",
                         (_hash_password(secrets.token_urlsafe(32)), _utc_now(), user_id))
        if action in ("assign", "end", "disable"):
            _invalidate_reset_tokens(conn, user_id, now.isoformat())
        if action in ("assign", "end", "disable", "revoke_all", "reset"):
            conn.execute("UPDATE sessions SET revoked_at = ? WHERE actor_id = ? AND revoked_at IS NULL",
                         (now.isoformat(), user_id))
        elif action == "revoke_session":
            updated = conn.execute("""
                UPDATE sessions SET revoked_at = ? WHERE actor_id = ? AND demo_session_id = ? AND revoked_at IS NULL
            """, (now.isoformat(), user_id, session_id))
            if not updated.rowcount:
                raise DomainError(404, "demo_session_not_found", "Sesi demo aktif tidak ditemukan.")
        if action == "revoke_session":
            audit["session_id"] = session_id
        _audit(conn, principal, user_id, action, request_id, **audit)
    return result


def _invalidate_reset_tokens(conn, user_id, now):
    conn.execute("UPDATE password_reset_tokens SET consumed_at = ? WHERE user_id = ? AND consumed_at IS NULL",
                 (now, user_id))
