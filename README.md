# QENILO — engagement-aware online learning

QENILO is a web e-learning platform that detects a student's engagement in real time from an ordinary webcam and adapts the lesson when attention drifts, without sending any video to the server. Lecturers get a live class view and lesson analytics that show where students lose focus. The platform also includes live video meetings for classes.

It is the Final Year Project described in the Investigation Report "Enhancing E-Learning Effectiveness: A Real-Time Student Engagement Detection System Using Computer Vision and Adaptive Content Delivery".

## How engagement detection works

1. **On-device face tracking.** MediaPipe Face Landmarker runs in the browser (WebAssembly) at about 15 frames per second. Its runtime files are served by this app, not a CDN.
2. **Attention cues.** Each frame gives head pose (yaw, pitch), gaze offsets (eye-look blendshapes) and eye closure (eye aspect ratio, Soukupová & Čech, 2016). No image or landmark data leaves the browser.
3. **Personal calibration.** A 30-second calibration records the student's resting head pose, gaze and eye openness.
4. **Ten-second windows.** Eight features are computed over a sliding 10-second window, the same length as DAiSEE clips (`src/engagement/featureSpec.json`).
5. **Classification.** The window is classified as *engaged*, *partially engaged* or *disengaged*. A transparent rule-based detector is used until a model trained on DAiSEE is exported to `public/models/` (see *Training the model*). Face not visible, lesson tab hidden and camera off are reported as separate states.
6. **Smoothing.** Scores are smoothed with hysteresis so one odd second does not change the state.
7. **Adaptive interventions.** After 15 seconds of sustained disengagement (within the 30-second objective), QENILO pauses the video and offers one fitting form of help: a checkpoint question, a rewind to where focus was lost, or a break reminder when the student looks tired. Long partial engagement triggers an offer of a simpler explanation. Every intervention can be dismissed, a 90-second cooldown separates them, and every outcome is logged.
8. **Self-reports.** Short focus check-ins (1–5) appear every five minutes of study.

Only per-second engagement states and scores are sent to the server, in batches every 5 seconds. Students can study without the camera, turn it off at any time, and export or delete their data under **Settings → Learning data**.

## Roles and features

- **Students:** join published courses, study lessons (video, notes, simpler notes) with consent and calibration, receive interventions, and see a focus summary after every lesson.
- **Instructors:** create courses and lessons (upload a video or link an https video file), write checkpoint questions with optional video timestamps, preview lessons without recording, follow a live class view (WebSocket), and read lesson analytics: attention across the video, the three biggest drop points, time in each state, intervention outcomes, self-rated focus and per-student results.
- **Administrators:** manage users, roles, courses and records in Django admin (`/admin/`).
- **Meetings:** instant meetings with invite codes, peer audio/video, chat, screen sharing and meeting notes (unchanged from the original QENILO workspace).

Registration asks whether the person wants to learn or teach. Administrator accounts are created with `python manage.py createsuperuser`.

## Run locally

1. Install Node.js (LTS).
2. In this folder, run `npm install`.
3. Start the backend as described below, then run `npm run dev` and open `http://localhost:5174`. QENILO uses port 5174 to avoid clashing with another local app on port 5173. Vite forwards `/api` requests to `http://127.0.0.1:8000`.

## Run the backend foundation

In a second terminal, from the `backend` folder:

1. Create a virtual environment with `python -m venv .venv`.
2. Activate it with `.\.venv\Scripts\Activate.ps1` on Windows.
3. Install dependencies with `pip install -r requirements.txt`.
4. Copy `.env.example` to `.env`.
5. Run `python manage.py migrate`, then `python manage.py runserver`.

The backend uses SQLite and an in-memory Channels layer for local development. Its health endpoint is `http://127.0.0.1:8000/api/health/`. PostgreSQL and Redis are configured through `DATABASE_URL` and `REDIS_URL` for deployment.

Account endpoints are `/api/auth/register/`, `/api/auth/login/`, `/api/auth/google/`, `/api/auth/token/refresh/`, `/api/auth/logout/` and `/api/auth/me/`. They return a short-lived JWT access token and keep the refresh token in an HttpOnly cookie (see *Security and privacy*). Meeting schedules, history, settings and outcomes remain browser-local and are not synced to accounts.

