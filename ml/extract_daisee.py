"""Extract engagement features from the DAiSEE dataset with MediaPipe, the same way the browser does.

DAiSEE (Gupta et al., 2016) must be requested from its authors; it cannot be redistributed.
Expected layout after unzipping:

    DAiSEE/
      DataSet/Train/<subject>/<clip>/<clip>.avi    (also Validation/ and Test/)
      Labels/AllLabels.csv                          (ClipID, Boredom, Engagement, Confusion, Frustration)

Usage:
    python ml/extract_daisee.py --daisee path/to/DAiSEE --model face_landmarker.task --out ml/data/daisee_features.csv

The face_landmarker.task model is the same file the web app loads:
https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
"""
from __future__ import annotations

import argparse
import csv
import sys
from collections import defaultdict
from pathlib import Path

from features import (
    FEATURE_NAMES,
    calibration_baseline,
    frame_features,
    window_features,
)

SAMPLE_FPS = 15  # the browser analyses about 15 frames per second
SPLITS = ("Train", "Validation", "Test")


def load_labels(labels_csv: Path) -> dict[str, int]:
    labels = {}
    with labels_csv.open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            clip = row["ClipID"].strip().rsplit(".", 1)[0]
            labels[clip] = int(row["Engagement"])
    return labels


def clip_frames(video_path: Path, landmarker, mp, cv2) -> list[dict]:
    capture = cv2.VideoCapture(str(video_path))
    native_fps = capture.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, round(native_fps / SAMPLE_FPS))
    frames, index = [], 0
    while True:
        ok, image = capture.read()
        if not ok:
            break
        if index % step == 0:
            timestamp_ms = int(index / native_fps * 1000)
            rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
            result = landmarker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), timestamp_ms)
            aspect = image.shape[1] / image.shape[0]
            frames.append(frame_features(result, aspect, t=timestamp_ms / 1000))
        index += 1
    capture.release()
    return frames


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--daisee", type=Path, required=True, help="Folder containing DataSet/ and Labels/")
    parser.add_argument("--model", type=Path, required=True, help="Path to face_landmarker.task")
    parser.add_argument("--out", type=Path, default=Path("ml/data/daisee_features.csv"))
    parser.add_argument("--limit", type=int, default=0, help="Process at most this many clips per split (for a quick test)")
    args = parser.parse_args()

    import cv2
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions
    from mediapipe.tasks.python.vision import (
        FaceLandmarker,
        FaceLandmarkerOptions,
        RunningMode,
    )

    labels = load_labels(args.daisee / "Labels" / "AllLabels.csv")
    options = FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(args.model)),
        running_mode=RunningMode.VIDEO,
        num_faces=1,
        output_face_blendshapes=True,
        output_facial_transformation_matrixes=True,
    )

    # First pass: per-frame cues for every clip. A new landmarker per clip keeps timestamps increasing.
    clips = []
    for split in SPLITS:
        videos = sorted((args.daisee / "DataSet" / split).glob("*/*/*.avi"))
        if args.limit:
            videos = videos[: args.limit]
        for number, video in enumerate(videos, 1):
            clip_id = video.stem
            if clip_id not in labels:
                continue
            with FaceLandmarker.create_from_options(options) as landmarker:
                frames = clip_frames(video, landmarker, mp, cv2)
            clips.append({"split": split, "subject": video.parent.parent.name, "clip": clip_id, "engagement": labels[clip_id], "frames": frames})
            print(f"\r{split}: {number}/{len(videos)} clips", end="", file=sys.stderr)
        print(file=sys.stderr)

    # DAiSEE has no calibration step, so each student's baseline is taken from all of their own clips,
    # mirroring the per-student calibration the web app performs.
    subject_frames = defaultdict(list)
    for clip in clips:
        subject_frames[clip["subject"]].extend(clip["frames"])
    baselines = {subject: calibration_baseline(frames) for subject, frames in subject_frames.items()}

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["split", "subject", "clip", "engagement", *FEATURE_NAMES])
        writer.writeheader()
        for clip in clips:
            features = window_features(clip["frames"], baselines[clip["subject"]])
            writer.writerow({"split": clip["split"], "subject": clip["subject"], "clip": clip["clip"], "engagement": clip["engagement"], **features})
    print(f"Wrote {len(clips)} clips to {args.out}")


if __name__ == "__main__":
    main()
