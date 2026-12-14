import csv
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASELINE_CSV = ROOT / "docs" / "production-readiness" / "02-acceptance-baseline-98.csv"
ACCEPTANCE_CSV = ROOT / "docs" / "production-readiness" / "02-acceptance.csv"
VALID_STATUSES = {"PASS", "PASS_TERMINAL", "PASS_CONTRACT", "PARTIAL", "BLOCKED", "NOT_RUN"}


class AcceptanceMatrixIntegrityTest(unittest.TestCase):
    def test_baseline_and_acceptance_matrix_have_98_unique_matching_ids(self) -> None:
        with BASELINE_CSV.open("r", newline="", encoding="utf-8-sig") as f:
            base_rows = list(csv.reader(f))[1:]
        with ACCEPTANCE_CSV.open("r", newline="", encoding="utf-8") as f:
            acc_rows = list(csv.reader(f))[1:]

        base_ids = [r[0].strip() for r in base_rows if r and r[0].strip()]
        acc_ids = [r[0].strip() for r in acc_rows if r and r[0].strip()]

        self.assertEqual(len(base_rows), 98)
        self.assertEqual(len(set(base_ids)), 98)
        self.assertEqual(len(acc_rows), 98)
        self.assertEqual(len(set(acc_ids)), 98)
        self.assertEqual(acc_ids, base_ids)

        for b_row, a_row in zip(base_rows, acc_rows):
            self.assertEqual(a_row[1], b_row[1], f"Gate mismatch on {a_row[0]}")
            self.assertEqual(a_row[2], b_row[2], f"Criteria text mismatch on {a_row[0]}")
            self.assertIn(a_row[3], VALID_STATUSES, f"Invalid status on {a_row[0]}: {a_row[3]}")
            self.assertNotIn("[rekonstruksi", a_row[2])


if __name__ == "__main__":
    unittest.main()
