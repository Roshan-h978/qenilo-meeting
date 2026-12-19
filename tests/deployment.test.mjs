import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDeployment } from '../scripts/check-deployment.mjs';

test('deployment checks distinguish protected routes from missing routes', async () => {
  const results = await checkDeployment('https://example.test', async url => {
    if (url.pathname === '/api/health/') return Response.json({ status: 'ok', service: 'qenilo-api' });
    return new Response(null, { status: url.pathname.includes('/progress/') ? 404 : 401 });
  });
  assert.equal(results[0].ok, true);
  assert.equal(results.find(result => result.path.includes('/progress/')).ok, false);
  assert.equal(results.find(result => result.path.includes('/inbox/')).ok, true);
});

test('deployment checks report network failures', async () => {
  const results = await checkDeployment('https://example.test', async () => { throw new Error('offline'); });
  assert.ok(results.every(result => !result.ok && result.status === 'unreachable'));
});
