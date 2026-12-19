import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import Brand from '../components/Brand.jsx';
import Icon from '../components/Icon.jsx';
import MeetingOutcomesPanel from '../components/MeetingOutcomesPanel.jsx';
import { ChatPanel, HostPanel, InfoPanel, PeoplePanel } from '../components/MeetingPanels.jsx';
import useSpeakingDetector from '../hooks/useSpeakingDetector.js';
import { formatElapsed } from '../hooks/useMeetingSession.js';
import { REACTIONS } from '../hooks/useRealtimeRoom.js';
import { cameraStreamFor } from '../lib/rtcMedia.js';

/** The ticking clock re-renders only itself, not the whole meeting. */
const MeetingTimer = memo(function MeetingTimer({ startedAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="timer"><Icon name="clock" size={15}/>{formatElapsed(Math.max(0, Math.floor((now - startedAt) / 1000)))}</span>;
});

const StreamVideo = memo(function StreamVideo({ stream, version, muted, className, label }) {
  const videoRef = useRef(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== stream) video.srcObject = stream || null;
    if (stream) video.play?.().catch(() => {});
  }, [stream, version]);
  return <video ref={videoRef} className={className} autoPlay muted={muted} playsInline aria-label={label}/>;
});

function RemoteAudio({ stream, version, name }) {
  const ref = useRef(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.srcObject = stream;
    audio.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
    return () => { audio.srcObject = null; };
  }, [stream, version]);
  return <><audio ref={ref} autoPlay/>{blocked && <button className="mt-secondary" type="button" onClick={() => {
    ref.current?.play().then(() => setBlocked(false)).catch(() => {});
  }}>Enable audio for {name || 'participant'}</button>}</>;
}

const QUALITY_TEXT = { good: 'Good connection', fair: 'Unstable connection', poor: 'Weak connection — video lowered to keep the voice clear' };

/** Three bars like a phone's signal, shown only when a connection isn't good. */
function SignalBars({ quality }) {
  if (quality !== 'fair' && quality !== 'poor') return null;
  return <span className={`mt-signal is-${quality}`} title={QUALITY_TEXT[quality]} role="img" aria-label={QUALITY_TEXT[quality]}><i/><i/><i/></span>;
}

const VideoTile = memo(function VideoTile({ name, stream, version, isLocal, isScreen, showVideo, micOn, handRaised, speaking, isHostTile, quality, canModerate, onMute, onRemove }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return <div className={`mt-tile ${isScreen ? 'is-screen' : ''} ${speaking ? 'is-speaking' : ''} ${handRaised ? 'has-hand' : ''}`}>
    {/* Remote videos stay mounted while the camera is off, because they also play that person's voice. */}
    {stream && <StreamVideo stream={stream} version={version} muted label={isScreen ? `${name} is presenting` : `${name}'s camera`}
      className={`mt-video ${isScreen ? 'is-contain' : ''} ${isLocal && !isScreen ? 'is-mirrored' : ''} ${showVideo ? '' : 'is-hidden'}`}/>}
    {!showVideo && <div className="mt-avatar-wrap"><span className="mt-avatar">{initial}</span></div>}
    <div className="mt-tile-label">
      {handRaised && <span className="mt-hand-badge" title="Hand raised"><Icon name="hand" size={13}/></span>}
      <span>{isScreen ? `${name} (presenting)` : name}{isLocal && !isScreen ? ' (You)' : ''}</span>
      {isHostTile && !isScreen && <span className="mt-host-tag">Host</span>}
      {!isLocal && !isScreen && <SignalBars quality={quality}/>}
    </div>
    {!isScreen && <span className={`mt-mic-badge ${micOn ? 'is-on' : ''}`} title={micOn ? 'Microphone on' : 'Muted'}><Icon name={micOn ? 'mic' : 'micOff'} size={14}/></span>}
    {canModerate && !isLocal && !isScreen && <div className="mt-tile-actions">
      <button type="button" onClick={onMute} disabled={!micOn} title={micOn ? `Mute ${name}` : `${name} is muted`} aria-label={`Mute ${name}`}><Icon name="micOff" size={15}/></button>
      <button type="button" onClick={onRemove} title={`Remove ${name}`} aria-label={`Remove ${name} from the meeting`}><Icon name="removeUser" size={15}/></button>
    </div>}
  </div>;
});

