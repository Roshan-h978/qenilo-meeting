import { useEffect, useRef, useState } from 'react';
import { api, openSocket } from '../lib/api.js';
import { ensureReceiveSlots, syncStreamTracks } from '../lib/rtcMedia.js';
import { cameraCap, nextVideoBitrate, rateConnection, resolutionScaleFor, screenCap, steadyQuality, summarizeStats, tuneSender } from '../lib/callQuality.js';

// How often each connection is measured and its video re-tuned.
const ADAPT_INTERVAL_MS = 2000;

const FALLBACK_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export const REACTIONS = ['👍', '❤️', '😂', '😮', '👏', '🎉'];

const sameState = (a = {}, b = {}) => ['micOn', 'cameraOn', 'handRaised', 'sharing', 'screenStreamId', 'cameraStreamId'].every(key => a[key] === b[key]);

/**
 * WebRTC mesh for one meeting room, plus the room's live state: who is here, their mic/camera/hand state,
 * chat, reactions and the host's controls.
 */
export default function useRealtimeRoom({ room, user, active, localStream, screenStream, localState, onToast, onHostCommand, onRemoved, onEnded }) {
  const socketRef = useRef(null);
  const peersRef = useRef(new Map());
  // Camera and microphone always travel in one stream with a fixed id, so turning the camera off and on
  // again does not make a second tile appear for everyone else.
  const cameraOutRef = useRef(null);
  const mediaRef = useRef({ localStream, screenStream });
  const localStateRef = useRef(localState);
  const callbacksRef = useRef({ onToast, onHostCommand, onRemoved, onEnded });
  const [participants, setParticipants] = useState([]);
  const [remoteStreams, setRemoteStreams] = useState([]);
  const [peerStates, setPeerStates] = useState({});
  const [peerQuality, setPeerQuality] = useState({});
  const [messages, setMessages] = useState([]);
  const [reactions, setReactions] = useState([]);
  const [status, setStatus] = useState('offline');
  const [relayAvailable, setRelayAvailable] = useState(false);
  const [hostId, setHostId] = useState(room?.host?.id ?? null);
  const [roomState, setRoomState] = useState({ isLocked: false, micsLocked: false, camerasLocked: false });

  callbacksRef.current = { onToast, onHostCommand, onRemoved, onEnded };
  if (!cameraOutRef.current && typeof MediaStream !== 'undefined') cameraOutRef.current = new MediaStream();

  const send = message => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify(message));
      return true;
    }
    return false;
  };

  const sendState = () => send({ type: 'state', ...localStateRef.current, cameraStreamId: cameraOutRef.current?.id ?? null });

  const syncPeerTracks = peer => {
    const { localStream: camera, screenStream: screen } = mediaRef.current;
    if (cameraOutRef.current) syncStreamTracks(cameraOutRef.current, camera?.getTracks() || []);
    const wanted = new Map();
    for (const track of camera?.getTracks() || []) if (track.readyState === 'live') wanted.set(track.id, { track, stream: cameraOutRef.current });
    for (const track of screen?.getTracks() || []) if (track.readyState === 'live') wanted.set(track.id, { track, stream: screen });
    for (const [trackId, sender] of peer.senders) {
      if (wanted.has(trackId)) continue;
      try { peer.connection.removeTrack(sender); } catch { /* closed connection */ }
      peer.senders.delete(trackId);
    }
    for (const [trackId, { track, stream }] of wanted) {
      if (peer.senders.has(trackId)) continue;
      try { peer.senders.set(trackId, peer.connection.addTrack(track, stream)); } catch { /* closed connection */ }
    }
  };

  useEffect(() => {
    mediaRef.current = { localStream, screenStream };
    if (cameraOutRef.current) syncStreamTracks(cameraOutRef.current, localStream?.getTracks() || []);
    for (const peer of peersRef.current.values()) syncPeerTracks(peer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localStream, screenStream]);

  // Tell everyone when this participant's mic, camera, hand or screen share changes.
  useEffect(() => {
    const previous = localStateRef.current;
    localStateRef.current = localState;
    if (!sameState(previous, localState)) sendState();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localState?.micOn, localState?.cameraOn, localState?.handRaised, localState?.sharing, localState?.screenStreamId]);

  useEffect(() => {
    if (!active || !room?.code) {
      setStatus('offline');
      setRelayAvailable(false);
      setParticipants([]);
      setRemoteStreams([]);
      setPeerStates({});
      setPeerQuality({});
      setMessages([]);
      setReactions([]);
      return undefined;
    }

    let disposed = false;
    let finished = false;
    let heartbeatTimer;
    let reconnectTimer;
    let credentialRefreshTimer;
    let reconnectAttempts = 0;
    let refreshAttempts = 0;
    let lastHeartbeatAckAt = 0;
    let adaptTimer;
    let adapting = false;
    let rtcConfiguration = { iceServers: FALLBACK_ICE_SERVERS };
    let socket;
    const peerConnections = peersRef.current;
    const socketPath = `/ws/rooms/${encodeURIComponent(room.code)}/`;
    setStatus('configuring');
    setHostId(room.host?.id ?? null);
    setRoomState({ isLocked: Boolean(room.isLocked), micsLocked: Boolean(room.micsLocked), camerasLocked: Boolean(room.camerasLocked) });
    setParticipants((room.participants || []).filter(person => person.isPresent !== false).map(person => ({ ...person, isLocal: person.userId === user?.id })));

    const toast = text => callbacksRef.current.onToast?.(text);
    const nameOf = userId => peerNames.get(userId) || 'A participant';
    const peerNames = new Map();

    const updatePeerStatus = (userId, connectionStatus) => {
      setParticipants(current => current.map(person => person.userId === userId ? { ...person, connectionStatus } : person));
    };

    const restartPeer = (userId, peer) => {
      if (disposed || peer.connection.signalingState === 'closed') return;
      const now = Date.now();
      if (now - peer.lastRestartAt < 4000) return;
      peer.lastRestartAt = now;
      updatePeerStatus(userId, 'reconnecting');
      try { peer.connection.restartIce(); } catch { updatePeerStatus(userId, 'failed'); }
    };

    const restartAllPeers = () => {
      for (const [userId, peer] of peerConnections) restartPeer(userId, peer);
    };

    const dropRemoteStream = streamId => setRemoteStreams(current => current.filter(item => item.streamId !== streamId));

    // `attachTracks: false` is for answering someone's first offer: the tracks are added after their offer is
    // applied, so they ride on the offered slots and the answer carries them in a single round trip.
    const createPeer = (userId, { attachTracks = true } = {}) => {
      const existing = peerConnections.get(userId);
      if (existing) return existing;

      const connection = new RTCPeerConnection({ ...rtcConfiguration, bundlePolicy: 'max-bundle', iceCandidatePoolSize: 2 });
      const peer = {
        connection,
        polite: Number(user?.id) > Number(userId),
        makingOffer: false,
        needsNegotiation: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        pendingCandidates: [],
        senders: new Map(),
        lastRestartAt: 0,
        disconnectTimer: null,
        statsCounters: {},
        qualityHistory: [],
        goodStreak: 0,
        bitrates: new Map(),
        signalQueue: Promise.resolve(),
        fallbackStream: null,
      };
      peerConnections.set(userId, peer);

      connection.onicecandidate = event => {
        if (event.candidate) send({ type: 'ice_candidate', targetUserId: userId, payload: event.candidate.toJSON() });
      };
      connection.ontrack = event => {
        if (!event.streams[0]) {
          peer.fallbackStream ||= new MediaStream();
          if (!peer.fallbackStream.getTracks().some(track => track.id === event.track.id)) peer.fallbackStream.addTrack(event.track);
        }
        const stream = event.streams[0] || peer.fallbackStream;
        const refresh = () => {
          if (!stream.getTracks().length) {
            dropRemoteStream(stream.id);
            return;
          }
          // A new object each time so tiles notice that the stream gained or lost a track.
          setRemoteStreams(current => {
            const item = { userId, streamId: stream.id, stream, version: (current.find(entry => entry.streamId === stream.id)?.version || 0) + 1 };
            const index = current.findIndex(entry => entry.streamId === stream.id);
            return index === -1 ? [...current, item] : current.map((entry, position) => position === index ? item : entry);
          });
        };
        stream.onremovetrack = refresh;
        stream.onaddtrack = refresh;
        event.track.onended = refresh;
        // A remote track starts "muted" until its first frames arrive: show the face the moment they do.
        event.track.onunmute = refresh;
        event.track.onmute = refresh;
        refresh();
      };
      connection.onconnectionstatechange = () => updatePeerStatus(userId, connection.connectionState);
      connection.oniceconnectionstatechange = () => {
        const state = connection.iceConnectionState;
        if (state === 'connected' || state === 'completed') {
          if (peer.disconnectTimer) window.clearTimeout(peer.disconnectTimer);
          peer.disconnectTimer = null;
          peer.lastRestartAt = 0;
          updatePeerStatus(userId, 'connected');
        } else if (state === 'failed') {
          restartPeer(userId, peer);
        } else if (state === 'disconnected' && !peer.disconnectTimer) {
          peer.disconnectTimer = window.setTimeout(() => {
            peer.disconnectTimer = null;
            if (connection.iceConnectionState === 'disconnected') restartPeer(userId, peer);
          }, 2000);
        }
      };
      const negotiate = async () => {
        if (disposed || connection.signalingState === 'closed') return;
        if (peer.makingOffer || connection.signalingState !== 'stable') {
          peer.needsNegotiation = true;
          return;
        }
        peer.needsNegotiation = false;
        try {
          peer.makingOffer = true;
          await connection.setLocalDescription();
          send({ type: connection.localDescription.type, targetUserId: userId, payload: connection.localDescription.toJSON() });
        } catch {
          updatePeerStatus(userId, 'failed');
        } finally {
          peer.makingOffer = false;
          if (peer.needsNegotiation && connection.signalingState === 'stable') queueMicrotask(negotiate);
        }
      };
      connection.onnegotiationneeded = () => {
        peer.needsNegotiation = true;
        void negotiate();
      };
      connection.onsignalingstatechange = () => {
        if (peer.needsNegotiation && !peer.makingOffer && connection.signalingState === 'stable') void negotiate();
      };

      if (attachTracks) {
        syncPeerTracks(peer);
        // An offer is still needed when the newcomer has no local media tracks.
        ensureReceiveSlots(connection);
      }
      updatePeerStatus(userId, 'connecting');
      return peer;
    };

    // Measures every connection and fits the video sent over it to what that line can carry right now.
    const adaptConnections = async () => {
      if (adapting || disposed) return;
      adapting = true;
      try {
        const peerCount = peerConnections.size;
        const screenTrackIds = new Set((mediaRef.current.screenStream?.getTracks() || []).map(track => track.id));
        const levels = {};
        for (const [userId, peer] of peerConnections) {
          const connection = peer.connection;
          if (connection.connectionState !== 'connected') continue;
          let report;
          try { report = await connection.getStats(); } catch { continue; }
          if (disposed) return;
          const stats = summarizeStats(report, peer.statsCounters);
          peer.statsCounters = stats.counters;
          const quality = rateConnection(stats);
          peer.qualityHistory = [...peer.qualityHistory, quality].slice(-3);
          peer.goodStreak = quality === 'good' ? peer.goodStreak + 1 : 0;
          levels[userId] = steadyQuality(peer.qualityHistory);
          for (const sender of connection.getSenders()) {
            const track = sender.track;
            if (!track) continue;
            if (track.kind === 'audio') { tuneSender(sender, { kind: 'audio' }); continue; }
            const isScreen = screenTrackIds.has(track.id);
            const cap = isScreen ? screenCap(peerCount) : cameraCap(peerCount);
            const bitrate = nextVideoBitrate({ current: peer.bitrates.get(track.id), cap, quality, goodStreak: peer.goodStreak, available: stats.available });
            peer.bitrates.set(track.id, bitrate);
            tuneSender(sender, { kind: 'video', isScreen, maxBitrate: bitrate, scale: resolutionScaleFor(bitrate) });
          }
        }
        setPeerQuality(current => {
          const keys = Object.keys(levels);
          return keys.length === Object.keys(current).length && keys.every(key => current[key] === levels[key]) ? current : levels;
        });
      } finally {
        adapting = false;
      }
    };
    adaptTimer = window.setInterval(adaptConnections, ADAPT_INTERVAL_MS);

    const removePeer = userId => {
      const peer = peerConnections.get(userId);
      if (peer?.disconnectTimer) window.clearTimeout(peer.disconnectTimer);
      peer?.connection.close();
      peerConnections.delete(userId);
      setRemoteStreams(current => current.filter(item => item.userId !== userId));
      setParticipants(current => current.filter(person => person.userId !== userId));
      setPeerStates(current => {
        if (!(userId in current)) return current;
        const next = { ...current };
        delete next[userId];
        return next;
      });
    };

    const handleSignal = async message => {
      const peer = createPeer(message.fromUserId, { attachTracks: false });
      const connection = peer.connection;
      try {
        if (message.type === 'offer' || message.type === 'answer') {
          const readyForOffer = !peer.makingOffer && (connection.signalingState === 'stable' || peer.isSettingRemoteAnswerPending);
          const offerCollision = message.type === 'offer' && !readyForOffer;
          peer.ignoreOffer = !peer.polite && offerCollision;
          if (peer.ignoreOffer) return;

          peer.isSettingRemoteAnswerPending = message.type === 'answer';
          await connection.setRemoteDescription(message.payload);
          peer.isSettingRemoteAnswerPending = false;
          for (const candidate of peer.pendingCandidates.splice(0)) {
            // A candidate from a superseded offer must not prevent sending the answer.
            try { await connection.addIceCandidate(candidate); } catch { /* stale ICE generation */ }
          }
          if (message.type === 'offer') syncPeerTracks(peer);

          if (message.type === 'offer') {
            await connection.setLocalDescription();
            send({ type: connection.localDescription.type, targetUserId: message.fromUserId, payload: connection.localDescription.toJSON() });
          }
          return;
        }

        if (message.type === 'ice_candidate') {
          if (!message.payload) return;
          if (connection.remoteDescription) await connection.addIceCandidate(message.payload);
          else peer.pendingCandidates.push(message.payload);
        }
      } catch {
        if (message.type !== 'ice_candidate' || !peer.ignoreOffer) {
          updatePeerStatus(message.fromUserId, 'failed');
          toast(`Could not connect to ${nameOf(message.fromUserId)}.`);
        }
      }
    };

    const queueSignal = message => {
      const peer = createPeer(message.fromUserId, { attachTracks: false });
      peer.signalQueue = peer.signalQueue.then(() => {
        if (!disposed && peerConnections.get(message.fromUserId) === peer) return handleSignal(message);
        return undefined;
      }).catch(() => { updatePeerStatus(message.fromUserId, 'failed'); });
    };

    const finishWith = callback => {
      if (finished) return;
      finished = true;
      disposed = true;
      callback?.();
    };

    const handleMessage = message => {
      switch (message.type) {
        case 'ready': {
          setStatus('connected');
          if (message.hostId !== undefined) setHostId(message.hostId);
          if (message.room) setRoomState(message.room);
          for (const person of message.participants || []) peerNames.set(person.userId, person.username);
          setParticipants([
            { userId: message.userId, username: user?.username || 'You', isHost: message.userId === message.hostId, isLocal: true },
            ...(message.participants || []).map(person => ({ ...person, isLocal: false })),
          ]);
          for (const person of message.participants || []) createPeer(person.userId);
          sendState();
          break;
        }
        case 'heartbeat_ack':
          lastHeartbeatAckAt = Date.now();
          break;
        case 'peer_joined':
          if (message.userId === user?.id) return;
          peerNames.set(message.userId, message.username);
          setParticipants(current => current.some(person => person.userId === message.userId)
            ? current
            : [...current, { userId: message.userId, username: message.username || 'Participant', isHost: false, isLocal: false }]);
          // The newcomer sends the offer; answering it (in handleSignal) avoids both sides offering at once.
          // Let the newcomer know this participant's mic, camera and hand state.
          sendState();
          break;
        case 'peer_disconnected':
          if (message.userId === user?.id) return;
          if (message.removed) toast(`${nameOf(message.userId)} was removed from the meeting`);
          removePeer(message.userId);
          break;
        case 'peer_state': {
          const { type: _type, userId, ...state } = message;
          setPeerStates(current => sameState(current[userId], { ...current[userId], ...state }) ? current : { ...current, [userId]: { ...current[userId], ...state } });
          break;
        }
        case 'offer':
        case 'answer':
        case 'ice_candidate':
          queueSignal(message);
          break;
        case 'chat_message':
          setMessages(current => [...current, message].slice(-200));
          break;
        case 'reaction': {
          const id = crypto.randomUUID();
          // Each sticker rises from a random spot near the bottom with its own sway, so several at once don't stack.
          const float = { left: 8 + Math.random() * 64, sway: (Math.random() < 0.5 ? -1 : 1) * (10 + Math.random() * 22), duration: 3600 + Math.random() * 1200 };
          setReactions(current => [...current, { id, emoji: message.emoji, username: message.userId === user?.id ? 'You' : message.username, ...float }].slice(-20));
          window.setTimeout(() => setReactions(current => current.filter(item => item.id !== id)), float.duration + 100);
          break;
        }
        case 'room_state':
          setRoomState({ isLocked: Boolean(message.isLocked), micsLocked: Boolean(message.micsLocked), camerasLocked: Boolean(message.camerasLocked) });
          break;
        case 'host_command':
          if (message.action === 'remove') {
            finishWith(() => callbacksRef.current.onRemoved?.());
            return;
          }
          callbacksRef.current.onHostCommand?.(message.action, message);
          break;
        case 'meeting_ended':
          finishWith(() => callbacksRef.current.onEnded?.());
          break;
        case 'error':
          toast(message.detail);
          break;
        default:
          break;
      }
    };

    const connectSocket = async () => {
      if (disposed) return;
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      let opened;
      try {
        opened = await openSocket(socketPath);
      } catch {
        // No valid session right now; try again shortly (the app returns to sign-in if it has ended).
        if (!disposed) {
          setStatus('reconnecting');
          reconnectTimer = window.setTimeout(() => { reconnectTimer = null; connectSocket(); }, 5000);
        }
        return;
      }
      if (disposed) {
        opened.close();
        return;
      }
      socket = opened;
      socketRef.current = socket;
      socket.onopen = () => {
        if (disposed) return;
        reconnectAttempts = 0;
        lastHeartbeatAckAt = Date.now();
        setStatus('connected');
        socket.send(JSON.stringify({ type: 'heartbeat' }));
        if (heartbeatTimer) window.clearInterval(heartbeatTimer);
        heartbeatTimer = window.setInterval(() => {
          if (socket.readyState !== WebSocket.OPEN) return;
          if (Date.now() - lastHeartbeatAckAt > 75000) {
            socket.close(4000, 'Heartbeat timeout');
            return;
          }
          socket.send(JSON.stringify({ type: 'heartbeat' }));
        }, 30000);
        if (peerConnections.size) restartAllPeers();
      };
      const scheduleReconnect = () => {
        if (disposed || reconnectTimer) return;
        setStatus('reconnecting');
        if (heartbeatTimer) window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
        const delay = Math.min(15000, 1000 * (2 ** reconnectAttempts++)) + Math.random() * 500;
        reconnectTimer = window.setTimeout(() => { reconnectTimer = null; connectSocket(); }, delay);
      };
      socket.onclose = event => {
        if (disposed) return;
        // 4403: no longer a member (removed, or the meeting ended while offline). 4410: removed by the host.
        if (event.code === 4410) { finishWith(() => callbacksRef.current.onRemoved?.()); return; }
        if (event.code === 4403) { finishWith(() => callbacksRef.current.onEnded?.()); return; }
        scheduleReconnect();
      };
      socket.onerror = () => { if (!disposed) socket.close(); };
      socket.onmessage = event => {
        if (disposed) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        handleMessage(message);
      };
    };

    const refreshIceConfiguration = async () => {
      try {
        const config = await api('/api/rooms/ice-config/');
        if (disposed) return;
        rtcConfiguration = { iceServers: config.iceServers?.length ? config.iceServers : FALLBACK_ICE_SERVERS };
        setRelayAvailable(Boolean(config.turnEnabled));
        // The socket can connect while relay credentials are being fetched.
        // Apply them to any peers that were created during that time.
        for (const peer of peerConnections.values()) {
          try { peer.connection.setConfiguration(rtcConfiguration); } catch { /* closed peer */ }
        }
        if (config.turnEnabled) restartAllPeers();
        refreshAttempts = 0;
        if (config.credentialExpiresAt) {
          const refreshIn = Math.max(60000, config.credentialExpiresAt * 1000 - Date.now() - 60000);
          credentialRefreshTimer = window.setTimeout(async () => {
            await refreshIceConfiguration();
            if (!disposed) {
              for (const peer of peerConnections.values()) {
                try { peer.connection.setConfiguration(rtcConfiguration); } catch { /* closed peer */ }
              }
              restartAllPeers();
            }
          }, refreshIn);
        }
      } catch {
        if (disposed) return;
        setRelayAvailable(false);
        const retryIn = Math.min(60000, 5000 * (2 ** refreshAttempts++));
        credentialRefreshTimer = window.setTimeout(refreshIceConfiguration, retryIn);
      }
    };

    const handleOnline = () => {
      if (!socketRef.current || socketRef.current.readyState >= WebSocket.CLOSING) connectSocket();
      restartAllPeers();
    };
    window.addEventListener('online', handleOnline);
    refreshIceConfiguration();
    connectSocket();

    return () => {
      disposed = true;
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (credentialRefreshTimer) window.clearTimeout(credentialRefreshTimer);
      if (adaptTimer) window.clearInterval(adaptTimer);
      window.removeEventListener('online', handleOnline);
      if (socket) {
        socket.onopen = null;
        socket.onclose = null;
        socket.onerror = null;
        socket.onmessage = null;
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
        if (socketRef.current === socket) socketRef.current = null;
      }
      for (const peer of peerConnections.values()) {
        if (peer.disconnectTimer) window.clearTimeout(peer.disconnectTimer);
        peer.connection.close();
      }
      peerConnections.clear();
      setRemoteStreams([]);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, room?.code, user?.id]);

  const sendChat = text => {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > 1000) return false;
    if (!send({ type: 'chat', text: trimmed })) {
      onToast('Chat is unavailable while the room connection is offline.');
      return false;
    }
    return true;
  };

  const sendReaction = emoji => {
    if (!send({ type: 'reaction', emoji })) onToast('Reactions are unavailable while the room connection is offline.');
  };

  const hostAction = (action, extra = {}) => {
    if (!send({ type: 'host_action', action, ...extra })) onToast('Host controls are unavailable while the room connection is offline.');
  };

  return {
    participants, remoteStreams, peerStates, peerQuality, messages, reactions, status, relayAvailable, hostId, roomState,
    isHost: hostId != null && hostId === user?.id,
    sendChat, sendReaction, hostAction,
  };
}
