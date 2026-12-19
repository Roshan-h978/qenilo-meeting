import React, { useEffect, useMemo, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api, openSocket } from '../lib/api.js';
import { clock, EmptyState, ErrorNotice, LearningShell, Meta, PageTitle, percent, STATES, StatePill, useApiData } from './ui.jsx';

const STALE_AFTER_MS = 2 * 60 * 1000;

export default function LiveClassPage({ courseId, navigation, navigate, toast }) {
  const course = useApiData(`/api/learning/courses/${courseId}/`);
  const [students, setStudents] = useState({});
  const [connection, setConnection] = useState('connecting');
  const [now, setNow] = useState(Date.now());
  const [lessonFilter, setLessonFilter] = useState('all');
  const [refreshError, setRefreshError] = useState('');

  useEffect(() => {
    let socket;
    let retry;
    let closed = false;
    const connect = async () => {
      setConnection('connecting');
      try {
        socket = await openSocket(`/ws/courses/${courseId}/live/`);
      } catch (error) {
        if (!closed && error.status === 401) setConnection('denied');
        else if (!closed) {
          setConnection('reconnecting');
          retry = window.setTimeout(connect, 5000);
        }
        return;
      }
      if (closed) {
        socket.close();
        return;
      }
      socket.onopen = () => setConnection('live');
      socket.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.type === 'snapshot') {
          setStudents(Object.fromEntries(message.students.map(entry => [entry.sessionId, { ...entry, receivedAt: Date.now() }])));
        } else if (message.type === 'student_state') {
          setStudents(current => ({ ...current, [message.sessionId]: { ...message, receivedAt: Date.now() } }));
        } else if (message.type === 'session_ended') {
          setStudents(current => {
            const next = { ...current };
            delete next[message.sessionId];
            return next;
          });
        }
      };
      socket.onclose = event => {
        if (closed) return;
        if (event.code === 4403 || event.code === 4401) {
          setConnection('denied');
          return;
        }
        setConnection('reconnecting');
        retry = window.setTimeout(connect, 3000);
      };
    };
    connect();
    const clockTimer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => {
      closed = true;
      window.clearTimeout(retry);
      window.clearInterval(clockTimer);
      socket?.close();
    };
  }, [courseId]);

  // Snapshots recover missed events and keep the view useful when sockets reconnect.
  useEffect(() => {
    if (connection === 'denied') return undefined;
    let cancelled = false;
    const refresh = async () => {
      const started = Date.now();
      try {
        const data = await api(`/api/learning/courses/${courseId}/live/`);
        if (cancelled) return;
        setRefreshError('');
        setStudents(current => {
          const snapshot = Object.fromEntries(data.students.map(entry => [entry.sessionId, { ...entry, receivedAt: started }]));
          for (const [id, entry] of Object.entries(current)) if (entry.receivedAt > started) snapshot[id] = entry;
          return snapshot;
        });
      } catch (error) {
        if (!cancelled) setRefreshError(error.message);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, connection === 'live' ? 30000 : 10000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [courseId, connection]);

  const active = useMemo(() => Object.values(students)
    .filter(entry => now - entry.receivedAt < STALE_AFTER_MS && (lessonFilter === 'all' || String(entry.lessonId) === lessonFilter))
    .sort((a, b) => a.username.localeCompare(b.username)), [students, now, lessonFilter]);
  const counts = Object.fromEntries(STATES.map(state => [state.id, active.filter(entry => entry.state === state.id).length]));

  return <LearningShell navigation={navigation} activePage="teach" toast={toast}>
    <PageTitle
      onBack={() => navigate('course-editor', { courseId })}
      backLabel={course.data?.course.title ?? 'Course'}
      eyebrow="Live class"
      title={course.data?.course.title ?? 'Live class'}
      description="Students studying this course right now, updated every few seconds. Only engagement states are shared — never video."
      actions={<span className={`live-indicator is-${connection}`}><Icon name="live" size={15}/>{{ live: 'Live', connecting: 'Connecting…', reconnecting: 'Reconnecting…', denied: 'Not allowed' }[connection]}</span>}
    />
    {connection === 'denied' && <ErrorNotice message="Only the course instructor can open the live class view."/>}
    {refreshError && connection !== 'live' && <ErrorNotice message={refreshError}/>}
    {connection !== 'denied' && <div className="live-filter-row">
      <label>Lesson <select value={lessonFilter} onChange={event => setLessonFilter(event.target.value)}>
        <option value="all">All lessons</option>
        {(course.data?.course.lessons ?? []).map(lesson => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
      </select></label>
      {lessonFilter !== 'all' && <button className="learn-button" type="button" onClick={() => navigate('lesson-analytics', { lessonId: lessonFilter })}><Icon name="chart" size={16}/>Lesson analytics</button>}
      <strong>{active.length} active {active.length === 1 ? 'session' : 'sessions'}</strong>
    </div>}
    {active.length > 0 && <ul className="live-summary">{STATES.filter(state => counts[state.id]).map(state => <li key={state.id}><i style={{ background: state.color }} aria-hidden="true"/>{state.label}<strong>{counts[state.id]}</strong></li>)}</ul>}
    {active.length === 0 ? connection !== 'denied' && <EmptyState icon="users" title="No students studying right now">When students open a lesson in this course, they appear here.</EmptyState>
      : <div className="live-grid">{active.map(entry => <article key={entry.sessionId} className={`live-card is-${entry.state ?? 'waiting'}`}>
        <div className="live-card-head"><span className="nav-user-avatar" aria-hidden="true">{entry.username.charAt(0).toUpperCase()}</span><strong>{entry.username}</strong></div>
        <StatePill state={entry.state}/>
        <small><Meta items={[entry.lessonTitle, `At ${clock(entry.videoSeconds)}`]}/></small>
        {entry.score != null && <div className="focus-meter" aria-label={`Attention ${percent(entry.score)}`}><span style={{ width: `${entry.score * 100}%` }}/></div>}
        <button className="learn-link" type="button" onClick={() => navigate('lesson-analytics', { lessonId: entry.lessonId })}>View lesson analytics <Icon name="forward" size={14}/></button>
      </article>)}</div>}
  </LearningShell>;
}
