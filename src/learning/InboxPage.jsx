import React, { useMemo, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api } from '../lib/api.js';
import { AssignmentReviewModal, ReplyForm } from './teaching.jsx';
import { EmptyState, ErrorNotice, LearningShell, Loading, PageTitle, shortDate, useApiData } from './ui.jsx';

const KINDS = {
  needs_help: { label: 'Needs help', icon: 'alert', tone: 'is-help' },
  lesson_drop: { label: 'Lesson focus', icon: 'chart', tone: 'is-drop' },
  submission: { label: 'Submissions', icon: 'assignment', tone: 'is-work' },
  question: { label: 'Questions', icon: 'ask', tone: 'is-question' },
};
const FILTERS = [['all', 'All'], ...Object.entries(KINDS).map(([id, kind]) => [id, kind.label])];

function AlertItem({ alert, onRead, onOpenLesson, onReview, onToast }) {
  const kind = KINDS[alert.kind] ?? KINDS.needs_help;
  const [answering, setAnswering] = useState(false);
  const act = callback => { if (!alert.read) onRead([alert.id]); callback(); };
  return <li className={`inbox-item ${kind.tone} ${alert.read ? '' : 'is-unread'}`}>
    <span className="inbox-icon" aria-hidden="true"><Icon name={kind.icon} size={18}/></span>
    <div className="inbox-body">
      <div className="inbox-head"><strong>{alert.title}</strong>{!alert.read && <span className="inbox-new">New</span>}</div>
      {alert.detail && <p>{alert.detail}</p>}
      <small>{alert.courseTitle} · {shortDate(alert.createdAt)}</small>
      <div className="inbox-actions">
        {alert.kind === 'submission' && <button className="learn-button is-primary" type="button" onClick={() => act(() => onReview(alert.target.assignmentId))}>Review work</button>}
        {alert.kind === 'question' && <button className="learn-button is-primary" type="button" aria-expanded={answering} onClick={() => act(() => setAnswering(value => !value))}>{answering ? 'Close' : 'Answer'}</button>}
        {alert.target.lessonId && <button className="learn-button" type="button" onClick={() => act(() => onOpenLesson(alert.target.lessonId, alert.kind))}>{alert.kind === 'question' ? 'Open lesson' : 'See lesson focus'}</button>}
        {!alert.read && <button className="learn-button is-quiet" type="button" onClick={() => onRead([alert.id])}>Mark as read</button>}
      </div>
      {answering && <ReplyForm question={{ id: alert.target.questionId, reply: '' }} onToast={onToast} onReplied={() => setAnswering(false)}/>}
    </div>
  </li>;
}

/** The teacher's inbox: students who need help, parts of lessons that lose attention, handed-in work and questions. */
export default function InboxPage({ navigation, navigate, toast, onToast, onInboxChanged }) {
  const { data, error, loading, reload, setData } = useApiData('/api/learning/inbox/');
  const [filter, setFilter] = useState('all');
  const [reviewing, setReviewing] = useState(null);
  const alerts = useMemo(() => data?.alerts ?? [], [data]);
  const shown = filter === 'all' ? alerts : alerts.filter(alert => alert.kind === filter);
  const counts = useMemo(() => alerts.reduce((all, alert) => ({ ...all, [alert.kind]: (all[alert.kind] ?? 0) + (alert.read ? 0 : 1) }), {}), [alerts]);

  const markRead = async ids => {
    const marked = new Set(ids ?? alerts.map(alert => alert.id));
    setData({ ...data, alerts: alerts.map(alert => (marked.has(alert.id) ? { ...alert, read: true } : alert)), unreadCount: ids ? Math.max(0, data.unreadCount - ids.length) : 0 });
    try {
      const result = await api('/api/learning/inbox/read/', { method: 'POST', body: ids ? { ids } : {} });
      onInboxChanged?.(result.unreadCount);
    } catch {
      reload();
    }
  };

  return <LearningShell navigation={navigation} activePage="inbox" toast={toast}>
    <PageTitle
      eyebrow="Teaching"
      title="Teacher inbox"
      description="QENILO watches how students do in your courses and tells you who needs help, which part of a lesson loses them, and when work or questions come in."
      actions={data?.unreadCount > 0 && <button className="learn-button" type="button" onClick={() => markRead(null)}><Icon name="check" size={16}/>Mark all as read</button>}
    />
    <div className="progress-tabs inbox-filters" role="tablist" aria-label="Filter alerts">
      {FILTERS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? 'is-active' : ''} onClick={() => setFilter(id)}>
        {label}{id !== 'all' && counts[id] > 0 && <span className="nav-count">{counts[id]}</span>}
      </button>)}
    </div>
    <ErrorNotice message={error} onRetry={reload}/>
    {loading && !data ? <Loading variant="list"/> : data && (shown.length === 0
      ? <EmptyState icon="bell" title={filter === 'all' ? 'Nothing needs you right now' : 'No alerts of this kind'}>When a student struggles in a lesson, many students lose focus at the same point, work is handed in or a student asks a question, it shows up here.</EmptyState>
      : <ul className="inbox-list">{shown.map(alert => <AlertItem key={alert.id} alert={alert} onToast={onToast} onRead={markRead}
        onOpenLesson={(lessonId, kind) => navigate(kind === 'question' ? 'study' : 'lesson-analytics', { lessonId })}
        onReview={assignmentId => setReviewing(assignmentId)}/>)}</ul>)}
    {reviewing && <AssignmentReviewModal assignmentId={reviewing} onClose={() => setReviewing(null)} onToast={onToast}/>}
  </LearningShell>;
}
