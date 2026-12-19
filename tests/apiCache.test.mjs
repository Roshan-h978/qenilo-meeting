import test from 'node:test';
import assert from 'node:assert/strict';
import { api, authRequest, forgetTokens, loadResource, responseCache } from '../src/lib/api.js';

test('page reads share requests, reuse fresh data and clear on sign-out', async () => {
  const originalFetch = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = async (path, options) => {
    if (path === '/login') return Response.json({ access: 'test-token', accessExpiresIn: 300 });
    if (options.method === 'POST') return Response.json({ ok: true });
    reads += 1;
    return Response.json({ value: reads });
  };
  try {
    await authRequest('/login', {});
    const [first, second] = await Promise.all([loadResource('/courses'), loadResource('/courses')]);
    assert.deepEqual(first, second);
    assert.equal(reads, 1);
    assert.deepEqual(await loadResource('/courses'), first);
    assert.equal(reads, 1);
    assert.equal((await loadResource('/courses', { force: true })).value, 2);
    await api('/courses', { method: 'POST', body: {} });
    assert.equal((await loadResource('/courses')).value, 3);
    forgetTokens();
    assert.equal(responseCache.size, 0);
  } finally {
    forgetTokens();
    globalThis.fetch = originalFetch;
  }
});