The sign-in page also supports Google Identity Services. To enable it, create a Google OAuth web client, add the local frontend origins (`http://localhost:5174` and `http://127.0.0.1:5174`) as authorized JavaScript origins, and put the same client ID in `.env.local` as `VITE_GOOGLE_CLIENT_ID` and in `backend/.env` as `GOOGLE_OAUTH_CLIENT_ID`. Restart both servers after setting the values. The client ID is public configuration; never put a client secret in the frontend. Google login verifies the ID token on the server and requires a verified email. If that email already belongs to a password account, the app asks the user to sign in with the password; automatic account linking is not enabled.

Authenticated meeting room endpoints are available at `POST /api/rooms/` (create), `GET /api/rooms/{code}/` (view room and participants), `POST /api/rooms/{code}/join/`, `POST /api/rooms/{code}/leave/`, and `POST /api/rooms/{code}/heartbeat/`. Room codes are shareable invitation codes. Presence expires after 90 seconds without a heartbeat. These endpoints provide room membership and presence data; they do not yet connect participants' audio or video.

Authenticated room signaling is available at `ws/rooms/{code}/` through the Vite `/ws` WebSocket proxy. Only active room members can connect. A connection receives a `ready` message with current participants, then `peer_joined` and `peer_disconnected` events. Clients exchange targeted `offer`, `answer`, and `ice_candidate` messages; room chat and heartbeat presence use the same connection. Signal payloads are limited to 64 KB. The app fetches ICE server configuration from `/api/rooms/ice-config/`, retries signaling after network drops, and restarts ICE after a peer connection degrades.

For local testing without a provider account, Metered documents a public static-auth Open Relay endpoint. It advertises 20 GB of free TURN usage monthly, but its static credentials are shared, so reliability and availability are outside this project's control; use project-specific credentials or a managed/server-owned relay for production. The example is in `backend/.env.example`. For a self-hosted coturn relay, set `TURN_URLS` and `TURN_SHARED_SECRET`. Or create a Cloudflare Realtime TURN key and a narrowly scoped API token, then set `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN`; the backend requests short-lived ICE credentials and never sends the API token to browsers. Keep all relay secrets in the backend and restart Django after changes. Cloudflare lists TURN at $0.05 per real-time GB of outbound data, with the first 1,000 GB monthly free; check its current [TURN pricing](https://developers.cloudflare.com/realtime/turn/faq/) before enabling. Without relay credentials, the app uses public STUN servers and some networks may still block media.

## First accounts

Open the app and choose **Create an account**, picking *Learn* or *Teach*. Locally, create an administrator with `python manage.py createsuperuser` in the `backend` folder; administrators manage users, roles and courses at `/admin/` (or your `DJANGO_ADMIN_URL`).

## Security and privacy

- Camera video is analysed only in the browser; the API accepts nothing but engagement states and scores.
- Sign-in uses JWT: a 10-minute access token kept only in memory and sent as a bearer token, and a 7-day refresh token in an HttpOnly, Secure, SameSite=Strict cookie that scripts cannot read. Refresh tokens rotate on every use and are blacklisted on sign-out. Requests must carry the app's `X-Requested-With` header and JSON bodies, which blocks forged cross-site forms.
- WebSockets carry the access token as a subprotocol (never in the URL) and accept only the app's own origins.
- Uploaded videos are served through links signed for one user and lesson that expire after six hours; enrolment is checked on every request.
- Passwords are hashed with Argon2 and must be at least 12 characters, not common, not numeric-only and not similar to the username. After 10 wrong passwords an account name is locked for 15 minutes, on top of per-address limits.
- All database access goes through Django's ORM with parameterised queries; there is no raw SQL.
- Role checks on every endpoint: instructors manage only their own courses; students see lessons only after enrolling, and never see checkpoint answers (answers are checked on the server).
- Uploads must be MP4, WebM, OGG or MOV by extension **and** by file signature, at most 500 MB, and are stored under random names. Videos are streamed only to the course instructor and enrolled students, and are deleted with their lesson or course.
- Input limits on every field, finite-number checks on engagement data, at most 120 samples per request and six hours of samples per study session.
- Per-user rate limits on writes (change them with `LEARNING_STUDY_RATE`, `LEARNING_SESSION_START_RATE`, `LEARNING_CONTENT_RATE`, `LEARNING_UPLOAD_RATE`, `LEARNING_DATA_RATE`), plus the existing sign-in and registration limits.
- Students can export or permanently delete their engagement data.
- The production app sends a strict Content-Security-Policy, HSTS, `X-Frame-Options: DENY`, `nosniff` and a Permissions-Policy that allows the camera and microphone only on its own pages (`vercel.json`).
- `npm run dev` listens on this computer only. Use `npm run dev:network` only when you need to test from another device on a trusted network; the camera still needs `localhost` or HTTPS.
- With `DJANGO_DEBUG=false` the backend refuses to start without a secret key, database and Redis, and turns on HTTPS-only cookies, HSTS and SSL redirects (`python manage.py check --deploy` passes).

