// Engagement classifiers. Both return { state, score, probabilities, cause }.
// RuleClassifier works out of the box; OnnxClassifier loads the model trained on DAiSEE (ml/train.py).
import spec from './featureSpec.json' with { type: 'json' };
import { FEATURE_NAMES, toVector } from './window.js';

export const ENGAGED = 'engaged';
export const PARTIAL = 'partially_engaged';
export const DISENGAGED = 'disengaged';
export const NO_FACE = 'face_not_visible';

const clamp = value => Math.min(1, Math.max(0, value));

export function stateFromScore(score) {
  if (score >= 0.7) return ENGAGED;
  if (score >= 0.4) return PARTIAL;
  return DISENGAGED;
}

/** The main reason a window looks inattentive, used to choose the most fitting intervention. */
export function dominantCause(features) {
  if (features.face_ratio < spec.thresholds.minFaceRatio) return 'face';
  const causes = [
    ['fatigue', features.eyes_closed_ratio],
    ['looking_away', Math.max(features.head_away_ratio, features.gaze_off_ratio)],
  ].sort((a, b) => b[1] - a[1]);
  return causes[0][1] >= 0.3 ? causes[0][0] : null;
}

export class RuleClassifier {
  name = 'rules-v1';

  predict(features) {
    if (features.face_ratio < spec.thresholds.minFaceRatio) {
      return { state: NO_FACE, score: 0, probabilities: null, cause: 'face' };
    }
    const score = clamp(
      features.face_ratio
        - 0.9 * features.head_away_ratio
        - 0.6 * features.gaze_off_ratio
        - 1.0 * Math.max(0, features.eyes_closed_ratio - 0.15),
    );
    return { state: stateFromScore(score), score, probabilities: null, cause: dominantCause(features) };
  }
}

export class OnnxClassifier {
  constructor(session, metadata) {
    this.session = session;
    this.metadata = metadata;
    this.name = `onnx-${metadata.data_source === 'synthetic-demo' ? 'synthetic-demo-' : ''}${metadata.version ?? 'model'}`;
    this.fallback = new RuleClassifier();
  }

  static async load(modelUrl = '/models/engagement.onnx', metadataUrl = '/models/engagement.json') {
    const metadataResponse = await fetch(metadataUrl);
    // No trained model has been exported yet (the dev server answers unknown paths with the app page).
    if (!metadataResponse.ok || !metadataResponse.headers.get('content-type')?.includes('json')) return null;
    const metadata = await metadataResponse.json();
    if (JSON.stringify(metadata.features) !== JSON.stringify(FEATURE_NAMES)) {
      throw new Error('The engagement model was trained with different features than this app computes.');
    }
    if (JSON.stringify(metadata.classes) !== JSON.stringify(spec.classes)) {
      throw new Error('The engagement model classes do not match this app.');
    }
    const ort = await import('onnxruntime-web');
    const session = await ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
    return new OnnxClassifier({ ort, session }, metadata);
  }

  async predict(features) {
    if (this.failed || features.face_ratio < spec.thresholds.minFaceRatio) return this.fallback.predict(features);
    try {
      const { ort, session } = this.session;
      const input = new ort.Tensor('float32', Float32Array.from(toVector(features)), [1, FEATURE_NAMES.length]);
      const outputs = await session.run({ [session.inputNames[0]]: input });
      const probabilityOutput = outputs[session.outputNames[1]] ?? outputs[session.outputNames[0]];
      const probabilities = readProbabilities(probabilityOutput, this.metadata.classes);
      if (!Object.values(probabilities).every(Number.isFinite) || !Object.keys(probabilities).length) throw new Error('Invalid model output');
      const score = clamp((probabilities[ENGAGED] ?? 0) + 0.5 * (probabilities[PARTIAL] ?? 0));
      const state = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0][0];
      return { state, score, probabilities, cause: dominantCause(features) };
    } catch {
      this.failed = true;
      this.name = this.fallback.name;
      return this.fallback.predict(features);
    }
  }
}

// skl2onnx exports probabilities either as a plain tensor or as a sequence of {label: probability} maps.
function readProbabilities(output, classes) {
  const data = output?.data ?? output;
  if (Array.isArray(data) && data[0] instanceof Map) return Object.fromEntries([...data[0]].map(([key, value]) => [classes[key] ?? key, value]));
  if (Array.isArray(data) && typeof data[0] === 'object') return Object.fromEntries(Object.entries(data[0]).map(([key, value]) => [classes[key] ?? key, value]));
  return Object.fromEntries(classes.map((name, index) => [name, Number(data[index] ?? 0)]));
}

export async function loadBestClassifier() {
  try {
    // Synthetic models are opt-in for demonstrations and must not be used to assess students.
    const demo = import.meta.env?.VITE_ENABLE_SYNTHETIC_ENGAGEMENT_MODEL === 'true';
    const model = demo
      ? await OnnxClassifier.load('/models/demo/engagement.onnx', '/models/demo/engagement.json')
      : await OnnxClassifier.load();
    if (!demo && model?.metadata.data_source === 'synthetic-demo') {
      throw new Error('Synthetic models may only be loaded in demonstration mode.');
    }
    if (model) return model;
  } catch (error) {
    console.warn('Using the rule-based engagement detector:', error.message);
  }
  return new RuleClassifier();
}
