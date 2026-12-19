"""Train the three-level engagement classifier and export it for the browser (ONNX).

DAiSEE engagement levels 0-3 become three classes, as justified in the Investigation Report:
levels 0 and 1 (very low, low) -> disengaged, 2 -> partially_engaged, 3 -> engaged.
DAiSEE's own Train/Validation/Test splits are used, so no student appears in more than one split.

Usage:
    python ml/train.py --data ml/data/daisee_features.csv

Writes public/models/engagement.onnx, public/models/engagement.json and ml/reports/evaluation.json.
The web app loads the model automatically when those files exist; otherwise it uses its rule-based detector.
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    balanced_accuracy_score,
    cohen_kappa_score,
    confusion_matrix,
    f1_score,
    recall_score,
)
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from features import CLASSES, FEATURE_NAMES, ROOT

LEVEL_TO_CLASS = {0: 0, 1: 0, 2: 1, 3: 2}  # indices into CLASSES


def to_xy(frame: pd.DataFrame):
    x = frame[FEATURE_NAMES].to_numpy(dtype=np.float32)
    y = frame["engagement"].map(LEVEL_TO_CLASS).to_numpy(dtype=np.int64)
    return x, y


def oversample(x, y, seed=0):
    """Random oversampling of minority classes (training data only)."""
    rng = np.random.default_rng(seed)
    counts = np.bincount(y, minlength=len(CLASSES))
    target = counts.max()
    parts_x, parts_y = [x], [y]
    for label, count in enumerate(counts):
        if 0 < count < target:
            picks = rng.choice(np.flatnonzero(y == label), size=target - count, replace=True)
            parts_x.append(x[picks])
            parts_y.append(y[picks])
    return np.concatenate(parts_x), np.concatenate(parts_y)


def evaluate(y_true, y_pred):
    labels = list(range(len(CLASSES)))
    recalls = recall_score(y_true, y_pred, labels=labels, average=None, zero_division=0)
    return {
        "macro_f1": round(float(f1_score(y_true, y_pred, labels=labels, average="macro", zero_division=0)), 4),
        "balanced_accuracy": round(float(balanced_accuracy_score(y_true, y_pred)), 4),
        "quadratic_weighted_kappa": round(float(cohen_kappa_score(y_true, y_pred, weights="quadratic")), 4),
        "recall_per_class": {name: round(float(value), 4) for name, value in zip(CLASSES, recalls)},
        "confusion_matrix": confusion_matrix(y_true, y_pred, labels=labels).tolist(),
        "support": int(len(y_true)),
    }


def candidates(seed=0):
    return {
        "logistic_regression": make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, class_weight="balanced")),
        "random_forest": RandomForestClassifier(n_estimators=300, min_samples_leaf=3, class_weight="balanced_subsample", random_state=seed, n_jobs=-1),
    }


def train(data: pd.DataFrame, seed=0):
    train_x, train_y = to_xy(data[data["split"] == "Train"])
    val_x, val_y = to_xy(data[data["split"] == "Validation"])
    test_x, test_y = to_xy(data[data["split"] == "Test"])
    fit_x, fit_y = oversample(train_x, train_y, seed)

    majority = int(np.bincount(train_y, minlength=len(CLASSES)).argmax())
    results, best_name, best_model = {}, None, None
    for name, model in candidates(seed).items():
        model.fit(fit_x, fit_y)
        score = evaluate(val_y, model.predict(val_x))
        results[name] = {"validation": score}
        if best_model is None or score["macro_f1"] > results[best_name]["validation"]["macro_f1"]:
            best_name, best_model = name, model

    report = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "features": FEATURE_NAMES,
        "classes": CLASSES,
        "class_counts_train": dict(zip(CLASSES, np.bincount(train_y, minlength=len(CLASSES)).tolist())),
        "candidates": results,
        "selected": best_name,
        "test": evaluate(test_y, best_model.predict(test_x)),
        "majority_baseline_test": evaluate(test_y, np.full_like(test_y, majority)),
    }
    report["beats_majority_baseline"] = report["test"]["macro_f1"] > report["majority_baseline_test"]["macro_f1"]
    return best_model, report


def export_onnx(model, path: Path):
    from skl2onnx import to_onnx

    onnx_model = to_onnx(model, np.zeros((1, len(FEATURE_NAMES)), dtype=np.float32), options={id(model): {"zipmap": False}}, target_opset=17)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(onnx_model.SerializeToString())


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=Path("ml/data/daisee_features.csv"))
    parser.add_argument("--models", type=Path, default=ROOT / "public" / "models")
    parser.add_argument("--report", type=Path, default=ROOT / "ml" / "reports" / "evaluation.json")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--data-source", choices=("provided-data", "daisee", "synthetic-demo"), default="provided-data")
    args = parser.parse_args()

    model, report = train(pd.read_csv(args.data), args.seed)
    report["data_source"] = args.data_source
    report["validated_for_real_students"] = False
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2), encoding="utf-8")
    export_onnx(model, args.models / "engagement.onnx")
    metadata = {"version": datetime.now(timezone.utc).strftime("%Y%m%d"), "features": FEATURE_NAMES, "classes": CLASSES, "model": report["selected"], "test": report["test"], "data_source": args.data_source, "validated_for_real_students": False}
    (args.models / "engagement.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    test, base = report["test"], report["majority_baseline_test"]
    print(f"Selected {report['selected']}. Test macro-F1 {test['macro_f1']} (majority baseline {base['macro_f1']}), "
          f"QWK {test['quadratic_weighted_kappa']}, recall {test['recall_per_class']}")
    print(f"Model written to {args.models}; full report in {args.report}")


if __name__ == "__main__":
    main()
