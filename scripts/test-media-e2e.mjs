// Local-only browser tests. No production credentials, recordings, or uploads.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';

const root = process.cwd();
const directory = mkdtempSync(join(tmpdir(), 'qenilo-e2e-'));
const python = process.env.QENILO_TEST_PYTHON || [
  resolve('backend/.venv/Scripts/python.exe'), resolve('backend/.venv/bin/python'),
].find(existsSync) || 'python';
const env = {
  ...process.env,
  PYTHONPATH: [join(root, 'backend'), process.env.PYTHONPATH].filter(Boolean).join(process.platform === 'win32' ? ';' : ':'),
  DJANGO_SETTINGS_MODULE: 'config.e2e_settings',
  QENILO_E2E_DB: join(directory, 'test.sqlite3'),
  DJANGO_DEBUG: 'true',
  DJANGO_SECRET_KEY: randomBytes(48).toString('hex'),
  JWT_SIGNING_KEY: randomBytes(48).toString('hex'),
};
const origin = 'http://127.0.0.1:15174';
const internetTest = process.argv.includes('--internet');
let backend, vite, browser;
let failures = 0;

function runPython(args, cwd = join(root, 'backend')) {
  const result = spawnSync(python, args, { cwd, env, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || result.error?.message || 'Python failed');
}

async function login(context, username) {
  await context.grantPermissions(['camera', 'microphone'], { origin });
  if (!internetTest) await context.route('**/api/rooms/ice-config/', route => route.fulfill({
    json: { iceServers: [{ urls: 'stun:127.0.0.1:9' }], turnEnabled: false },
  }));
  await context.addInitScript(() => {
    const NativePeerConnection = window.RTCPeerConnection;
    window.qeniloTestPeers = [];
    window.RTCPeerConnection = class extends NativePeerConnection {
      constructor(...args) { super(...args); window.qeniloTestPeers.push(this); }
    };
  });
  const page = await context.newPage();
  await page.goto(origin + '/#/sign-in');
  await page.getByLabel('Username or email').fill(username);
  await page.getByLabel('Password', { exact: true }).fill('Local-browser-test-password-480!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp('Profile menu for ' + username) })).toBeVisible({ timeout: 30000 });
  return page;
}

async function receivedVideo(page, name) {
  // Chrome may suspend rendering video in a background tab.
  await page.bringToFront();
  const remote = page.getByLabel(name + "'s camera", { exact: true });
  await expect(remote).toBeVisible({ timeout: 45000 });
  await expect.poll(() => remote.evaluate(element => ({
    width: element.videoWidth,
    frames: element.getVideoPlaybackQuality?.().totalVideoFrames ?? 0,
    audio: element.srcObject?.getAudioTracks().filter(track => track.readyState === 'live').length ?? 0,
  })), { timeout: 45000 }).toMatchObject({ audio: 1 });
  try {
    await expect.poll(() => remote.evaluate(element => element.videoWidth), { timeout: 45000, message: 'Remote video should have a decoded size' }).toBeGreaterThan(0);
  } catch (error) {
    console.error('Call video diagnostics', JSON.stringify(await page.evaluate(() => ({
      videos: [...document.querySelectorAll('video')].map(video => ({ label: video.getAttribute('aria-label'), width: video.videoWidth, readyState: video.readyState,
        tracks: video.srcObject?.getVideoTracks().map(track => ({ readyState: track.readyState, enabled: track.enabled, muted: track.muted })) })),
      peers: (window.qeniloTestPeers || []).map(peer => ({ state: peer.connectionState, ice: peer.iceConnectionState,
        senders: peer.getSenders().map(sender => ({ kind: sender.track?.kind, readyState: sender.track?.readyState, enabled: sender.track?.enabled })),
        receivers: peer.getReceivers().map(receiver => ({ kind: receiver.track.kind, readyState: receiver.track.readyState, muted: receiver.track.muted })) })),
    }))));
    throw error;
  }
  await expect.poll(() => remote.evaluate(element => element.getVideoPlaybackQuality().totalVideoFrames), { timeout: 45000, message: 'Remote video should render frames' }).toBeGreaterThan(0);
}

async function testCalls() {
  browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader',
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  });
  const hostContext = await browser.newContext();
  const studentContext = await browser.newContext();
  try {
    const host = await login(hostContext, 'e2e_host');
    const student = await login(studentContext, 'e2e_student');
    await host.goto(origin + '/#/meetings');
    await host.getByRole('button', { name: /Start an instant meeting/ }).click();
    await expect(host.getByRole('heading', { name: "Your meeting's ready" })).toBeVisible({ timeout: 30000 });
    const code = new URL(host.url()).hash.match(/\/meeting\/([A-Z0-9]{12})/i)?.[1];
    if (!code) throw new Error('Meeting code was not present in the host route');
    await host.getByRole('button', { name: 'Close', exact: true }).click();
    await student.goto(origin + '/#/join/' + code);
    await student.getByRole('button', { name: 'Join now' }).click();
    await receivedVideo(host, 'e2e_student');
    await receivedVideo(student, 'e2e_host');
    console.log('PASS two browser sessions received video frames and live audio tracks in both directions');
    if (internetTest) {
      const network = await host.evaluate(async () => {
        const peer = window.qeniloTestPeers.find(connection => connection.connectionState === 'connected');
        if (!peer) return { connected: false };
        const stats = await peer.getStats();
        let pair;
        stats.forEach(entry => {
          if (entry.type === 'transport' && entry.selectedCandidatePairId) pair = stats.get(entry.selectedCandidatePairId);
        });
        if (!pair) return { connected: true, selectedPair: false };
        return { connected: true, localType: stats.get(pair.localCandidateId)?.candidateType, remoteType: stats.get(pair.remoteCandidateId)?.candidateType };
      });
      console.log('Selected call path (same laptop)', JSON.stringify(network));
      const stun = await host.evaluate(async () => {
        const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] });
        const types = new Set();
        try {
          peer.createDataChannel('probe');
          await peer.setLocalDescription(await peer.createOffer());
          await new Promise(resolve => {
            const timer = setTimeout(resolve, 15000);
            const done = () => { if (peer.iceGatheringState === 'complete') { clearTimeout(timer); resolve(); } };
            peer.addEventListener('icegatheringstatechange', done);
            done();
          });
          for (const line of (peer.localDescription?.sdp || '').split('\n')) {
            const type = line.match(/ typ (\w+)/)?.[1];
            if (type) types.add(type);
          }
          return [...types];
        } finally { peer.close(); }
      });
      console.log('Public STUN candidate types', JSON.stringify(stun));
      if (!stun.includes('srflx')) throw new Error('Public STUN did not return a server-reflexive candidate on this network');
    }
    await student.getByRole('button', { name: /Turn off camera/ }).click();
    await expect(host.getByLabel("e2e_student's camera", { exact: true })).toHaveClass(/is-hidden/, { timeout: 15000 });
    await student.getByRole('button', { name: /Turn on camera/ }).click();
    await receivedVideo(host, 'e2e_student');
    console.log('PASS remote camera off/on recovery');
    let aiAvailable = false;
    await hostContext.route('**/api/learning/courses/ai/', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { available: aiAvailable } });
      return route.fulfill({ json: { draft: { title: 'AI test course', description: 'A course draft.', lessons: [
        { title: 'AI test lesson', notes: 'Lesson notes.', simplified_notes: 'Simple notes.', questions: [
          { prompt: 'Choose the answer', choices: ['First', 'Second'], correct_index: 0, explanation: 'The first answer.' },
        ] },
      ] } } });
    });
    await host.goto(origin + '/#/teach');
    await host.getByRole('button', { name: 'Generate with AI' }).click();
    await expect(host.getByRole('button', { name: 'Check again' })).toBeVisible();
    aiAvailable = true;
    await host.getByRole('button', { name: 'Check again' }).click();
    await host.getByLabel('Topic or instructions').fill('Databases');
    await host.getByLabel('Audience').fill('Students');
    await host.getByLabel('Number of lessons').selectOption('1');
    await host.getByRole('button', { name: 'Generate draft' }).click();
    await expect(host.getByRole('heading', { name: 'Review AI draft' })).toBeVisible();
    await host.getByLabel('Course title').fill('Reviewed AI course');
    await host.getByRole('button', { name: 'Save course draft' }).click();
    await expect(host.getByRole('heading', { name: 'Reviewed AI course' })).toBeVisible({ timeout: 30000 });
    await host.getByRole('button', { name: 'Generate lessons with AI' }).click();
    await host.getByLabel('Audience').fill('Students');
    await host.getByLabel('Number of lessons').selectOption('1');
    await host.getByRole('button', { name: 'Generate draft' }).click();
    await host.getByRole('button', { name: 'Add lessons' }).click();
    await expect(host.locator('.editor-lesson')).toHaveCount(2, { timeout: 30000 });
    console.log('PASS reviewed AI draft creation and lesson append (mock provider)');
    await student.goto(origin + '/#/study/1');
    await student.getByText('Study without the camera', { exact: true }).click();
    await student.getByRole('button', { name: 'Start lesson' }).click();
    await student.getByRole('button', { name: 'Finish lesson' }).click();
    await student.getByRole('dialog').getByRole('button', { name: /Finish/ }).click();
    await expect(student.getByRole('button', { name: 'Study this lesson again' })).toBeVisible({ timeout: 30000 });
    console.log('PASS study session and focus summary');
    await student.getByRole('button', { name: 'Study this lesson again' }).click();
    await student.getByText('Study with focus support', { exact: true }).waitFor();
    await student.getByRole('checkbox', { name: /I am 18 or over/ }).check();
    await student.getByRole('button', { name: 'Start lesson' }).click();
    const calibration = student.getByRole('progressbar');
    const noCamera = student.getByRole('button', { name: 'Continue without camera' });
    await expect(calibration.or(noCamera)).toBeVisible({ timeout: 60000 });
    if (await noCamera.isVisible()) {
      // The model is downloaded from Google Storage. Restricted test networks can block it; verify the
      // explicit no-camera recovery path instead of treating unavailable external networking as a bug.
      await noCamera.click();
      await expect(student.getByText('Camera is off. No camera-based engagement estimates are collected.')).toBeVisible();
      await student.getByRole('button', { name: 'Finish lesson' }).click();
      await student.getByRole('dialog').getByRole('button', { name: /Finish/ }).click();
      await expect(student.getByRole('button', { name: 'Study this lesson again' })).toBeVisible({ timeout: 30000 });
      console.log('PASS study fallback when the face model cannot be downloaded');
    } else {
      await student.getByRole('button', { name: 'Skip calibration' }).click();
      await expect(student.getByText('Analysed on this device. No video is sent or saved.')).toBeVisible({ timeout: 30000 });
      await expect(student.getByRole('status').filter({ hasText: /Detector:/ })).toBeVisible();
      await student.waitForTimeout(6000);
      await student.getByRole('button', { name: 'Turn camera off' }).click();
      await expect(student.getByText('Camera is off. No camera-based engagement estimates are collected.')).toBeVisible();
      await student.getByRole('button', { name: 'Finish lesson' }).click();
      await student.getByRole('dialog').getByRole('button', { name: /Finish/ }).click();
      await expect(student.getByRole('button', { name: 'Study this lesson again' })).toBeVisible({ timeout: 30000 });
      console.log('PASS camera-enabled study, detector, camera stop and summary');
    }
    const publicContext = await browser.newContext();
    try {
      const publicPage = await publicContext.newPage();
      await publicPage.goto(origin + '/#/');
      await expect(publicPage.getByRole('heading', { name: /Online lessons that notice you/i })).toBeVisible({ timeout: 30000 });
    } finally { await publicContext.close(); }
    console.log('PASS landing page navigation');
  } finally {
    await hostContext.close();
    await studentContext.close();
    await browser.close();
    browser = null;
  }
}

