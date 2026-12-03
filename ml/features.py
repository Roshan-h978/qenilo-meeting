"""Engagement features, implemented exactly like src/engagement/features.js and window.js.

The browser and the trainer must compute identical numbers, so both read src/engagement/featureSpec.json
and both are tested against tests/fixtures/window_frames.json.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from statistics import fmean

ROOT = Path(__file__).resolve().parent.parent
SPEC = json.loads((ROOT / "src" / "engagement" / "featureSpec.json").read_text(encoding="utf-8"))
FEATURE_NAMES: list[str] = SPEC["features"]
CLASSES: list[str] = SPEC["classes"]
WINDOW_SECONDS: float = SPEC["windowSeconds"]
T = SPEC["thresholds"]

LEFT_EYE = [33, 160, 158, 133, 153, 144]
RIGHT_EYE = [362, 385, 387, 263, 373, 380]


def _distance(a, b, aspect):
    return math.hypot((a.x - b.x) * aspect, a.y - b.y)


def eye_aspect_ratio(landmarks, indices, aspect=1.0):
    p1, p2, p3, p4, p5, p6 = (landmarks[i] for i in indices)
    width = _distance(p1, p4, aspect)
    if width == 0:
        return None
    return (_distance(p2, p6, aspect) + _distance(p3, p5, aspect)) / (2 * width)


def head_pose(matrix):
    """Yaw, pitch, roll in degrees from a 4x4 transformation matrix indexed [row][column]."""
    r = lambda row, column: float(matrix[row][column])  # noqa: E731
    pitch = math.atan2(r(2, 1), r(2, 2))
    yaw = math.atan2(-r(2, 0), math.hypot(r(2, 1), r(2, 2)))
    roll = math.atan2(r(1, 0), r(0, 0))
    return {"yaw": math.degrees(yaw), "pitch": math.degrees(pitch), "roll": math.degrees(roll)}


def gaze_offsets(shapes):
    value = lambda name: shapes.get(name, 0.0)  # noqa: E731
    gaze_h = ((value("eyeLookOutLeft") + value("eyeLookInRight")) - (value("eyeLookInLeft") + value("eyeLookOutRight"))) / 2
    gaze_v = ((value("eyeLookUpLeft") + value("eyeLookUpRight")) - (value("eyeLookDownLeft") + value("eyeLookDownRight"))) / 2
    return {"gazeH": gaze_h, "gazeV": gaze_v}


def frame_features(result, aspect=1.0, t=0.0):
    """Per-frame cues from a MediaPipe Python FaceLandmarkerResult."""
    if not result.face_landmarks or len(result.face_landmarks[0]) < 400:
        return {"t": t, "face": False}
    landmarks = result.face_landmarks[0]
    shapes = {category.category_name: category.score for category in (result.face_blendshapes[0] if result.face_blendshapes else [])}
    pose = head_pose(result.facial_transformation_matrixes[0]) if result.facial_transformation_matrixes else {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}
    left = eye_aspect_ratio(landmarks, LEFT_EYE, aspect)
    right = eye_aspect_ratio(landmarks, RIGHT_EYE, aspect)
    ear = (left + right) / 2 if left is not None and right is not None else (left if left is not None else right)
    blink = (shapes.get("eyeBlinkLeft", 0.0) + shapes.get("eyeBlinkRight", 0.0)) / 2
    return {"t": t, "face": True, **pose, "ear": ear, "blink": blink, **gaze_offsets(shapes)}


def normalise_baseline(baseline):
    return {**SPEC["defaultBaseline"], **{k: v for k, v in (baseline or {}).items() if v is not None}}


def _is_closed(frame, base):
    ear = frame.get("ear")
    ear_closed = ear is not None and base["ear"] > 0 and ear < base["ear"] * T["eyeClosedRatio"]
    return ear_closed or (frame.get("blink") or 0) > T["blinkScore"]


def window_features(frames, baseline=None):
    """Feature vector for one window of frames (dicts with t, face, yaw, pitch, ear, blink, gazeH, gazeV)."""
    base = normalise_baseline(baseline)
    empty = {name: 0.0 for name in FEATURE_NAMES}
    total = len(frames)
    if not total:
        return empty
    faces = [frame for frame in frames if frame["face"]]
    if not faces:
        return {**empty, "face_ratio": 0.0}

    head_away = gaze_off = closed = closures = motion_steps = 0
    yaw_dev = pitch_dev = motion = 0.0
    was_closed = False
    previous = None
    for frame in faces:
        d_yaw = abs(frame["yaw"] - base["yaw"])
        d_pitch = abs(frame["pitch"] - base["pitch"])
        yaw_dev += d_yaw
        pitch_dev += d_pitch
        if d_yaw > T["headYawDegrees"] or d_pitch > T["headPitchDegrees"]:
            head_away += 1
        if abs(frame["gazeH"] - base["gazeH"]) > T["gazeOffset"] or abs(frame["gazeV"] - base["gazeV"]) > T["gazeOffset"]:
            gaze_off += 1
        closed_now = _is_closed(frame, base)
        if closed_now:
            closed += 1
        if closed_now and not was_closed:
            closures += 1
        was_closed = closed_now
        if previous is not None:
            motion += abs(frame["yaw"] - previous["yaw"]) + abs(frame["pitch"] - previous["pitch"])
            motion_steps += 1
        previous = frame

    count = len(faces)
    span = max(frames[-1]["t"] - frames[0]["t"], 1)
    return {
        "face_ratio": count / total,
        "head_away_ratio": head_away / count,
        "gaze_off_ratio": gaze_off / count,
        "eyes_closed_ratio": closed / count,
        "yaw_dev_mean": yaw_dev / count,
        "pitch_dev_mean": pitch_dev / count,
        "blink_rate": closures / span * 60,
        "head_motion": motion / motion_steps if motion_steps else 0.0,
    }


def calibration_baseline(frames):
    """Personal baseline, as in the browser's 30-second calibration. None when too few faces were seen."""
    faces = [frame for frame in frames if frame["face"]]
    if len(faces) < 10:
        return None

    def values(key):
        return [frame[key] for frame in faces if frame.get(key) is not None and math.isfinite(frame[key])]

    def mean(key):
        items = values(key)
        return fmean(items) if items else None

    def median(key):
        items = sorted(values(key))
        return items[len(items) // 2] if items else None

    return {"yaw": mean("yaw"), "pitch": mean("pitch"), "ear": median("ear"), "gazeH": mean("gazeH"), "gazeV": mean("gazeV")}
