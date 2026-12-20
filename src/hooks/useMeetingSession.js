import { useCallback, useEffect, useRef, useState } from 'react';

const emptyOutcomes = () => ({ notes: '', decisions: [], actions: [] });

// Ask for a sharp, front-facing picture. Without these hints many browsers pick 640x480, which looks soft
// and badly proportioned once it is scaled up to fill a large tile.
export const CAMERA_CONSTRAINTS = {
  width: { ideal: 1280 },
  height: { ideal: 720 },
  aspectRatio: { ideal: 16 / 9 },
  frameRate: { ideal: 30, max: 30 },
  facingMode: 'user',
};

function readHistory() {
  try {
    const value = JSON.parse(window.localStorage.getItem('qenilo-meeting-history') || '[]');
    return Array.isArray(value) ? value
      .filter(item => item?.title && item?.startedAt)
      .map(item => ({
        id: item.id || crypto.randomUUID(),
        title: item.title,
        startedAt: item.startedAt,
        durationSeconds: Number.isFinite(item.durationSeconds) ? item.durationSeconds : 0,
        outcomes: {
          notes: item.outcomes?.notes || '',
          decisions: Array.isArray(item.outcomes?.decisions) ? item.outcomes.decisions : [],
          actions: Array.isArray(item.outcomes?.actions) ? item.outcomes.actions : [],
        },
      })) : [];
  } catch {
    return [];
  }
}

