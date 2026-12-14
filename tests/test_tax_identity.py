import base64
import hashlib
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet

from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService
from app.tax_identity import assert_ready, migrate


class TaxIdentityTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.service = BaselineService(str(Path(directory.name) / "test.sqlite"))
        self.addCleanup(self.service.close)
        init_db(self.service.db_config)
        self.key = Fernet.generate_key().decode("ascii")
        self.env = patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": self.key})
        self.env.start()
        self.addCleanup(self.env.stop)

    def provision(self, email, npwp="012345674901000"):
        return self.service.provision_admin_user(full_name="Test", email=email, password="Password123!", npwp=npwp)

    def test_protection_duplicate_and_fail_closed(self):
        self.provision("one@example.test")
        with self.service._tx() as conn:
            row = conn.execute("SELECT npwp_encrypted, npwp_digest FROM tax_identities").fetchone()
            self.assertTrue(row["npwp_encrypted"].startswith("fernet:v1:"))
            self.assertNotEqual(row["npwp_digest"], hashlib.sha256(b"012345674901000").hexdigest())
            self.assertNotIn("012345674901000", row["npwp_encrypted"])
        with self.assertRaises(DomainError) as duplicate:
            self.provision("two@example.test")
        self.assertEqual(duplicate.exception.code, "npwp_already_registered")
        for key in ("", Fernet.generate_key().decode("ascii")):
            with patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": key}), self.assertRaises(DomainError):
                self.provision("three@example.test", "012345674901001")

    def test_migration_is_atomic_and_idempotent(self):
        self.provision("one@example.test")
        digits = b"012345674901000"
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE tax_identities SET npwp_encrypted = ?, npwp_digest = ?",
                         (base64.b64encode(digits).decode(), hashlib.sha256(digits).hexdigest()))
        with self.assertRaises(DomainError) as blocked:
            self.provision("two@example.test", "012345674901001")
        self.assertEqual(blocked.exception.code, "tax_identity_migration_required")
        with self.service._tx(immediate=True) as conn:
            self.assertEqual(migrate(conn), 1)
        with self.service._tx(immediate=True) as conn:
            self.assertEqual(migrate(conn), 0)
        with self.assertRaises(DomainError) as duplicate:
            self.provision("two@example.test")
        self.assertEqual(duplicate.exception.code, "npwp_already_registered")

    def test_invalid_legacy_row_rolls_back_all_updates(self):
        first = self.provision("one@example.test")
        second = self.provision("two@example.test", "012345674901001")
        digits = b"012345674901000"
        legacy = base64.b64encode(digits).decode()
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE tax_identities SET npwp_encrypted = ?, npwp_digest = ? WHERE user_id = ?",
                         (legacy, hashlib.sha256(digits).hexdigest(), first["user_id"]))
            conn.execute("UPDATE tax_identities SET npwp_encrypted = ?, npwp_digest = ? WHERE user_id = ?",
                         ("invalid", "invalid", second["user_id"]))
        with self.assertRaises(DomainError):
            with self.service._tx(immediate=True) as conn:
                migrate(conn)
        with self.service._tx() as conn:
            row = conn.execute("SELECT npwp_encrypted FROM tax_identities WHERE user_id = ?", (first["user_id"],)).fetchone()
            self.assertEqual(row["npwp_encrypted"], legacy)

    def test_backup_restore_requires_original_key(self):
        from scripts.backup_restore import backup_sqlite, restore_sqlite

        self.provision("one@example.test")
        directory = Path(self.service.db_path).parent
        backup = directory / "backup.db"
        restored = directory / "restored.db"
        backup_sqlite(self.service.db_path, backup)
        restore_sqlite(backup, restored)
        service = BaselineService(str(restored))
        self.addCleanup(service.close)
        with service._tx() as conn:
            assert_ready(conn)
        for key in ("", Fernet.generate_key().decode("ascii")):
            with patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": key}), self.assertRaises(DomainError):
                with service._tx() as conn:
                    assert_ready(conn)

    def test_operator_cli_migrates_existing_database(self):
        self.provision("one@example.test")
        digits = b"012345674901000"
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE tax_identities SET npwp_encrypted = ?, npwp_digest = ?",
                         (base64.b64encode(digits).decode(), hashlib.sha256(digits).hexdigest()))
        result = subprocess.run([sys.executable, "-m", "app.admin_cli", "--db-path", self.service.db_path,
                                 "migrate-tax-identities", "--apply"], capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('"converted": 1', result.stdout)
        with self.service._tx() as conn:
            assert_ready(conn)
