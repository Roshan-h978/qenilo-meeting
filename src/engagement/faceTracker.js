// Runs MediaPipe Face Landmarker on the student's camera inside the browser.
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { frameFeatures } from './features.js';

const MODEL_URL = import.meta.env.VITE_FACE_LANDMARKER_MODEL_URL
  || 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const WASM_PATH = '/vendor/mediapipe/wasm';
const TARGET_FPS = 15;

let landmarkerPromise = null;
let preferCpu = false;

async function createLandmarker(delegate) {
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
}

export function loadFaceLandmarker() {
  // Prefer the GPU and fall back to the CPU on laptops without WebGL support.
  landmarkerPromise ??= preferCpu ? createLandmarker('CPU') : createLandmarker('GPU').catch(() => createLandmarker('CPU'));
  landmarkerPromise.catch(() => { landmarkerPromise = null; });
  return landmarkerPromise;
}

/** Release a failed tracker and use the CPU on the next retry. */
export function resetFaceLandmarker() {
  const previous = landmarkerPromise;
  landmarkerPromise = null;
  preferCpu = true;
  previous?.then(landmarker => landmarker.close()).catch(() => {});
}

/**
 * Calls onFrame({ t, ...features }) about 15 times a second while the video plays.
 * Returns a stop function. Frames are processed in memory only and never stored or sent.
 */
export function startFaceTracking(video, landmarker, onFrame, onFps, onError) {
  let stopped = false;
  let handle = 0;
  let lastRun = 0;
  let lastVideoTime = -1;
  let frames = 0;
  let failures = 0;
  let minInterval = 1000 / TARGET_FPS;
  let fpsWindowStart = performance.now();

  const tick = now => {
    if (stopped) return;
    handle = requestAnimationFrame(tick);
    if (now - lastRun < minInterval || video.readyState < 2 || video.currentTime === lastVideoTime) return;
    lastRun = now;
    lastVideoTime = video.currentTime;
    try {
      const result = landmarker.detectForVideo(video, now);
      const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 1;
      onFrame({ t: now / 1000, ...frameFeatures(result, aspect) });
      failures = 0;
      // Leave time for input and rendering on slower devices.
      minInterval = Math.max(1000 / TARGET_FPS, Math.min(500, (performance.now() - now) * 2));
    } catch (error) {
      failures += 1;
      if (failures >= 5) {
        stopped = true;
        cancelAnimationFrame(handle);
        onError?.(error);
      }
      return;
    }
    frames += 1;
    if (now - fpsWindowStart >= 1000) {
      onFps?.((frames * 1000) / (now - fpsWindowStart));
      frames = 0;
      fpsWindowStart = now;
    }
  };
  handle = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    cancelAnimationFrame(handle);
  };
}
