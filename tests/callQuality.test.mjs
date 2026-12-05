import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  cameraCap, MIN_VIDEO_BITRATE, nextVideoBitrate, rateConnection, resolutionScaleFor, steadyQuality, summarizeStats, tuneSender,
} from '../src/lib/callQuality.js';

const report = entries => new Map(entries.map(entry => [entry.id, entry]));

test('rates a connection from round trip, loss and jitter', () => {
  assert.equal(rateConnection({}), 'unknown');
  assert.equal(rateConnection({ rtt: 0.05, loss: 0 }), 'good');
  assert.equal(rateConnection({ rtt: 0.35, loss: 0 }), 'fair');
  assert.equal(rateConnection({ rtt: 0.05, loss: 0.03 }), 'fair');
  assert.equal(rateConnection({ rtt: 0.05, loss: 0, jitter: 0.08 }), 'fair');
  assert.equal(rateConnection({ rtt: 0.7, loss: 0 }), 'poor');
  assert.equal(rateConnection({ rtt: 0.05, loss: 0.1 }), 'poor');
});

test('cuts video fast on a poor line and climbs back slowly', () => {
  const cap = cameraCap(1);
  assert.equal(nextVideoBitrate({ current: 1_000_000, cap, quality: 'poor' }), 600_000);
  assert.equal(nextVideoBitrate({ current: 600_000, cap, quality: 'good', goodStreak: 1 }), 600_000);
  assert.equal(nextVideoBitrate({ current: 600_000, cap, quality: 'good', goodStreak: 2 }), 780_000);
  assert.equal(nextVideoBitrate({ current: 1_400_000, cap, quality: 'good', goodStreak: 5 }), cap);
  assert.equal(nextVideoBitrate({ current: 130_000, cap, quality: 'poor' }), MIN_VIDEO_BITRATE);
  assert.equal(nextVideoBitrate({ current: undefined, cap, quality: 'unknown', available: 500_000 }), 425_000);
  assert.equal(nextVideoBitrate({ current: 900_000, cap, quality: 'good', goodStreak: 3, available: 500_000 }), 1_170_000);
});

test('more people in the call means less video per connection', () => {
  assert.ok(cameraCap(1) > cameraCap(2));
  assert.ok(cameraCap(2) > cameraCap(4));
  assert.ok(cameraCap(4) > cameraCap(8));
  assert.equal(resolutionScaleFor(1_000_000), 1);
  assert.equal(resolutionScaleFor(150_000), 3);
});

test('one bad sample does not flip the shown quality', () => {
  assert.equal(steadyQuality(['good', 'good', 'poor']), 'good');
  assert.equal(steadyQuality(['good', 'poor', 'poor']), 'poor');
  assert.equal(steadyQuality(['unknown']), 'unknown');
});

test('reads round trip, bandwidth and recent loss out of WebRTC stats', () => {
  const first = summarizeStats(report([
    { id: 'T', type: 'transport', selectedCandidatePairId: 'P' },
    { id: 'P', type: 'candidate-pair', currentRoundTripTime: 0.12, availableOutgoingBitrate: 800_000 },
    { id: 'A', type: 'inbound-rtp', kind: 'audio', packetsReceived: 1000, packetsLost: 100, jitter: 0.01 },
  ]));
  assert.equal(first.rtt, 0.12);
  assert.equal(first.available, 800_000);
  assert.equal(first.loss, null, 'loss is measured over an interval, so the first sample has none');
  const second = summarizeStats(report([
    { id: 'A', type: 'inbound-rtp', kind: 'audio', packetsReceived: 1090, packetsLost: 110, jitter: 0.02 },
    { id: 'R', type: 'remote-inbound-rtp', kind: 'video', fractionLost: 0.02, roundTripTime: 0.2 },
  ]), first.counters);
  assert.equal(second.loss, 0.1);
  assert.equal(second.rtt, 0.2);
  assert.equal(second.jitter, 0.02);
});

test('tunes a sender only when something changes, and survives browsers without degradation control', async () => {
  let params = { encodings: [{}] };
  let calls = 0;
  const sender = {
    track: { kind: 'video' },
    getParameters: () => structuredClone(params),
    setParameters: async next => {
      calls += 1;
      if (next.degradationPreference) throw new Error('unsupported');
      params = next;
    },
  };
  assert.equal(await tuneSender(sender, { kind: 'video', maxBitrate: 500_000, scale: 1.5 }), true);
  assert.equal(params.encodings[0].maxBitrate, 500_000);
  assert.equal(params.encodings[0].scaleResolutionDownBy, 1.5);
  const before = calls;
  assert.equal(await tuneSender(sender, { kind: 'video', maxBitrate: 500_000, scale: 1.5 }), false);
  assert.equal(calls, before, 'an unchanged setting is not sent again');
  assert.equal(await tuneSender({ track: {}, getParameters: () => ({ encodings: [] }), setParameters: async () => {} }, { kind: 'audio' }), false);
});
