import React, { useEffect, useRef, useState } from 'react';
import Brand from '../components/Brand.jsx';
import Icon from '../components/Icon.jsx';
import { publicApi } from '../lib/api.js';
import { CAMERA_CONSTRAINTS } from '../hooks/useMeetingSession.js';
import { Skeleton } from '../learning/ui.jsx';

// Apps such as Messenger, Instagram and TikTok open links in their own browser, which often blocks the camera.
const IN_APP_BROWSER = /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|Snapchat|musical_ly|TikTok|LinkedInApp/i;

/** The "Ready to join?" screen an invite link opens, with a mirrored camera preview and mic/camera toggles.
 *  People who aren't signed in join with just their name. */
export default function JoinPage({ code, username, defaultMicOn, defaultCameraOn, busy, onJoin, onBack, onSignIn, guestError, toast }) {
  const [preview, setPreview] = useState({ loading: true, room: null, error: '' });
  const [micOn, setMicOn] = useState(defaultMicOn);
  const [cameraOn, setCameraOn] = useState(defaultCameraOn);
  const [cameraError, setCameraError] = useState('');
  const [guestName, setGuestName] = useState(() => { try { return localStorage.getItem('qenilo.guestName') || ''; } catch { return ''; } });
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const streamTransferredRef = useRef(false);
  const inAppBrowser = typeof navigator !== 'undefined' && IN_APP_BROWSER.test(navigator.userAgent);
  const isGuest = !username;

  useEffect(() => {
    let cancelled = false;
    publicApi(`/api/rooms/${encodeURIComponent(code)}/preview/`)
      .then(room => { if (!cancelled) setPreview({ loading: false, room, error: '' }); })
      .catch(error => {
        if (cancelled) return;
        // Without details (for example a server that doesn't offer previews yet) the person can still try to join;
        // joining itself says if the meeting doesn't exist.
        if (error.status === 404 || error.status === 401) setPreview({ loading: false, room: null, error: '' });
        else setPreview({ loading: false, room: null, error: error.message });
      });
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
      if (!streamTransferredRef.current) streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    };
  }, [cameraOn]);

  const join = async event => {
    event?.preventDefault();
    const name = guestName.trim();
    if (isGuest && !name) return;
    if (isGuest) { try { localStorage.setItem('qenilo.guestName', name); } catch { /* private browsing */ } }
    setJoinError('');
    setJoining(true);
    let callStream;
    try {
      const tracks = cameraOn ? (streamRef.current?.getVideoTracks().filter(track => track.readyState === 'live') || []) : [];
      callStream = new MediaStream(tracks);
      streamTransferredRef.current = true;
      const joined = await onJoin({ micOn, cameraOn: tracks.some(track => track.kind === 'video'), guestName: name, stream: callStream });
      if (joined === false) {
        streamTransferredRef.current = false;
        setJoinError('Could not join this meeting. Your camera preview is ready; try again.');
      }
    } catch {
      streamTransferredRef.current = false;
      setJoinError('Could not start your camera or microphone. Check your browser permissions and try again.');
    } finally {
      setJoining(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast?.('Meeting link copied');
    } catch {
      toast?.('Clipboard unavailable. Copy the link from the address bar.');
    }
  };

  const room = preview.room;
  const unavailable = room && (!room.isActive || room.isLocked);
  const formatted = `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`.toLowerCase();
  const working = busy || joining;

  return <div className="meeting-shell mt-shell mt-join">
    <header className="mt-topbar"><div className="mt-brand"><Brand compact onClick={onBack}/></div><button type="button" className="mt-link-button" onClick={onBack}><Icon name="back" size={15}/><span>Back</span></button></header>
    <main className="mt-join-main">
      <section className="mt-join-preview">
        <div className="mt-join-video">
          {cameraOn ? <video ref={videoRef} className="mt-video is-mirrored" autoPlay muted playsInline aria-label="Your camera preview"/> : <div className="mt-avatar-wrap"><span className="mt-avatar">{(username || guestName || 'Y').charAt(0).toUpperCase()}</span><small>{cameraError || 'Camera is off'}</small></div>}
          <span className="mt-join-name">{username || guestName || 'You'}</span>
          <div className="mt-join-toggles">
            <button type="button" className={`mt-round ${micOn ? '' : 'is-off'}`} onClick={() => setMicOn(value => !value)} aria-label={micOn ? 'Turn off microphone' : 'Turn on microphone'} aria-pressed={!micOn}><Icon name={micOn ? 'mic' : 'micOff'} size={20}/></button>
            <button type="button" className={`mt-round ${cameraOn ? '' : 'is-off'}`} onClick={() => setCameraOn(value => !value)} aria-label={cameraOn ? 'Turn off camera' : 'Turn on camera'} aria-pressed={!cameraOn}><Icon name={cameraOn ? 'video' : 'cameraOff'} size={20}/></button>
          </div>
        </div>
        {inAppBrowser && <div className="mt-inapp-note" role="note">
          <Icon name="alert" size={16}/>
          <span>This app’s built-in browser may block your camera and microphone. For the best call, open this link in Chrome or Safari.</span>
          <button type="button" onClick={copyLink}>Copy link</button>
        </div>}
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
          {room && <p className="mt-join-title">{room.title}</p>}
          {room && <p className="mt-muted">{room.isActive ? (room.participantCount ? `${room.participantCount} ${room.participantCount === 1 ? 'person is' : 'people are'} in this call` : 'No one else is here') : 'Ask the host for a new link.'} · Host: {room.host.username}</p>}
          <p className="mt-muted">Code: {formatted}</p>
          {(!room || room.isActive) && <form className="mt-join-form" onSubmit={join}>
            {isGuest && <label className="mt-join-field">Your name
              <input value={guestName} onChange={event => setGuestName(event.target.value)} maxLength={40} required autoComplete="name" placeholder="How others will see you" autoFocus/>
            </label>}
            {isGuest && guestError && <p className="mt-join-error" role="alert">{guestError}</p>}
            {joinError && <p className="mt-join-error" role="status">{joinError}</p>}
            <button type="submit" className="mt-primary mt-join-button" disabled={working || (isGuest && !guestName.trim())}>{working ? 'Joining…' : room?.isLocked ? 'Try to join' : 'Join now'}</button>
            {isGuest && <p className="mt-muted mt-join-signin">Have an account? <button type="button" className="mt-text-button" onClick={onSignIn}>Sign in instead</button></p>}
          </form>}
          {room?.isLocked && room.isActive && <p className="mt-muted">Only people who were already in this meeting can rejoin while it’s locked.</p>}
        </>}
      </section>
    </main>
    {toast && <div className="toast" role="status"><Icon name="check" size={16}/>{toast}</div>}
  </div>;
}
