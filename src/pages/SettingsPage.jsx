import React, { useState } from 'react';
import Icon from '../components/Icon.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { api } from '../lib/api.js';

function LearningDataSection({ onToast }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  const exportData = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api('/api/learning/me/data/');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'qenilo-engagement-data.json';
      link.click();
      URL.revokeObjectURL(link.href);
      onToast?.(`Exported ${data.sessions.length} study session${data.sessions.length === 1 ? '' : 's'}`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const deleteData = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api('/api/learning/me/data/', { method: 'DELETE' });
      setConfirming(false);
      onToast?.(`Deleted ${result.deletedSessions} study session${result.deletedSessions === 1 ? '' : 's'}`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return <section aria-labelledby="settings-learning-title">
    <div className="settings-panel-heading"><div><h2 id="settings-learning-title">Learning data</h2><p>QENILO stores engagement scores, help you received and focus check-ins for each lesson. Camera video is never stored.</p></div></div>
    <div className="preference-row"><div><strong>Export my data</strong><span>Download every engagement record held about you as a JSON file.</span></div><button className="learn-button" type="button" disabled={busy} onClick={exportData}><Icon name="download" size={15}/>Export</button></div>
    <div className="preference-row"><div><strong>Delete my data</strong><span>Permanently remove all your study sessions and engagement records. Your account and course enrolments stay.</span></div>
      {confirming ? <div className="row-actions"><button className="learn-button is-danger" type="button" disabled={busy} onClick={deleteData}>Delete permanently</button><button className="learn-button is-quiet" type="button" onClick={() => setConfirming(false)}>Cancel</button></div>
        : <button className="learn-button is-danger" type="button" disabled={busy} onClick={() => setConfirming(true)}><Icon name="trash" size={15}/>Delete</button>}
    </div>
    {error && <div className="learn-error" role="alert"><Icon name="alert" size={17}/><span>{error}</span></div>}
  </section>;
}

function PreferenceToggle({ label, description, checked, onChange }) {
  return <div className="preference-row">
    <div><strong>{label}</strong><span>{description}</span></div>
    <button className={`setting-switch ${checked ? 'is-on' : ''}`} type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}><span/></button>
  </div>;
}

export default function SettingsPage({ navigation, onToast, toast, displayName, onDisplayNameChange, microphoneOn, onMicrophoneChange, cameraOn, onCameraChange, noiseSuppression, onNoiseSuppressionChange, echoCancellation, onEchoCancellationChange, autoGainControl, onAutoGainControlChange }) {
  const [section, setSection] = useState('meeting');
  const sections = [
    { id: 'profile', label: 'Profile', icon: 'users' },
    { id: 'meeting', label: 'Meeting', icon: 'video' },
    { id: 'audio', label: 'Audio', icon: 'mic' },
    ...(navigation.username ? [{ id: 'learning', label: 'Learning data', icon: 'shield' }] : []),
  ];
  return <div className="app-shell"><main className="dashboard-main">
    <PageHeader {...navigation} activePage="settings"/>
    <div className="settings-content">
      <div className="settings-titlebar"><div><span className="settings-breadcrumb">PREFERENCES</span><h1>Settings</h1></div><span className="settings-save-state"><Icon name="check" size={14}/> Saved on this device</span></div>
      <div className="settings-workspace">
        <nav className="settings-sidebar" aria-label="Settings categories">{sections.map(item => <button key={item.id} type="button" className={`settings-side-link ${section === item.id ? 'is-active' : ''}`} aria-current={section === item.id ? 'page' : undefined} onClick={() => setSection(item.id)}><Icon name={item.icon} size={17}/><span>{item.label}</span></button>)}</nav>
        <div className="settings-panel">
          {section === 'profile' && <section aria-labelledby="settings-profile-title">
            <div className="settings-panel-heading"><div><h2 id="settings-profile-title">Profile</h2><p>Your name shown to people in a meeting.</p></div></div>
            <label className="settings-field">Display name<input value={displayName} onChange={event => onDisplayNameChange(event.target.value)} maxLength={40} placeholder="Enter your name"/><span>{displayName.length}/40 characters</span></label>
          </section>}
          {section === 'meeting' && <section aria-labelledby="settings-meeting-title">
            <div className="settings-panel-heading"><div><h2 id="settings-meeting-title">Meeting</h2><p>Choose what is enabled when you join.</p></div></div>
            <PreferenceToggle label="Microphone" description="Turn on your microphone when a meeting starts." checked={microphoneOn} onChange={onMicrophoneChange}/>
            <PreferenceToggle label="Camera" description="Turn on your camera when a meeting starts." checked={cameraOn} onChange={onCameraChange}/>
          </section>}
          {section === 'audio' && <section aria-labelledby="settings-audio-title">
            <div className="settings-panel-heading"><div><h2 id="settings-audio-title">Audio processing</h2><p>Microphone adjustments applied when you join a meeting.</p></div></div>
            <PreferenceToggle label="Noise suppression" description="Reduce steady background sounds like fans and typing." checked={noiseSuppression} onChange={onNoiseSuppressionChange}/>
            <PreferenceToggle label="Echo cancellation" description="Help prevent speaker audio from returning through your microphone." checked={echoCancellation} onChange={onEchoCancellationChange}/>
            <PreferenceToggle label="Automatic microphone level" description="Adjust your microphone volume as you speak." checked={autoGainControl} onChange={onAutoGainControlChange}/>
          </section>}
          {section === 'learning' && <LearningDataSection onToast={onToast}/>}
        </div>
      </div>
      <p className="settings-footnote">Meeting preferences are stored in this browser and apply to this device.</p>
    </div>
    {toast && <div className="toast" role="status"><Icon name="check" size={16}/>{toast}</div>}
  </main></div>;
}
