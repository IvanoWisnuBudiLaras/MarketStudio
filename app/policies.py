"""Server-side capability decisions for authenticated workspace memberships.

Membership lookup and revocation checks remain the responsibility of the caller.
This module does not grant access to a workspace or infer global administrator status.
"""

from __future__ import annotations

TRANSACTION_WRITE_ROLES = frozenset({"owner", "operator", "admin", "manager", "cashier", "staff", "member"})
READ_ONLY_ROLES = frozenset({"viewer", "read_only", "readonly", "auditor", "guest"})

_CAPABILITY_ROLES = {"transactions.write": TRANSACTION_WRITE_ROLES}


def allows_workspace_capability(role: str | None, capability: str) -> bool:
    """Default deny unknown capabilities and roles after membership is verified."""
    if not isinstance(role, str) or not isinstance(capability, str):
        return False
    roles = _CAPABILITY_ROLES.get(capability)
    return roles is not None and role.strip().lower() in roles
