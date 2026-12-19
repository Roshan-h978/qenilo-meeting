import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { AskTeacherPanel } from './teaching.jsx';
import { decideIntervention, KIND, shouldAskSelfReport } from '../engagement/policy.js';
import { EngagementTracker } from '../engagement/tracker.js';
import { api } from '../lib/api.js';
import { clock, ErrorNotice, LearningShell, Loading, Modal, PageTitle, percent, StatePill, useApiData } from './ui.jsx';
import useEngagementDetector from './useEngagementDetector.js';

const CALIBRATION_SECONDS = 30;
const FLUSH_SECONDS = 5;
const BREAK_SECONDS = 120;
const MAX_BUFFERED_SAMPLES = 600;

// ---------- Consent and setup ----------

function SetupPanel({ lesson, preview, onStart, starting, error }) {
  const [useCamera, setUseCamera] = useState(true);
  const [consent, setConsent] = useState(false);
  return <section className="study-setup">
    <div className="study-setup-card">
      <span className="course-card-icon"><Icon name="shield" size={22}/></span>
      <h2>Before you start</h2>
      <p>QENILO can use your webcam to notice when your focus drifts and offer help, such as a quick question, a simpler explanation, a rewind or a break.</p>
      <ul className="consent-points">
        <li><Icon name="check" size={16}/><span>Your video is analysed <strong>only on this device</strong>. It is never recorded, uploaded or stored.</span></li>
        <li><Icon name="check" size={16}/><span>{preview ? 'Preview results are not saved.' : 'Attention states, scores, lesson timestamps and calibration values can be saved. Your course instructor can see your name and live engagement state, and review lesson reports.'}</span></li>
        <li><Icon name="check" size={16}/><span>The scores describe attention behaviour — head direction, gaze and eye closure — not your emotions.</span></li>
        <li><Icon name="check" size={16}/><span>You can turn the camera off at any time, and export or delete your data in Settings.</span></li>
      </ul>
      <div className="study-mode-choice" role="radiogroup" aria-label="How do you want to study?">
        <button type="button" role="radio" aria-checked={useCamera} className={useCamera ? 'is-selected' : ''} onClick={() => setUseCamera(true)}><Icon name="camera" size={18}/><span><strong>Study with focus support</strong><small>Uses the camera on this device</small></span></button>
        <button type="button" role="radio" aria-checked={!useCamera} className={!useCamera ? 'is-selected' : ''} onClick={() => setUseCamera(false)}><Icon name="cameraOff" size={18}/><span><strong>Study without the camera</strong><small>No focus detection</small></span></button>
      </div>
      {useCamera && <label className="consent-check"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)}/><span>I am 18 or over and I agree to on-device engagement detection for this lesson.</span></label>}
      <ErrorNotice message={error}/>
      <button className="learn-button is-primary is-wide" type="button" disabled={starting || (useCamera && !consent)} onClick={() => onStart({ camera: useCamera, consent: useCamera && consent })}>
        {starting ? 'Starting…' : 'Start lesson'}
      </button>
    </div>
  </section>;
}

