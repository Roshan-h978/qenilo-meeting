import React, { useEffect, useMemo, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { openSocket } from '../lib/api.js';
import { clock, EmptyState, ErrorNotice, LearningShell, Meta, PageTitle, percent, STATES, StatePill, useApiData } from './ui.jsx';

const STALE_AFTER_MS = 2 * 60 * 1000;

export default function LiveClassPage({ courseId, navigation, navigate, toast }) {
  const course = useApiData(`/api/learning/courses/${courseId}/`);
  const [students, setStudents] = useState({});
  const [connection, setConnection] = useState('connecting');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let socket;
    let retry;
    let closed = false;
    const connect = async () => {
      setConnection('connecting');
      try {
        socket = await openSocket(`/ws/courses/${courseId}/live/`);
      } catch {
        if (!closed) setConnection('denied');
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

  const active = useMemo(() => Object.values(students)
    .filter(entry => now - entry.receivedAt < STALE_AFTER_MS)
    .sort((a, b) => a.username.localeCompare(b.username)), [students, now]);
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
    {active.length > 0 && <ul className="live-summary">{STATES.filter(state => counts[state.id]).map(state => <li key={state.id}><i style={{ background: state.color }} aria-hidden="true"/>{state.label}<strong>{counts[state.id]}</strong></li>)}</ul>}
    {active.length === 0 ? connection !== 'denied' && <EmptyState icon="users" title="No students studying right now">When students open a lesson in this course, they appear here.</EmptyState>
      : <div className="live-grid">{active.map(entry => <article key={entry.sessionId} className={`live-card is-${entry.state ?? 'waiting'}`}>
        <div className="live-card-head"><span className="nav-user-avatar" aria-hidden="true">{entry.username.charAt(0).toUpperCase()}</span><strong>{entry.username}</strong></div>
        <StatePill state={entry.state}/>
        <small><Meta items={[entry.lessonTitle, `At ${clock(entry.videoSeconds)}`]}/></small>
        {entry.score != null && <div className="focus-meter" aria-label={`Attention ${percent(entry.score)}`}><span style={{ width: `${entry.score * 100}%` }}/></div>}
      </article>)}</div>}
  </LearningShell>;
}