export function formatElapsed(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${minutes}:${rest}` : `${minutes}:${rest}`;
}

export default function useMeetingSession({ settings, active, onToast }) {
  const [history, setHistory] = useState(readHistory);
  const [title, setTitle] = useState('');
  // Only the start time is state. The ticking clock lives in its own small component, so the whole app
  // no longer re-renders every second during a call.
  const [startedAt, setStartedAt] = useState(Date.now());
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [shareActive, setShareActive] = useState(false);
  const [localStream, setLocalStream] = useState(null);
  const [screenStream, setScreenStream] = useState(null);
  const [outcomes, setOutcomes] = useState(emptyOutcomes);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const mediaChoiceRef = useRef({ micOn: true, cameraOn: true });
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    try { window.localStorage.setItem('qenilo-meeting-history', JSON.stringify(history)); } catch { /* Browser storage can be disabled. */ }
  }, [history]);

  const audioConstraints = useCallback(() => ({
    noiseSuppression: settings.noiseSuppression,
    echoCancellation: settings.echoCancellation,
    autoGainControl: settings.autoGainControl,
  }), [settings.noiseSuppression, settings.echoCancellation, settings.autoGainControl]);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    const releaseStreams = () => {
      localStreamRef.current?.getTracks().forEach(track => track.stop());
      screenStreamRef.current?.getTracks().forEach(track => track.stop());
      localStreamRef.current = null;
      screenStreamRef.current = null;
      setLocalStream(null);
      setScreenStream(null);
      setShareActive(false);
    };
    const { micOn: wantMic, cameraOn: wantCamera } = mediaChoiceRef.current;
    // JoinPage already obtained and previewed the camera. Reuse it and request only any missing
    // microphone track so video can start without reopening the camera after the room request.
    const existingTracks = localStreamRef.current?.getTracks().filter(track => track.readyState === 'live') || [];
    const hasAudio = existingTracks.some(track => track.kind === 'audio');
    const hasVideo = existingTracks.some(track => track.kind === 'video');
    if ((!wantMic || hasAudio) && (!wantCamera || hasVideo)) return releaseStreams;
    if (!wantMic && !wantCamera) return releaseStreams;
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast('This browser does not support camera and microphone access');
      setMicOn(false);
      setCameraOn(false);
      return releaseStreams;
    }
    navigator.mediaDevices.getUserMedia({ audio: wantMic && !hasAudio ? audioConstraints() : false, video: wantCamera && !hasVideo ? CAMERA_CONSTRAINTS : false })
      .then(stream => {
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        const combined = new MediaStream([...existingTracks, ...stream.getTracks()]);
        localStreamRef.current = combined;
        setLocalStream(combined);
      })
      .catch(() => {
        if (cancelled) return;
        onToast('Allow camera and microphone access in your browser to use those devices');
        if (wantMic && !hasAudio) setMicOn(false);
        if (wantCamera && !hasVideo) setCameraOn(false);
      });
    return () => {
      cancelled = true;
      releaseStreams();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const start = (meetingTitle, savedOutcomes, media) => {
    const nextTitle = (meetingTitle || '').trim();
    if (!nextTitle) {
      onToast('Add a meeting title to continue');
      return false;
    }
    const choice = {
      micOn: media?.micOn ?? settings.microphoneOn,
      cameraOn: media?.cameraOn ?? settings.cameraOn,
    };
    mediaChoiceRef.current = choice;
    const suppliedStream = typeof MediaStream !== 'undefined' && media?.stream instanceof MediaStream ? media.stream : null;
    localStreamRef.current = suppliedStream;
    setLocalStream(suppliedStream);
    setTitle(nextTitle);
    setStartedAt(Date.now());
    setMicOn(choice.micOn);
    setCameraOn(choice.cameraOn);
    setOutcomes(savedOutcomes ? {
      notes: savedOutcomes.notes || '',
      decisions: Array.isArray(savedOutcomes.decisions) ? savedOutcomes.decisions : [],
      actions: Array.isArray(savedOutcomes.actions) ? savedOutcomes.actions : [],
    } : emptyOutcomes());
    return true;
  };

  /** Turns the mic or camera on or off. `force` sets a state instead of toggling. */
  const setMediaEnabled = async (kind, force) => {
    const isVideo = kind === 'video';
    const currentlyOn = isVideo ? cameraOn : micOn;
    const next = typeof force === 'boolean' ? force : !currentlyOn;
    const setEnabled = isVideo ? setCameraOn : setMicOn;
    const existingTrack = localStreamRef.current?.getTracks().find(track => track.kind === kind && track.readyState === 'live');
    if (!next) {
      if (existingTrack) {
        if (isVideo) {
          // Stop the camera completely, like Google Meet, so its light goes off.
          existingTrack.stop();
          localStreamRef.current.removeTrack(existingTrack);
          const rest = new MediaStream(localStreamRef.current.getTracks());
          localStreamRef.current = rest;
          setLocalStream(rest);
        } else {
          existingTrack.enabled = false;
        }
      }
      setEnabled(false);
      return true;
    }
    if (existingTrack) {
      existingTrack.enabled = true;
      setEnabled(true);
      return true;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
      const newStream = await navigator.mediaDevices.getUserMedia(isVideo ? { video: CAMERA_CONSTRAINTS, audio: false } : { audio: audioConstraints(), video: false });
      if (!activeRef.current) {
        newStream.getTracks().forEach(track => track.stop());
        return false;
      }
      const currentTracks = localStreamRef.current?.getTracks().filter(track => track.readyState === 'live') || [];
      const combined = new MediaStream([...currentTracks, ...newStream.getTracks()]);
      localStreamRef.current = combined;
      setLocalStream(combined);
      setEnabled(true);
      return true;
    } catch {
      onToast(`Allow ${isVideo ? 'camera' : 'microphone'} access in your browser to turn it on`);
      return false;
    }
  };

  const stopScreenShare = () => {
    screenStreamRef.current?.getTracks().forEach(track => track.stop());
    screenStreamRef.current = null;
    setScreenStream(null);
    setShareActive(false);
  };

  const toggleScreenShare = async () => {
    if (screenStreamRef.current) {
      stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onToast('Screen sharing is not supported in this browser');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
      if (!activeRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      // Tells the encoder to keep text sharp rather than motion smooth when the network gets tight.
      for (const track of stream.getVideoTracks()) if ('contentHint' in track) track.contentHint = 'detail';
      screenStreamRef.current = stream;
      setScreenStream(stream);
      setShareActive(true);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (screenStreamRef.current !== stream) return;
        screenStreamRef.current = null;
        setScreenStream(null);
        setShareActive(false);
      }, { once: true });
    } catch {
      onToast('Screen sharing was cancelled');
    }
  };

  const addDecision = (text) => setOutcomes(current => ({
    ...current,
    decisions: [...current.decisions, { id: crypto.randomUUID(), text }],
  }));

  const addAction = (text, owner) => setOutcomes(current => ({
    ...current,
    actions: [...current.actions, { id: crypto.randomUUID(), text, owner, done: false }],
  }));

  const copyOutcomes = async () => {
    const lines = [`# ${title} — meeting outcomes`, '', '## Notes', outcomes.notes || 'No notes added.', '', '## Decisions', ...(outcomes.decisions.length ? outcomes.decisions.map(item => `- ${item.text}`) : ['- None recorded']), '', '## Action items', ...(outcomes.actions.length ? outcomes.actions.map(item => `- [${item.done ? 'x' : ' '}] ${item.text}${item.owner ? ` — ${item.owner}` : ''}`) : ['- None recorded'])];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      onToast('Meeting outcomes copied');
    } catch {
      onToast('Clipboard access is unavailable in this browser');
    }
  };

  const finish = () => {
    if (!title) return;
    const finishedAt = Date.now();
    const sessionStartedAt = Math.min(startedAt, finishedAt);
    setHistory(items => [{
      id: crypto.randomUUID(),
      title,
      startedAt: new Date(sessionStartedAt).toISOString(),
      durationSeconds: Math.max(0, Math.floor((finishedAt - sessionStartedAt) / 1000)),
      outcomes,
    }, ...items].slice(0, 100));
    setTitle('');
  };

  const updateDecision = (id, change) => setOutcomes(current => ({ ...current, decisions: change(current.decisions, id) }));
  const updateAction = (id, change) => setOutcomes(current => ({ ...current, actions: change(current.actions, id) }));

  return {
    history, title, startedAt, micOn, cameraOn, localStream, screenStream, shareActive, outcomes,
    start,
    finish,
    setMediaEnabled,
    toggleScreenShare,
    stopScreenShare,
    addDecision,
    addAction,
    copyOutcomes,
    removeFromHistory: id => setHistory(items => items.filter(item => item.id !== id)),
    setNotes: notes => setOutcomes(current => ({ ...current, notes })),
    removeDecision: id => updateDecision(id, (items, key) => items.filter(item => item.id !== key)),
    toggleAction: id => updateAction(id, (items, key) => items.map(item => item.id === key ? { ...item, done: !item.done } : item)),
    removeAction: id => updateAction(id, (items, key) => items.filter(item => item.id !== key)),
  };
}