async function testPhysicalDevices() {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  const context = await browser.newContext();
  try {
    await context.grantPermissions(['camera', 'microphone'], { origin });
    const page = await context.newPage();
    await page.goto(origin);
    const result = await page.evaluate(async () => {
      const result = {};
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const audio = new AudioContext();
        try {
          await audio.resume();
          const analyser = audio.createAnalyser();
          audio.createMediaStreamSource(stream).connect(analyser);
          const samples = new Float32Array(analyser.fftSize);
          let peak = 0;
          for (let i = 0; i < 15; i++) {
            analyser.getFloatTimeDomainData(samples);
            peak = Math.max(peak, ...samples.map(Math.abs));
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          result.microphone = { opened: true, signalDetected: peak > 0.005 };
        } finally { stream.getTracks().forEach(track => track.stop()); await audio.close(); }
      } catch (error) { result.microphone = { opened: false, error: error.name }; }
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true });
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        await video.play();
        result.camera = { opened: true, width: video.videoWidth, height: video.videoHeight };
        try {
          const tracker = await import('/src/engagement/faceTracker.js');
          const model = await tracker.loadFaceLandmarker();
          let frames = 0, faces = 0;
          const stop = tracker.startFaceTracking(video, model, frame => { frames++; if (frame.face) faces++; }, () => {}, () => {});
          await new Promise(resolve => setTimeout(resolve, 3000));
          stop();
          result.faceTracking = { frames, faces };
        } catch (error) { result.faceTracking = { error: error.message }; }
        video.srcObject = null;
      } catch (error) { result.camera = { opened: false, error: error.name }; }
      finally { stream?.getTracks().forEach(track => track.stop()); }
      return result;
    });
    console.log('Physical device check', JSON.stringify(result));
    if (!result.camera?.opened || !result.microphone?.opened || !result.faceTracking?.frames) failures++;
  } finally { await context.close(); await browser.close(); browser = null; }
}