## Deploy (Render + Vercel)

The API runs on **Render** (`qenilo-api`, with Key Value `qenilo-redis`), the database on **Neon** (project `qenilo`, Singapore) and the React app on **Vercel** (`qenilo`). Vercel forwards `/api/...` to Render, so the browser only talks to one site and the refresh cookie stays first-party; WebSockets connect to Render directly.

1. **Render:** New → Blueprint → choose this repository. Fill in when asked:
   - `DATABASE_URL`: the Neon project's direct connection string (Neon → Connect → turn off connection pooling)
   - `FRONTEND_ORIGINS`: `https://qenilo.vercel.app` (your Vercel address)
   - `DJANGO_ADMIN_URL`: a hard-to-guess path such as `control-7f3k2/`
   - `DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_EMAIL`, `DJANGO_SUPERUSER_PASSWORD`: your first administrator. After the first deploy, delete `DJANGO_SUPERUSER_PASSWORD` in the service's Environment tab.
   - `GOOGLE_OAUTH_CLIENT_ID`: optional.
   The secret key and JWT signing key are generated by Render; the database and Redis accept no outside connections.
2. **Vercel:** Add New → Project → import this repository, name it `qenilo`. Add the environment variable `VITE_WS_URL` = `wss://qenilo-api.onrender.com` (and `VITE_GOOGLE_CLIENT_ID` if you use Google sign-in). Deploy.
3. If Render or Vercel gave a different address (because a name was taken), update the API address in `vercel.json` (the rewrite and the `wss://` entry in the Content-Security-Policy) and `FRONTEND_ORIGINS` on Render.
4. Open `https://<your-api>/<DJANGO_ADMIN_URL>` to sign in to Django admin.

Free plan limits: the Render service sleeps after 15 minutes without traffic (the first request then takes about a minute), Neon's free plan suspends the database when idle (it wakes in about a second) and keeps a short restore history, and uploaded videos are lost when the service restarts. Use video links, or add a Render disk and set `DJANGO_MEDIA_ROOT` to it, for lasting uploads.

## Tests

- Backend: `python manage.py test` in `backend` (accounts, meetings, courses, sessions, analytics, privacy endpoints, uploads, rate limits, live class WebSocket).
- Engagement engine: `npm test` (features, calibration, classifier, tracker and intervention policy).
- Model pipeline: `python -m unittest discover -s ml -p "test_*.py"` (checks that Python computes exactly the same features as the browser, and that training and export work).
- Browser media workflow: `npm run test:media` starts an isolated local API and Vite server with a temporary SQLite database. It checks two independent Chrome sessions, remote video frames and audio tracks, camera controls, study summaries, camera-enabled tracking and the public landing page. Install Google Chrome and the backend dependencies in `backend/.venv` first. Set `QENILO_TEST_PYTHON` to use a different Python executable.
- Laptop devices: `npm run test:media -- --physical` also opens the default camera and microphone briefly and runs face tracking locally. It reports device access, microphone signal and face/frame counts. It does not record or upload media. Keep your face in view and speak during the check. The microphone signal can be absent in a quiet room.
- Public STUN: `npm run test:media -- --internet` tests candidate gathering and reports the selected path for a same-laptop call. See [the pilot guide](ml/PILOT.md) for separate-network tests and local evaluation of independently labeled observations.

The browser test uses simulated media for the two call participants. It cannot establish connectivity across separate networks or measure engagement accuracy. Those checks require consenting participants, separate devices and independently labeled observations.

## Groq course drafting

