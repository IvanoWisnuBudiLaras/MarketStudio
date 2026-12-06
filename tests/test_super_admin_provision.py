import tempfile
import unittest
from pathlib import Path

from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService


class SuperAdminProvisionTest(unittest.TestCase):
    def test_only_one_verified_active_user_can_be_promoted(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "isolated.sqlite")
            init_db(db_path=path)
            service = BaselineService(path)
            try:
                with service._tx() as conn:
                    for user_id, verified in (("usr_first", 1), ("usr_second", 1), ("usr_unverified", 0)):
                        conn.execute("INSERT INTO users (user_id, full_name, email, password_hash, is_email_verified, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)", (user_id, user_id, user_id + "@example.test", "test-hash", verified, "2026-01-01", "2026-01-01"))
                with self.assertRaises(DomainError):
                    service.provision_super_admin("usr_unverified")
                with self.assertRaises(DomainError) as forbidden:
                    service.get_admin_overview("usr_second")
                self.assertEqual(forbidden.exception.status_code, 403)
                self.assertEqual(service.get_global_role("usr_first"), "USER")
                self.assertEqual(service.provision_super_admin("usr_first")["global_role"], "SUPER_ADMIN")
                self.assertEqual(service.get_global_role("usr_first"), "SUPER_ADMIN")
                self.assertEqual(service.get_admin_overview("usr_first"), {"users": 3, "active_accounts": 3, "workspaces": 0, "security_events": 1})
                self.assertEqual(service.provision_super_admin("usr_first")["global_role"], "SUPER_ADMIN")
                with self.assertRaises(DomainError) as caught:
                    service.provision_super_admin("usr_second")
                self.assertEqual(caught.exception.code, "super_admin_exists")
                with service._tx() as conn:
                    events = conn.execute("SELECT action FROM audit_events WHERE action = 'security.super_admin_provisioned'").fetchall()
                    self.assertEqual(len(events), 1)
            finally:
                service.close()
