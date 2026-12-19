// Per-frame attention cues from a MediaPipe Face Landmarker result.
// Only these numbers are used by the app; no image or landmark data ever leaves the browser.

export const LEFT_EYE = [33, 160, 158, 133, 153, 144];
export const RIGHT_EYE = [362, 385, 387, 263, 373, 380];
const RADIANS_TO_DEGREES = 180 / Math.PI;

function distance(a, b, aspect) {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

/** Eye aspect ratio (Soukupová & Čech, 2016): falls towards 0 as the eye closes. */
export function eyeAspectRatio(landmarks, indices, aspect = 1) {
  const [p1, p2, p3, p4, p5, p6] = indices.map(index => landmarks[index]);
  if (![p1, p2, p3, p4, p5, p6].every(point => point && Number.isFinite(point.x) && Number.isFinite(point.y))) return null;
  const width = distance(p1, p4, aspect);
  if (width === 0) return null;
  return (distance(p2, p6, aspect) + distance(p3, p5, aspect)) / (2 * width);
}

/** Yaw, pitch and roll in degrees from a 4x4 column-major facial transformation matrix. */
export function headPose(matrixData) {
  if (!matrixData || matrixData.length < 16) return null;
  const r = (row, column) => matrixData[column * 4 + row];
  const pitch = Math.atan2(r(2, 1), r(2, 2));
  const yaw = Math.atan2(-r(2, 0), Math.hypot(r(2, 1), r(2, 2)));
  const roll = Math.atan2(r(1, 0), r(0, 0));
  return { yaw: yaw * RADIANS_TO_DEGREES, pitch: pitch * RADIANS_TO_DEGREES, roll: roll * RADIANS_TO_DEGREES };
}

export function blendshapeMap(categories = []) {
  const map = {};
  for (const category of categories) map[category.categoryName] = category.score;
  return map;
}

/** Horizontal and vertical gaze offsets in roughly [-1, 1], from MediaPipe eye-look blendshapes. */
export function gazeOffsets(shapes) {
  const value = name => shapes[name] ?? 0;
  const gazeH = ((value('eyeLookOutLeft') + value('eyeLookInRight')) - (value('eyeLookInLeft') + value('eyeLookOutRight'))) / 2;
  const gazeV = ((value('eyeLookUpLeft') + value('eyeLookUpRight')) - (value('eyeLookDownLeft') + value('eyeLookDownRight'))) / 2;
  return { gazeH, gazeV };
}

/**
 * Turns one Face Landmarker result into the cues the engagement model uses.
 * @param result FaceLandmarkerResult
 * @param aspect video width / height, so eye ratios are measured in square pixels
 */
export function frameFeatures(result, aspect = 1) {
  const landmarks = result?.faceLandmarks?.[0];
  if (!landmarks || landmarks.length < 400) return { face: false };
  const shapes = blendshapeMap(result.faceBlendshapes?.[0]?.categories);
  const pose = headPose(result.facialTransformationMatrixes?.[0]?.data) ?? { yaw: 0, pitch: 0, roll: 0 };
  const left = eyeAspectRatio(landmarks, LEFT_EYE, aspect);
  const right = eyeAspectRatio(landmarks, RIGHT_EYE, aspect);
  const ear = left !== null && right !== null ? (left + right) / 2 : left ?? right;
  const blink = ((shapes.eyeBlinkLeft ?? 0) + (shapes.eyeBlinkRight ?? 0)) / 2;
  return { face: true, ...pose, ear, blink, ...gazeOffsets(shapes) };
}
