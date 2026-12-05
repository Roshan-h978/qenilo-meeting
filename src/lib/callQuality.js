// Keeps calls smooth on any network: every couple of seconds each connection is measured (round trip,
// packet loss, jitter, estimated bandwidth) and the video sent over it is tuned to fit. Voice always goes first.

export const MIN_VIDEO_BITRATE = 120_000;
const STEP_DOWN = 0.6;
const STEP_UP = 1.3;
const GOOD_SAMPLES_BEFORE_RAISING = 2;

/** The most camera video worth sending to one person. Every extra person in the call adds another upload. */
export function cameraCap(peerCount) {
  if (peerCount <= 1) return 1_500_000;
  if (peerCount <= 2) return 900_000;
  if (peerCount <= 4) return 600_000;
  return 350_000;
}

/** Shared screens need sharp text more than smooth motion, so they get a bigger share. */
export function screenCap(peerCount) {
  if (peerCount <= 2) return 2_500_000;
  if (peerCount <= 4) return 1_500_000;
  return 900_000;
}

/** good / fair / poor from what was measured, or unknown before there is anything to go on. */
export function rateConnection({ rtt = null, loss = null, jitter = null } = {}) {
  if (rtt == null && loss == null) return 'unknown';
  if ((loss ?? 0) >= 0.08 || (rtt ?? 0) >= 0.6) return 'poor';
  if ((loss ?? 0) >= 0.02 || (rtt ?? 0) >= 0.3 || (jitter ?? 0) >= 0.05) return 'fair';
  return 'good';
}

/** Cuts quickly when the line struggles and climbs back slowly, so the picture doesn't keep pumping. */
export function nextVideoBitrate({ current, cap, quality, goodStreak = 0, available = null }) {
  let next = current ?? cap;
  if (quality === 'poor') next *= STEP_DOWN;
  else if (quality === 'good' && goodStreak >= GOOD_SAMPLES_BEFORE_RAISING) next *= STEP_UP;
  // On a healthy line the browser's own estimate is still ramping up, so only lean on it when trouble shows.
  if (available && quality !== 'good') next = Math.min(next, available * 0.85);
  return Math.round(Math.max(MIN_VIDEO_BITRATE, Math.min(cap, next)));
}

/** Sending fewer pixels keeps a low bitrate looking clean instead of blocky. */
export function resolutionScaleFor(bitrate) {
  if (bitrate >= 700_000) return 1;
  if (bitrate >= 380_000) return 1.5;
  if (bitrate >= 200_000) return 2;
  return 3;
}

/** The middle of the last few ratings, so one bad moment doesn't flash a warning. */
export function steadyQuality(history) {
  const known = history.filter(level => level !== 'unknown');
  if (!known.length) return 'unknown';
  const rank = { good: 0, fair: 1, poor: 2 };
  const sorted = [...known].sort((a, b) => rank[a] - rank[b]);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/**
 * Pulls round trip, loss, jitter and bandwidth out of an RTCStatsReport. `previous` holds the last packet
 * counters so loss is measured over the latest interval, not the whole call.
 */
export function summarizeStats(report, previous = {}) {
  const entries = [];
  report.forEach(entry => entries.push(entry));
  const transport = entries.find(entry => entry.type === 'transport' && entry.selectedCandidatePairId);
  const pair = (transport && entries.find(entry => entry.id === transport.selectedCandidatePairId))
    || entries.find(entry => entry.type === 'candidate-pair' && entry.nominated && entry.state === 'succeeded');

  let rtt = typeof pair?.currentRoundTripTime === 'number' ? pair.currentRoundTripTime : null;
  const available = typeof pair?.availableOutgoingBitrate === 'number' ? pair.availableOutgoingBitrate : null;
  let loss = null;
  let jitter = null;
  const counters = {};

  for (const entry of entries) {
    // What the other side reports about the media we send them.
    if (entry.type === 'remote-inbound-rtp') {
      if (typeof entry.fractionLost === 'number') loss = Math.max(loss ?? 0, entry.fractionLost);
      if (rtt == null && typeof entry.roundTripTime === 'number') rtt = entry.roundTripTime;
    }
    // What we receive from them.
    if (entry.type === 'inbound-rtp' && typeof entry.packetsReceived === 'number') {
      counters[entry.id] = { received: entry.packetsReceived, lost: entry.packetsLost || 0 };
      const before = previous[entry.id];
      if (before) {
        const received = entry.packetsReceived - before.received;
        const lost = Math.max(0, (entry.packetsLost || 0) - before.lost);
        if (received + lost > 20) loss = Math.max(loss ?? 0, lost / (received + lost));
      }
      if (entry.kind === 'audio' && typeof entry.jitter === 'number') jitter = Math.max(jitter ?? 0, entry.jitter);
    }
  }
  return { rtt, loss, jitter, available, counters };
}

// Senders whose browser rejects or ignores degradationPreference, so it isn't retried every round.
const noDegradation = new WeakSet();

/** Changes a sender's encoding only when something actually differs. Returns true when it was applied. */
export async function tuneSender(sender, { kind, isScreen = false, maxBitrate, scale = 1 }) {
  if (!sender?.track || typeof sender.getParameters !== 'function') return false;
  const params = sender.getParameters();
  // Before the first negotiation finishes there is nothing to tune yet; the next round tries again.
  if (!params.encodings?.length) return false;
  const encoding = params.encodings[0];
  const wanted = kind === 'audio'
    ? { priority: 'high', networkPriority: 'high' }
    : {
      priority: isScreen ? 'medium' : 'low',
      networkPriority: isScreen ? 'medium' : 'low',
      maxBitrate,
      scaleResolutionDownBy: isScreen ? 1 : scale,
    };
  const degradation = kind === 'video' && !noDegradation.has(sender) ? (isScreen ? 'maintain-resolution' : 'maintain-framerate') : undefined;
  const changed = Object.entries(wanted).some(([key, value]) => encoding[key] !== value)
    || (degradation && params.degradationPreference !== degradation);
  if (!changed) return false;
  Object.assign(encoding, wanted);
  if (degradation) params.degradationPreference = degradation;
  try {
    await sender.setParameters(params);
    if (degradation && sender.getParameters().degradationPreference !== degradation) noDegradation.add(sender);
    return true;
  } catch {
    if (!degradation) return false;
    noDegradation.add(sender);
    delete params.degradationPreference;
    try { await sender.setParameters(params); return true; } catch { return false; }
  }
}
