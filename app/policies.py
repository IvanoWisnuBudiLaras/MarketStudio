"""Server-side capability decisions for authenticated workspace memberships.

Membership lookup and revocation checks remain the responsibility of the caller.
This module does not grant access to a workspace or infer global administrator status.
"""

from __future__ import annotations

TRANSACTION_WRITE_ROLES = frozenset({"owner", "operator", "admin", "manager", "cashier", "staff", "member"})
READ_ONLY_ROLES = frozenset({"viewer", "read_only", "readonly", "auditor", "guest"})

_MEMBER_ROLES = TRANSACTION_WRITE_ROLES | READ_ONLY_ROLES
_CAPABILITY_ROLES = {
    "transactions.write": TRANSACTION_WRITE_ROLES,
    "creative.generate": TRANSACTION_WRITE_ROLES,
    "ai.chat": _MEMBER_ROLES,
    "ai.review": _MEMBER_ROLES,
    "ai.tools.execute": _MEMBER_ROLES,
}
CAPABILITIES = ("creative.generate", "ai.chat", "ai.review", "ai.tools.execute")


def allows_workspace_capability(role: str | None, capability: str, entitlement: bool | None = None) -> bool:
    """Deny unknown capabilities/roles and explicit denials after membership verification.

    A missing entitlement retains legacy access for registered capabilities; it is
    not a default-deny entitlement rollout. Explicit provisioning and enforcement
    across all resources are required before calling this complete RBAC/PBAC.
    """
    if not isinstance(role, str) or not isinstance(capability, str):
        return False
    roles = _CAPABILITY_ROLES.get(capability)
    return roles is not None and role.strip().lower() in roles and entitlement is not False