function CalibrationPanel({ detector, secondsLeft, onSkip, onWithoutCamera, onRetry }) {
  const videoRef = useRef(null);
  useEffect(() => { if (videoRef.current) videoRef.current.srcObject = detector.stream; }, [detector.stream]);
  const [faceRatio, setFaceRatio] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setFaceRatio(detector.calibrationFaceRatio()), 500);
    return () => window.clearInterval(timer);
  }, [detector]);

  return <section className="study-setup">
    <div className="study-setup-card is-calibration">
      <h2>Calibrating to you</h2>
      {detector.status === 'error' ? <>
        <ErrorNotice message={detector.error}/>
        <div className="landing-actions"><button className="learn-button" type="button" onClick={onRetry}>Try again</button><button className="learn-button is-primary" type="button" onClick={onWithoutCamera}>Continue without camera</button></div>
      </> : <>
        <p>Look at the screen as you normally would during a lesson. This takes {CALIBRATION_SECONDS} seconds and sets your personal baseline.</p>
        <div className="calibration-view">
          <video ref={videoRef} autoPlay muted playsInline aria-label="Your camera preview (stays on this device)"/>
          {detector.status !== 'ready' && <div className="calibration-overlay"><Loading variant="inline" label="Starting the face tracker…"/></div>}
        </div>
        {detector.status === 'ready' && <>
          <div className="calibration-progress" role="progressbar" aria-valuemin={0} aria-valuemax={CALIBRATION_SECONDS} aria-valuenow={CALIBRATION_SECONDS - secondsLeft}><span style={{ width: `${((CALIBRATION_SECONDS - secondsLeft) / CALIBRATION_SECONDS) * 100}%` }}/></div>
          <p className="calibration-status"><span>{secondsLeft} seconds left.</span> <span>{faceRatio > 0.6 ? 'Face detected.' : 'Move so your face is clearly visible.'}</span></p>
        </>}
        <button className="learn-button is-quiet" type="button" onClick={onSkip}>Skip calibration</button>
      </>}
    </div>
  </section>;
}

// ---------- Interventions ----------

function InterventionCard({ intervention, onAnswer, onResolve, onContinue, hasSimplified }) {
  const { kind, question, step, feedback } = intervention;
  if (kind === KIND.CHECKPOINT) {
    return <div className="intervention-card" role="dialog" aria-labelledby="intervention-title">
      <div className="intervention-head"><Icon name="idea" size={18}/><h3 id="intervention-title">Quick checkpoint</h3><button className="intervention-close" type="button" aria-label="Dismiss" onClick={() => onResolve('dismissed')}><Icon name="close" size={16}/></button></div>
      <p className="intervention-question">{question.prompt}</p>
      <div className="intervention-choices">{question.choices.map((choice, index) => {
        const status = step === 'feedback' ? (index === feedback.correctIndex ? 'is-correct' : index === feedback.choice ? 'is-wrong' : '') : '';
        return <button key={index} type="button" className={status} disabled={step === 'feedback' || intervention.busy} onClick={() => onAnswer(index)}>{choice}</button>;
      })}</div>
      {step === 'feedback' && <div className={`intervention-feedback ${feedback.correct ? 'is-correct' : 'is-wrong'}`}>
        <strong>{feedback.correct ? 'Correct — nice work.' : 'Not quite.'}</strong>{feedback.explanation && <span> {feedback.explanation}</span>}
        <button className="learn-button is-primary" type="button" onClick={onContinue}>Continue lesson</button>
      </div>}
    </div>;
  }
  const copy = {
    [KIND.REWIND]: { icon: 'rewind', title: 'Missed a bit?', text: `It looks like your attention drifted. Rewind to ${clock(intervention.rewindTo)} and watch that part again?`, accept: 'Rewind', decline: 'Keep going' },
    [KIND.BREAK]: { icon: 'break', title: 'Time for a short break?', text: 'You seem tired. A two-minute break can help you focus again.', accept: 'Take a break', decline: 'I’m fine' },
    [KIND.SIMPLIFY]: { icon: 'note', title: 'Want a simpler explanation?', text: hasSimplified ? 'There’s a shorter, simpler version of this lesson’s notes.' : '', accept: 'Show me', decline: 'No thanks' },
  }[kind];
  return <div className={`intervention-card ${kind === KIND.SIMPLIFY ? 'is-gentle' : ''}`} role="dialog" aria-labelledby="intervention-title">
    <div className="intervention-head"><Icon name={copy.icon} size={18}/><h3 id="intervention-title">{copy.title}</h3><button className="intervention-close" type="button" aria-label="Dismiss" onClick={() => onResolve('dismissed')}><Icon name="close" size={16}/></button></div>
    <p>{copy.text}</p>
    <div className="intervention-actions"><button className="learn-button is-primary" type="button" onClick={() => onResolve('accepted')}>{copy.accept}</button><button className="learn-button is-quiet" type="button" onClick={() => onResolve('dismissed')}>{copy.decline}</button></div>
  </div>;
}

