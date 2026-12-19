import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraStreamFor, ensureReceiveSlots, syncStreamTracks } from '../src/lib/rtcMedia.js';

const track = (id, kind, readyState = 'live') => ({ id, kind, readyState });
function stream(tracks = []) {
  let current = [...tracks];
  return {
    getTracks: () => [...current],
    getVideoTracks: () => current.filter(item => item.kind === 'video'),
    addTrack: item => current.push(item),
    removeTrack: item => { current = current.filter(track => track.id !== item.id); },
  };
}

test('camera stream keeps its identity while tracks are stopped and restarted', () => {
  const outgoing = stream();
  const audio = track('a', 'audio');
  const video = track('v', 'video');
  syncStreamTracks(outgoing, [audio, video]);
  syncStreamTracks(outgoing, [audio, video]);
  assert.deepEqual(outgoing.getTracks(), [audio, video]);
  syncStreamTracks(outgoing, [audio, track('v', 'video', 'ended')]);
  const replacement = track('v2', 'video');
  syncStreamTracks(outgoing, [audio, replacement]);
  assert.deepEqual(outgoing.getTracks(), [audio, replacement]);
});

test('remote camera is selected before audio-only streams and excludes screen sharing', () => {
  const audio = { streamId: 'audio', stream: stream([track('a', 'audio')]) };
  const screen = { streamId: 'screen', stream: stream([track('s', 'video')]) };
  const camera = { streamId: 'camera', stream: stream([track('v', 'video')]) };
  assert.equal(cameraStreamFor([audio, screen, camera], { screenStreamId: 'screen' }), camera);
  assert.equal(cameraStreamFor([audio, screen], { screenStreamId: 'screen' }), audio);
  assert.equal(cameraStreamFor([screen], { screenStreamId: 'screen' }), undefined);
});

test('joiners without devices still negotiate audio and video reception', () => {
  const transceivers = [];
  const connection = {
    getTransceivers: () => transceivers,
    addTransceiver: (kind, options) => {
      assert.equal(options.direction, 'recvonly');
      transceivers.push({ receiver: { track: { kind } } });
    },
  };
  ensureReceiveSlots(connection);
  ensureReceiveSlots(connection);
  assert.deepEqual(transceivers.map(item => item.receiver.track.kind), ['audio', 'video']);
});
