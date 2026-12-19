import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Render each route's initial state independently. API-backed pages initially show a loading state.
test('page components render their initial states', async t => {
  const server = await createServer({ configFile: false, logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: 'custom' });
  const noop = () => {};
  const navigation = { onHome: noop, onOpenSignIn: noop, onOpenMeetings: noop, onOpenRecent: noop, onOpenCalendar: noop, onOpenSettings: noop };
  const props = {
    navigation, navigate: noop, onToast: noop, onSignIn: noop, onRegister: noop, onClose: noop,
    onBack: noop, onHome: noop, onRejoin: noop, onJoin: noop, onStartMeeting: noop,
    onStartInstantMeeting: noop, onJoinMeeting: noop, onJoinCodeChange: noop,
    onMeetingTitleChange: noop, onTitleChange: noop, onDateChange: noop, onSchedule: noop,
    onOpenRoom: noop, onRemoveMeeting: noop, meetings: [], code: 'ABCDEFGHIJKL', joinCode: '',
    title: '', date: '2030-01-01T12:00', toLocalDateTime: () => '2030-01-01T12:00',
    displayName: '', courseId: 1, lessonId: 1, sessionId: '00000000-0000-0000-0000-000000000001',
    realtime: { participants: [], remoteStreams: [], peerStates: {}, peerQuality: {}, messages: [], reactions: [], roomState: {}, status: 'connected' },
  };
  const pages = [
    ['learning/LandingPage', 'Online lessons'], ['pages/SignInPage', 'Welcome back'],
    ['pages/RegisterPage', 'Create your account'], ['pages/HomePage', 'Open a meeting workspace'],
    ['pages/JoinPage', 'Loading meeting'], ['pages/LeftPage', 'You left the meeting'],
    ['pages/CalendarPage', 'Calendar'], ['pages/RecentMeetingsPage', 'Recent meetings'],
    ['pages/SettingsPage', 'Settings'], ['pages/MeetingPage', 'Meeting video'],
    ['learning/LearnPage', 'Loading'], ['learning/CoursePage', 'Loading'],
    ['learning/StudyPage', 'Loading'], ['learning/SummaryPage', 'Loading'],
    ['learning/ProgressPage', 'Progress'], ['learning/TeachPage', 'Your courses'],
    ['learning/CourseEditorPage', 'Loading'], ['learning/LiveClassPage', 'Live class'],
    ['learning/LessonAnalyticsPage', 'Loading'], ['learning/InboxPage', 'Teacher inbox'],
  ];
  try {
    for (const [path, expected] of pages) {
      await t.test(path, async () => {
        const { default: Page } = await server.ssrLoadModule(`/src/${path}.jsx`);
        const html = renderToStaticMarkup(React.createElement(Page, props));
        assert.ok(html.includes(expected), `Missing expected text: ${expected}`);
      });
    }
  } finally {
    await server.close();
  }
});
