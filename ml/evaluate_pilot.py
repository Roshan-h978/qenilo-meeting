"""Evaluate independently labeled pilot windows locally. Never reads video or uploads data."""
from __future__ import annotations

import argparse
import csv
import json
import math
from collections import Counter
from pathlib import Path

import numpy as np
from sklearn.metrics import (accuracy_score, balanced_accuracy_score, cohen_kappa_score,
                             confusion_matrix, f1_score, recall_score)

from features import CLASSES

ABSTENTIONS = {"face_not_visible", "camera_off", "tab_away"}
KEYS = ("participant_id", "session_id", "window_start")


def read_rows(path: Path) -> list[dict]:
    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        required = {*KEYS, "reference", "prediction"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError(f"Missing columns: {sorted(required - set(reader.fieldnames or []))}")
        rows, seen = [], set()
        for number, raw in enumerate(reader, 2):
            row = {key: (value or "").strip() for key, value in raw.items() if key is not None}
            key = tuple(row.get(field, "") for field in KEYS)
            if not all(key) or key in seen:
                raise ValueError(f"Row {number}: missing or duplicate window key")
            try:
                start = float(key[2])
                if not math.isfinite(start) or start < 0:
                    raise ValueError
            except ValueError:
                raise ValueError(f"Row {number}: invalid window_start") from None
            key = (key[0], key[1], start)
            if key in seen:
                raise ValueError(f"Row {number}: duplicate window key")
            seen.add(key)
            if row["reference"] not in CLASSES or row["prediction"] not in set(CLASSES) | ABSTENTIONS:
                raise ValueError(f"Row {number}: invalid reference or prediction")
            for rater in ("rater_a", "rater_b"):
                if row.get(rater) and row[rater] not in CLASSES:
                    raise ValueError(f"Row {number}: invalid {rater}")
            rows.append(row)
    if not rows:
        raise ValueError("No labeled windows")
    return rows


def metrics(rows: list[dict]) -> dict:
    scored = [row for row in rows if row["prediction"] in CLASSES]
    result = {"windows": len(rows), "scored_windows": len(scored),
              "coverage": len(scored) / len(rows),
              "abstentions": dict(Counter(row["prediction"] for row in rows if row["prediction"] in ABSTENTIONS)),
              "reference_counts": dict(Counter(row["reference"] for row in rows))}
    if not scored:
        return result
    truth = [row["reference"] for row in scored]
    pred = [row["prediction"] for row in scored]
    present = set(truth)
    kappa = cohen_kappa_score(truth, pred, labels=CLASSES, weights="quadratic") if len(present | set(pred)) > 1 else None
    result.update({"accuracy": float(accuracy_score(truth, pred)),
                   "macro_f1": float(f1_score(truth, pred, labels=CLASSES, average="macro", zero_division=0)),
                   "balanced_accuracy": float(balanced_accuracy_score(truth, pred)) if len(present) == len(CLASSES) else None,
                   "quadratic_kappa": float(kappa) if kappa is not None and math.isfinite(kappa) else None,
                   "recall_per_class": dict(zip(CLASSES, map(float, recall_score(truth, pred, labels=CLASSES, average=None, zero_division=0)))),
                   "confusion_matrix": confusion_matrix(truth, pred, labels=CLASSES).tolist()})
    return result


def evaluate(rows: list[dict], repeats=1000, seed=0) -> dict:
    groups = {}
    for row in rows:
        groups.setdefault(row["participant_id"], []).append(row)
    report = {"participants": len(groups), "classes": CLASSES, "metrics": metrics(rows),
              "interpretation": "Metrics are conditional on scored windows. Review coverage and class counts. This is an observational proxy, not a measure of cognition."}
    rated = [row for row in rows if row.get("rater_a") and row.get("rater_b")]
    if rated:
        a, b = [row["rater_a"] for row in rated], [row["rater_b"] for row in rated]
        kappa = cohen_kappa_score(a, b, labels=CLASSES, weights="quadratic") if len(set(a + b)) > 1 else None
        report["rater_agreement"] = {"windows": len(rated), "quadratic_kappa": float(kappa) if kappa is not None and math.isfinite(kappa) else None}
    if len(groups) >= 2 and repeats > 0:
        rng = np.random.default_rng(seed)
        clusters = list(groups.values())
        values = {key: [] for key in ("accuracy", "macro_f1", "balanced_accuracy", "quadratic_kappa", "coverage")}
        for _ in range(repeats):
            sample = [row for index in rng.integers(0, len(clusters), len(clusters)) for row in clusters[index]]
            scores = metrics(sample)
            for key in values:
                if scores.get(key) is not None:
                    values[key].append(scores[key])
        report["participant_bootstrap_95pct"] = {key: {"interval": list(map(float, np.percentile(value, [2.5, 97.5]))) if value else None,
                                                      "valid_repeats": len(value)} for key, value in values.items()}
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--repeats", type=int, default=1000)
    args = parser.parse_args()
    if args.repeats < 0:
        parser.error("--repeats must be nonnegative")
    report = evaluate(read_rows(args.data), args.repeats)
    args.out.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
