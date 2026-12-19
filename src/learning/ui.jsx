import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { loadResource, responseCache } from '../lib/api.js';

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
  // Show the last copy of this page's data at once (if there is one) while a fresh copy loads.
  const [state, setState] = useState(() => ({ path, data: path ? responseCache.get(path) ?? null : null, error: '', loading: Boolean(path) }));
  const generation = useRef(0);
  const load = useCallback(async (force = true) => {
    if (!path) return;
    const request = ++generation.current;
    setState(current => ({ path, data: current.path === path ? current.data : responseCache.get(path) ?? null, loading: true, error: '' }));
    try {
      const data = await loadResource(path, { force: force !== false });
      if (generation.current !== request) return;
      responseCache.set(path, data);
      setState({ path, data, error: '', loading: false });
    } catch (error) {
      if (generation.current !== request) return;
      responseCache.delete(path);
      setState({ path, data: null, error: error.message, loading: false });
    }
  }, [path]);
  useEffect(() => {
    load(false);
    return () => { generation.current += 1; };
  }, [load]);
  const setData = useCallback(data => {
    if (path) responseCache.set(path, data);
    setState(current => ({ ...current, path, data }));
  }, [path]);
  const visible = state.path === path ? state : { data: responseCache.get(path) ?? null, error: '', loading: Boolean(path) };
  return { ...visible, reload: load, setData };
}

export function LearningShell({ navigation, activePage, children, toast, wide = false }) {
  return <div className="app-shell"><main className="dashboard-main">
    <PageHeader {...navigation} activePage={activePage}/>
      <div className={`learn-content ${wide ? 'is-wide' : ''}`}>
        {import.meta.env?.VITE_ENABLE_SYNTHETIC_ENGAGEMENT_MODEL === 'true' && <p className="progress-note" role="note"><strong>Demonstration mode.</strong> Synthetic model results are unvalidated and must not be used to assess students.</p>}
        {children}
      </div>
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

/** A shimmering placeholder block shown while content loads. */
export function Skeleton({ width = '100%', height = 14, radius = 8, className = '', style }) {
  return <span className={`skeleton ${className}`} style={{ width, height, borderRadius: radius, ...style }} aria-hidden="true"/>;
}

function SkeletonCard() {
  return <div className="skeleton-card">
    <Skeleton width={42} height={42} radius={12}/>
    <Skeleton width="72%" height={18}/>
    <Skeleton width="92%"/>
    <Skeleton width="58%"/>
    <div className="skeleton-row"><Skeleton width={70} height={22} radius={999}/><Skeleton width={90} height={22} radius={999}/></div>
  </div>;
}

/**
 * Loading placeholder. Pages show a skeleton shaped like the content that is coming, so the layout does
 * not jump when data arrives. `variant="inline"` keeps the small spinner for overlays.
 */
export function Loading({ label = 'Loading…', variant = 'page' }) {
  if (variant === 'inline') return <div className="learn-loading" role="status"><span className="learn-spinner" aria-hidden="true"/>{label}</div>;
  return <div className={`skeleton-page is-${variant}`} role="status" aria-busy="true">
    <span className="sr-only">{label}</span>
    <div className="skeleton-title"><Skeleton width={110} height={12}/><Skeleton width="min(420px, 70%)" height={34} radius={10}/><Skeleton width="min(560px, 90%)"/></div>
    {variant === 'cards' ? <div className="skeleton-grid">{[0, 1, 2, 3, 4, 5].map(index => <SkeletonCard key={index}/>)}</div>
      : variant === 'list' ? <div className="skeleton-list">{[0, 1, 2, 3, 4].map(index => <div className="skeleton-list-row" key={index}><Skeleton width={38} height={38} radius={10}/><div><Skeleton width="45%" height={15}/><Skeleton width="70%"/></div></div>)}</div>
      : <div className="skeleton-detail">
        <div className="skeleton-stats">{[0, 1, 2, 3].map(index => <div className="skeleton-card is-stat" key={index}><Skeleton width="50%" height={12}/><Skeleton width="65%" height={26}/></div>)}</div>
        <div className="skeleton-card is-wide"><Skeleton width="30%" height={18}/><Skeleton height={180} radius={12}/></div>
        <div className="skeleton-list">{[0, 1, 2].map(index => <div className="skeleton-list-row" key={index}><Skeleton width={38} height={38} radius={10}/><div><Skeleton width="45%" height={15}/><Skeleton width="70%"/></div></div>)}</div>
      </div>}
  </div>;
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
