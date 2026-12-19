// Read-only deployment checks. No user credentials are sent.
import { pathToFileURL } from 'node:url';

export const DEFAULT_BASES = ['https://qenilo.vercel.app', 'https://qenilo-api.onrender.com'];
const protectedPaths = [
  '/api/learning/courses/?scope=teaching',
  '/api/learning/me/progress/',
  '/api/learning/inbox/',
  '/api/learning/courses/1/analytics/',
];

export async function checkDeployment(base, fetcher = fetch) {
  const results = [];
  for (const path of ['/api/health/', ...protectedPaths]) {
    try {
      const response = await fetcher(new URL(path, base), {
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(120000),
      });
      let ok = path === '/api/health/' ? response.ok : [401, 403].includes(response.status);
      if (path === '/api/health/' && ok) {
        const body = await response.json();
        ok = body.status === 'ok' && body.service === 'qenilo-api';
      }
      results.push({ path, status: response.status, ok });
    } catch (error) {
      results.push({ path, status: 'unreachable', ok: false, error: error.message });
    }
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bases = process.argv.slice(2);
  for (const base of bases.length ? bases : DEFAULT_BASES) {
    const results = await checkDeployment(base);
    console.log(base);
    for (const result of results) console.log(`  ${result.ok ? 'PASS' : 'FAIL'} ${result.status} ${result.path}`);
    if (results.some(result => !result.ok)) process.exitCode = 1;
  }
}