function BreakOverlay({ until, onBack }) {
  const [left, setLeft] = useState(Math.ceil((until - Date.now()) / 1000));
  useEffect(() => {
    const timer = window.setInterval(() => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000))), 500);
    return () => window.clearInterval(timer);
  }, [until]);
  return <div className="break-overlay" role="dialog" aria-labelledby="break-title">
    <Icon name="break" size={28}/>
    <h3 id="break-title">{left > 0 ? `Break: ${clock(left)} left` : 'Ready when you are'}</h3>
    <p>Stand up, stretch, look at something far away and drink some water.</p>
    <button className="learn-button is-primary" type="button" onClick={onBack}>I’m back</button>
  </div>;
}

function SelfReportCard({ onSubmit, onSkip }) {
  return <div className="self-report" role="dialog" aria-labelledby="self-report-title">
    <strong id="self-report-title">How focused are you right now?</strong>
    <div className="self-report-scale">{[1, 2, 3, 4, 5].map(value => <button key={value} type="button" onClick={() => onSubmit(value)} aria-label={`${value} out of 5`}>{value}</button>)}</div>
    <div className="self-report-labels"><span>Not at all</span><span>Fully</span></div>
    <button className="learn-link" type="button" onClick={onSkip}>Skip</button>
  </div>;
}

// ---------- Focus side panel ----------

function FocusPanel({ live, detector, cameraOn, canUseCamera, onToggleCamera, onRetry, preview }) {
  const previewRef = useRef(null);
  const [showPreview, setShowPreview] = useState(false);
  const [debug, setDebug] = useState(false);
  const [, forceTick] = useState(0);
  useEffect(() => { if (previewRef.current) previewRef.current.srcObject = detector.stream; }, [detector.stream, showPreview]);
  useEffect(() => {
    if (!debug) return undefined;
    const timer = window.setInterval(() => forceTick(value => value + 1), 500);
    return () => window.clearInterval(timer);
  }, [debug]);
  const frame = detector.lastFrame.current;
  const number = value => (value == null || Number.isNaN(value) ? '—' : value.toFixed(2));

  return <aside className="focus-panel" aria-label="Focus support">
    <div className="focus-panel-head"><span className="focus-panel-title">Focus support</span>{preview && <span className="preview-badge">Preview</span>}</div>
    <StatePill state={live.state}/>
    {live.score != null && <div className="focus-meter" aria-label={`Attention ${percent(live.score)}`}><span style={{ width: `${live.score * 100}%` }}/></div>}
    <p className="focus-note">{cameraOn
      ? detector.status === 'ready' ? 'Analysed on this device. No video is sent or saved.' : detector.status === 'error' ? detector.error : 'Starting the camera…'
      : 'Camera is off. No camera-based engagement estimates are collected.'}</p>
    {cameraOn && detector.status === 'ready' && <p className="focus-note" role="status">
      {detector.classifierName === 'rules-v1' ? 'Detector: rule-based estimate' : `Detector: ${detector.classifierName}`}
      {detector.fps > 0 ? ` · ${detector.fps} frames/s` : ''}
      {detector.fps > 0 && detector.fps < 10 ? ' · Low frame rate may reduce reliability.' : ''}
    </p>}
    {cameraOn && detector.status === 'ready' && detector.faceVisible != null && <p className="focus-note" role="status">
      {detector.faceVisible ? 'Face visible' : 'Face not visible. Check lighting and move into the camera frame.'}
    </p>}
    {cameraOn && detector.status === 'error' && <button className="learn-button" type="button" onClick={onRetry}>Retry face tracking</button>}
    {canUseCamera && <button className="learn-button is-quiet is-wide" type="button" onClick={onToggleCamera}><Icon name={cameraOn ? 'cameraOff' : 'camera'} size={16}/>{cameraOn ? 'Turn camera off' : 'Turn camera on'}</button>}
    {cameraOn && detector.stream && <>
      <button className="learn-link" type="button" onClick={() => setShowPreview(value => !value)}>{showPreview ? 'Hide my camera' : 'Show my camera'}</button>
      {showPreview && <video className="focus-self-view" ref={previewRef} autoPlay muted playsInline aria-label="Your camera preview (stays on this device)"/>}
      <button className="learn-link" type="button" onClick={() => setDebug(value => !value)}>{debug ? 'Hide detector details' : 'Detector details'}</button>
      {debug && <dl className="focus-debug">
        <dt>Detector</dt><dd>{detector.classifierName || '—'}</dd>
        <dt>Frame rate</dt><dd>{detector.fps} fps</dd>
        <dt>Face</dt><dd>{frame?.face ? 'Found' : 'Not found'}</dd>
        <dt>Head yaw / pitch</dt><dd>{number(frame?.yaw)}° / {number(frame?.pitch)}°</dd>
        <dt>Eye ratio</dt><dd>{number(frame?.ear)} (baseline {number(detector.baseline.current?.ear)})</dd>
        <dt>Gaze</dt><dd>{number(frame?.gazeH)}, {number(frame?.gazeV)}</dd>
        <dt>Cause</dt><dd>{live.cause || '—'}</dd>
      </dl>}
    </>}
  </aside>;
}

