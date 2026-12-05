import unittest

from app.policies import allows_workspace_capability


class WorkspacePolicyTest(unittest.TestCase):
    def test_known_capability_uses_existing_membership_roles(self):
        self.assertTrue(allows_workspace_capability(" OWNER ", "transactions.write"))
        self.assertTrue(allows_workspace_capability("staff", "transactions.write"))
        self.assertFalse(allows_workspace_capability("viewer", "transactions.write"))

    def test_unknown_or_missing_roles_and_capabilities_are_denied(self):
        for role in (None, "", "super_admin", "unknown"):
            self.assertFalse(allows_workspace_capability(role, "transactions.write"))
        self.assertFalse(allows_workspace_capability("owner", "admin.entitlements.write"))
        self.assertFalse(allows_workspace_capability("owner", "transactions.wirte"))
        self.assertFalse(allows_workspace_capability("owner", "ai.chat"))
        self.assertTrue(allows_workspace_capability("owner", "ai.chat", True))
        self.assertFalse(allows_workspace_capability("owner", "ai.chat", False))


if __name__ == "__main__":
    unittest.main()
