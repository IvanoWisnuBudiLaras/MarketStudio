"""Verify production Compose keeps migration credentials out of runtime services."""

import json
import os
import shutil
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

from app.db import resolve_db_config


class ProductionComposeTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("docker"), "Docker Compose is not installed")
    def test_runtime_database_roles_are_separate_from_migrator(self):
        if subprocess.run(["docker", "compose", "version"], capture_output=True).returncode:
            self.skipTest("Docker Compose is not installed")
        root = Path(__file__).resolve().parents[1]
        env = {**os.environ, "POSTGRES_PASSWORD": "fixture-db", "MARKETSTUDIO_PROXY_SECRET": "fixture-proxy",
               "MARKETSTUDIO_TAX_IDENTITY_KEY": "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=",
               "MARKETSTUDIO_ADMIN_TOTP_SECRET": "fixture-totp", "DATABASE_URL": "postgresql://api:fixture@db/app",
               "DIRECT_DATABASE_URL": "postgresql://migrator:fixture@db/app",
               "MARKETSTUDIO_WORKER_DATABASE_URL": "postgresql://worker:fixture@db/app",
               "MARKETSTUDIO_PG_SSLMODE": ""}

        def services():
            completed = subprocess.run(["docker", "compose", "-f", "docker-compose.prod.yml", "config", "--format", "json"],
                                       cwd=root, env=env, check=True, capture_output=True, text=True)
            return json.loads(completed.stdout)["services"]

        config = services()
        api, worker = config["backend"]["environment"], config["worker"]["environment"]
        self.assertEqual(api["DATABASE_URL"], env["DATABASE_URL"])
        self.assertEqual(worker["DATABASE_URL"], env["MARKETSTUDIO_WORKER_DATABASE_URL"])
        self.assertNotIn("DIRECT_DATABASE_URL", api)
        self.assertNotIn("DIRECT_DATABASE_URL", worker)
        self.assertEqual(api["MARKETSTUDIO_PG_SSLMODE"], "")
        self.assertEqual(worker["MARKETSTUDIO_PG_SSLMODE"], "")
        with patch.dict(os.environ, {"MARKETSTUDIO_PG_SSLMODE": api["MARKETSTUDIO_PG_SSLMODE"]}):
            self.assertEqual(resolve_db_config(database_url="postgresql://api:fixture@db.example.test/app").sslmode, "require")
        del env["MARKETSTUDIO_WORKER_DATABASE_URL"]
        self.assertEqual(services()["worker"]["environment"]["DATABASE_URL"], env["DATABASE_URL"])


if __name__ == "__main__":
    unittest.main()
