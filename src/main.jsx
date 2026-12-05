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

// Wake the API (it may be asleep on the free hosting plan) while the page is still rendering.
if (import.meta.env.PROD) fetch('/api/health/', { cache: 'no-store' }).catch(() => {});

createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
);
