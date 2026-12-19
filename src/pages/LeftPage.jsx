import React, { useEffect, useState } from 'react';
import Brand from '../components/Brand.jsx';
import Icon from '../components/Icon.jsx';

const AUTO_RETURN_SECONDS = 60;

/** Shown right after someone leaves a call, so a mis-tap or a dropped connection is one click away from rejoining. */
export default function LeftPage({ title, onRejoin, onHome, onCreateCourse }) {
  const [secondsLeft, setSecondsLeft] = useState(AUTO_RETURN_SECONDS);

  useEffect(() => {
    if (secondsLeft <= 0) { onHome(); return undefined; }
    const timer = window.setTimeout(() => setSecondsLeft(value => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft, onHome]);

  return <div className="meeting-shell mt-shell mt-join">
    <header className="mt-topbar"><div className="mt-brand"><Brand compact onClick={onHome}/></div></header>
    <main className="mt-left-main">
      <span className="mt-left-countdown" aria-hidden="true">{secondsLeft}</span>
      <h1>You left the meeting</h1>
      {title && <p className="mt-join-title">{title}</p>}
      <p className="mt-muted">Your notes were saved to Recent. Returning to your meetings in {secondsLeft} s.</p>
      <div className="mt-left-actions">
        <button type="button" className="mt-primary" onClick={onRejoin} autoFocus><Icon name="video" size={17}/>Rejoin</button>
        {onCreateCourse && <button type="button" className="mt-link-button" onClick={onCreateCourse}><Icon name="book" size={17}/>Create a course</button>}
        <button type="button" className="mt-link-button" onClick={onHome}>Return to meetings</button>
      </div>
    </main>
  </div>;
}
