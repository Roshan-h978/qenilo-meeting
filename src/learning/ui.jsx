import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { api } from '../lib/api.js';

// Engagement states use the status palette with a text label beside every colour mark.
export const STATES = [
  { id: 'engaged', label: 'Engaged', color: '#0ca30c' },
  { id: 'partially_engaged', label: 'Partly engaged', color: '#eda100' },
  { id: 'disengaged', label: 'Disengaged', color: '#dc2626' },
  { id: 'face_not_visible', label: 'Face not visible', color: '#8a94ad' },
  { id: 'tab_away', label: 'Away from lesson', color: '#6250d6' },
  { id: 'camera_off', label: 'Camera off', color: '#cbd3e3' },
];
export const STATE_BY_ID = Object.fromEntries(STATES.map(state => [state.id, state]));

export const INTERVENTION_LABELS = {
  checkpoint: 'Checkpoint question',
  simplify: 'Simpler explanation',
  rewind: 'Rewind offer',
  break: 'Break reminder',
};

export function percent(value) {
  return value == null ? '—' : `${Math.round(value * 100)}%`;
}

export function duration(seconds) {
  if (seconds == null) return '—';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours) return `${hours} h ${minutes} min`;
  if (minutes) return `${minutes} min${rest ? ` ${rest} s` : ''}`;
  return `${rest} s`;
}

export function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function shortDate(iso) {
  return iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
}

/** Loads JSON from the API and exposes loading, error and reload. */
export function useApiData(path) {
  const [state, setState] = useState({ data: null, error: '', loading: Boolean(path) });
  const latest = useRef(path);
  const load = useCallback(async () => {
    if (!path) return;
    latest.current = path;
    setState(current => ({ ...current, loading: true, error: '' }));
    try {
      const data = await api(path);
      if (latest.current === path) setState({ data, error: '', loading: false });
    } catch (error) {
      if (latest.current === path) setState({ data: null, error: error.message, loading: false });
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load, setData: data => setState(current => ({ ...current, data })) };
}

export function LearningShell({ navigation, activePage, children, toast, wide = false }) {
  return <div className="app-shell"><main className="dashboard-main">
    <PageHeader {...navigation} activePage={activePage}/>
    <div className={`learn-content ${wide ? 'is-wide' : ''}`}>{children}</div>
    {toast && <div className="toast" role="status"><Icon name="check" size={16}/>{toast}</div>}
  </main></div>;
}

export function PageTitle({ eyebrow, title, description, actions, onBack, backLabel = 'Back' }) {
  return <header className="learn-title">
    {onBack && <button className="learn-back" type="button" onClick={onBack}><Icon name="back" size={16}/>{backLabel}</button>}
    <div className="learn-title-row">
      <div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{description && <p>{description}</p>}</div>
      {actions && <div className="learn-title-actions">{actions}</div>}
    </div>
  </header>;
}

export function Loading({ label = 'Loading…' }) {
  return <div className="learn-loading" role="status"><span className="learn-spinner" aria-hidden="true"/>{label}</div>;
}

export function ErrorNotice({ message, onRetry }) {
  if (!message) return null;
  return <div className="learn-error" role="alert"><Icon name="alert" size={17}/><span>{message}</span>{onRetry && <button type="button" onClick={onRetry}>Try again</button>}</div>;
}

export function EmptyState({ icon = 'book', title, children, action }) {
  return <div className="learn-empty"><span className="learn-empty-icon"><Icon name={icon} size={22}/></span><strong>{title}</strong>{children && <p>{children}</p>}{action}</div>;
}

export function StatePill({ state }) {
  const info = STATE_BY_ID[state];
  if (!info) return <span className="state-pill is-unknown">Waiting…</span>;
  return <span className="state-pill"><i style={{ background: info.color }} aria-hidden="true"/>{info.label}</span>;
}

/** Short facts shown side by side (for example "Video" and "2 questions"), separated by spacing instead of dots. */
export function Meta({ items }) {
  return <span className="meta">{items.filter(Boolean).map(item => <span key={item}>{item}</span>)}</span>;
}

export function Stat({ label, value, hint }) {
  return <div className="learn-stat"><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>;
}

export function Modal({ title, children, onClose, labelledBy = 'learn-modal-title' }) {
  useEffect(() => {
    if (!onClose) return undefined;
    const close = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);
  return <div className="learn-modal-backdrop" role="presentation">
    <section className="learn-modal" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
      <h2 id={labelledBy}>{title}</h2>
      {children}
    </section>
  </div>;
}
