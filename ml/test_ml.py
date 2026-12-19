"""Run with: python -m unittest discover -s ml -p "test_*.py" """
import json
import math
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from features import (
    FEATURE_NAMES,
    ROOT,
    calibration_baseline,
    head_pose,
    window_features,
)

FIXTURE = json.loads((ROOT / "tests" / "fixtures" / "window_frames.json").read_text(encoding="utf-8"))


class FeatureParityTests(unittest.TestCase):
    def test_window_features_match_the_browser_fixture(self):
        features = window_features(FIXTURE["frames"], FIXTURE["baseline"])
        for name, expected in FIXTURE["expected"].items():
            self.assertAlmostEqual(features[name], expected, places=9, msg=name)

    def test_head_pose_reads_yaw(self):
        angle = math.radians(30)
        matrix = [[math.cos(angle), 0, math.sin(angle), 0], [0, 1, 0, 0], [-math.sin(angle), 0, math.cos(angle), 0], [0, 0, 0, 1]]
        self.assertEqual(round(head_pose(matrix)["yaw"]), 30)

    def test_calibration_needs_faces(self):
        self.assertIsNone(calibration_baseline([{"face": False}] * 20))


class TrainingSmokeTests(unittest.TestCase):
    def test_candidate_models_export_valid_onnx(self):
        import onnx
        from train import candidates, export_onnx

        rng = np.random.default_rng(7)
        features = rng.random((60, len(FEATURE_NAMES))).astype(np.float32)
        labels = np.arange(60) % 3
        with tempfile.TemporaryDirectory() as folder:
            for name, model in candidates().items():
                with self.subTest(model=name):
                    model.fit(features, labels)
                    path = Path(folder) / f"{name}.onnx"
                    export_onnx(model, path)
                    onnx.checker.check_model(onnx.load(str(path)))

    def test_training_beats_majority_baseline_on_separable_data(self):
        try:
            from train import train
        except ImportError as error:  # scikit-learn missing
            self.skipTest(str(error))
        rng = np.random.default_rng(1)
        rows = []
        for split in ("Train", "Validation", "Test"):
            for level, count in ((0, 15), (1, 25), (2, 120), (3, 140)):
                for _ in range(count):
                    away = {0: 0.8, 1: 0.6, 2: 0.3, 3: 0.05}[level] + rng.normal(0, 0.05)
                    row = {name: abs(rng.normal(0.1, 0.05)) for name in FEATURE_NAMES}
                    row.update(face_ratio=1 - away / 2, head_away_ratio=away, split=split, subject="s", clip="c", engagement=level)
                    rows.append(row)
        _, report = train(pd.DataFrame(rows))
        self.assertTrue(report["beats_majority_baseline"])
        self.assertEqual(set(report["test"]["recall_per_class"]), {"disengaged", "partially_engaged", "engaged"})


if __name__ == "__main__":
    unittest.main()
