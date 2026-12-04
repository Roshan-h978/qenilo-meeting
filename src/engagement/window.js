// Turns a stream of per-frame cues into the fixed feature vector used by the classifier.
// The same definitions are implemented in ml/features.py so training matches the browser exactly.
import spec from './featureSpec.json' with { type: 'json' };

export const FEATURE_NAMES = spec.features;
export const WINDOW_SECONDS = spec.windowSeconds;
const T = spec.thresholds;

export function normaliseBaseline(baseline) {
  return { ...spec.defaultBaseline, ...(baseline || {}) };
}

function isClosed(frame, baseline) {
  const earClosed = frame.ear != null && baseline.ear > 0 && frame.ear < baseline.ear * T.eyeClosedRatio;
  return earClosed || (frame.blink ?? 0) > T.blinkScore;
}

/**
 * Feature vector for one window of frames.
 * @param frames [{ t (seconds), face, yaw, pitch, ear, blink, gazeH, gazeV }] in time order
 * @param baseline the student's calibrated resting values
 */
export function windowFeatures(frames, baseline) {
  const base = normaliseBaseline(baseline);
  const total = frames.length;
  const faces = frames.filter(frame => frame.face);
  const empty = Object.fromEntries(FEATURE_NAMES.map(name => [name, 0]));
  if (!total) return empty;
  if (!faces.length) return { ...empty, face_ratio: 0 };

  let headAway = 0;
  let gazeOff = 0;
  let closed = 0;
  let closures = 0;
  let yawDev = 0;
  let pitchDev = 0;
  let motion = 0;
  let motionSteps = 0;
  let wasClosed = false;
  let previous = null;
  for (const frame of faces) {
    const dYaw = Math.abs(frame.yaw - base.yaw);
    const dPitch = Math.abs(frame.pitch - base.pitch);
    yawDev += dYaw;
    pitchDev += dPitch;
    if (dYaw > T.headYawDegrees || dPitch > T.headPitchDegrees) headAway += 1;
    if (Math.abs(frame.gazeH - base.gazeH) > T.gazeOffset || Math.abs(frame.gazeV - base.gazeV) > T.gazeOffset) gazeOff += 1;
    const closedNow = isClosed(frame, base);
    if (closedNow) closed += 1;
    if (closedNow && !wasClosed) closures += 1;
    wasClosed = closedNow;
    if (previous) {
      motion += Math.abs(frame.yaw - previous.yaw) + Math.abs(frame.pitch - previous.pitch);
      motionSteps += 1;
    }
    previous = frame;
  }
  const spanSeconds = Math.max(frames[total - 1].t - frames[0].t, 1);
  return {
    face_ratio: faces.length / total,
    head_away_ratio: headAway / faces.length,
    gaze_off_ratio: gazeOff / faces.length,
    eyes_closed_ratio: closed / faces.length,
    yaw_dev_mean: yawDev / faces.length,
    pitch_dev_mean: pitchDev / faces.length,
    blink_rate: (closures / spanSeconds) * 60,
    head_motion: motionSteps ? motion / motionSteps : 0,
  };
}

export function toVector(features) {
  return FEATURE_NAMES.map(name => features[name] ?? 0);
}

/** Keeps the most recent WINDOW_SECONDS of frames. */
export class FrameWindow {
  constructor(seconds = WINDOW_SECONDS) {
    this.seconds = seconds;
    this.frames = [];
  }

  push(frame) {
    this.frames.push(frame);
    const cutoff = frame.t - this.seconds;
    while (this.frames.length && this.frames[0].t < cutoff) this.frames.shift();
  }

  clear() {
    this.frames = [];
  }

  features(baseline) {
    return windowFeatures(this.frames, baseline);
  }
}

/** Averages frames captured while the student looks at the screen to get their personal baseline. */
export function calibrationBaseline(frames) {
  const faces = frames.filter(frame => frame.face);
  if (faces.length < 10) return null;
  const mean = key => {
    const values = faces.map(frame => frame[key]).filter(value => value != null && Number.isFinite(value));
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const median = key => {
    const values = faces.map(frame => frame[key]).filter(value => value != null && Number.isFinite(value)).sort((a, b) => a - b);
    return values.length ? values[Math.floor(values.length / 2)] : null;
  };
  return {
    yaw: mean('yaw'),
    pitch: mean('pitch'),
    // The median resists the blinks that happen during calibration.
    ear: median('ear'),
    gazeH: mean('gazeH'),
    gazeV: mean('gazeV'),
    faceRatio: faces.length / frames.length,
  };
}
