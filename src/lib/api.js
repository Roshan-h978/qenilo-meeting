// API client for the Django backend, signed in with JWT.
//
// - The access token lives only in this module's memory, never in localStorage, so other scripts
//   cannot read it from storage. It expires after a few minutes.
// - The refresh token is an HttpOnly cookie that JavaScript cannot read at all. When the access
//   token is about to expire, refreshAccess() asks the server for a new one using that cookie.
// - Every request sends X-Requested-With so the server can refuse forged cross-site form posts.

const CLIENT_HEADERS = { 'X-Requested-With': 'qenilo' };
const EXPIRY_MARGIN_MS = 30 * 1000;

/** Fired when the server says the session has ended, so the app can return to the sign-in page. */
export const SIGNED_OUT_EVENT = 'qenilo:signed-out';

let accessToken = null;
let accessExpiresAt = 0;
let refreshInFlight = null;
let sessionGeneration = 0;

export class ApiError extends Error {
  constructor(message, status, fields = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

function firstMessage(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(firstMessage).find(Boolean);
  if (value && typeof value === 'object') return Object.values(value).map(firstMessage).find(Boolean);
  return '';
}

// A non-secret "this browser has a session" flag, so visitors who never signed in don't wait for the
// session check at startup. The session itself stays in the HttpOnly cookie.
export const SESSION_HINT_KEY = 'qenilo.hasSession';

export function hasSessionHint() {
  try { return localStorage.getItem(SESSION_HINT_KEY) === '1'; } catch { return false; }
}

function setSessionHint(on) {
  try { if (on) localStorage.setItem(SESSION_HINT_KEY, '1'); else localStorage.removeItem(SESSION_HINT_KEY); } catch { /* storage blocked */ }
}

function rememberTokens(data) {
  if (data?.access) {
    setSessionHint(true);
    accessToken = data.access;
    accessExpiresAt = Date.now() + (data.accessExpiresIn ?? 300) * 1000;
  }
  return data;
}

/**
 * Last successful GET response per path. Pages show it straight away when revisited and refresh it in
 * the background, so moving between pages no longer waits for the network. Cleared on sign-out.
 */
export const responseCache = new Map();
const resourceTimes = new Map();
const resourceRequests = new Map();
const RESOURCE_FRESH_MS = 15000;
let resourceRevision = 0;

/** Share page reads with prefetches and reuse very recent responses. */
export function loadResource(path, { force = false } = {}) {
  if (!force && responseCache.has(path) && Date.now() - (resourceTimes.get(path) ?? 0) < RESOURCE_FRESH_MS) {
    return Promise.resolve(responseCache.get(path));
  }
  if (!force && resourceRequests.has(path)) return resourceRequests.get(path);
  const generation = sessionGeneration;
  const revision = resourceRevision;
  const request = api(path).then(data => {
    if (generation !== sessionGeneration) throw new ApiError('Your session has ended.', 401);
    if (resourceRequests.get(path) === request && revision === resourceRevision) {
      responseCache.set(path, data);
      resourceTimes.set(path, Date.now());
    }
    return data;
  }).finally(() => {
    if (resourceRequests.get(path) === request) resourceRequests.delete(path);
  });
  resourceRequests.set(path, request);
  return request;
}

export function forgetTokens() {
  sessionGeneration += 1;
  accessToken = null;
  accessExpiresAt = 0;
  responseCache.clear();
  resourceTimes.clear();
  resourceRequests.clear();
  setSessionHint(false);
}

async function readJson(response) {
  if (response.status === 204) return {};
  return response.json().catch(() => null);
}

function errorFrom(response, data) {
  const message = data?.detail || firstMessage(data) || `The request failed (${response.status}).`;
  return new ApiError(message, response.status, data || {});
}

async function send(path, init) {
  try {
    return await fetch(path, init);
  } catch {
    throw new ApiError('Can’t reach the QENILO server. Check your connection and try again.', 0);
  }
}

/** Uses the refresh cookie to get a new access token. Returns { user, access } or null when signed out. */
export function refreshAccess() {
  refreshInFlight ??= (async () => {
    const generation = sessionGeneration;
    try {
      const response = await send('/api/auth/token/refresh/', { method: 'POST', credentials: 'same-origin', headers: CLIENT_HEADERS });
      const data = await readJson(response);
      if (generation !== sessionGeneration) return null;
      if (response.status === 401) {
        forgetTokens();
        return null;
      }
      if (!response.ok) throw errorFrom(response, data);
      return rememberTokens(data);
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** A valid access token, refreshed first when it is missing or about to expire. */
export async function getAccessToken() {
  if (accessToken && Date.now() < accessExpiresAt - EXPIRY_MARGIN_MS) return accessToken;
  const refreshed = await refreshAccess();
  if (!refreshed) {
    window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    throw new ApiError('Your session has ended. Sign in again.', 401);
  }
  return accessToken;
}

/** Sign-in, registration and Google sign-in: no token needed; the response carries one. */
export async function authRequest(path, body) {
  const response = await send(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { ...CLIENT_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await readJson(response);
  if (!response.ok) throw errorFrom(response, data);
  return rememberTokens(data);
}

export async function signOutRequest() {
  try {
    await send('/api/auth/logout/', { method: 'POST', credentials: 'same-origin', headers: CLIENT_HEADERS });
  } finally {
    forgetTokens();
  }
}

/**
 * @param path API path, e.g. '/api/learning/courses/'
 * @param options { method, body (object or FormData), keepalive }
 */
export async function api(path, { method = 'GET', body, keepalive = false } = {}, retried = false) {
  const headers = { ...CLIENT_HEADERS, Authorization: `Bearer ${await getAccessToken()}` };
  const init = { method, headers, keepalive, cache: 'no-store' };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await send(path, init);
  const data = await readJson(response);
  if (response.status === 401 && !retried) {
    // The token may have been revoked or expired early: refresh once, then retry.
    accessToken = null;
    accessExpiresAt = 0;
    return api(path, { method, body, keepalive }, true);
  }
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    throw errorFrom(response, data);
  }
  // A write can change lists and detail pages already cached elsewhere.
  if (method !== 'GET' && method !== 'HEAD') {
    resourceRevision += 1;
    resourceTimes.clear();
    resourceRequests.clear();
  }
  return data || {};
}

/** A GET that works signed in or out (for example a meeting preview opened from a shared link). */
export async function publicApi(path) {
  const headers = { ...CLIENT_HEADERS };
  if (accessToken || hasSessionHint()) {
    try { headers.Authorization = `Bearer ${await getAccessToken()}`; } catch { /* continue signed out */ }
  }
  const response = await send(path, { headers, cache: 'no-store' });
  const data = await readJson(response);
  if (!response.ok) throw errorFrom(response, data);
  return data || {};
}

/** Multipart upload that reports progress (0-1), used for lesson videos. */
export async function upload(path, { method = 'POST', form, onProgress }) {
  const token = await getAccessToken();
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, path);
    request.setRequestHeader('Authorization', `Bearer ${token}`);
    request.setRequestHeader('X-Requested-With', CLIENT_HEADERS['X-Requested-With']);
    request.upload.onprogress = event => { if (event.lengthComputable) onProgress?.(event.loaded / event.total); };
    request.onerror = () => reject(new ApiError('The upload failed. Check your connection and try again.', 0));
    request.onload = () => {
      let data = {};
      try { data = JSON.parse(request.responseText || '{}'); } catch { data = {}; }
      if (request.status >= 200 && request.status < 300) resolve(data);
      else reject(new ApiError(data.detail || firstMessage(data) || `The upload failed (${request.status}).`, request.status, data));
    };
    request.send(form);
  });
}

/**
 * Opens an authenticated WebSocket. The access token travels as a subprotocol, never in the URL.
 * VITE_WS_URL points at the API host in production (for example wss://qenilo-api.onrender.com);
 * in development the Vite proxy serves /ws on the app's own host.
 */
export async function openSocket(path) {
  const token = await getAccessToken();
  // Vercel's HTTP rewrite does not proxy WebSocket upgrades to Render.
  const configured = import.meta.env.VITE_WS_URL || (import.meta.env.PROD ? 'wss://qenilo-api.onrender.com' : '');
  const base = configured || `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`;
  return new WebSocket(`${base.replace(/\/$/, '')}${path}`, ['qenilo.jwt', token]);
}
