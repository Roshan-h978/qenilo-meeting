import React, { lazy, Suspense, useEffect, useState } from 'react';
import CalendarPage from './pages/CalendarPage.jsx';
import HomePage from './pages/HomePage.jsx';
import MeetingPage from './pages/MeetingPage.jsx';
import RecentMeetingsPage from './pages/RecentMeetingsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import useCalendar, { toLocalDateTime } from './hooks/useCalendar.js';
import useMeetingSession from './hooks/useMeetingSession.js';
import useSettings from './hooks/useSettings.js';
import useToast from './hooks/useToast.js';
import useAuth from './hooks/useAuth.js';
import useRooms from './hooks/useRooms.js';
import useRealtimeRoom from './hooks/useRealtimeRoom.js';
import SignInPage from './pages/SignInPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import useHashRoute from './hooks/useHashRoute.js';
import LandingPage from './learning/LandingPage.jsx';
import { Loading } from './learning/ui.jsx';

// Learning pages load on demand, so the home page does not download the face tracker or charts.
const CourseEditorPage = lazy(() => import('./learning/CourseEditorPage.jsx'));
const CoursePage = lazy(() => import('./learning/CoursePage.jsx'));
const LearnPage = lazy(() => import('./learning/LearnPage.jsx'));
const LessonAnalyticsPage = lazy(() => import('./learning/LessonAnalyticsPage.jsx'));
const LiveClassPage = lazy(() => import('./learning/LiveClassPage.jsx'));
const StudyPage = lazy(() => import('./learning/StudyPage.jsx'));
const SummaryPage = lazy(() => import('./learning/SummaryPage.jsx'));
const TeachPage = lazy(() => import('./learning/TeachPage.jsx'));

