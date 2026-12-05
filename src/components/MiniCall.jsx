import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { formatElapsed } from '../hooks/useMeetingSession.js';

/** Plays one remote person's voice while the full call screen isn't open. */
function RemoteAudio({ stream }) {
  const ref = useRef(null);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    if (audio.srcObject !== stream) audio.srcObject = stream;
    audio.play?.().catch(() => {});
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline/>;
}

function Elapsed({ startedAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span>{formatElapsed(Math.max(0, Math.floor((now - startedAt) / 1000)))}</span>;
}

/**
 * The call keeps running when you leave its screen: this small floating window shows it on every other
 * page, plays everyone's audio, and lets you mute, go back to the call, pop the video out over other apps,
 * or hang up.
 */
export default function MiniCall({ title, startedAt, remoteStreams, participants, localStream, cameraOn, micOn, onToggleMic, onReturn, onLeave }) {
  const videoRef = useRef(null);
  const [popped, setPopped] = useState(false);
  const remoteWithVideo = remoteStreams.find(item => item.stream.getVideoTracks().some(track => track.readyState === 'live' && !track.muted));
  const shownStream = remoteWithVideo?.stream || (cameraOn ? localStream : null);
  const showingSelf = !remoteWithVideo && Boolean(shownStream);
  const shownName = remoteWithVideo ? participants.find(person => person.userId === remoteWithVideo.userId)?.username : 'You';
  const others = participants.filter(person => !person.isLocal).length;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== shownStream) video.srcObject = shownStream || null;
    if (shownStream) video.play?.().catch(() => {});
  }, [shownStream, remoteWithVideo?.version]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    const enter = () => setPopped(true);
    const leave = () => setPopped(false);
    video.addEventListener('enterpictureinpicture', enter);
    video.addEventListener('leavepictureinpicture', leave);
    return () => {
      video.removeEventListener('enterpictureinpicture', enter);
      video.removeEventListener('leavepictureinpicture', leave);
      if (document.pictureInPictureElement === video) document.exitPictureInPicture?.().catch(() => {});
    };
  }, [shownStream]);

  const canPopOut = typeof document !== 'undefined' && document.pictureInPictureEnabled && Boolean(shownStream);
  const popOut = async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await videoRef.current?.requestPictureInPicture();
    } catch { /* the browser refused; the mini window stays */ }
  };

  return <aside className="mini-call" aria-label={`Ongoing call: ${title}`}>
    {remoteStreams.map(item => <RemoteAudio key={item.streamId} stream={item.stream}/>)}
    <button type="button" className="mini-call-stage" onClick={onReturn} aria-label="Return to the call">
      {shownStream
        ? <video ref={videoRef} className={showingSelf ? 'is-mirrored' : ''} autoPlay muted playsInline/>
        : <span className="mini-call-avatar" aria-hidden="true"><Icon name="users" size={26}/></span>}
      <span className="mini-call-name">{shownName}{popped ? ' · popped out' : ''}</span>
    </button>
    <div className="mini-call-info">
      <strong title={title}>{title}</strong>
      <small><span className="mini-call-live" aria-hidden="true"/><Elapsed startedAt={startedAt}/> · {others ? `${others + 1} in call` : 'Only you'}</small>
    </div>
    <div className="mini-call-actions">
      <button type="button" className={micOn ? '' : 'is-off'} onClick={onToggleMic} aria-label={micOn ? 'Mute' : 'Unmute'} aria-pressed={!micOn} title={micOn ? 'Mute' : 'Unmute'}><Icon name={micOn ? 'mic' : 'micOff'} size={18}/></button>
      {canPopOut && <button type="button" onClick={popOut} aria-label="Pop the video out over other windows" title="Pop out"><Icon name="sendLink" size={18}/></button>}
      <button type="button" className="is-return" onClick={onReturn} aria-label="Return to the call" title="Return to call"><Icon name="video" size={18}/></button>
      <button type="button" className="is-leave" onClick={onLeave} aria-label="Leave the call" title="Leave call"><Icon name="hangUp" size={18}/></button>
    </div>
  </aside>;
}
