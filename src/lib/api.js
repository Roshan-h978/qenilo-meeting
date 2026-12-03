// Small fetch wrapper for the Django API: session cookies, CSRF header and readable errors.

function readCookie(name) {
  const match = document.cookie.split('; ').find(item => item.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : '';
}

async function csrfToken() {
  const fromCookie = readCookie('csrftoken');
  if (fromCookie) return fromCookie;
  const response = await fetch('/api/auth/csrf/', { credentials: 'same-origin' });
  const data = await response.json();
  return data.csrfToken;
}

/** Django answers a failed CSRF/origin check with an HTML 403 page, which usually means the app was opened at an untrusted address. */
export function blockedRequestMessage() {
  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  return local
    ? 'The server refused this request. Refresh the page and try again.'
    : `This address (${window.location.host}) isn’t trusted by the server. Open QENILO at http://localhost:${window.location.port || '5174'} instead — the camera also only works there.`;
}

/** Fired when the server says the session has ended, so the app can return to the sign-in page. */
export const SIGNED_OUT_EVENT = 'qenilo:signed-out';

function isSignedOutResponse(status, data) {
  return status === 401 || (status === 403 && /credentials were not provided|not authenticated/i.test(data?.detail || ''));
}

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

/** Multipart upload that reports progress (0-1), used for lesson videos. */
export async function upload(path, { method = 'POST', form, onProgress }) {
  const token = await csrfToken();
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, path);
    request.withCredentials = true;
    request.setRequestHeader('X-CSRFToken', token);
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
 * @param path API path, e.g. '/api/learning/courses/'
 * @param options { method, body (object or FormData), keepalive }
 */
export async function api(path, { method = 'GET', body, keepalive = false } = {}) {
  const headers = {};
  const init = { method, credentials: 'same-origin', headers, keepalive };
  if (method !== 'GET') headers['X-CSRFToken'] = await csrfToken();
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError('Can’t reach the QENILO server. Check that the backend is running, then try again.', 0);
  }
  const data = response.status === 204 ? {} : await response.json().catch(() => null);
  if (!response.ok) {
    if (data === null && response.status === 403) throw new ApiError(blockedRequestMessage(), 403);
    if (isSignedOutResponse(response.status, data)) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    const message = data?.detail || firstMessage(data) || `The request failed (${response.status}).`;
    throw new ApiError(message, response.status, data || {});
  }
  return data || {};
}
