import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

function PanelHead({ title, subtitle, onClose, closeLabel }) {
  return <div className="mt-panel-head"><div><h3>{title}</h3>{subtitle && <span>{subtitle}</span>}</div><button className="mt-icon-button" type="button" onClick={onClose} aria-label={closeLabel || `Close ${title.toLowerCase()}`}><Icon name="close"/></button></div>;
}

export function InfoPanel({ title, roomCode, link, onCopyLink, onShareLink, onClose }) {
  return <>
    <PanelHead title="Meeting details" onClose={onClose}/>
    <div className="mt-panel-body">
      <section className="mt-info-block">
        <h4>Joining info</h4>
        <p className="mt-info-title">{title}</p>
        <div className="mt-copy-field"><span>{link}</span></div>
        <div className="mt-info-actions">
          <button type="button" className="mt-primary" onClick={onCopyLink}><Icon name="copy" size={15}/>Copy joining link</button>
          {typeof navigator !== 'undefined' && navigator.share && <button type="button" className="mt-secondary" onClick={onShareLink}><Icon name="sendLink" size={15}/>Share</button>}
        </div>
      </section>
      <section className="mt-info-block">
        <h4>Meeting code</h4>
        <p className="mt-code">{roomCode}</p>
        <p className="mt-muted">People can also type this code on the Meetings page to join.</p>
      </section>
      <section className="mt-info-block">
        <h4>Keyboard shortcuts</h4>
        <ul className="mt-shortcuts">
          <li><span>Microphone on/off</span><kbd>Ctrl</kbd>+<kbd>D</kbd></li>
          <li><span>Camera on/off</span><kbd>Ctrl</kbd>+<kbd>E</kbd></li>
          <li><span>Raise or lower hand</span><kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>H</kbd></li>
        </ul>
      </section>
    </div>
  </>;
}

export function PeoplePanel({ people, isHost, raisedHands, relayAvailable, status, onClose, onCopyLink, onMute, onStopVideo, onLowerHand, onRemove, onMuteAll, onLowerAllHands }) {
  const [query, setQuery] = useState('');
  const visible = people.filter(person => person.name.toLowerCase().includes(query.trim().toLowerCase()));
  // Raised hands first, in the order Meet shows them.
  const ordered = [...visible].sort((a, b) => Number(b.handRaised) - Number(a.handRaised) || Number(b.isLocal) - Number(a.isLocal));
  const othersUnmuted = people.some(person => !person.isLocal && person.micOn);
  return <>
    <PanelHead title="People" subtitle={`${people.length} in the call · ${status === 'connected' ? (relayAvailable ? 'relay ready' : 'direct connection') : status}`} onClose={onClose}/>
    <div className="mt-panel-body">
      <button type="button" className="mt-add-people" onClick={onCopyLink}><Icon name="plus" size={16}/>Add people — copy invite link</button>
      <input className="mt-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search for people" aria-label="Search for people"/>
      {isHost && <div className="mt-host-row">
        <button type="button" className="mt-secondary" onClick={onMuteAll} disabled={!othersUnmuted}><Icon name="micOff" size={15}/>Mute all</button>
        {raisedHands > 0 && <button type="button" className="mt-secondary" onClick={onLowerAllHands}><Icon name="hand" size={15}/>Lower all hands</button>}
      </div>}
      <ul className="mt-people">
        {ordered.map(person => <li key={person.key}>
          <span className={`mt-person-avatar ${person.isLocal ? 'is-self' : ''}`}>{person.name.charAt(0).toUpperCase()}</span>
          <span className="mt-person-name"><strong>{person.name}{person.isLocal ? ' (You)' : ''}</strong><small>{person.isHostTile ? 'Meeting host' : person.handRaised ? 'Hand raised' : 'Participant'}</small></span>
          {person.handRaised && (isHost && !person.isLocal
            ? <button type="button" className="mt-person-action is-hand" onClick={() => onLowerHand(person.userId)} title={`Lower ${person.name}'s hand`} aria-label={`Lower ${person.name}'s hand`}><Icon name="hand" size={15}/></button>
            : <span className="mt-person-state is-hand" title="Hand raised"><Icon name="hand" size={15}/></span>)}
          {isHost && !person.isLocal
            ? <>
              <button type="button" className={`mt-person-action ${person.micOn ? '' : 'is-off'}`} onClick={() => onMute(person.userId)} disabled={!person.micOn} title={person.micOn ? `Mute ${person.name}` : `${person.name} is muted`} aria-label={person.micOn ? `Mute ${person.name}` : `${person.name} is muted`}><Icon name={person.micOn ? 'mic' : 'micOff'} size={15}/></button>
              <button type="button" className={`mt-person-action ${person.showVideo ? '' : 'is-off'}`} onClick={() => onStopVideo(person.userId)} disabled={!person.showVideo} title={person.showVideo ? `Turn off ${person.name}'s camera` : `${person.name}'s camera is off`} aria-label={`Turn off ${person.name}'s camera`}><Icon name={person.showVideo ? 'video' : 'cameraOff'} size={15}/></button>
              <button type="button" className="mt-person-action is-danger" onClick={() => onRemove(person.userId, person.name)} title={`Remove ${person.name}`} aria-label={`Remove ${person.name} from the meeting`}><Icon name="removeUser" size={15}/></button>
            </>
            : <span className={`mt-person-state ${person.micOn ? '' : 'is-off'}`} title={person.micOn ? 'Microphone on' : 'Muted'}><Icon name={person.micOn ? 'mic' : 'micOff'} size={15}/></span>}
        </li>)}
      </ul>
      {!isHost && <p className="mt-muted mt-panel-note"><Icon name="shield" size={13}/>Only the meeting host can mute or remove other people.</p>}
    </div>
  </>;
}

