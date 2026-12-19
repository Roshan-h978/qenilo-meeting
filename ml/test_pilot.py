import csv
import tempfile
import unittest
from pathlib import Path

from evaluate_pilot import evaluate, read_rows


class PilotEvaluationTests(unittest.TestCase):
    def test_metrics_and_participant_bootstrap(self):
        rows = [
            {"participant_id": "a", "reference": "engaged", "prediction": "engaged", "rater_a": "engaged", "rater_b": "engaged"},
            {"participant_id": "b", "reference": "disengaged", "prediction": "disengaged"},
            {"participant_id": "b", "reference": "partially_engaged", "prediction": "face_not_visible"},
        ]
        report = evaluate(rows, repeats=5)
        self.assertEqual(report["participants"], 2)
        self.assertEqual(report["metrics"]["accuracy"], 1)
        self.assertAlmostEqual(report["metrics"]["coverage"], 2 / 3)
        self.assertEqual(report["rater_agreement"]["windows"], 1)
        self.assertIn("participant_bootstrap_95pct", report)

    def test_rejects_duplicate_window_and_invalid_label(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "pilot.csv"
            with path.open("w", newline="", encoding="utf-8") as handle:
                writer = csv.writer(handle)
                writer.writerow(["participant_id", "session_id", "window_start", "reference", "prediction"])
                writer.writerow(["a", "s", "1", "engaged", "engaged"])
                writer.writerow(["a", "s", "1.0", "engaged", "engaged"])
            with self.assertRaisesRegex(ValueError, "duplicate"):
                read_rows(path)

    def test_no_scored_windows(self):
        report = evaluate([{"participant_id": "a", "reference": "engaged", "prediction": "camera_off"}], repeats=0)
        self.assertEqual(report["metrics"]["coverage"], 0)
        self.assertNotIn("accuracy", report["metrics"])


if __name__ == "__main__":
    unittest.main()