Set `GROQ_API_KEY` in the backend environment or Render service environment. Create a key in the [Groq Console](https://console.groq.com/keys). Keep it server-side: never put it in a `VITE_` variable or commit it. `GROQ_MODEL` defaults to `openai/gpt-oss-120b` and can be changed to a model enabled for your account. `COURSE_AI_RATE` defaults to `5/hour` per signed-in account. Requests may incur provider charges; set a usage limit in the provider console.

In **Your courses**, choose **Generate with AI** and enter a topic, audience and level. Review and edit the generated lessons, explanations and checkpoint answers before saving. New courses remain unpublished. The course editor also offers AI lesson generation to append reviewed lessons. Add videos manually in the lesson editor. Prompts are sent to Groq, and generated content can contain errors. Without a key, the UI explains that generation is unavailable and manual course editing remains available.

## Training the model

DAiSEE (Gupta et al., 2016) must be requested from its authors; it cannot be included in this repository.

1. Create an environment: `python -m venv ml/.venv`, then `ml/.venv/Scripts/pip install -r ml/requirements.txt`.
2. Download MediaPipe's `face_landmarker.task` (the same model the browser uses).
3. Extract features: `python ml/extract_daisee.py --daisee path/to/DAiSEE --model face_landmarker.task`.
4. Train and export: `python ml/train.py`. This compares logistic regression and a random forest on the validation split, evaluates the selected model on the test split (macro-F1, balanced accuracy, per-class recall, quadratic weighted kappa and the majority-class baseline), writes `ml/reports/evaluation.json`, and exports `public/models/engagement.onnx` with `engagement.json`.

The browser loads the ONNX model automatically with ONNX Runtime Web; the detector name shown under **Detector details** changes from `rules-v1` to `onnx-…`.

## Meeting features

- Create a titled meeting workspace.
- Start an instant meeting, create its room on the Django backend, and copy its invitation code.
- Join an existing room by entering its invitation code.
- Exchange participant audio/video, list room participants, and send live in-room chat when peers connect.
- Preview your camera and control local microphone/camera tracks with browser permission.
- Preview a screen share locally with browser permission.
- Capture notes, decisions, and action items with optional owners; copy the outcome summary.
- Save meeting workspaces and outcomes in Recent Meetings.
- Schedule meetings in a browser-local calendar.
- Set a display name and default microphone/camera preferences.

## Source layout

- `src/App.jsx` routes between pages (hash routes such as `#/learn`, `#/study/3`, `#/teach/courses/1`) and connects their data and actions.
- `src/engagement/` is the engagement engine: face features, feature windows, classifiers, state tracker, intervention policy and the MediaPipe loop.
- `src/learning/` contains the learning pages (landing, learn, course, study, focus summary, teach, course editor, lesson analytics, live class) and charts.
- `src/lib/api.js` holds the in-memory access token, refreshes it, and wraps API calls, uploads and WebSockets.
- `backend/learning/` contains courses, lessons, study sessions, engagement samples, interventions, self-reports, analytics and the live class WebSocket.
- `ml/` contains the DAiSEE feature extraction, training and ONNX export.
- `src/hooks/` contains the meeting session, calendar, preferences, and notification logic.
- `src/pages/` contains the account, home, calendar, recent meetings, settings, and meeting workspace screens.
- `src/components/` contains shared account layout, controls, and the meeting outcomes board.
- `src/App.css` contains the interface styles.
- `backend/` contains the Django API and ASGI/Channels foundation.

## Current limits

Run `npm run check:live` to check the public Vercel proxy and Render API
without sending credentials. The check expects the health endpoint to respond
successfully and protected learning routes to reject anonymous requests with
401 or 403. A 404 can indicate an outdated deployment. Pass a different base URL
after `--` to check another environment. This check cannot verify signed-in
workflows, camera access, or calls between two devices.

Meeting rooms connect browser peers using WebRTC through authenticated Django Channels signaling. The interface supports room codes, live participant presence, peer audio/video, screen share tracks, and live chat. Connectivity falls back across two public STUN servers and supports an optional TURN relay with short-lived credentials, automatic ICE recovery, and signaling reconnection. A TURN server must be provisioned and configured for relay connectivity on restrictive networks. Chat is live only and is not saved. Schedules, meeting history, settings, and outcomes remain browser-local; reminders are not sent. Production multi-process signaling requires `REDIS_URL` to point to a running Redis service.

The planned production architecture is React with Django REST Framework, Django Channels, WebRTC or a media server such as LiveKit, and PostgreSQL.

For learning: until a model trained on DAiSEE is exported, engagement comes from the rule-based detector, whose thresholds are reasoned from the literature rather than learned. Accuracy against human observers (Cohen's kappa) and usability (SUS) still need to be measured in the pilot evaluation. Videos linked from page-based hosts such as YouTube cannot be paused or rewound; use uploaded files or direct https video links.
