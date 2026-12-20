import React, { lazy, Suspense, useEffect, useState } from 'react';
import useCalendar, { toLocalDateTime } from './hooks/useCalendar.js';
import useMeetingSession from './hooks/useMeetingSession.js';
import useSettings from './hooks/useSettings.js';
import useToast from './hooks/useToast.js';
import useAuth from './hooks/useAuth.js';
import useRooms from './hooks/useRooms.js';
import useRealtimeRoom from './hooks/useRealtimeRoom.js';
import useHashRoute from './hooks/useHashRoute.js';
import { api, loadResource } from './lib/api.js';
import { Loading } from './learning/ui.jsx';
import MiniCall from './components/MiniCall.jsx';
import { parseMeetingCode } from './lib/meetingCode.js';

// Meeting pages load on demand; the join screen preloads the call screen while you check your camera.
const HomePage = lazy(() => import('./pages/HomePage.jsx'));
const SignInPage = lazy(() => import('./pages/SignInPage.jsx'));
const RegisterPage = lazy(() => import('./pages/RegisterPage.jsx'));
const LeftPage = lazy(() => import('./pages/LeftPage.jsx'));
const loadMeetingPage = () => import('./pages/MeetingPage.jsx');
const MeetingPage = lazy(loadMeetingPage);
const JoinPage = lazy(() => import('./pages/JoinPage.jsx').then(module => { loadMeetingPage(); return module; }));
const CalendarPage = lazy(() => import('./pages/CalendarPage.jsx'));
const RecentMeetingsPage = lazy(() => import('./pages/RecentMeetingsPage.jsx'));
const SettingsPage = lazy(() => import('./pages/SettingsPage.jsx'));

// Learning pages load on demand, so the home page does not download the face tracker or charts.
const CourseEditorPage = lazy(() => import('./learning/CourseEditorPage.jsx'));
const CoursePage = lazy(() => import('./learning/CoursePage.jsx'));
const LearnPage = lazy(() => import('./learning/LearnPage.jsx'));
const ProgressPage = lazy(() => import('./learning/ProgressPage.jsx'));
const InboxPage = lazy(() => import('./learning/InboxPage.jsx'));
const LessonAnalyticsPage = lazy(() => import('./learning/LessonAnalyticsPage.jsx'));
const LiveClassPage = lazy(() => import('./learning/LiveClassPage.jsx'));
const StudyPage = lazy(() => import('./learning/StudyPage.jsx'));
const SummaryPage = lazy(() => import('./learning/SummaryPage.jsx'));
const TeachPage = lazy(() => import('./learning/TeachPage.jsx'));
const LandingPage = lazy(() => import('./learning/LandingPage.jsx'));

const meetingFallback = <div className="meeting-shell mt-shell" aria-busy="true"/>;
const pageFallback = <div className="app-shell"><main className="dashboard-main"><div className="learn-content"><Loading/></div></main></div>;

// A plain address (no #) survives WhatsApp, Messenger and other apps, and gets a proper link preview.
const meetingLinkFor = code => `${window.location.origin}/join/${code.toLowerCase()}`;