const pageFallback = <div className="app-shell"><main className="dashboard-main"><div className="learn-content"><Loading/></div></main></div>;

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
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [toast, setToast] = useToast();
  const [settings, setSettings] = useSettings();
  const auth = useAuth();
  const rooms = useRooms(setToast);
  const calendar = useCalendar(setToast);
  const meeting = useMeetingSession({ settings, active: page === 'meeting', onToast: setToast });
  const realtime = useRealtimeRoom({
    room: instantRoom,
    user: auth.user,
    active: page === 'meeting' && Boolean(instantRoom),
    localStream: meeting.localStream,
    screenStream: meeting.screenStream,
    onToast: setToast,
  });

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
      setPage('meeting');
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

  const openJoinedRoom = async normalizedCode => {
    const room = await rooms.joinRoom(normalizedCode);
    if (!room) return;
    setInstantRoom(room);
    setJoinCodeDraft('');
    if (meeting.start(room.title)) setPage('meeting');
    else {
      await rooms.leaveRoom(room.code);
      setInstantRoom(null);
    }
  };

  const joinInstantMeeting = async code => {
    const normalizedCode = code.trim().toUpperCase();
    if (!auth.user) {
      setPendingInstantMeeting(false);
      setPendingMeetingTitle('');
      setPendingJoinCode(normalizedCode);
      auth.clearError();
      setPage('sign-in');
      return;
    }
    await openJoinedRoom(normalizedCode);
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
      await openJoinedRoom(code);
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
    meeting.finish();
    setPage('meetings');
    setPeopleOpen(false);
    if (instantRoom) rooms.leaveRoom(instantRoom.code);
    setInstantRoom(null);
    setToast('Meeting workspace saved');
  };

  const copyInviteCode = async () => {
    if (!instantRoom?.code) return;
    try {
      await navigator.clipboard.writeText(instantRoom.code);
      setToast('Meeting invite code copied');
    } catch {
      setToast('Clipboard access is unavailable in this browser');
    }
  };

  const toggleOutcomes = () => {
    if (!meeting.outcomesOpen) setPeopleOpen(false);
    meeting.setOutcomesOpen(value => !value);
  };

  const togglePeople = () => {
    if (!peopleOpen) meeting.setOutcomesOpen(false);
    setPeopleOpen(value => !value);
  };

  const openSignIn = () => { setPendingInstantMeeting(false); setPendingJoinCode(''); setPendingMeetingTitle(''); auth.clearError(); setPage('sign-in'); };
  const role = auth.user?.role;
  const teaches = role === 'instructor' || role === 'admin';
  const learningPages = new Set(['learn', 'course', 'study', 'summary', 'teach', 'course-editor', 'live-class', 'lesson-analytics']);
  const teachingPages = new Set(['teach', 'course-editor', 'live-class', 'lesson-analytics']);

  // Learning pages need an account; teaching pages need an instructor account.
  useEffect(() => {
    if (auth.loading) return;
    if (learningPages.has(page) && !auth.user) {
      setReturnTo(route);
      auth.clearError();
      navigate('sign-in', {}, { replace: true });
    } else if (teachingPages.has(page) && auth.user && !teaches) {
      navigate('learn', {}, { replace: true });
    } else if (page === 'home' && auth.user) {
      navigate(teaches ? 'teach' : 'learn', {}, { replace: true });
    } else if (page === 'meeting' && !meeting.title) {
      navigate('meetings', {}, { replace: true });
    } else if ((page === 'sign-in' || page === 'register') && auth.user && !auth.busy && !returnTo && !pendingInstantMeeting && !pendingJoinCode && !pendingMeetingTitle) {
      navigate(teaches ? 'teach' : 'learn', {}, { replace: true });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, auth.loading, auth.user, teaches]);

  const navigation = {
    onHome: () => setPage('home'),
    onOpenLearn: () => setPage('learn'),
    onOpenTeach: () => setPage('teach'),
    onOpenMeetings: () => setPage('meetings'),
    onOpenRecent: () => setPage('recent'),
    onOpenCalendar: () => setPage('calendar'),
    onOpenSettings: () => setPage('settings'),
    onOpenSignIn: openSignIn,
    onSignOut: async () => { if (await auth.signOut()) setPage('home'); },
    signingOut: auth.busy,
    username: auth.user?.username,
    role,
    upcomingCount: calendar.meetings.length,
  };
  const learningProps = { navigation, navigate, toast, onToast: setToast };

  if (auth.loading && (learningPages.has(page) || page === 'home')) {
    return <div className="app-shell"><main className="dashboard-main"><div className="learn-content"><Loading label="Opening QENILO…"/></div></main></div>;
  }

  if (page === 'learn') return <Suspense fallback={pageFallback}><LearnPage {...learningProps} username={auth.user?.username}/></Suspense>;
  if (page === 'course') return <Suspense fallback={pageFallback}><CoursePage key={route.params.courseId} courseId={route.params.courseId} {...learningProps}/></Suspense>;
  if (page === 'study') return <Suspense fallback={pageFallback}><StudyPage key={route.params.lessonId} lessonId={route.params.lessonId} {...learningProps}/></Suspense>;
  if (page === 'summary') return <Suspense fallback={pageFallback}><SummaryPage key={route.params.sessionId} sessionId={route.params.sessionId} {...learningProps}/></Suspense>;
  if (page === 'teach' && teaches) return <Suspense fallback={pageFallback}><TeachPage {...learningProps}/></Suspense>;
  if (page === 'course-editor' && teaches) return <Suspense fallback={pageFallback}><CourseEditorPage key={route.params.courseId} courseId={route.params.courseId} {...learningProps}/></Suspense>;
  if (page === 'live-class' && teaches) return <Suspense fallback={pageFallback}><LiveClassPage key={route.params.courseId} courseId={route.params.courseId} {...learningProps}/></Suspense>;
  if (page === 'lesson-analytics' && teaches) return <Suspense fallback={pageFallback}><LessonAnalyticsPage key={route.params.lessonId} lessonId={route.params.lessonId} {...learningProps}/></Suspense>;
  if (page === 'home') return <LandingPage navigation={navigation} onSignIn={openSignIn} onRegister={() => { auth.clearError(); setPage('register'); }}/>;

  if (page === 'sign-in') {
    const authProps = {
      error: auth.error,
      connectionError: auth.connectionError,
      busy: auth.busy,
      onRetry: auth.refreshSession,
    };
    return <SignInPage {...authProps} onSignIn={finishSignIn} onGoogleSignIn={finishGoogleSignIn} googleClientId={import.meta.env.VITE_GOOGLE_CLIENT_ID} onRegister={() => { auth.clearError(); setPage('register'); }} onClose={() => { setPendingInstantMeeting(false); setPendingJoinCode(''); setPendingMeetingTitle(''); setReturnTo(null); setPage('home'); }} />;
  }

  if (page === 'register') return <RegisterPage
    error={auth.error}
    connectionError={auth.connectionError}
    busy={auth.busy}
    onRetry={auth.refreshSession}
    onRegister={finishRegistration}
    onGoogleSignIn={finishGoogleSignIn}
    googleClientId={import.meta.env.VITE_GOOGLE_CLIENT_ID}
    onSignIn={() => { auth.clearError(); setPage('sign-in'); }}
    onClose={() => { setPendingInstantMeeting(false); setPendingJoinCode(''); setPendingMeetingTitle(''); setReturnTo(null); setPage('home'); }}
  />;

  if (page === 'calendar') return <CalendarPage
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
  />;

  if (page === 'recent') return <RecentMeetingsPage
    navigation={navigation}
    onBack={() => setPage('meetings')}
    meetings={meeting.history}
    onOpenRoom={(title, outcomes) => openMeeting(title, outcomes)}
    onRemoveMeeting={id => {
      meeting.removeFromHistory(id);
      setToast('Meeting removed from recent history');
    }}
    toast={toast}
  />;

  if (page === 'settings') return <SettingsPage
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
  />;

  if (page === 'meeting') return <MeetingPage
    title={meeting.title}
    roomCode={instantRoom?.code}
    onCopyInvite={copyInviteCode}
    participants={realtime.participants}
    remoteStreams={realtime.remoteStreams}
    chatMessages={realtime.messages}
    realtimeStatus={realtime.status}
    relayAvailable={realtime.relayAvailable}
    onSendChat={realtime.sendChat}
    peopleOpen={peopleOpen}
    onTogglePeople={togglePeople}
    onGoHome={finishMeeting}
    displayName={settings.displayName || 'You'}
    timeLabel={meeting.timeLabel}
    cameraOn={meeting.cameraOn}
    micOn={meeting.micOn}
    localStream={meeting.localStream}
    screenStream={meeting.screenStream}
    shareActive={meeting.shareActive}
    onToggleMic={() => meeting.setMediaEnabled('audio')}
    onToggleCamera={() => meeting.setMediaEnabled('video')}
    onShareScreen={meeting.toggleScreenShare}
    outcomesOpen={meeting.outcomesOpen}
    onToggleOutcomes={toggleOutcomes}
    outcomes={meeting.outcomes}
    onChangeOutcomeNotes={meeting.setNotes}
    onAddDecision={meeting.addDecision}
    onRemoveDecision={meeting.removeDecision}
    onAddAction={meeting.addAction}
    onToggleAction={meeting.toggleAction}
    onRemoveAction={meeting.removeAction}
    onCopyOutcomes={meeting.copyOutcomes}
    onLeave={finishMeeting}
    toast={toast}
  />;

  return <HomePage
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
  />;
}

export default App;