// ---------- Page ----------

export default function StudyPage({ lessonId, navigation, navigate, toast, onToast }) {
  const { data, error, loading, reload } = useApiData(`/api/learning/lessons/${lessonId}/`);
  const lesson = data?.lesson;
  const preview = Boolean(lesson?.canManage);

  const [phase, setPhase] = useState('setup');
  const [startError, setStartError] = useState('');
  const [starting, setStarting] = useState(false);
  const [consentGiven, setConsentGiven] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(CALIBRATION_SECONDS);
  const [live, setLive] = useState({ state: null, score: null, cause: null });
  const [intervention, setIntervention] = useState(null);
  const [breakUntil, setBreakUntil] = useState(null);
  const [selfReportOpen, setSelfReportOpen] = useState(false);
  const [notesTab, setNotesTab] = useState('notes');
  const [lessonEnded, setLessonEnded] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [mobileFocusOpen, setMobileFocusOpen] = useState(false);
  const [nextLessonId, setNextLessonId] = useState(null);
  const [syncError, setSyncError] = useState('');

  const detector = useEngagementDetector(cameraOn && (phase === 'calibrating' || phase === 'studying') ? cameraAttempt + 1 : 0);
  const videoRef = useRef(null);
  const notesRef = useRef(null);
  const sessionRef = useRef(null);
  const engine = useRef(null);
  const state = useRef({});
  state.current = { detector, cameraOn, intervention, lesson, preview, phase };
  const breakUntilRef = useRef(null);
  breakUntilRef.current = breakUntil;

  const resetEngine = () => {
    engine.current = {
      tracker: new EngagementTracker(),
      startedAt: performance.now(),
      buffer: [],
      asked: new Set(),
      simplifyOffered: false,
      lastInterventionAt: null,
      lastSelfReportAt: null,
      focusLostAtVideo: null,
      pausedByUs: false,
    };
  };

  // ----- API helpers (no-ops in preview mode) -----
  const flush = useCallback(async ({ keepalive = false } = {}) => {
    const sessionId = sessionRef.current;
    const buffer = engine.current?.buffer;
    if (!sessionId || !buffer?.length) return;
    const batch = buffer.splice(0, 120);
    try {
      await api(`/api/learning/sessions/${sessionId}/samples/`, { method: 'POST', body: { samples: batch }, keepalive });
      setSyncError('');
    } catch (requestError) {
      buffer.unshift(...batch);
      if (buffer.length > MAX_BUFFERED_SAMPLES) buffer.splice(0, buffer.length - MAX_BUFFERED_SAMPLES);
      setSyncError(`Engagement data is waiting to sync: ${requestError.message}`);
    }
  }, []);

  const endSession = useCallback(async ({ keepalive = false } = {}) => {
    const sessionId = sessionRef.current;
    if (!sessionId) return null;
    await flush({ keepalive });
    sessionRef.current = null;
    const result = await api(`/api/learning/sessions/${sessionId}/end/`, { method: 'POST', keepalive }).catch(() => null);
    return { sessionId, result };
  }, [flush]);

  // Close the session if the student leaves the page without pressing Finish.
  useEffect(() => {
    const leave = () => { endSession({ keepalive: true }); };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [endSession]);

  // ----- Start -----
  const start = async ({ camera, consent }) => {
    setStarting(true);
    setStartError('');
    try {
      if (!preview) {
        const response = await api('/api/learning/sessions/', { method: 'POST', body: { lesson: lesson.id, camera_used: camera, consent_given: consent } });
        sessionRef.current = response.session.id;
      }
      resetEngine();
      setConsentGiven(consent);
      setCameraOn(camera);
      setPhase(camera ? 'calibrating' : 'studying');
    } catch (requestError) {
      setStartError(requestError.message);
    } finally {
      setStarting(false);
    }
  };

  // ----- Calibration -----
  useEffect(() => {
    if (phase !== 'calibrating' || detector.status !== 'ready') return undefined;
    let cancelled = false;
    setSecondsLeft(CALIBRATION_SECONDS);
    const countdown = window.setInterval(() => setSecondsLeft(value => Math.max(0, value - 1)), 1000);
    detector.calibrate(CALIBRATION_SECONDS).then(baseline => {
      window.clearInterval(countdown);
      if (cancelled) return;
      if (!baseline) onToast('Calibration couldn’t see your face clearly, so default settings are used');
      else if (sessionRef.current) {
        api(`/api/learning/sessions/${sessionRef.current}/calibration/`, { method: 'POST', body: { baseline: { yaw: baseline.yaw, pitch: baseline.pitch, ear: baseline.ear, gazeH: baseline.gazeH, gazeV: baseline.gazeV }, detector: detector.classifierName } }).catch(() => {});
      }
      engine.current.startedAt = performance.now();
      setPhase('studying');
    });
    return () => {
      cancelled = true;
      window.clearInterval(countdown);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, detector.status]);

  // ----- Interventions -----
  const pauseVideo = () => {
    const video = videoRef.current;
    if (video && !video.paused) {
      video.pause();
      engine.current.pausedByUs = true;
    }
  };
  const resumeVideo = () => {
    const video = videoRef.current;
    if (video && engine.current.pausedByUs) video.play().catch(() => {});
    engine.current.pausedByUs = false;
  };

  const openIntervention = useCallback(async (decision, now) => {
    const run = engine.current;
    run.lastInterventionAt = now;
    if (decision.question) run.asked.add(decision.question.id);
    if (decision.kind === KIND.SIMPLIFY) run.simplifyOffered = true;
    if (decision.kind !== KIND.SIMPLIFY) pauseVideo();
    const videoSeconds = videoRef.current?.currentTime ?? 0;
    const local = { ...decision, id: null, step: 'ask', videoSeconds };
    setIntervention(local);
    if (!sessionRef.current) return;
    try {
      const response = await api(`/api/learning/sessions/${sessionRef.current}/interventions/`, {
        method: 'POST',
        body: { kind: decision.kind, trigger_state: decision.triggerState, video_seconds: videoSeconds, question: decision.question?.id ?? null },
      });
      setIntervention(current => (current === local ? { ...current, id: response.intervention.id } : current));
    } catch {
      // The help is still shown; only its record is missing.
    }
  }, []);

  const closeIntervention = () => {
    setIntervention(null);
    resumeVideo();
  };

  const resolveIntervention = async outcome => {
    const current = intervention;
    if (!current) return;
    if (current.id) api(`/api/learning/interventions/${current.id}/resolve/`, { method: 'POST', body: { outcome } }).catch(() => {});
    setIntervention(null);
    if (outcome === 'accepted') {
      const video = videoRef.current;
      if (current.kind === KIND.REWIND && video) {
        video.currentTime = current.rewindTo;
        engine.current.pausedByUs = true;
        resumeVideo();
        return;
      }
      if (current.kind === KIND.BREAK) {
        setBreakUntil(Date.now() + BREAK_SECONDS * 1000);
        return;
      }
      if (current.kind === KIND.SIMPLIFY) {
        setNotesTab('simple');
        notesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
    resumeVideo();
  };

  const answerCheckpoint = async choice => {
    const current = intervention;
    setIntervention({ ...current, busy: true });
    let feedback;
    if (current.id) {
      try {
        const response = await api(`/api/learning/interventions/${current.id}/answer/`, { method: 'POST', body: { choice } });
        feedback = { ...response, choice };
      } catch {
        feedback = null;
      }
    }
    if (!feedback && current.question.correctIndex != null) {
      feedback = { correct: choice === current.question.correctIndex, correctIndex: current.question.correctIndex, explanation: current.question.explanation, choice };
    }
    if (!feedback) feedback = { correct: false, correctIndex: -1, explanation: 'Your answer could not be checked right now.', choice };
    setIntervention({ ...current, busy: false, step: 'feedback', feedback });
  };

  // ----- The once-a-second engagement loop -----
  useEffect(() => {
    if (phase !== 'studying') return undefined;
    let running = false;
    const tick = async () => {
      if (running || !engine.current) return;
      running = true;
      try {
        const { detector: currentDetector, cameraOn: wantsCamera, intervention: open, lesson: currentLesson } = state.current;
        const run = engine.current;
        const now = (performance.now() - run.startedAt) / 1000;
        const video = videoRef.current;
        const videoSeconds = video?.currentTime ?? 0;
        const cameraActive = wantsCamera && currentDetector.status === 'ready';
        const prediction = cameraActive ? await currentDetector.predict() : null;
        const result = run.tracker.update(now, { cameraOn: cameraActive, tabHidden: document.hidden, prediction });
        if (run.tracker.inattentiveSince == null) run.focusLostAtVideo = null;
        else run.focusLostAtVideo ??= videoSeconds;
        run.buffer.push({ offset: Math.round(now * 10) / 10, video: Math.round(videoSeconds * 10) / 10, state: result.state, score: result.score == null ? null : Math.round(result.score * 1000) / 1000 });
        setLive(result);

        const hasVideo = Boolean(currentLesson?.videoSource);
        const decision = decideIntervention({
          now,
          tracker: run.tracker,
          lastInterventionAt: run.lastInterventionAt,
          interventionOpen: Boolean(open) || breakUntilRef.current != null,
          videoPlaying: hasVideo ? Boolean(video && !video.paused && !video.ended) : !document.hidden,
          videoSeconds,
          focusLostAtVideo: run.focusLostAtVideo,
          questions: currentLesson?.questions ?? [],
          askedQuestionIds: run.asked,
          hasSimplified: Boolean(currentLesson?.simplifiedNotes),
          simplifyOffered: run.simplifyOffered,
        });
        if (decision && !(decision.kind === KIND.REWIND && !hasVideo)) {
          openIntervention(decision, now);
        } else if (!document.hidden && shouldAskSelfReport({ studySeconds: now, lastSelfReportAt: run.lastSelfReportAt, lastInterventionAt: run.lastInterventionAt, now, interventionOpen: Boolean(open) })) {
          run.lastSelfReportAt = now;
          setSelfReportOpen(true);
        }
      } finally {
        running = false;
      }
    };
    const loop = window.setInterval(tick, 1000);
    const flusher = window.setInterval(() => flush(), FLUSH_SECONDS * 1000);
    return () => {
      window.clearInterval(loop);
      window.clearInterval(flusher);
    };
  }, [phase, flush, openIntervention]);

  const submitSelfReport = rating => {
    setSelfReportOpen(false);
    if (!sessionRef.current) return;
    api(`/api/learning/sessions/${sessionRef.current}/self-reports/`, { method: 'POST', body: { video_seconds: videoRef.current?.currentTime ?? 0, focus_rating: rating } }).catch(() => {});
  };

  const finish = async () => {
    setConfirmFinish(false);
    setPhase('finishing');
    setCameraOn(false);
    if (preview) {
      if (nextLessonId) navigate('study', { lessonId: nextLessonId });
      else navigate('course', { courseId: lesson.courseId });
      return;
    }
    const ended = await endSession();
    if (nextLessonId) navigate('study', { lessonId: nextLessonId });
    else if (ended) navigate('summary', { sessionId: ended.sessionId });
    else navigate('course', { courseId: lesson.courseId });
  };

  const openLesson = id => {
    if (phase === 'studying' || phase === 'calibrating') {
      setNextLessonId(id);
      setConfirmFinish(true);
    } else navigate('study', { lessonId: id });
  };
  const cancelFinish = () => { setConfirmFinish(false); setNextLessonId(null); };

  if (loading && !lesson) return <LearningShell navigation={navigation} activePage="learn" toast={toast}><Loading/></LearningShell>;
  if (error || !lesson) return <LearningShell navigation={navigation} activePage="learn" toast={toast}><ErrorNotice message={error || 'Lesson not found.'} onRetry={reload}/></LearningShell>;

  return <LearningShell navigation={navigation} activePage="learn" toast={toast} wide>
    <PageTitle
      onBack={() => (phase === 'studying' ? setConfirmFinish(true) : navigate('course', { courseId: lesson.courseId }))}
      backLabel={lesson.courseTitle}
      eyebrow={preview ? 'Preview mode. Nothing is recorded.' : undefined}
      title={lesson.title}
      actions={phase === 'studying' && <button className={`learn-button ${lessonEnded ? 'is-primary' : ''}`} type="button" onClick={() => setConfirmFinish(true)}><Icon name="check" size={16}/>Finish lesson</button>}
    />
    {phase === 'setup' && <SetupPanel lesson={lesson} preview={preview} onStart={start} starting={starting} error={startError}/>}
    {phase === 'calibrating' && <CalibrationPanel
      detector={detector}
      secondsLeft={secondsLeft}
      onSkip={() => { engine.current.startedAt = performance.now(); setPhase('studying'); }}
      onWithoutCamera={() => { setCameraOn(false); setPhase('studying'); }}
      onRetry={() => setCameraAttempt(value => value + 1)}
    />}
    {(phase === 'studying' || phase === 'finishing') && <div className="study-layout">
      <div className="study-main">
        {lesson.videoSource ? <div className="study-player">
          <video ref={videoRef} src={lesson.videoSource} controls preload="metadata" onEnded={() => setLessonEnded(true)} onPlay={() => { engine.current.pausedByUs = false; }}/>
          {intervention && intervention.kind !== KIND.SIMPLIFY && <div className="study-player-overlay"><InterventionCard intervention={intervention} hasSimplified={Boolean(lesson.simplifiedNotes)} onAnswer={answerCheckpoint} onResolve={resolveIntervention} onContinue={closeIntervention}/></div>}
          {breakUntil && <div className="study-player-overlay"><BreakOverlay until={breakUntil} onBack={() => { setBreakUntil(null); engine.current.pausedByUs = true; resumeVideo(); }}/></div>}
        </div> : <>
          {intervention && intervention.kind !== KIND.SIMPLIFY && <InterventionCard intervention={intervention} hasSimplified={Boolean(lesson.simplifiedNotes)} onAnswer={answerCheckpoint} onResolve={resolveIntervention} onContinue={closeIntervention}/>}
          {breakUntil && <BreakOverlay until={breakUntil} onBack={() => setBreakUntil(null)}/>}
        </>}
        {intervention?.kind === KIND.SIMPLIFY && <InterventionCard intervention={intervention} hasSimplified={Boolean(lesson.simplifiedNotes)} onAnswer={answerCheckpoint} onResolve={resolveIntervention} onContinue={closeIntervention}/>}
        {lessonEnded && <div className="lesson-ended"><Icon name="check" size={18}/><span>You reached the end of the video.</span><button className="learn-button is-primary" type="button" onClick={() => setConfirmFinish(true)}>See my focus summary</button></div>}
        <div className="mobile-focus-panel">
          <button className="learn-button" type="button" aria-expanded={mobileFocusOpen} onClick={() => setMobileFocusOpen(value => !value)}>
            <Icon name="camera" size={16}/>Focus controls <StatePill state={live.state}/>
          </button>
          {mobileFocusOpen && <FocusPanel live={live} detector={detector} cameraOn={cameraOn} canUseCamera={consentGiven} onToggleCamera={() => setCameraOn(value => !value)} onRetry={() => setCameraAttempt(value => value + 1)} preview={preview}/>}
        </div>
        <section className="study-notes" ref={notesRef} aria-label="Lesson notes">
          <div className="study-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={notesTab === 'notes'} className={notesTab === 'notes' ? 'is-active' : ''} onClick={() => setNotesTab('notes')}>Notes</button>
            {lesson.simplifiedNotes && <button type="button" role="tab" aria-selected={notesTab === 'simple'} className={notesTab === 'simple' ? 'is-active' : ''} onClick={() => setNotesTab('simple')}>Simpler explanation</button>}
          </div>
          <div className="study-notes-body" role="tabpanel">{(notesTab === 'simple' ? lesson.simplifiedNotes : lesson.notes) || <p className="muted">No notes for this lesson.</p>}</div>
        </section>
        <nav className="study-lesson-nav" aria-label="Other lessons">
          {lesson.previousLessonId ? <button className="learn-link" type="button" onClick={() => openLesson(lesson.previousLessonId)}><Icon name="back" size={15}/>Previous lesson</button> : <span/>}
          {lesson.nextLessonId && <button className="learn-link" type="button" onClick={() => openLesson(lesson.nextLessonId)}>Next lesson<Icon name="forward" size={15}/></button>}
        </nav>
      </div>
      <div className="study-side">
        <FocusPanel live={live} detector={detector} cameraOn={cameraOn} canUseCamera={consentGiven} preview={preview} onToggleCamera={() => setCameraOn(value => !value)} onRetry={() => setCameraAttempt(value => value + 1)}/>
        {selfReportOpen && <SelfReportCard onSubmit={submitSelfReport} onSkip={() => setSelfReportOpen(false)}/>}
        <ErrorNotice message={syncError}/>
        <AskTeacherPanel lessonId={lessonId} getVideoSeconds={() => videoRef.current?.currentTime ?? null} onToast={onToast}/>
      </div>
    </div>}
    {confirmFinish && <Modal title="Finish this lesson?" onClose={cancelFinish}>
      <p>{nextLessonId ? 'Finish this lesson before opening the other lesson.' : preview ? 'Leave the preview and return to the course.' : 'Your focus summary for this lesson will be ready straight away.'}</p>
      <div className="intervention-actions"><button className="learn-button is-primary" type="button" onClick={finish}>Finish lesson</button><button className="learn-button is-quiet" type="button" onClick={cancelFinish}>Keep studying</button></div>
    </Modal>}
  </LearningShell>;
}
