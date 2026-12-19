// Keep a stable stream ID while cameras are stopped and restarted.
export function syncStreamTracks(stream, tracks) {
  const live = tracks.filter(track => track.readyState === 'live');
  const ids = new Set(live.map(track => track.id));
  for (const track of stream.getTracks()) if (!ids.has(track.id)) stream.removeTrack(track);
  const present = new Set(stream.getTracks().map(track => track.id));
  for (const track of live) if (!present.has(track.id)) {
    stream.addTrack(track);
    present.add(track.id);
  }
}

// A browser may expose audio and video in separate streams. Prefer the camera
// stream that actually contains video, and keep screen sharing separate.
export function cameraStreamFor(streams, state = {}) {
  const candidates = streams.filter(item => item.streamId !== state.screenStreamId);
  const hasVideo = item => item.stream.getVideoTracks().some(track => track.readyState === 'live');
  return candidates.find(item => item.streamId === state.cameraStreamId && hasVideo(item))
    || candidates.find(hasVideo)
    || candidates.find(item => item.streamId === state.cameraStreamId)
    || candidates[0];
}
/** Reserve receive slots even when the caller joins with both devices off. */
export function ensureReceiveSlots(connection) {
  const kinds = new Set(connection.getTransceivers().map(transceiver => transceiver.receiver.track.kind));
  for (const kind of ['audio', 'video']) {
    if (!kinds.has(kind)) connection.addTransceiver(kind, { direction: 'recvonly' });
  }
}