function App() {
  const [route, navigate] = useHashRoute();
  const page = route.name;
  const setPage = navigate;
  const [returnTo, setReturnTo] = useState(null);
  const [meetingTitleDraft, setMeetingTitleDraft] = useState('');
  const [pendingMeetingTitle, setPendingMeetingTitle] = useState('');
  const [pendingInstantMeeting, setPendingInstantMeeting] = useState(false);
  const [pendingJoinCode, setPendingJoinCode] = useState('');
  const [joinCodeDraft, setJoinCodeDraft] = useState('');
  const [instantRoom, setInstantRoom] = useState(null);
  const [panel, setPanel] = useState(null);
  // Once the host copies the invite link, the invite pop-ups have done their job and close.
  const [linkCopied, setLinkCopied] = useState(false);
  const [leftMeetingTitle, setLeftMeetingTitle] = useState('');
  const [leftAsHost, setLeftAsHost] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [readyDialogOpen, setReadyDialogOpen] = useState(false);
  const [toast, setToast] = useToast();
  const [settings, setSettings] = useSettings();
  const auth = useAuth();
  // Unread teacher alerts, shown on the profile button. Checked on page changes and every minute.
  const [inboxCount, setInboxCount] = useState(0);
  const isGuest = auth.user?.role === 'guest';
  const signedInUser = isGuest ? null : auth.user?.id ?? auth.user?.username;
  useEffect(() => {
    if (!signedInUser || auth.loading) return undefined;
    const warmPages = () => {
      const paths = ['/api/learning/courses/?scope=teaching', '/api/learning/courses/', '/api/learning/sessions/mine/'];
      for (const path of paths) loadResource(path).catch(() => {});
    };
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(warmPages, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warmPages, 250);
    return () => window.clearTimeout(id);
  }, [signedInUser, auth.loading]);
  useEffect(() => {
    if (!signedInUser) { setInboxCount(0); return undefined; }
    let cancelled = false;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      api('/api/learning/inbox/?count=1').then(result => { if (!cancelled) setInboxCount(result.unreadCount); }).catch(() => {});
    };
    check();
    const timer = window.setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [signedInUser]);
  const rooms = useRooms(setToast);
  const calendar = useCalendar(setToast);
  // A call stays connected while its room is open, even when you move to another page.
  const callOngoing = Boolean(instantRoom);
  const meeting = useMeetingSession({ settings, active: page === 'meeting' || callOngoing, onToast: setToast });
  const endLocalMeeting = (message, { rejoinCode } = {}) => {
    meeting.finish();
    setPanel(null);
    setHandRaised(false);
    setReadyDialogOpen(false);
    setInstantRoom(null);
    // Leaving a shared meeting shows a "You left" screen with Rejoin, in case it was a mistake.
    if (rejoinCode) navigate('left', { code: rejoinCode });
    else navigate('meetings');
    if (message) setToast(message);
  };
  const realtime = useRealtimeRoom({
    room: instantRoom,
    user: auth.user,
    active: callOngoing,
    localStream: meeting.localStream,
    screenStream: meeting.screenStream,
    localState: {
      micOn: meeting.micOn,
      cameraOn: meeting.cameraOn,
      handRaised,
      sharing: meeting.shareActive,
      screenStreamId: meeting.screenStream?.id ?? null,
    },
    onToast: setToast,
    onHostCommand: action => {
      if (action === 'mute') {
        if (meeting.micOn) setToast('The host muted you');
        meeting.setMediaEnabled('audio', false);
      } else if (action === 'stop_video') {
        if (meeting.cameraOn) setToast('The host turned off your camera');
        meeting.setMediaEnabled('video', false);
      } else if (action === 'lower_hand') {
        setHandRaised(false);
        setToast('The host lowered your hand');
      }
    },
    onRemoved: () => endLocalMeeting('The host removed you from the meeting'),
    onEnded: () => endLocalMeeting('The host ended the meeting for everyone'),
  });
  const isHost = realtime.isHost;

  const toggleMic = () => {
    if (!meeting.micOn && realtime.roomState.micsLocked && !isHost && instantRoom) {
      setToast('The host has turned off microphones for everyone');
      return;
    }
    meeting.setMediaEnabled('audio');
  };
  const toggleCamera = () => {
    if (!meeting.cameraOn && realtime.roomState.camerasLocked && !isHost && instantRoom) {
      setToast('The host has turned off cameras for everyone');
      return;
    }
    meeting.setMediaEnabled('video');
  };

  const openMeeting = (title, outcomes) => {
    if (!auth.user) {
      setPendingInstantMeeting(false);
      setPendingJoinCode('');
      setPendingMeetingTitle(title || meetingTitleDraft || '');
      auth.clearError();
      setPage('sign-in');
      return;
    }
    if (meeting.start(title, outcomes)) setPage('meeting');
  };

  const createInstantMeeting = async title => {
    const room = await rooms.createRoom(title);
    if (!room) {
      setPage('meetings');
      return false;
    }
    setInstantRoom(room);
    if (meeting.start(title)) {
      setPanel(null);
      setHandRaised(false);
      setReadyDialogOpen(true);
      navigate('meeting', { code: room.code });
      return true;
    }
    await rooms.leaveRoom(room.code);
    setInstantRoom(null);
    setPage('meetings');
    return false;
  };

  const startInstantMeeting = () => {
    const title = meetingTitleDraft.trim() || 'Instant meeting';
    if (!auth.user) {
      setPendingInstantMeeting(true);
      setPendingJoinCode('');
      setPendingMeetingTitle(title);
      auth.clearError();
      setPage('sign-in');
      return;
    }
    createInstantMeeting(title);
  };

  const openJoinedRoom = async (normalizedCode, media) => {
    const room = await rooms.joinRoom(normalizedCode);
    if (!room) return false;
    setInstantRoom(room);
    setJoinCodeDraft('');
    if (meeting.start(room.title, undefined, media)) {
      setPanel(null);
      setHandRaised(false);
      setReadyDialogOpen(false);
      navigate('meeting', { code: room.code });
      return true;
    } else {
      await rooms.leaveRoom(room.code);
      setInstantRoom(null);
      return false;
    }
  };

  // Joining by code or pasted link opens the "Ready to join?" screen first, like Google Meet.
  const joinInstantMeeting = async code => {
    const normalizedCode = parseMeetingCode(code);
    if (!normalizedCode) {
      setToast('Enter a 12-character meeting code or paste a meeting link');
      return;
    }
    navigate('join', { code: normalizedCode });
  };

  const continueAfterAuthentication = async () => {
    if (returnTo) {
      const target = returnTo;
      setReturnTo(null);
      navigate(target.name, target.params, { replace: true });
      return;
    }
    setPage(pendingJoinCode || pendingInstantMeeting || pendingMeetingTitle.trim() ? 'meetings' : 'home');
    if (pendingJoinCode) {
      const code = pendingJoinCode;
      setPendingJoinCode('');
      navigate('join', { code });
      return;
    }
    if (pendingInstantMeeting) {
      const title = pendingMeetingTitle.trim() || 'Instant meeting';
      setPendingInstantMeeting(false);
      setPendingMeetingTitle('');
      await createInstantMeeting(title);
      return;
    }
    if (pendingMeetingTitle.trim()) {
      const title = pendingMeetingTitle.trim();
      setPendingMeetingTitle('');
      if (meeting.start(title)) setPage('meeting');
    }
  };

  const finishSignIn = async values => {
    const ok = await auth.signIn(values);
    if (!ok) return false;
    await continueAfterAuthentication();
    return true;
  };

  const finishGoogleSignIn = async credential => {
    const ok = await auth.googleSignIn(credential);
    if (!ok) return false;
    await continueAfterAuthentication();
    return true;
  };

  const finishRegistration = async values => {
    const ok = await auth.register(values);
    if (!ok) return false;
    await continueAfterAuthentication();
    return true;
  };

  const finishMeeting = () => {
    if (!instantRoom) { endLocalMeeting('You left the meeting. Notes saved to Recent.'); return; }
    setLeftAsHost(isHost && !isGuest);
    rooms.leaveRoom(instantRoom.code);
    setLeftMeetingTitle(meeting.title || instantRoom.title || '');
    endLocalMeeting('', { rejoinCode: instantRoom.code });
  };

  const endMeetingForAll = () => {
    realtime.hostAction('end_meeting');
    endLocalMeeting('Meeting ended for everyone. Notes saved to Recent.');
  };

  const meetingLink = instantRoom?.code ? meetingLinkFor(instantRoom.code) : '';
  useEffect(() => { setLinkCopied(false); }, [instantRoom?.code]);

  const copyMeetingLink = async () => {
    if (!meetingLink) return;
    try {
      await navigator.clipboard.writeText(meetingLink);
      setToast('Meeting link copied — anyone with it can ask to join');
      setLinkCopied(true);
      setReadyDialogOpen(false);
      setPanel(current => (current === 'info' ? null : current));
    } catch {
      setToast(`Copy this link: ${meetingLink}`);
    }
  };

  const shareMeetingLink = async () => {
    if (!meetingLink) return;
    try {
      await navigator.share({ title: meeting.title, text: `Join my QENILO meeting: ${meeting.title}`, url: meetingLink });
    } catch {
      // The person closed the share sheet.
    }
  };

  const openSignIn = () => { setPendingInstantMeeting(false); setPendingJoinCode(''); setPendingMeetingTitle(''); auth.clearError(); setPage('sign-in'); };
  const signOutAndNavigate = async destination => {
    if (instantRoom) await rooms.leaveRoom(instantRoom.code);
    if (meeting.title) meeting.finish();
    setInstantRoom(null);
    setPanel(null);
    setHandRaised(false);
    setReadyDialogOpen(false);
    if (await auth.signOut()) {
      if (destination === 'sign-in') openSignIn();
      else setPage('home');
    }
  };
  const role = auth.user?.role;
  // Everyone who is signed in can teach their own courses; the role only picks the default start page.
  const teaches = Boolean(auth.user && !isGuest);
  const prefersTeaching = role === 'instructor' || role === 'admin';
  const learningPages = new Set(['learn', 'progress', 'inbox', 'course', 'study', 'summary', 'teach', 'new-course', 'course-editor', 'live-class', 'lesson-analytics']);
  const teachingPages = new Set(['teach', 'new-course', 'course-editor', 'live-class', 'lesson-analytics']);

  // Registered accounts can learn and teach their own courses.
  useEffect(() => {
    if (auth.loading) return;
    if (learningPages.has(page) && isGuest) {
      navigate('meetings', {}, { replace: true });
    } else if (learningPages.has(page) && !auth.user) {
      setReturnTo(route);
      auth.clearError();
      navigate('sign-in', {}, { replace: true });
    } else if (teachingPages.has(page) && auth.user && !teaches) {
      navigate('learn', {}, { replace: true });
    } else if (page === 'home' && auth.user) {
      navigate(isGuest ? 'meetings' : prefersTeaching ? 'teach' : 'learn', {}, { replace: true });
    } else if (page === 'meeting' && (!meeting.title || (route.params.code && instantRoom?.code !== route.params.code.toUpperCase()))) {
      // A refreshed or shared meeting address goes through the join screen again.
      if (route.params.code && auth.user) navigate('join', { code: route.params.code.toUpperCase() }, { replace: true });
      else if (route.params.code) navigate('join', { code: route.params.code.toUpperCase() }, { replace: true });
      else navigate('meetings', {}, { replace: true });
    } else if ((page === 'sign-in' || page === 'register') && auth.user && !auth.busy && !returnTo && !pendingInstantMeeting && !pendingJoinCode && !pendingMeetingTitle) {
      navigate(isGuest ? 'meetings' : prefersTeaching ? 'teach' : 'learn', {}, { replace: true });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, route.params.code, auth.loading, auth.user, teaches]);

  const navigation = {
    onHome: () => setPage('home'),
    // Guests joined from a link with only a name: they use meetings, not learning or teaching.
    onOpenLearn: isGuest ? undefined : () => setPage('learn'),
    onOpenProgress: isGuest ? undefined : () => setPage('progress'),
    onOpenInbox: isGuest ? undefined : () => setPage('inbox'),
    inboxCount,
    onOpenTeach: isGuest ? undefined : () => setPage('teach'),
    onCreateCourse: teaches ? () => navigate('new-course') : undefined,
    onOpenMeetings: () => setPage('meetings'),
    onOpenRecent: () => setPage('recent'),
    onOpenCalendar: () => setPage('calendar'),
    onOpenSettings: () => setPage('settings'),
    onOpenSignIn: openSignIn,
    onSwitchAccount: () => signOutAndNavigate('sign-in'),
    onSignOut: () => signOutAndNavigate('home'),
    signingOut: auth.busy,
    username: auth.user?.username,
    role,
    upcomingCount: calendar.meetings.length,
  };
  const learningProps = { navigation, navigate, toast, onToast: setToast };

  // The page itself; an ongoing call also shows as a floating mini window on every page but its own.
  const renderPage = () => {
    // The public landing page can render while an existing session is restored.
    if (auth.loading && (learningPages.has(page) || page === 'join' || page === 'meeting')) {
      return <div className="app-shell"><main className="dashboard-main"><div className="learn-content"><Loading label="Opening QENILO…"/></div></main></div>;
    }

    if (page === 'left') return <Suspense fallback={meetingFallback}><LeftPage
      title={leftMeetingTitle}
      onCreateCourse={leftAsHost && teaches ? () => navigate('new-course') : undefined}
      onRejoin={() => navigate('join', { code: route.params.code.toUpperCase() })}
      onHome={() => navigate('meetings')}
    /></Suspense>;

    if (page === 'join') return <Suspense fallback={meetingFallback}><JoinPage
      key={route.params.code}
      code={route.params.code.toUpperCase()}
      username={auth.user ? settings.displayName?.trim() || auth.user.username : ''}
      guestError={auth.error || auth.connectionError}
      onSignIn={() => { setReturnTo(route); auth.clearError(); navigate('sign-in'); }}
      defaultMicOn={settings.microphoneOn}
      defaultCameraOn={settings.cameraOn}
      busy={rooms.busy}
      onJoin={async ({ guestName, ...media }) => {
        const code = route.params.code.toUpperCase();
        if (!auth.user && !(await auth.joinAsGuest(guestName, code))) return false;
        return openJoinedRoom(code, media);
      }}
      onBack={() => navigate('meetings')}
      toast={toast}
    /></Suspense>;

    if (page === 'learn') return <Suspense fallback={pageFallback}><LearnPage {...learningProps} username={auth.user?.username}/></Suspense>;
    if (page === 'inbox') return <Suspense fallback={pageFallback}><InboxPage {...learningProps} onInboxChanged={setInboxCount}/></Suspense>;
    if (page === 'progress') return <Suspense fallback={pageFallback}><ProgressPage {...learningProps}/></Suspense>;
    if (page === 'course') return <Suspense fallback={pageFallback}><CoursePage key={route.params.courseId} courseId={route.params.courseId} {...learningProps}/></Suspense>;
    if (page === 'study') return <Suspense fallback={pageFallback}><StudyPage key={route.params.lessonId} lessonId={route.params.lessonId} {...learningProps}/></Suspense>;
    if (page === 'summary') return <Suspense fallback={pageFallback}><SummaryPage key={route.params.sessionId} sessionId={route.params.sessionId} {...learningProps}/></Suspense>;
    if (page === 'teach' && teaches) return <Suspense fallback={pageFallback}><TeachPage {...learningProps}/></Suspense>;
    if (page === 'new-course' && teaches) return <Suspense fallback={pageFallback}><TeachPage {...learningProps} startCreating/></Suspense>;
    if (page === 'course-editor' && teaches) return <Suspense fallback={pageFallback}><CourseEditorPage key={route.params.courseId} courseId={route.params.courseId} {...learningProps}/></Suspense>;
    if (page === 'live-class' && teaches) return <Suspense fallback={pageFallback}><LiveClassPage key={route.params.courseId} courseId={route.params.courseId} {...learningProps}/></Suspense>;
    if (page === 'lesson-analytics' && teaches) return <Suspense fallback={pageFallback}><LessonAnalyticsPage key={route.params.lessonId} lessonId={route.params.lessonId} {...learningProps}/></Suspense>;
    if (page === 'home') return <Suspense fallback={pageFallback}><LandingPage navigation={navigation} onSignIn={openSignIn} onRegister={() => { auth.clearError(); setPage('register'); }}/></Suspense>;

    if (page === 'sign-in') {
      const authProps = {
        error: auth.error,
        connectionError: auth.connectionError,
        busy: auth.busy,
        onRetry: auth.refreshSession,
      };
      return <Suspense fallback={pageFallback}><SignInPage {...authProps} onSignIn={finishSignIn} onGoogleSignIn={finishGoogleSignIn} googleClientId={import.meta.env.VITE_GOOGLE_CLIENT_ID} onRegister={() => { auth.clearError(); setPage('register'); }} onClose={() => { setPendingInstantMeeting(false); setPendingJoinCode(''); setPendingMeetingTitle(''); setReturnTo(null); setPage('home'); }} /></Suspense>;
    }

    if (page === 'register') return <Suspense fallback={pageFallback}><RegisterPage
      error={auth.error}
      connectionError={auth.connectionError}
      busy={auth.busy}
      onRetry={auth.refreshSession}
      onRegister={finishRegistration}
      onGoogleSignIn={finishGoogleSignIn}
      googleClientId={import.meta.env.VITE_GOOGLE_CLIENT_ID}
      onSignIn={() => { auth.clearError(); setPage('sign-in'); }}
      onClose={() => { setPendingInstantMeeting(false); setPendingJoinCode(''); setPendingMeetingTitle(''); setReturnTo(null); setPage('home'); }}
    /></Suspense>;

    if (page === 'calendar') return <Suspense fallback={pageFallback}><CalendarPage
      navigation={navigation}
      title={calendar.title}
      onTitleChange={calendar.setTitle}
      date={calendar.date}
      onDateChange={calendar.setDate}
      onSchedule={calendar.scheduleMeeting}
      meetings={calendar.meetings}
      onOpenRoom={title => openMeeting(title)}
      toast={toast}
      toLocalDateTime={toLocalDateTime}
    /></Suspense>;

    if (page === 'recent') return <Suspense fallback={pageFallback}><RecentMeetingsPage
      navigation={navigation}
      onBack={() => setPage('meetings')}
      meetings={meeting.history}
      onOpenRoom={(title, outcomes) => openMeeting(title, outcomes)}
      onRemoveMeeting={id => {
        meeting.removeFromHistory(id);
        setToast('Meeting removed from recent history');
      }}
      toast={toast}
    /></Suspense>;

    if (page === 'settings') return <Suspense fallback={pageFallback}><SettingsPage
      navigation={navigation}
      onToast={setToast}
      toast={toast}
      displayName={settings.displayName}
      onDisplayNameChange={displayName => setSettings(current => ({ ...current, displayName }))}
      microphoneOn={settings.microphoneOn}
      onMicrophoneChange={microphoneOn => setSettings(current => ({ ...current, microphoneOn }))}
      cameraOn={settings.cameraOn}
      onCameraChange={cameraOn => setSettings(current => ({ ...current, cameraOn }))}
      noiseSuppression={settings.noiseSuppression}
      onNoiseSuppressionChange={noiseSuppression => setSettings(current => ({ ...current, noiseSuppression }))}
      echoCancellation={settings.echoCancellation}
      onEchoCancellationChange={echoCancellation => setSettings(current => ({ ...current, echoCancellation }))}
      autoGainControl={settings.autoGainControl}
      onAutoGainControlChange={autoGainControl => setSettings(current => ({ ...current, autoGainControl }))}
    /></Suspense>;

    if (page === 'meeting' && meeting.title) return <Suspense fallback={meetingFallback}><MeetingPage
      title={meeting.title}
      roomCode={instantRoom?.code}
      meetingLink={meetingLink}
      startedAt={meeting.startedAt}
      displayName={settings.displayName || auth.user?.username || 'You'}
      onGoHome={() => navigate('meetings')}
      micOn={meeting.micOn}
      cameraOn={meeting.cameraOn}
      localStream={meeting.localStream}
      screenStream={meeting.screenStream}
      shareActive={meeting.shareActive}
      onToggleMic={toggleMic}
      onToggleCamera={toggleCamera}
      onShareScreen={meeting.toggleScreenShare}
      handRaised={handRaised}
      onToggleHand={() => instantRoom && setHandRaised(value => !value)}
      realtime={realtime}
      panel={panel}
      onPanel={setPanel}
      onCopyLink={copyMeetingLink}
      linkCopied={linkCopied}
      onShareLink={shareMeetingLink}
      outcomes={meeting.outcomes}
      onChangeOutcomeNotes={meeting.setNotes}
      onAddDecision={meeting.addDecision}
      onRemoveDecision={meeting.removeDecision}
      onAddAction={meeting.addAction}
      onToggleAction={meeting.toggleAction}
      onRemoveAction={meeting.removeAction}
      onCopyOutcomes={meeting.copyOutcomes}
      onLeave={finishMeeting}
      onEndForAll={endMeetingForAll}
      readyDialogOpen={readyDialogOpen}
      onCloseReadyDialog={() => setReadyDialogOpen(false)}
      toast={toast}
    /></Suspense>;

    return <Suspense fallback={pageFallback}><HomePage
      navigation={navigation}
      onStartMeeting={openMeeting}
      onStartInstantMeeting={startInstantMeeting}
      onJoinMeeting={joinInstantMeeting}
      joinCode={joinCodeDraft}
      onJoinCodeChange={setJoinCodeDraft}
      instantBusy={rooms.busy}
      meetingTitle={meetingTitleDraft}
      onMeetingTitleChange={setMeetingTitleDraft}
      accountError={auth.error}
      toast={toast}
    /></Suspense>;
  };

  const showMiniCall = callOngoing && page !== 'meeting';
  return <>
    {renderPage()}
    {showMiniCall && <MiniCall
      title={meeting.title}
      startedAt={meeting.startedAt}
      remoteStreams={realtime.remoteStreams}
      participants={realtime.participants}
      localStream={meeting.localStream}
      cameraOn={meeting.cameraOn}
      micOn={meeting.micOn}
      onToggleMic={toggleMic}
      onReturn={() => navigate('meeting', { code: instantRoom.code })}
      onLeave={finishMeeting}
    />}
  </>;
}

export default App;
