import sqlite3
import tempfile
import unittest
from pathlib import Path

from app.db import init_db
from app.policies import BASELINE_USER_CAPABILITIES


class SQLiteEntitlementUpgradeTest(unittest.TestCase):
    def test_existing_denial_and_later_removal_survive_reinitialization(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "legacy.sqlite")
            with sqlite3.connect(path) as conn:
                conn.executescript("""
                    CREATE TABLE users (user_id TEXT PRIMARY KEY, full_name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
                        password_hash TEXT NOT NULL, is_email_verified INTEGER NOT NULL DEFAULT 0,
                        status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
                    CREATE TABLE user_feature_entitlements (user_id TEXT NOT NULL, feature_key TEXT NOT NULL,
                        enabled INTEGER NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id, feature_key));
                    INSERT INTO users VALUES ('usr_old', 'Old', 'old@example.test', 'hash', 1, 'active', '2026', '2026');
                    INSERT INTO user_feature_entitlements(user_id, feature_key, enabled) VALUES ('usr_old', 'ai.chat', 0);
                """)
            init_db(db_path=path)
            with sqlite3.connect(path) as conn:
                grants = dict(conn.execute("SELECT feature_key, enabled FROM user_feature_entitlements WHERE user_id = 'usr_old'"))
                self.assertEqual(set(grants), set(BASELINE_USER_CAPABILITIES))
                self.assertEqual(grants['ai.chat'], 0)
                conn.execute("DELETE FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'products.read'")
            init_db(db_path=path)
            with sqlite3.connect(path) as conn:
                self.assertIsNone(conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'products.read'").fetchone())
                self.assertEqual(conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'ai.chat'").fetchone()[0], 0)

    def test_creative_upgrade_preserves_denial_and_runs_only_once(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "existing.sqlite")
            init_db(db_path=path)
            with sqlite3.connect(path) as conn:
                conn.execute("INSERT INTO users VALUES ('usr_old', 'Old', 'old@example.test', 'hash', 1, 'active', '2026', '2026')")
                conn.execute("DELETE FROM local_migration_markers WHERE name = 'creative_entitlement_baseline_v1'")
                conn.execute("INSERT INTO user_feature_entitlements (user_id, feature_key, enabled) VALUES ('usr_old', 'creative.read', 0)")
            init_db(db_path=path)
            with sqlite3.connect(path) as conn:
                self.assertEqual(conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'creative.read'").fetchone()[0], 0)
                self.assertEqual(conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'creative.write'").fetchone()[0], 1)
                conn.execute("DELETE FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'creative.write'")
            init_db(db_path=path)
            with sqlite3.connect(path) as conn:
                self.assertIsNone(conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'creative.write'").fetchone())

    def test_finance_inventory_upgrade_preserves_denial_and_runs_once(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "existing.sqlite")
            init_db(db_path=path)
            with sqlite3.connect(path) as conn:
                conn.execute("INSERT INTO users VALUES ('usr_old', 'Old', 'old@example.test', 'hash', 1, 'active', '2026', '2026')")
                conn.execute("DELETE FROM local_migration_markers WHERE name = 'finance_inventory_read_baseline_v1'")
                conn.execute("INSERT INTO user_feature_entitlements (user_id, feature_key, enabled) VALUES ('usr_old', 'finance.read', 0)")
            init_db(db_path=path)
            with sqlite3.connect(path) as conn:
                self.assertEqual(dict(conn.execute("SELECT feature_key, enabled FROM user_feature_entitlements WHERE user_id = 'usr_old'")), {"finance.read": 0, "inventory.read": 1})
                conn.execute("DELETE FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'inventory.read'")
            init_db(db_path=path)
            with sqlite3.connect(path) as conn:
                self.assertIsNone(conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = 'usr_old' AND feature_key = 'inventory.read'").fetchone())