function ControlButton({ icon, label, onClick, off, selected, badge, title, className = '', disabled }) {
  return <button type="button" className={`mt-control ${off ? 'is-off' : ''} ${selected ? 'is-selected' : ''} ${className}`} onClick={onClick} title={title || label} aria-label={title || label} aria-pressed={Boolean(selected || off)} disabled={disabled}>
    <Icon name={icon} size={20}/>
    {badge ? <span className="mt-control-badge">{badge}</span> : null}
    <span className="mt-control-label">{label}</span>
  </button>;
}

export default function MeetingPage({
  title, roomCode, meetingLink, startedAt, displayName, onGoHome,
  micOn, cameraOn, localStream, screenStream, shareActive,
  onToggleMic, onToggleCamera, onShareScreen, handRaised, onToggleHand,
  realtime, panel, onPanel, onCopyLink, onShareLink, linkCopied,
  outcomes, onChangeOutcomeNotes, onAddDecision, onRemoveDecision, onAddAction, onToggleAction, onRemoveAction, onCopyOutcomes,
  onLeave, onEndForAll, readyDialogOpen, onCloseReadyDialog, toast,
}) {
  const meetingRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [seenMessages, setSeenMessages] = useState(0);
  const { participants, remoteStreams, peerStates, peerQuality = {}, messages, reactions, status, relayAvailable, isHost, hostId, roomState } = realtime;

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(document.fullscreenElement === meetingRef.current);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await meetingRef.current?.requestFullscreen();
    } catch {
      // Fullscreen is optional and may be blocked by browser policy.
    }
  };

  // Unread chat badge, like Google Meet.
  useEffect(() => { if (panel === 'chat') setSeenMessages(messages.length); }, [panel, messages.length]);
  const unread = panel === 'chat' ? 0 : Math.max(0, messages.length - seenMessages);

  // Google Meet keyboard shortcuts: Ctrl+D microphone, Ctrl+E camera, Ctrl+Alt+H raise hand.
  const shortcutsRef = useRef({});
  shortcutsRef.current = { onToggleMic, onToggleCamera, onToggleHand };
  useEffect(() => {
    const onKey = event => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'd' && !event.altKey) { event.preventDefault(); shortcutsRef.current.onToggleMic(); }
      else if (key === 'e' && !event.altKey) { event.preventDefault(); shortcutsRef.current.onToggleCamera(); }
      else if (key === 'h' && event.altKey) { event.preventDefault(); shortcutsRef.current.onToggleHand(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const remotePeople = useMemo(() => participants.filter(person => !person.isLocal), [participants]);
  const localPerson = participants.find(person => person.isLocal);
  const localName = displayName?.trim() || localPerson?.username || 'You';

  const tiles = useMemo(() => {
    const people = [];
    const screens = [];
    const localHasVideo = cameraOn && localStream?.getVideoTracks().some(track => track.readyState === 'live');
    people.push({ key: 'local', userId: localPerson?.userId, name: localName, stream: localStream, isLocal: true, showVideo: Boolean(localHasVideo), micOn, handRaised, isHostTile: isHost });
    if (shareActive && screenStream) screens.push({ key: 'local-screen', name: 'You', stream: screenStream, isLocal: true, isScreen: true, showVideo: true });
    for (const person of remotePeople) {
      const state = peerStates[person.userId] || {};
      const streams = remoteStreams.filter(item => item.userId === person.userId);
      const camera = cameraStreamFor(streams, state);
      const hasVideo = Boolean(camera?.stream.getVideoTracks().some(track => track.readyState === 'live' && !track.muted));
      people.push({
        key: `user-${person.userId}`, userId: person.userId, name: person.username || 'Participant', stream: camera?.stream, version: camera?.version,
        showVideo: hasVideo && state.cameraOn !== false, micOn: state.micOn !== false,
        handRaised: Boolean(state.handRaised), isHostTile: person.userId === hostId, quality: peerQuality[person.userId],
      });
      for (const item of streams) {
        if (item === camera) continue;
        if (item.stream.getVideoTracks().length) screens.push({ key: `screen-${item.streamId}`, name: person.username || 'Participant', stream: item.stream, version: item.version, isScreen: true, showVideo: true });
      }
    }
    return { people, screens };
  }, [cameraOn, localStream, localPerson?.userId, localName, micOn, handRaised, isHost, shareActive, screenStream, remotePeople, peerStates, remoteStreams, hostId, peerQuality]);

  const speaking = useSpeakingDetector(useMemo(() => tiles.people.filter(tile => tile.stream && tile.micOn).map(tile => ({ key: tile.key, stream: tile.stream })), [tiles.people]));
  const raisedHands = tiles.people.filter(tile => tile.handRaised).length;
  const presenting = tiles.screens.length > 0;
  const peopleCount = tiles.people.length;
  // When every connection is weak at once, the problem is almost always this device's own network.
  const qualityLevels = Object.values(peerQuality).filter(level => level !== 'unknown');
  const ownNetworkWeak = qualityLevels.length > 0 && qualityLevels.every(level => level === 'poor');
  const statusLabel = status === 'connected' ? (ownNetworkWeak ? 'Weak connection' : 'Connected') : status === 'reconnecting' ? 'Reconnecting…' : status === 'configuring' ? 'Connecting…' : 'Offline';

  const renderPersonTile = ({ key, ...tile }) => <VideoTile key={key} {...tile} speaking={speaking.has(key)} canModerate={isHost}
    onMute={() => realtime.hostAction('mute', { targetUserId: tile.userId })}
    onRemove={() => setRemoveTarget({ userId: tile.userId, name: tile.name })}/>;

  const closePanel = () => onPanel(null);
  const togglePanel = name => onPanel(panel === name ? null : name);

  return <div className="meeting-shell mt-shell" ref={meetingRef}>
    <header className="mt-topbar">
      <div className="mt-brand"><Brand compact onClick={onGoHome}/><span className="mt-divider"/><div><strong>{title}</strong><span>{roomCode ? `${roomCode.slice(0, 4)}-${roomCode.slice(4, 8)}-${roomCode.slice(8)}` : 'Personal workspace'}</span></div></div>
      <div className="mt-top-right">
        {roomCode && <span className={`mt-status status-${status} ${status === 'connected' && ownNetworkWeak ? 'is-weak' : ''}`} role="status" title={ownNetworkWeak ? 'Your network is slow, so video quality was lowered to keep everyone’s voice clear' : undefined}><span className="mt-status-dot"/>{statusLabel}</span>}
        {roomState.isLocked && <span className="mt-pill" title="The host locked this meeting"><Icon name="lock" size={13}/>Locked</span>}
        <MeetingTimer startedAt={startedAt}/>
        {roomCode && <button type="button" className="mt-link-button" onClick={onCopyLink} title="Copy the meeting link"><Icon name="link" size={15}/><span>Copy link</span></button>}
      </div>
    </header>

    <main className={`mt-content ${panel ? 'with-panel' : ''}`}>
      <section className={`mt-stage ${presenting ? 'is-presenting' : ''}`} aria-label="Meeting video">
        {remoteStreams.filter(item => item.stream.getAudioTracks().length).map(item => <RemoteAudio key={`${item.userId}-${item.streamId}`}
          stream={item.stream} version={item.version} name={remotePeople.find(person => person.userId === item.userId)?.username}/>)}
        {presenting && <div className="mt-screens">{tiles.screens.map(({ key, ...tile }) => <VideoTile key={key} {...tile}/>)}</div>}
        <div className={`mt-grid count-${Math.min(peopleCount, 9)}`}>{tiles.people.map(renderPersonTile)}</div>
        {!remotePeople.length && roomCode && !presenting && !linkCopied && <div className="mt-alone">
          <strong>You're the only one here</strong>
          <span>Share this link with people you want in the meeting</span>
          <button type="button" onClick={onCopyLink}><Icon name="copy" size={15}/>Copy joining link</button>
        </div>}
        <div className="mt-reactions" aria-live="polite">{reactions.map(item => <span key={item.id} className="mt-reaction" style={{ left: `${item.left ?? 10}%`, '--sway': `${item.sway ?? 16}px`, animationDuration: `${item.duration ?? 4200}ms` }}>
          <span className="mt-reaction-sway" style={{ animationDuration: `${item.duration ?? 4200}ms` }}><b>{item.emoji}</b><small>{item.username}</small></span>
        </span>)}</div>
      </section>

      {panel && <aside className="mt-panel" aria-label="Meeting side panel">
        {panel === 'notes' && <>
          <div className="mt-panel-head"><div><h3>Meeting notes</h3><span>Decisions and next steps</span></div><button className="mt-icon-button" type="button" onClick={closePanel} aria-label="Close notes"><Icon name="close"/></button></div>
          <MeetingOutcomesPanel outcomes={outcomes} onChangeNotes={onChangeOutcomeNotes} onAddDecision={onAddDecision} onRemoveDecision={onRemoveDecision} onAddAction={onAddAction} onToggleAction={onToggleAction} onRemoveAction={onRemoveAction} onCopy={onCopyOutcomes}/>
        </>}
        {panel === 'info' && <InfoPanel title={title} roomCode={roomCode} link={meetingLink} onCopyLink={onCopyLink} onShareLink={onShareLink} onClose={closePanel}/>}
        {panel === 'people' && <PeoplePanel people={tiles.people} isHost={isHost} raisedHands={raisedHands} relayAvailable={relayAvailable} status={status} onClose={closePanel} onCopyLink={onCopyLink}
          onMute={userId => realtime.hostAction('mute', { targetUserId: userId })}
          onStopVideo={userId => realtime.hostAction('stop_video', { targetUserId: userId })}
          onLowerHand={userId => realtime.hostAction('lower_hand', { targetUserId: userId })}
          onRemove={(userId, name) => setRemoveTarget({ userId, name })}
          onMuteAll={() => realtime.hostAction('mute_all')}
          onLowerAllHands={() => realtime.hostAction('lower_all_hands')}/>}
        {panel === 'chat' && <ChatPanel messages={messages} status={status} onSend={realtime.sendChat} onClose={closePanel}/>}
        {panel === 'host' && isHost && <HostPanel roomState={roomState} onClose={closePanel}
          onToggle={(action, enabled) => realtime.hostAction(action, { enabled })}
          onMuteAll={() => realtime.hostAction('mute_all')}
          onEndForAll={() => setLeaveOpen(true)}/>}
      </aside>}
    </main>

    <footer className="mt-bottom">
      <div className="mt-bottom-left"><MeetingTimer startedAt={startedAt}/><span className="mt-bottom-title">{title}</span></div>
      <div className="mt-controls">
        <ControlButton icon={micOn ? 'mic' : 'micOff'} label={micOn ? 'Mute' : 'Unmute'} off={!micOn} onClick={onToggleMic} title={`${micOn ? 'Turn off' : 'Turn on'} microphone (Ctrl+D)`}/>
        <ControlButton icon={cameraOn ? 'video' : 'cameraOff'} label={cameraOn ? 'Stop video' : 'Start video'} off={!cameraOn} onClick={onToggleCamera} title={`${cameraOn ? 'Turn off' : 'Turn on'} camera (Ctrl+E)`}/>
        <ControlButton icon="share" label={shareActive ? 'Stop presenting' : 'Present'} selected={shareActive} onClick={onShareScreen} className="mt-hide-phone"/>
        {roomCode && <ControlButton icon="hand" label={handRaised ? 'Lower hand' : 'Raise hand'} selected={handRaised} onClick={onToggleHand} title={`${handRaised ? 'Lower' : 'Raise'} hand (Ctrl+Alt+H)`}/>}
        {roomCode && <div className="mt-reaction-wrap">
          <ControlButton icon="smile" label="React" selected={reactionsOpen} onClick={() => setReactionsOpen(open => !open)}/>
          {reactionsOpen && <div className="mt-reaction-picker" role="menu">{REACTIONS.map(emoji => <button key={emoji} type="button" role="menuitem" onClick={() => { realtime.sendReaction(emoji); setReactionsOpen(false); }} aria-label={`Send ${emoji}`}>{emoji}</button>)}</div>}
        </div>}
        <ControlButton icon={isFullscreen ? 'exitFullscreen' : 'fullscreen'} label={isFullscreen ? 'Exit full' : 'Full screen'} onClick={toggleFullscreen} className="mt-hide-phone"/>
        <button type="button" className="mt-hangup" onClick={() => (isHost ? setLeaveOpen(true) : onLeave())} title="Leave call" aria-label="Leave call"><Icon name="hangUp" size={22}/></button>
      </div>
      <div className="mt-side-controls">
        {roomCode && <ControlButton icon="info" label="Details" selected={panel === 'info'} onClick={() => togglePanel('info')}/>}
        {roomCode && <ControlButton icon="users" label="People" selected={panel === 'people'} badge={raisedHands ? `✋${raisedHands}` : peopleCount} onClick={() => togglePanel('people')}/>}
        {roomCode && <ControlButton icon="chat" label="Chat" selected={panel === 'chat'} badge={unread || null} onClick={() => togglePanel('chat')}/>}
        <ControlButton icon="note" label="Notes" selected={panel === 'notes'} onClick={() => togglePanel('notes')}/>
        {isHost && <ControlButton icon="shield" label="Host" selected={panel === 'host'} onClick={() => togglePanel('host')} title="Host controls"/>}
      </div>
    </footer>

    {leaveOpen && <div className="mt-dialog-backdrop" role="presentation" onClick={() => setLeaveOpen(false)}>
      <div className="mt-dialog" role="dialog" aria-modal="true" aria-labelledby="leave-title" onClick={event => event.stopPropagation()}>
        <h2 id="leave-title">Leave or end the call?</h2>
        <p>You can leave and let the others continue, or end the meeting for everyone. Ended meetings can't be rejoined.</p>
        <div className="mt-dialog-actions">
          <button type="button" className="mt-secondary" onClick={() => setLeaveOpen(false)}>Cancel</button>
          <button type="button" className="mt-secondary" onClick={() => { setLeaveOpen(false); onLeave(); }}>Just leave</button>
          <button type="button" className="mt-danger" onClick={() => { setLeaveOpen(false); onEndForAll(); }}>End for everyone</button>
        </div>
      </div>
    </div>}

    {removeTarget && <div className="mt-dialog-backdrop" role="presentation" onClick={() => setRemoveTarget(null)}>
      <div className="mt-dialog" role="dialog" aria-modal="true" aria-labelledby="remove-title" onClick={event => event.stopPropagation()}>
        <h2 id="remove-title">Remove {removeTarget.name}?</h2>
        <p>They'll leave the call right away and won't be able to rejoin this meeting.</p>
        <div className="mt-dialog-actions">
          <button type="button" className="mt-secondary" onClick={() => setRemoveTarget(null)}>Cancel</button>
          <button type="button" className="mt-danger" onClick={() => { realtime.hostAction('remove', { targetUserId: removeTarget.userId }); setRemoveTarget(null); }}>Remove</button>
        </div>
      </div>
    </div>}

    {readyDialogOpen && roomCode && <div className="mt-ready" role="dialog" aria-labelledby="ready-title">
      <div className="mt-ready-head"><h2 id="ready-title">Your meeting's ready</h2><button type="button" className="mt-icon-button" onClick={onCloseReadyDialog} aria-label="Close"><Icon name="close"/></button></div>
      <p>Share this link with others you want in the meeting. Anyone with it can join right away, no account needed.</p>
      <div className="mt-ready-link"><span>{meetingLink}</span><button type="button" onClick={onCopyLink} aria-label="Copy meeting link"><Icon name="copy" size={16}/></button></div>
      {typeof navigator !== 'undefined' && navigator.share && <button type="button" className="mt-secondary mt-share-button" onClick={onShareLink}><Icon name="sendLink" size={15}/>Share invite</button>}
      <small><Icon name="shield" size={13}/>As the host you can mute people, remove them and lock the meeting from the Host controls.</small>
    </div>}

    {toast && <div className="toast" role="status"><Icon name="check" size={16}/>{toast}</div>}
  </div>;
}
