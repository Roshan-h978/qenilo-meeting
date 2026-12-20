import React, { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { ErrorNotice, Loading, Modal } from './ui.jsx';

/** Generate a private draft, review every field, then explicitly save it. */
export default function CourseAIDraft({ course, onClose, onSaved }) {
  const [available, setAvailable] = useState(null);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [topic, setTopic] = useState(course?.title ?? '');
  const [audience, setAudience] = useState('');
  const [level, setLevel] = useState('beginner');
  const [count, setCount] = useState(3);
  const [draft, setDraft] = useState(null);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api('/api/learning/courses/ai/').then(result => { if (active) setAvailable(result.available); })
      .catch(requestError => { if (active) { setError(requestError.message); setAvailable(false); } });
    return () => { active = false; };
  }, [checkAttempt]);

  const generate = async event => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await api('/api/learning/courses/ai/', { method: 'POST', body: { topic: topic.trim(), audience: audience.trim(), level, lesson_count: count } });
      setDraft(result.draft); setReview(true);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };
  const updateLesson = (index, changes) => setDraft(current => ({ ...current,
    lessons: current.lessons.map((lesson, i) => i === index ? { ...lesson, ...changes } : lesson),
  }));
  const updateQuestion = (lessonIndex, questionIndex, changes) => {
    const lesson = draft.lessons[lessonIndex];
    updateLesson(lessonIndex, { questions: lesson.questions.map((question, i) => i === questionIndex ? { ...question, ...changes } : question) });
  };
  const save = async event => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const path = course ? `/api/learning/courses/${course.id}/ai/save/` : '/api/learning/courses/ai/save/';
      const result = await api(path, { method: 'POST', body: draft });
      onSaved(result.course);
    } catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  };

  return <Modal title={review ? 'Review Grok draft' : 'Generate with Grok'} onClose={() => { if (!busy) onClose(); }}>
    {available === null ? <Loading variant="inline"/> : !available ? <>
      <ErrorNotice message={error || 'Course AI is unavailable. Ask the administrator to configure the Grok API key.'}/>
      <button className="learn-button" type="button" onClick={() => { setAvailable(null); setError(''); setCheckAttempt(value => value + 1); }}>Check again</button>
      <button className="learn-button" type="button" onClick={onClose}>Close</button>
    </> : !review ? <form className="learn-form" onSubmit={generate}>
      <p>Grok receives your topic, audience and level to prepare an editable draft. Review its accuracy before using it.</p>
      <label>Topic or instructions<textarea required maxLength={500} rows={3} value={topic} onChange={event => setTopic(event.target.value)}/></label>
      <label>Audience<input required maxLength={200} value={audience} onChange={event => setAudience(event.target.value)} placeholder="e.g. first-year computing students"/></label>
      <label>Level<select value={level} onChange={event => setLevel(event.target.value)}>{['beginner', 'intermediate', 'advanced'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      <label>Number of lessons<select value={count} onChange={event => setCount(Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      <ErrorNotice message={error}/>
      <div className="form-actions"><button className="learn-button is-primary" disabled={busy || !topic.trim() || !audience.trim()}>{busy ? 'Generating…' : 'Generate draft'}</button>
        <button className="learn-button" type="button" disabled={busy} onClick={onClose}>Cancel</button></div>
    </form> : <form className="learn-form ai-draft-form" onSubmit={save}>
      <p>Check the facts and answers before saving. Videos can be added in the lesson editor. {course ? `These lessons will be appended to the course.${course.isPublished ? ' They will be visible to enrolled students immediately.' : ''}` : 'The new course will be saved as a draft.'}</p>
      {!course && <><label>Course title<input required maxLength={120} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })}/></label>
        <label>Description<textarea required maxLength={2000} rows={3} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })}/></label></>}
      {draft.lessons.map((lesson, i) => <details key={i} open={i === 0 ? true : undefined} className="ai-draft-lesson">
        <summary>Lesson {i + 1} · {lesson.title}</summary>
        <label>Lesson title<input required maxLength={120} value={lesson.title} onChange={event => updateLesson(i, { title: event.target.value })}/></label>
        <label>Notes<textarea required maxLength={20000} rows={5} value={lesson.notes} onChange={event => updateLesson(i, { notes: event.target.value })}/></label>
        <label>Simpler explanation<textarea required maxLength={10000} rows={3} value={lesson.simplified_notes} onChange={event => updateLesson(i, { simplified_notes: event.target.value })}/></label>
        {lesson.questions.map((question, j) => <fieldset key={j} className="choice-fieldset">
          <legend>Checkpoint {j + 1}</legend>
          <label>Question<input required maxLength={300} value={question.prompt} onChange={event => updateQuestion(i, j, { prompt: event.target.value })}/></label>
          {question.choices.map((choice, k) => <label key={k}>Answer {k + 1}<input required maxLength={200} value={choice} onChange={event => updateQuestion(i, j, { choices: question.choices.map((item, index) => index === k ? event.target.value : item) })}/></label>)}
          <label>Correct answer<select value={question.correct_index} onChange={event => updateQuestion(i, j, { correct_index: Number(event.target.value) })}>
            {question.choices.map((_, k) => <option key={k} value={k}>Answer {k + 1}</option>)}
          </select></label>
          <label>Explanation<textarea required maxLength={600} rows={2} value={question.explanation} onChange={event => updateQuestion(i, j, { explanation: event.target.value })}/></label>
        </fieldset>)}
      </details>)}
      <ErrorNotice message={error}/>
      <div className="form-actions"><button className="learn-button is-primary" disabled={busy}>{busy ? 'Saving…' : course ? 'Add lessons' : 'Save course draft'}</button>
        <button className="learn-button" type="button" disabled={busy} onClick={() => { setReview(false); setError(''); }}>Back to settings</button>
        <button className="learn-button" type="button" disabled={busy} onClick={onClose}>Cancel</button></div>
    </form>}
  </Modal>;
}