export function ChatPanel({ messages, status, onSend, onClose }) {
  const [draft, setDraft] = useState('');
  const listRef = useRef(null);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);
  const submit = event => {
    event.preventDefault();
    if (onSend(draft)) setDraft('');
  };
  const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  return <>
    <PanelHead title="In-call messages" subtitle="Messages are only visible to people in the call and are deleted when it ends" onClose={onClose}/>
    <div className="mt-chat-list" ref={listRef} aria-live="polite">
      {messages.length ? messages.map((message, index) => {
        const grouped = index > 0 && messages[index - 1].userId === message.userId;
        return <article className={`mt-chat-message ${grouped ? 'is-grouped' : ''}`} key={`${message.sentAt}-${message.userId}-${index}`}>
          {!grouped && <header><strong>{message.username}</strong><time>{timeFormat.format(new Date(message.sentAt))}</time></header>}
          <p>{message.text}</p>
        </article>;
      }) : <div className="mt-chat-empty"><Icon name="chat" size={22}/><span>No messages yet. Say hello to everyone in the call.</span></div>}
    </div>
    <form className="mt-chat-form" onSubmit={submit}>
      <input value={draft} onChange={event => setDraft(event.target.value)} maxLength={1000} placeholder="Send a message to everyone" aria-label="Message"/>
      <button type="submit" disabled={!draft.trim() || status !== 'connected'} aria-label="Send message"><Icon name="arrow" size={16}/></button>
    </form>
  </>;
}

function Switch({ checked, onChange, label, description, icon }) {
  return <label className="mt-switch-row">
    <span className="mt-switch-icon"><Icon name={icon} size={17}/></span>
    <span className="mt-switch-text"><strong>{label}</strong><small>{description}</small></span>
    <input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)}/>
    <span className="mt-switch" aria-hidden="true"/>
  </label>;
}

export function HostPanel({ roomState, onToggle, onMuteAll, onEndForAll, onClose }) {
  return <>
    <PanelHead title="Host controls" subtitle="Use these settings to keep control of the meeting" onClose={onClose}/>
    <div className="mt-panel-body">
      <h4 className="mt-section-title">Meeting moderation</h4>
      <Switch icon="lock" label="Lock meeting" description="Nobody new can join, even with the link" checked={roomState.isLocked} onChange={enabled => onToggle('lock_room', enabled)}/>
      <h4 className="mt-section-title">Let everyone</h4>
      <Switch icon="mic" label="Turn on their microphone" description="Off mutes everyone and stops them unmuting" checked={!roomState.micsLocked} onChange={enabled => onToggle('lock_mics', !enabled)}/>
      <Switch icon="video" label="Turn on their video" description="Off turns cameras off and keeps them off" checked={!roomState.camerasLocked} onChange={enabled => onToggle('lock_cameras', !enabled)}/>
      <div className="mt-host-actions">
        <button type="button" className="mt-secondary" onClick={onMuteAll}><Icon name="micOff" size={15}/>Mute everyone now</button>
        <button type="button" className="mt-danger" onClick={onEndForAll}><Icon name="hangUp" size={15}/>End meeting for everyone</button>
      </div>
    </div>
  </>;
}
