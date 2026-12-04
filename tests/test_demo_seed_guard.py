"""The demo fixture must fail before connecting to a non-isolated database."""

import os
import subprocess
import sys
import unittest


class DemoSeedGuardTest(unittest.TestCase):
    def test_rejects_wrong_database_overrides_and_missing_opt_in(self):
        good = "postgresql://marketstudio_demo_runtime@127.0.0.1:5434/marketstudio_demo"
        cases = [
            (good, "0", "1"),
            (good, "1", "0"),
            (good + "?dbname=marketstudio", "1", "1"),
            ("postgresql://marketstudio_demo_runtime@127.0.0.1:5434/marketstudio", "1", "1"),
            ("postgresql://marketstudio_runtime@127.0.0.1:5434/marketstudio_demo", "1", "1"),
            ("postgresql://marketstudio_demo_runtime@db.example.com/marketstudio_demo", "1", "1"),
        ]
        for dsn, opt_in, offline in cases:
            with self.subTest(dsn=dsn, opt_in=opt_in, offline=offline):
                env = {**os.environ, "DATABASE_URL": dsn, "MARKETSTUDIO_DEMO_SEED": opt_in, "MARKETSTUDIO_DEMO_OFFLINE": offline}
                result = subprocess.run([sys.executable, "-m", "scripts.seed_sembako_demo"], env=env, capture_output=True, text=True, check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("terisolasi", result.stderr)


if __name__ == "__main__":
    unittest.main()
