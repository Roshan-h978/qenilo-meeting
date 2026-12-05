import React, { useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api } from '../lib/api.js';
import { clock, EmptyState, ErrorNotice, Loading, Modal, shortDate, useApiData } from './ui.jsx';

/** A <input type="datetime-local"> value (local time) as an ISO string, or null when empty. */
function toIso(local) {
  return local ? new Date(local).toISOString() : null;
}

function dueLabel(assignment) {
  if (!assignment.dueAt) return 'No due date';
  return `${assignment.overdue ? 'Was due' : 'Due'} ${shortDate(assignment.dueAt)}`;
}

function useAction(onToast) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (task, message) => {
    setBusy(true);
    setError('');
    try {
      const result = await task();
      if (message) onToast?.(message);
      return result ?? true;
    } catch (requestError) {
      setError(requestError.message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

// ---------- Teacher: set and review assignments ----------

function AssignmentForm({ courseId, lessons, onSaved, onCancel, onToast }) {
  const [values, setValues] = useState({ title: '', instructions: '', dueAt: '', lessonId: '' });
  const { busy, error, run } = useAction(onToast);
  const change = field => event => setValues(current => ({ ...current, [field]: event.target.value }));
  const submit = async event => {
    event.preventDefault();
    const body = { title: values.title.trim(), instructions: values.instructions.trim(), dueAt: toIso(values.dueAt), lessonId: values.lessonId ? Number(values.lessonId) : null };
    if (await run(() => api(`/api/learning/courses/${courseId}/assignments/`, { method: 'POST', body }), 'Assignment set — students can see it now')) onSaved();
  };
  return <form className="learn-form assignment-form" onSubmit={submit}>
    <label>Title<input value={values.title} onChange={change('title')} maxLength={120} required placeholder="For example: Normalise the orders table"/></label>
    <label>What should students do?<textarea value={values.instructions} onChange={change('instructions')} maxLength={5000} rows={4} required placeholder="Explain the task, what to hand in and how it will be marked."/></label>
    <div className="form-grid">
      <label>Due date (optional)<input type="datetime-local" value={values.dueAt} onChange={change('dueAt')}/></label>
      <label>Lesson (optional)<select value={values.lessonId} onChange={change('lessonId')}>
        <option value="">Whole course</option>
        {lessons.map(lesson => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
      </select></label>
    </div>
    <ErrorNotice message={error}/>
    <div className="form-actions">
      <button className="learn-button is-primary" type="submit" disabled={busy || !values.title.trim() || !values.instructions.trim()}><Icon name="assignment" size={16}/>{busy ? 'Saving…' : 'Set assignment'}</button>
      <button className="learn-button is-quiet" type="button" onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

function ReviewForm({ submission, onSaved, onToast }) {
  const [feedback, setFeedback] = useState(submission.feedback || '');
  const [grade, setGrade] = useState(submission.grade ?? '');
  const { busy, error, run } = useAction(onToast);
  const save = async event => {
    event.preventDefault();
    const body = { feedback: feedback.trim(), grade: grade === '' ? null : Number(grade) };
    const result = await run(() => api(`/api/learning/submissions/${submission.id}/review/`, { method: 'POST', body }), `Feedback sent to ${submission.student}`);
    if (result) onSaved(result.submission);
  };
  return <form className="review-form" onSubmit={save}>
    <label className="review-feedback">Feedback<textarea value={feedback} onChange={event => setFeedback(event.target.value)} rows={2} maxLength={5000} placeholder="What went well, and what to improve"/></label>
    <label className="review-grade">Mark /100<input type="number" min={0} max={100} value={grade} onChange={event => setGrade(event.target.value)}/></label>
    <button className="learn-button is-primary" type="submit" disabled={busy}>{busy ? 'Saving…' : submission.reviewedAt ? 'Update' : 'Send feedback'}</button>
    <ErrorNotice message={error}/>
  </form>;
}

/** Every submission for one assignment, who hasn't handed in yet, and a feedback form for each piece of work. */
export function AssignmentReviewModal({ assignmentId, onClose, onToast, onChanged }) {
  const { data, error, loading, reload, setData } = useApiData(`/api/learning/assignments/${assignmentId}/`);
  const assignment = data?.assignment;
  const replaceSubmission = updated => {
    setData({ assignment: { ...assignment, submissions: assignment.submissions.map(item => (item.id === updated.id ? updated : item)), reviewedCount: assignment.submissions.filter(item => item.id === updated.id || item.reviewedAt).length } });
    onChanged?.();
  };
  return <Modal title={assignment?.title || 'Assignment'} onClose={onClose} labelledBy="assignment-review-title">
    <button className="intervention-close" type="button" onClick={onClose} aria-label="Close"><Icon name="close" size={18}/></button>
    {loading && !assignment ? <Loading variant="inline"/> : error ? <ErrorNotice message={error} onRetry={reload}/> : assignment && <div className="assignment-review">
      <p className="assignment-meta">{dueLabel(assignment)}{assignment.lessonTitle ? ` · ${assignment.lessonTitle}` : ''} · {assignment.submittedCount} of {assignment.studentCount} handed in</p>
      <p className="assignment-instructions">{assignment.instructions}</p>
      {assignment.missing.length > 0 && <div className="assignment-missing"><Icon name="alert" size={15}/><span><strong>Not handed in yet:</strong> {assignment.missing.join(', ')}</span></div>}
      {assignment.submissions.length === 0 ? <p className="chart-empty">No work handed in yet. You’ll get an alert in your inbox when a student submits.</p>
        : <ul className="submission-list">{assignment.submissions.map(item => <li key={item.id}>
          <div className="submission-head"><strong>{item.student}</strong><span>{shortDate(item.updatedAt)}</span>{item.late && <span className="status-tag is-warn">Late</span>}{item.reviewedAt && <span className="status-tag is-on">Reviewed{item.grade != null ? ` · ${item.grade}/100` : ''}</span>}</div>
          <p className="submission-text">{item.text}</p>
          {item.link && <a className="learn-link" href={item.link} target="_blank" rel="noopener noreferrer nofollow">Open attached link<Icon name="forward" size={14}/></a>}
          <ReviewForm submission={item} onSaved={replaceSubmission} onToast={onToast}/>
        </li>)}</ul>}
    </div>}
  </Modal>;
}

/** The Assignments section of the course editor. */
export function TeacherAssignments({ course, onToast }) {
  const { data, error, loading, reload } = useApiData(`/api/learning/courses/${course.id}/assignments/`);
  const [adding, setAdding] = useState(false);
  const [reviewing, setReviewing] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const { busy, run } = useAction(onToast);
  const assignments = data?.assignments ?? [];
  const remove = async () => {
    if (await run(() => api(`/api/learning/assignments/${confirmDelete.id}/`, { method: 'DELETE' }), 'Assignment deleted')) { setConfirmDelete(null); reload(); }
  };
  return <section className="learn-panel" aria-labelledby="assignments-title">
    <div className="panel-head"><h2 className="panel-title" id="assignments-title"><Icon name="assignment" size={18}/>Assignments</h2>{!adding && <button className="learn-button" type="button" onClick={() => setAdding(true)}><Icon name="plus" size={15}/>Set assignment</button>}</div>
    {adding && <AssignmentForm courseId={course.id} lessons={course.lessons} onToast={onToast} onCancel={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }}/>}
    {loading && !data ? <Loading variant="inline"/> : error ? <ErrorNotice message={error} onRetry={reload}/>
      : assignments.length === 0 && !adding ? <EmptyState icon="assignment" title="No assignments yet">Set work for your students. You’ll be alerted when they hand it in, and see who hasn’t.</EmptyState>
        : <ul className="assignment-list">{assignments.map(item => <li key={item.id}>
          <span className="assignment-body"><strong>{item.title}</strong><small>{dueLabel(item)}{item.lessonTitle ? ` · ${item.lessonTitle}` : ''}</small></span>
          <span className="assignment-counts">
            <span className="status-tag is-on">{item.submittedCount}/{item.studentCount} handed in</span>
            {item.submittedCount > item.reviewedCount && <span className="status-tag is-warn">{item.submittedCount - item.reviewedCount} to review</span>}
            {item.overdue && item.missingCount > 0 && <span className="status-tag is-danger">{item.missingCount} missing</span>}
          </span>
          <span className="row-actions">
            <button className="learn-button" type="button" onClick={() => setReviewing(item.id)}>Review work</button>
            <button className="icon-button" type="button" aria-label={`Delete ${item.title}`} onClick={() => setConfirmDelete(item)}><Icon name="trash" size={16}/></button>
          </span>
        </li>)}</ul>}
    {reviewing && <AssignmentReviewModal assignmentId={reviewing} onClose={() => { setReviewing(null); reload(); }} onToast={onToast}/>}
    {confirmDelete && <Modal title="Delete this assignment?" onClose={() => setConfirmDelete(null)}>
      <p>“{confirmDelete.title}” and all the work students handed in for it will be deleted. This cannot be undone.</p>
      <div className="intervention-actions"><button className="learn-button is-danger" type="button" disabled={busy} onClick={remove}>Delete assignment</button><button className="learn-button is-quiet" type="button" onClick={() => setConfirmDelete(null)}>Cancel</button></div>
    </Modal>}
  </section>;
}

// ---------- Student: see and hand in assignments ----------

function SubmitForm({ assignment, onSaved, onToast }) {
  const own = assignment.submission;
  const [text, setText] = useState(own?.text || '');
  const [link, setLink] = useState(own?.link || '');
  const { busy, error, run } = useAction(onToast);
  const submit = async event => {
    event.preventDefault();
    const body = { text: text.trim(), link: link.trim() };
    if (await run(() => api(`/api/learning/assignments/${assignment.id}/submission/`, { method: 'POST', body }), own ? 'Your work was updated — your teacher has been told' : 'Handed in — your teacher has been told')) onSaved();
  };
  return <form className="learn-form" onSubmit={submit}>
    <label>Your answer<textarea value={text} onChange={event => setText(event.target.value)} rows={5} maxLength={10000} required placeholder="Write your answer, or describe what you made"/></label>
    <label>Link to your work (optional)<input type="url" value={link} onChange={event => setLink(event.target.value)} maxLength={500} placeholder="https://docs.google.com/…"/></label>
    <ErrorNotice message={error}/>
    <div className="form-actions"><button className="learn-button is-primary" type="submit" disabled={busy || !text.trim()}><Icon name="check" size={16}/>{busy ? 'Sending…' : own ? 'Update my work' : 'Hand in'}</button></div>
  </form>;
}

function studentStatus(assignment) {
  const own = assignment.submission;
  if (own?.reviewedAt) return <span className="status-tag is-on">Marked{own.grade != null ? ` · ${own.grade}/100` : ''}</span>;
  if (own) return <span className="status-tag is-on">Handed in{own.late ? ' late' : ''}</span>;
  if (assignment.overdue) return <span className="status-tag is-danger">Missing</span>;
  return <span className="status-tag">To do</span>;
}

/** Assignments on the course page for an enrolled student. */
export function StudentAssignments({ courseId, onToast }) {
  const { data, error, loading, reload } = useApiData(`/api/learning/courses/${courseId}/assignments/`);
  const [open, setOpen] = useState(null);
  const assignments = data?.assignments ?? [];
  if (loading && !data) return <Loading variant="inline"/>;
  if (error) return <ErrorNotice message={error} onRetry={reload}/>;
  if (!assignments.length) return null;
  return <section className="learn-panel" aria-labelledby="student-assignments-title">
    <div className="panel-head"><h2 className="panel-title" id="student-assignments-title"><Icon name="assignment" size={18}/>Assignments</h2></div>
    <ul className="assignment-list">{assignments.map(item => <li key={item.id} className={open === item.id ? 'is-open' : ''}>
      <span className="assignment-body"><strong>{item.title}</strong><small>{dueLabel(item)}{item.lessonTitle ? ` · ${item.lessonTitle}` : ''}</small></span>
      <span className="assignment-counts">{studentStatus(item)}</span>
      <span className="row-actions"><button className="learn-button" type="button" aria-expanded={open === item.id} onClick={() => setOpen(current => (current === item.id ? null : item.id))}>{open === item.id ? 'Close' : item.submission ? 'View' : 'Open'}</button></span>
      {open === item.id && <div className="assignment-detail">
        <p className="assignment-instructions">{item.instructions}</p>
        {item.submission?.reviewedAt && <div className="assignment-feedback"><strong>Teacher’s feedback{item.submission.grade != null ? ` · ${item.submission.grade}/100` : ''}</strong><p>{item.submission.feedback || 'No comment.'}</p></div>}
        <SubmitForm assignment={item} onToast={onToast} onSaved={reload}/>
      </div>}
    </li>)}</ul>
  </section>;
}

// ---------- Questions to the teacher, beside a lesson ----------

function ReplyForm({ question, onReplied, onToast }) {
  const [reply, setReply] = useState(question.reply || '');
  const { busy, error, run } = useAction(onToast);
  const send = async event => {
    event.preventDefault();
    const result = await run(() => api(`/api/learning/asks/${question.id}/reply/`, { method: 'POST', body: { reply: reply.trim() } }), 'Answer sent');
    if (result) onReplied(result.question);
  };
  return <form className="reply-form" onSubmit={send}>
    <textarea value={reply} onChange={event => setReply(event.target.value)} rows={2} maxLength={4000} required placeholder="Write your answer" aria-label="Your answer"/>
    <button className="learn-button is-primary" type="submit" disabled={busy || !reply.trim()}>{busy ? 'Sending…' : question.reply ? 'Update answer' : 'Answer'}</button>
    <ErrorNotice message={error}/>
  </form>;
}

/** "Ask the teacher" beside a lesson. Students see their own questions and answers; the teacher answers them. */
export function AskTeacherPanel({ lessonId, getVideoSeconds, onToast }) {
  const { data, error, loading, reload, setData } = useApiData(`/api/learning/lessons/${lessonId}/ask/`);
  const [message, setMessage] = useState('');
  const [atMoment, setAtMoment] = useState(true);
  const { busy, error: sendError, run } = useAction(onToast);
  const manages = data?.canManage;
  const questions = data?.questions ?? [];
  const ask = async event => {
    event.preventDefault();
    const videoSeconds = atMoment ? getVideoSeconds?.() ?? null : null;
    const result = await run(() => api(`/api/learning/lessons/${lessonId}/ask/`, { method: 'POST', body: { message: message.trim(), videoSeconds } }), 'Question sent to your teacher');
    if (result) { setMessage(''); setData({ ...data, questions: [result.question, ...questions] }); }
  };
  const replaced = updated => setData({ ...data, questions: questions.map(item => (item.id === updated.id ? updated : item)) });
  return <section className="ask-panel" aria-labelledby="ask-title">
    <h2 className="focus-panel-title" id="ask-title"><Icon name="ask" size={16}/>{manages ? 'Students’ questions' : 'Ask the teacher'}</h2>
    {!manages && <form className="ask-form" onSubmit={ask}>
      <textarea value={message} onChange={event => setMessage(event.target.value)} rows={3} maxLength={2000} placeholder="Stuck on something? Ask here." aria-label="Your question"/>
      <label className="ask-moment"><input type="checkbox" checked={atMoment} onChange={event => setAtMoment(event.target.checked)}/>Link it to this moment in the video</label>
      <ErrorNotice message={sendError}/>
      <button className="learn-button is-primary" type="submit" disabled={busy || !message.trim()}><Icon name="sendLink" size={15}/>{busy ? 'Sending…' : 'Send question'}</button>
    </form>}
    {loading && !data ? <Loading variant="inline"/> : error ? <ErrorNotice message={error} onRetry={reload}/>
      : questions.length === 0 ? <p className="chart-empty">{manages ? 'No questions from students on this lesson yet.' : 'Your questions and the teacher’s answers appear here.'}</p>
        : <ul className="ask-list">{questions.map(item => <li key={item.id}>
          <p className="ask-question">{manages && <strong>{item.student}: </strong>}{item.message}</p>
          <small>{shortDate(item.createdAt)}{item.videoSeconds != null ? ` · at ${clock(item.videoSeconds)}` : ''}</small>
          {item.reply && !manages && <div className="ask-reply"><strong>Teacher</strong><p>{item.reply}</p></div>}
          {!item.reply && !manages && <small className="ask-waiting">Waiting for an answer</small>}
          {manages && <ReplyForm question={item} onReplied={replaced} onToast={onToast}/>}
        </li>)}</ul>}
  </section>;
}

export { ReplyForm };