try {
  runPython(['manage.py', 'migrate', '--noinput']);
  runPython([join(root, 'scripts/e2e_seed.py')]);
  backend = spawn(python, ['-m', 'uvicorn', 'config.fastapi_app:application', '--host', '127.0.0.1', '--port', '18000', '--ws', 'wsproto'], {
    cwd: join(root, 'backend'), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let backendLog = '';
  backend.stdout.on('data', data => { backendLog += data; });
  backend.stderr.on('data', data => { backendLog += data; });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (backend.exitCode != null) throw new Error(backendLog);
    try { if ((await fetch('http://127.0.0.1:18000/api/health/')).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!ready) throw new Error('Local API did not start. ' + backendLog);
  vite = await createServer({ server: {
    host: '127.0.0.1', port: 15174, strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:18000', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:18000', changeOrigin: true, ws: true },
    },
  } });
  await vite.listen();
  try { await testCalls(); } catch (error) { console.error('FAIL browser workflow', error.message); failures++; }
  if (process.argv.includes('--physical')) {
    try { await testPhysicalDevices(); } catch (error) { console.error('FAIL physical devices', error.message); failures++; }
  }
} finally {
  await browser?.close().catch(() => {});
  await vite?.close();
  if (backend && backend.exitCode == null) {
    backend.kill();
    await new Promise(resolve => backend.once('exit', resolve));
  }
  if (directory.startsWith(join(tmpdir(), 'qenilo-e2e-'))) rmSync(directory, { recursive: true, force: true });
}
if (failures) process.exitCode = 1;
