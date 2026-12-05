import React, { useEffect, useRef, useState } from 'react';
import Brand from './Brand.jsx';
import Icon from './Icon.jsx';

export default function PageHeader({ sectionLinks, onHome, activePage, upcomingCount = 0, username, role, onOpenLearn, onOpenProgress, onOpenTeach, onOpenMeetings, onOpenRecent, onOpenCalendar, onOpenSettings, onOpenSignIn, onSignOut, signingOut }) {
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef(null);
  // Every signed-in account can both learn and teach.
  const teaches = Boolean(username);
  const links = [
    username && { id: 'learn', label: 'Learn', icon: 'learn', onClick: onOpenLearn },
    teaches && { id: 'teach', label: 'Teach', icon: 'book', onClick: onOpenTeach },
    username && onOpenProgress && { id: 'progress', label: 'Progress', icon: 'chart', onClick: onOpenProgress },
    { id: 'meetings', label: 'Meetings', icon: 'video', onClick: onOpenMeetings },
    { id: 'recent', label: 'Recent', icon: 'clock', onClick: onOpenRecent },
    { id: 'calendar', label: 'Calendar', icon: 'calendar', onClick: onOpenCalendar, count: upcomingCount },
  ].filter(Boolean);
  // On phones the same links sit in a bar at the bottom of the screen, within thumb reach.
  const tabs = username ? links : [{ id: 'home', label: 'Home', icon: 'learn', onClick: onHome }, ...links];

  useEffect(() => {
    setProfileOpen(false);
  }, [activePage]);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const closeProfile = event => {
      if (event.key === 'Escape' || !profileRef.current?.contains(event.target)) setProfileOpen(false);
    };
    window.addEventListener('keydown', closeProfile);
    window.addEventListener('pointerdown', closeProfile);
    return () => {
      window.removeEventListener('keydown', closeProfile);
      window.removeEventListener('pointerdown', closeProfile);
    };
  }, [profileOpen]);

  return <>
    <header className="dashboard-topbar">
      <Brand onClick={onHome}/>
      <nav className="dashboard-nav" aria-label="Main navigation">
        <ul className="nav-links">{(sectionLinks || links).map(link => <li key={link.id}><button className={`nav-link ${activePage === link.id ? 'is-active' : ''}`} type="button" onClick={() => link.onClick?.()} aria-current={activePage === link.id ? 'page' : undefined}>
          {link.icon && <Icon name={link.icon} size={17}/>}<span>{link.label}</span>{link.count > 0 && <span className="nav-count">{link.count}</span>}
        </button></li>)}</ul>
        <div className="nav-account">{username ? <div className="nav-profile" ref={profileRef}>
          <button className={`nav-profile-trigger ${activePage === 'settings' ? 'is-active' : ''}`} type="button" aria-label={`Account menu for ${username}`} aria-expanded={profileOpen} aria-controls="qenilo-profile-menu" aria-current={activePage === 'settings' ? 'page' : undefined} onClick={() => setProfileOpen(open => !open)}>
            <span className="nav-user-avatar" aria-hidden="true">{username.trim().charAt(0).toUpperCase()}</span><span className="nav-user-name">{username}</span><span className="nav-profile-chevron" aria-hidden="true">⌄</span>
          </button>
          {profileOpen && <div className="nav-profile-menu" id="qenilo-profile-menu">
            <div className="nav-profile-summary"><span>Signed in as {role === 'admin' ? 'administrator' : role === 'instructor' ? 'instructor' : 'student · can also teach'}</span><strong>{username}</strong></div>
            <button className="nav-profile-item" type="button" aria-current={activePage === 'settings' ? 'page' : undefined} onClick={() => { setProfileOpen(false); onOpenSettings?.(); }}><Icon name="settings" size={17}/><span>Settings</span></button>
            <button className="nav-profile-item" type="button" onClick={() => { setProfileOpen(false); onOpenSignIn?.(); }}>Switch account</button>
            <button className="nav-profile-item is-danger" type="button" onClick={onSignOut} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
          </div>}
        </div> : <button className="nav-signin" type="button" onClick={() => onOpenSignIn()}>Sign in</button>}</div>
      </nav>
    </header>
    <nav className="mobile-tabbar" aria-label="Main navigation">
      <ul style={{ '--tab-count': tabs.length }}>{tabs.map(tab => <li key={tab.id}>
        <button className={`mobile-tab ${activePage === tab.id ? 'is-active' : ''}`} type="button" onClick={() => tab.onClick?.()} aria-current={activePage === tab.id ? 'page' : undefined}>
          <span className="mobile-tab-icon"><Icon name={tab.icon} size={21}/>{tab.count > 0 && <span className="mobile-tab-count">{tab.count}</span>}</span>
          <span>{tab.label}</span>
        </button>
      </li>)}</ul>
    </nav>
  </>;
}
