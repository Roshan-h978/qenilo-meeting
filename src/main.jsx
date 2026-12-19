import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '@fontsource-variable/inter';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/instrument-serif/400-italic.css';
import './App.css';
import './glass.css';
import './learning.css';
import './theme.css';
import './meeting.css';

// Shared meeting links look like /join/abcd-efgh-ijkl; the app itself routes with #/join/CODE.
const sharedJoin = window.location.pathname.match(/^\/join\/([A-Za-z0-9-]{12,14})\/?$/);
if (sharedJoin) window.history.replaceState(null, '', `/#/join/${sharedJoin[1].replace(/-/g, '').toUpperCase()}`);

// Wake the API (it may be asleep on the free hosting plan) while the page is still rendering.
if (import.meta.env.PROD) fetch('/api/health/', { cache: 'no-store' }).catch(() => {});

// Open the connection to the API host early (from configuration, not a fixed address) so the call socket starts faster.
const apiOrigin = (import.meta.env.VITE_WS_URL || (import.meta.env.PROD ? 'wss://qenilo-api.onrender.com' : '')).replace(/^ws/, 'http').replace(/(https?:\/\/[^/]+).*/, '$1');
if (/^https?:\/\//.test(apiOrigin) && !document.querySelector(`link[rel="preconnect"][href="${apiOrigin}"]`)) {
  const hint = Object.assign(document.createElement('link'), { rel: 'preconnect', href: apiOrigin, crossOrigin: '' });
  document.head.appendChild(hint);
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
);
