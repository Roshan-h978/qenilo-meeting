import React, { useEffect, useRef, useState } from 'react';
import Brand from '../components/Brand.jsx';
import Icon from '../components/Icon.jsx';
import { api } from '../lib/api.js';
import { CAMERA_CONSTRAINTS } from '../hooks/useMeetingSession.js';
import { Skeleton } from '../learning/ui.jsx';

/** The "Ready to join?" screen an invite link opens, with a mirrored camera preview and mic/camera toggles. */
export default function JoinPage({ code, username, defaultMicOn, defaultCameraOn, busy, onJoin, onBack, toast }) {
  const [preview, setPreview] = useState({ loading: true, room: null, error: '' });
  const [micOn, setMicOn] = useState(defaultMicOn);
  const [cameraOn, setCameraOn] = useState(defaultCameraOn);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    api(`/api/rooms/${encodeURIComponent(code)}/preview/`)
      .then(room => { if (!cancelled) setPreview({ loading: false, room, error: '' }); })
      .catch(error => { if (!cancelled) setPreview({ loading: false, room: null, error: error.status === 404 ? 'Check your meeting link. This meeting doesn’t exist.' : error.message }); });
    return () => { cancelled = true; };
  }, [code]);

  useEffect(() => {
    if (!cameraOn) return undefined;
    let cancelled = false;
    setCameraError('');
    navigator.mediaDevices?.getUserMedia({ video: CAMERA_CONSTRAINTS, audio: false })
      .then(stream => {
        if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
      })
      .catch(() => { if (!cancelled) { setCameraError('Camera is blocked or not connected'); setCameraOn(false); } });
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    };
  }, [cameraOn]);

  const join = () => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    onJoin({ micOn, cameraOn });
  };

  const room = preview.room;
  const unavailable = room && (!room.isActive || room.isLocked);
  const formatted = `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`.toLowerCase();

  return <div className="meeting-shell mt-shell mt-join">
    <header className="mt-topbar"><div className="mt-brand"><Brand compact onClick={onBack}/></div><button type="button" className="mt-link-button" onClick={onBack}><Icon name="back" size={15}/><span>Back</span></button></header>
    <main className="mt-join-main">
      <section className="mt-join-preview">
        <div className="mt-join-video">
          {cameraOn ? <video ref={videoRef} className="mt-video is-mirrored" autoPlay muted playsInline aria-label="Your camera preview"/> : <div className="mt-avatar-wrap"><span className="mt-avatar">{(username || 'Y').charAt(0).toUpperCase()}</span><small>{cameraError || 'Camera is off'}</small></div>}
          <span className="mt-join-name">{username}</span>
          <div className="mt-join-toggles">
            <button type="button" className={`mt-round ${micOn ? '' : 'is-off'}`} onClick={() => setMicOn(value => !value)} aria-label={micOn ? 'Turn off microphone' : 'Turn on microphone'} aria-pressed={!micOn}><Icon name={micOn ? 'mic' : 'micOff'} size={20}/></button>
            <button type="button" className={`mt-round ${cameraOn ? '' : 'is-off'}`} onClick={() => setCameraOn(value => !value)} aria-label={cameraOn ? 'Turn off camera' : 'Turn on camera'} aria-pressed={!cameraOn}><Icon name={cameraOn ? 'video' : 'cameraOff'} size={20}/></button>
          </div>
        </div>
      </section>
      <section className="mt-join-side" aria-live="polite">
        {preview.loading ? <div className="mt-join-skeleton" aria-label="Loading meeting">
          <Skeleton width="70%" height={30}/><Skeleton width="45%" height={16}/><Skeleton width={160} height={46} radius={999}/>
        </div> : preview.error ? <>
          <h1>Can’t join this meeting</h1>
          <p>{preview.error}</p>
          <button type="button" className="mt-primary mt-join-button" onClick={onBack}>Return to meetings</button>
        </> : <>
          <h1>{unavailable ? (room.isActive ? 'This meeting is locked' : 'This meeting has ended') : 'Ready to join?'}</h1>
          <p className="mt-join-title">{room.title}</p>
          <p className="mt-muted">{room.isActive ? (room.participantCount ? `${room.participantCount} ${room.participantCount === 1 ? 'person is' : 'people are'} in this call` : 'No one else is here') : 'Ask the host for a new link.'} · Host: {room.host.username}</p>
          <p className="mt-muted">Code: {formatted}</p>
          {room.isActive && <button type="button" className="mt-primary mt-join-button" onClick={join} disabled={busy}>{busy ? 'Joining…' : room.isLocked ? 'Try to join' : 'Join now'}</button>}
          {room.isLocked && room.isActive && <p className="mt-muted">Only people who were already in this meeting can rejoin while it’s locked.</p>}
        </>}
      </section>
    </main>
    {toast && <div className="toast" role="status"><Icon name="check" size={16}/>{toast}</div>}
  </div>;
}
