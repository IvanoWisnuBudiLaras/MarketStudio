"""Server-side capability decisions for authenticated workspace memberships.

Membership lookup and revocation checks remain the responsibility of the caller.
This module does not grant access to a workspace or infer global administrator status.
"""

from __future__ import annotations

TRANSACTION_WRITE_ROLES = frozenset({"owner", "operator", "admin", "manager", "cashier", "staff", "member"})
READ_ONLY_ROLES = frozenset({"viewer", "read_only", "readonly", "auditor", "guest"})

_MEMBER_ROLES = TRANSACTION_WRITE_ROLES | READ_ONLY_ROLES
_CAPABILITY_ROLES = {
    "products.read": _MEMBER_ROLES,
    "products.write": TRANSACTION_WRITE_ROLES,
    "inventory.read": _MEMBER_ROLES,
    "finance.read": _MEMBER_ROLES,
    "inventory.write": TRANSACTION_WRITE_ROLES,
    "transactions.create": TRANSACTION_WRITE_ROLES,
    "spreadsheet.read": _MEMBER_ROLES,
    "spreadsheet.write": frozenset({"owner"}),
    "transactions.write": TRANSACTION_WRITE_ROLES,
    "creative.read": _MEMBER_ROLES,
    "creative.write": TRANSACTION_WRITE_ROLES,
    "creative.generate": TRANSACTION_WRITE_ROLES,
    "ai.chat": _MEMBER_ROLES,
    "ai.review": _MEMBER_ROLES,
    "ai.tools.execute": _MEMBER_ROLES,
}
CAPABILITIES = ("products.read", "products.write", "inventory.read", "finance.read", "inventory.write", "transactions.create", "spreadsheet.read", "spreadsheet.write", "creative.read", "creative.write", "creative.generate", "ai.chat", "ai.review", "ai.tools.execute")
# Deliberate compatibility grants for existing/new accounts. New capabilities
# must not be granted implicitly merely because they are added to the registry.
BASELINE_USER_CAPABILITIES = ("products.read", "products.write", "inventory.read", "finance.read", "inventory.write", "transactions.create", "spreadsheet.read", "spreadsheet.write", "creative.read", "creative.write", "creative.generate", "ai.chat", "ai.review", "ai.tools.execute")


CAPABILITY_PREREQUISITES = {
    "spreadsheet.write": ("spreadsheet.read",),
    "creative.write": ("creative.read",),
    "creative.generate": ("creative.write",),
    "ai.tools.execute": ("ai.chat",),
}


def effective_workspace_capability(role: str, capability: str, grants: dict[str, bool]) -> bool:
    return capability in CAPABILITIES and allows_workspace_capability(role, capability, grants.get(capability)) and all(
        effective_workspace_capability(role, required, grants)
        for required in CAPABILITY_PREREQUISITES.get(capability, ())
    )


def is_workspace_role(role: object) -> bool:
    """Unknown membership roles cannot confer workspace access."""
    return isinstance(role, str) and role.strip().lower() in _MEMBER_ROLES


def allows_workspace_capability(role: str | None, capability: str, entitlement: bool | None = None) -> bool:
    """Deny unknown capabilities/roles and explicit denials after membership verification.

    Registered capabilities require an explicit grant. Other legacy role checks are
    preserved until those resource policies are migrated.
    """
    if not isinstance(role, str) or not isinstance(capability, str):
        return False
    roles = _CAPABILITY_ROLES.get(capability)
    if roles is None or role.strip().lower() not in roles:
        return False
    return entitlement is True if capability in CAPABILITIES else entitlement is not False


def business_feature_relevance(*, has_inventory: bool, has_raw_materials: bool, has_production: bool) -> dict[str, bool]:
    """Profile determines navigation relevance, never grants or revokes historical data access."""
    inventory = has_inventory or has_raw_materials
    return {"purchase": inventory or has_production, "inventory": inventory}
