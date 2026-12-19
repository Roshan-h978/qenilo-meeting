"""Generate a synthetic ONNX pipeline demonstration. Not valid for student assessment.

Run from the repository root with the ML dependencies installed:
    python ml/generate_demo.py
"""
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

from features import FEATURE_NAMES, ROOT


def demo_data(seed=42):
    rng = np.random.default_rng(seed)
    rows = []
    # Artificial distributions represent observable cues only. Labels are assigned
    # from these distributions and do not represent measured human engagement.
    means = [
        [0.92, 0.68, 0.60, 0.30, 27, 22, 18, 3.5],
        [0.95, 0.34, 0.32, 0.18, 16, 13, 17, 2.5],
        [0.98, 0.08, 0.10, 0.08, 7, 6, 15, 1.5],
    ]
    scales = np.array([0.05, 0.14, 0.14, 0.09, 5, 4, 4, 0.7])
    for split, size in [("Train", 450), ("Validation", 120), ("Test", 120)]:
        for label, mean in enumerate(means):
            for index in range(size):
                values = np.maximum(0, rng.normal(mean, scales))
                values[:4] = np.minimum(values[:4], 1)
                rows.append({
                    **dict(zip(FEATURE_NAMES, values)),
                    "split": split,
                    "engagement": [1, 2, 3][label],
                    "subject": f"{split}-{label}-{index}",
                    "clip": f"{split}-{label}-{index}",
                })
    return pd.DataFrame(rows)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        data = Path(folder) / "synthetic.csv"
        demo_data().to_csv(data, index=False)
        subprocess.run([
            sys.executable, str(ROOT / "ml" / "train.py"),
            "--data", str(data), "--data-source", "synthetic-demo",
            "--models", str(ROOT / "public" / "models" / "demo"),
            "--report", str(ROOT / "ml" / "reports" / "synthetic-evaluation.json"),
        ], check=True)
