import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as ort from 'onnxruntime-web';
import { OnnxClassifier } from '../src/engagement/classifier.js';
import spec from '../src/engagement/featureSpec.json' with { type: 'json' };

test('the synthetic demonstration model runs through ONNX Runtime Web', async () => {
  ort.env.wasm.numThreads = 1;
  const metadata = JSON.parse(readFileSync(new URL('../public/models/demo/engagement.json', import.meta.url)));
  assert.equal(metadata.data_source, 'synthetic-demo');
  assert.equal(metadata.validated_for_real_students, false);
  assert.deepEqual(metadata.features, spec.features);
  assert.deepEqual(metadata.classes, spec.classes);
  const bytes = readFileSync(new URL('../public/models/demo/engagement.onnx', import.meta.url));
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  try {
    const classifier = new OnnxClassifier({ ort, session }, metadata);
    const result = await classifier.predict({
      face_ratio: 0.98, head_away_ratio: 0.08, gaze_off_ratio: 0.1,
      eyes_closed_ratio: 0.08, yaw_dev_mean: 7, pitch_dev_mean: 6,
      blink_rate: 15, head_motion: 1.5,
    });
    assert.equal(classifier.failed, undefined);
    assert.ok(spec.classes.includes(result.state));
    assert.ok(result.score >= 0 && result.score <= 1);
    assert.ok(Math.abs(Object.values(result.probabilities).reduce((a, b) => a + b, 0) - 1) < 0.001);
  } finally {
    await session.release();
  }
});
