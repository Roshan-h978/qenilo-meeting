import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { OnnxClassifier, RuleClassifier, stateFromScore } from '../src/engagement/classifier.js';
import { eyeAspectRatio, frameFeatures, headPose, LEFT_EYE } from '../src/engagement/features.js';
import { decideIntervention, KIND, pickQuestion, shouldAskSelfReport } from '../src/engagement/policy.js';
import { EngagementTracker } from '../src/engagement/tracker.js';
import { calibrationBaseline, FrameWindow, windowFeatures } from '../src/engagement/window.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/window_frames.json', import.meta.url)));
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} != ${expected}`);

test('eye aspect ratio is height over width of the eye', () => {
  const landmarks = [];
  const points = [[0, 0.5], [1, 0.4], [2, 0.4], [3, 0.5], [2, 0.6], [1, 0.6]];
  LEFT_EYE.forEach((index, i) => { landmarks[index] = { x: points[i][0], y: points[i][1] }; });
  close(eyeAspectRatio(landmarks, LEFT_EYE), (0.2 + 0.2) / (2 * 3), 'EAR');
});

test('head pose reads yaw from a rotation about the vertical axis', () => {
  const angle = (30 * Math.PI) / 180;
  // Column-major rotation about Y.
  const matrix = [Math.cos(angle), 0, -Math.sin(angle), 0, 0, 1, 0, 0, Math.sin(angle), 0, Math.cos(angle), 0, 0, 0, 0, 1];
  const pose = headPose(matrix);
  close(Math.round(pose.yaw), 30, 'yaw');
  close(Math.round(pose.pitch), 0, 'pitch');
});

test('a result without a face is reported as no face', () => {
  assert.deepEqual(frameFeatures({ faceLandmarks: [] }), { face: false });
  assert.equal(eyeAspectRatio([], LEFT_EYE), null);
});

test('model inference errors fall back to the rule classifier', async () => {
  const model = new OnnxClassifier({
    ort: { Tensor: class {} },
    session: { inputNames: ['input'], run: async () => { throw new Error('unavailable'); } },
  }, { classes: ['disengaged', 'partially_engaged', 'engaged'] });
  const result = await model.predict({ face_ratio: 1, head_away_ratio: 0, gaze_off_ratio: 0, eyes_closed_ratio: 0 });
  assert.equal(result.state, 'engaged');
  assert.equal(model.name, 'rules-v1');
});

test('window features match the shared fixture used by the Python trainer', () => {
  const features = windowFeatures(fixture.frames, fixture.baseline);
  for (const [name, expected] of Object.entries(fixture.expected)) close(features[name], expected, name);
});

test('frame window keeps only the last ten seconds', () => {
  const window = new FrameWindow(10);
  for (let t = 0; t <= 20; t += 0.5) window.push({ t, face: true, yaw: 0, pitch: 0, ear: 0.3, blink: 0, gazeH: 0, gazeV: 0 });
  assert.equal(window.frames[0].t, 10);
});

test('calibration needs enough face frames and uses the median eye ratio', () => {
  assert.equal(calibrationBaseline([{ face: true, yaw: 0 }]), null);
  const frames = Array.from({ length: 21 }, (_, i) => ({ face: true, yaw: 4, pitch: -2, ear: i === 0 ? 0.05 : 0.3, blink: 0, gazeH: 0.1, gazeV: 0 }));
  const baseline = calibrationBaseline(frames);
  assert.equal(baseline.ear, 0.3);
  close(baseline.yaw, 4, 'yaw');
});

test('rule classifier separates attentive, distracted and absent windows', () => {
  const classifier = new RuleClassifier();
  const base = { face_ratio: 1, head_away_ratio: 0, gaze_off_ratio: 0, eyes_closed_ratio: 0.05 };
  assert.equal(classifier.predict(base).state, 'engaged');
  assert.equal(classifier.predict({ ...base, head_away_ratio: 0.4 }).state, 'partially_engaged');
  const away = classifier.predict({ ...base, head_away_ratio: 0.9 });
  assert.equal(away.state, 'disengaged');
  assert.equal(away.cause, 'looking_away');
  assert.equal(classifier.predict({ ...base, eyes_closed_ratio: 0.8 }).cause, 'fatigue');
  assert.equal(classifier.predict({ ...base, face_ratio: 0.2 }).state, 'face_not_visible');
  assert.equal(stateFromScore(0.7), 'engaged');
});

test('tracker smooths scores and measures how long focus has been lost', () => {
  const tracker = new EngagementTracker();
  tracker.update(0, { cameraOn: true, tabHidden: false, prediction: { state: 'engaged', score: 0.95 } });
  // One bad second does not flip an engaged student.
  assert.equal(tracker.update(1, { cameraOn: true, tabHidden: false, prediction: { state: 'disengaged', score: 0.1 } }).state, 'engaged');
  let state;
  for (let t = 2; t < 8; t += 1) state = tracker.update(t, { cameraOn: true, tabHidden: false, prediction: { state: 'disengaged', score: 0.05 } }).state;
  assert.equal(state, 'disengaged');
  assert.ok(tracker.inattentiveFor(7) > 0);
  tracker.update(8, { cameraOn: true, tabHidden: true, prediction: null });
  assert.equal(tracker.state, 'tab_away');
  assert.ok(tracker.inattentiveFor(8) >= tracker.inattentiveFor(7));
  tracker.update(9, { cameraOn: false, tabHidden: false, prediction: null });
  assert.equal(tracker.state, 'camera_off');
  assert.equal(tracker.inattentiveFor(9), 0);
  assert.equal(tracker.update(10, { cameraOn: false, tabHidden: true, prediction: null }).state, 'camera_off');
});

function trackerIn(state, since, cause = null) {
  const tracker = new EngagementTracker();
  tracker.state = state;
  tracker.cause = cause;
  tracker.inattentiveSince = ['disengaged', 'face_not_visible', 'tab_away'].includes(state) ? since : null;
  tracker.partialSince = state === 'partially_engaged' ? since : null;
  return tracker;
}

test('policy asks a checkpoint question after sustained disengagement', () => {
  const questions = [{ id: 1, atSeconds: 30 }, { id: 2, atSeconds: 200 }];
  const decision = decideIntervention({ now: 20, tracker: trackerIn('disengaged', 4), videoPlaying: true, videoSeconds: 60, questions, askedQuestionIds: new Set() });
  assert.equal(decision.kind, KIND.CHECKPOINT);
  assert.equal(decision.question.id, 1);
});

test('policy respects the cooldown and open interventions', () => {
  const tracker = trackerIn('disengaged', 0);
  assert.equal(decideIntervention({ now: 100, tracker, lastInterventionAt: 50, videoPlaying: true, videoSeconds: 10 }), null);
  assert.equal(decideIntervention({ now: 100, tracker, interventionOpen: true, videoPlaying: true, videoSeconds: 10 }), null);
  assert.notEqual(decideIntervention({ now: 200, tracker, lastInterventionAt: 50, videoPlaying: true, videoSeconds: 10 }), null);
});

test('policy suggests a break for fatigue and a rewind when the student left', () => {
  assert.equal(decideIntervention({ now: 30, tracker: trackerIn('disengaged', 0, 'fatigue'), videoPlaying: true, videoSeconds: 90 }).kind, KIND.BREAK);
  const rewind = decideIntervention({ now: 30, tracker: trackerIn('face_not_visible', 0, 'face'), videoPlaying: true, videoSeconds: 90, focusLostAtVideo: 62 });
  assert.equal(rewind.kind, KIND.REWIND);
  assert.equal(rewind.rewindTo, 57);
  assert.equal(decideIntervention({ now: 30, tracker: trackerIn('tab_away', 0, 'tab'), videoPlaying: false, videoSeconds: 90 }), null);
});

test('policy offers simpler notes after long partial engagement, once', () => {
  const tracker = trackerIn('partially_engaged', 0);
  assert.equal(decideIntervention({ now: 50, tracker, hasSimplified: true, videoPlaying: true, videoSeconds: 50 }).kind, KIND.SIMPLIFY);
  assert.equal(decideIntervention({ now: 50, tracker, hasSimplified: true, simplifyOffered: true, videoPlaying: true, videoSeconds: 50 }), null);
});

test('question picker prefers material already covered', () => {
  const questions = [{ id: 1, atSeconds: 500 }, { id: 2, atSeconds: 40 }, { id: 3, atSeconds: null }];
  assert.equal(pickQuestion(questions, new Set([3]), 60).id, 2);
  assert.equal(pickQuestion(questions, new Set([1, 2, 3]), 60), null);
});

test('self-report check-ins are spaced out', () => {
  assert.equal(shouldAskSelfReport({ studySeconds: 100, now: 100 }), false);
  assert.equal(shouldAskSelfReport({ studySeconds: 301, now: 301 }), true);
  assert.equal(shouldAskSelfReport({ studySeconds: 400, now: 400, lastSelfReportAt: 301 }), false);
  assert.equal(shouldAskSelfReport({ studySeconds: 400, now: 400, lastInterventionAt: 380 }), false);
});
