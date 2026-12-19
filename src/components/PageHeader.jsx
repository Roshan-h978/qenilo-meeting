import React, { useEffect, useRef, useState } from 'react';
import Brand from './Brand.jsx';
import Icon from './Icon.jsx';

// Pages reached from the profile menu, so the profile button shows as active on them.
const PROFILE_PAGES = new Set(['learn', 'teach', 'progress', 'inbox', 'settings']);

/**
 * The top bar keeps three destinations (Meetings, Recent, Calendar) and the profile menu. Learning,
 * teaching, progress, the teacher inbox and settings live inside the profile menu.
 */
export default function PageHeader({ sectionLinks, onHome, activePage, upcomingCount = 0, inboxCount = 0, username, role, onOpenLearn, onOpenProgress, onOpenTeach, onOpenInbox, onOpenMeetings, onOpenRecent, onOpenCalendar, onOpenSettings, onOpenSignIn, onSwitchAccount, onSignOut, signingOut }) {
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef(null);
  const links = [
    { id: 'meetings', label: 'Meetings', icon: 'video', onClick: onOpenMeetings },
    { id: 'recent', label: 'Recent', icon: 'clock', onClick: onOpenRecent },
    { id: 'calendar', label: 'Calendar', icon: 'calendar', onClick: onOpenCalendar, count: upcomingCount },
  ];
  const menuItems = username ? [
    onOpenLearn && { id: 'learn', label: 'Learn', icon: 'learn', onClick: onOpenLearn },
    onOpenTeach && { id: 'teach', label: 'My courses', icon: 'book', onClick: onOpenTeach },
    onOpenInbox && { id: 'inbox', label: 'Teacher inbox', icon: 'bell', onClick: onOpenInbox, count: inboxCount },
    onOpenProgress && { id: 'progress', label: 'Progress', icon: 'chart', onClick: onOpenProgress },
    { id: 'settings', label: 'Settings', icon: 'settings', onClick: onOpenSettings },
  ].filter(Boolean) : [];
  const profileActive = PROFILE_PAGES.has(activePage);
  const initial = (username || '').trim().charAt(0).toUpperCase();

  useEffect(() => {
    setProfileOpen(false);
  }, [activePage]);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const closeProfile = event => {
      if (event.type === 'keydown' && event.key !== 'Escape') return;
      if (event.type === 'pointerdown' && (profileRef.current?.contains(event.target) || event.target.closest?.('[data-profile-toggle]'))) return;
      setProfileOpen(false);
    };
    window.addEventListener('keydown', closeProfile);
    window.addEventListener('pointerdown', closeProfile);
    return () => {
      window.removeEventListener('keydown', closeProfile);
      window.removeEventListener('pointerdown', closeProfile);
    };
  }, [profileOpen]);

  const choose = item => { setProfileOpen(false); item.onClick?.(); };

  return <>
    <header className="dashboard-topbar">
      <Brand onClick={onHome}/>
      <nav className="dashboard-nav" aria-label="Main navigation">
        <ul className="nav-links">{(sectionLinks || links).map(link => <li key={link.id}><button className={`nav-link ${activePage === link.id ? 'is-active' : ''}`} type="button" onClick={() => link.onClick?.()} aria-current={activePage === link.id ? 'page' : undefined}>
          {link.icon && <Icon name={link.icon} size={17}/>}<span>{link.label}</span>{link.count > 0 && <span className="nav-count">{link.count}</span>}
        </button></li>)}</ul>
        <div className="nav-account">{username ? <div className="nav-profile" ref={profileRef}>
          <button className={`nav-profile-trigger ${profileActive ? 'is-active' : ''}`} type="button" data-profile-toggle aria-label={`Profile menu for ${username}${inboxCount ? `, ${inboxCount} new alerts` : ''}`} aria-expanded={profileOpen} aria-controls="qenilo-profile-menu" onClick={() => setProfileOpen(open => !open)}>
            <span className="nav-user-avatar" aria-hidden="true">{initial}{inboxCount > 0 && <i className="nav-avatar-dot"/>}</span><span className="nav-user-name">{username}</span><span className="nav-profile-chevron" aria-hidden="true">⌄</span>
          </button>
          {profileOpen && <div className="nav-profile-menu" id="qenilo-profile-menu">
            <div className="nav-profile-summary"><span>Signed in as {role === 'admin' ? 'administrator' : role === 'guest' ? 'guest' : 'learner and teacher'}</span><strong>{username}</strong></div>
            {menuItems.map(item => <button key={item.id} className="nav-profile-item" type="button" aria-current={activePage === item.id ? 'page' : undefined} onClick={() => choose(item)}>
              <Icon name={item.icon} size={17}/><span>{item.label}</span>{item.count > 0 && <span className="nav-count">{item.count}</span>}
            </button>)}
            <div className="nav-profile-divider" role="separator"/>
            <button className="nav-profile-item" type="button" disabled={signingOut} onClick={() => choose({ onClick: onSwitchAccount })}><Icon name="user" size={17}/><span>Switch account</span></button>
            <button className="nav-profile-item is-danger" type="button" onClick={onSignOut} disabled={signingOut}><Icon name="hangUp" size={17}/><span>{signingOut ? 'Signing out…' : 'Sign out'}</span></button>
          </div>}
        </div> : <button className="nav-signin" type="button" onClick={() => onOpenSignIn()}>Sign in</button>}</div>
      </nav>
    </header>
    {!sectionLinks && <nav className="mobile-tabbar" aria-label="Main navigation">
      <ul style={{ '--tab-count': links.length + 1 }}>{links.map(tab => <li key={tab.id}>
        <button className={`mobile-tab ${activePage === tab.id ? 'is-active' : ''}`} type="button" onClick={() => tab.onClick?.()} aria-current={activePage === tab.id ? 'page' : undefined}>
          <span className="mobile-tab-icon"><Icon name={tab.icon} size={21}/>{tab.count > 0 && <span className="mobile-tab-count">{tab.count}</span>}</span>
          <span>{tab.label}</span>
        </button>
      </li>)}
        <li><button className={`mobile-tab ${profileActive || profileOpen ? 'is-active' : ''}`} type="button" data-profile-toggle aria-expanded={username ? profileOpen : undefined} onClick={() => (username ? setProfileOpen(open => !open) : onOpenSignIn())}>
          <span className="mobile-tab-icon">{username ? <span className="mobile-tab-avatar">{initial}</span> : <Icon name="user" size={21}/>}{inboxCount > 0 && <span className="mobile-tab-count">{inboxCount}</span>}</span>
          <span>{username ? 'Profile' : 'Sign in'}</span>
        </button></li>
      </ul>
    </nav>}
  </>;
}
