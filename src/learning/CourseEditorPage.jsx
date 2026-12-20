import React, { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api, upload } from '../lib/api.js';
import { TeacherAssignments } from './teaching.jsx';
import CourseAIDraft from './CourseAIDraft.jsx';
import { clock, duration, EmptyState, ErrorNotice, LearningShell, Loading, Meta, Modal, PageTitle, percent, useApiData } from './ui.jsx';

const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

function parseClock(text) {
  if (!text.trim()) return null;
  const parts = text.trim().split(':').map(Number);
  if (parts.some(part => !Number.isFinite(part) || part < 0)) return NaN;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

// ---------- Course details ----------

function CourseDetailsForm({ course, onSaved, onDeleted }) {
  const [title, setTitle] = useState(course.title);
  const [description, setDescription] = useState(course.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async (changes, message) => {
    setBusy(true);
    setError('');
    try {
      await api(`/api/learning/courses/${course.id}/`, { method: 'PATCH', body: changes });
      onSaved(message);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/api/learning/courses/${course.id}/`, { method: 'DELETE' });
      onDeleted();
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  };

  return <section className="learn-panel" aria-labelledby="course-details-title">
    <div className="panel-head">
      <h2 className="panel-title" id="course-details-title">Course details</h2>
      <span className={`status-tag ${course.isPublished ? 'is-on' : ''}`}>{course.isPublished ? 'Published' : 'Draft'}</span>
    </div>
    <form className="learn-form" onSubmit={event => { event.preventDefault(); save({ title: title.trim(), description: description.trim() }, 'Course details saved'); }}>
      <label>Title<input value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required/></label>
      <label>Description<textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={2000} rows={3}/></label>
      <ErrorNotice message={error}/>
      <div className="form-actions">
        <button className="learn-button is-primary" type="submit" disabled={busy || !title.trim()}><Icon name="save" size={16}/>Save</button>
        <button className="learn-button" type="button" disabled={busy} onClick={() => save({ is_published: !course.isPublished }, course.isPublished ? 'Course unpublished' : 'Course published')}>{course.isPublished ? 'Unpublish' : 'Publish course'}</button>
        <button className="learn-button is-danger" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}><Icon name="trash" size={16}/>Delete</button>
      </div>
    </form>
    {confirmDelete && <Modal title="Delete this course?" onClose={() => setConfirmDelete(false)}>
      <p>This permanently deletes “{course.title}”, its lessons, videos and all student engagement records for it. This cannot be undone.</p>
      <div className="intervention-actions"><button className="learn-button is-danger" type="button" disabled={busy} onClick={remove}>Delete course</button><button className="learn-button is-quiet" type="button" onClick={() => setConfirmDelete(false)}>Cancel</button></div>
    </Modal>}
  </section>;
}

// ---------- Checkpoint questions ----------

function QuestionForm({ initial, onSubmit, onCancel, busy }) {
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [choices, setChoices] = useState(initial?.choices ?? ['', '']);
  const [correctIndex, setCorrectIndex] = useState(initial?.correctIndex ?? 0);
  const [explanation, setExplanation] = useState(initial?.explanation ?? '');
  const [at, setAt] = useState(initial?.atSeconds != null ? clock(initial.atSeconds) : '');
  const [error, setError] = useState('');

  const submit = event => {
    event.preventDefault();
    const cleaned = choices.map(choice => choice.trim());
    if (cleaned.some(choice => !choice)) return setError('Fill in every answer or remove the empty ones.');
    const atSeconds = parseClock(at);
    if (Number.isNaN(atSeconds)) return setError('Write the video time as minutes:seconds, for example 4:30.');
    setError('');
    onSubmit({ prompt: prompt.trim(), choices: cleaned, correct_index: correctIndex, explanation: explanation.trim(), at_seconds: atSeconds });
  };

  return <form className="learn-form question-form" onSubmit={submit}>
    <label>Question<input value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={300} required/></label>
    <fieldset className="choice-fieldset">
      <legend>Answers — select the correct one</legend>
      {choices.map((choice, index) => <div className="choice-row" key={index}>
        <input type="radio" name="correct" aria-label={`Answer ${index + 1} is correct`} checked={correctIndex === index} onChange={() => setCorrectIndex(index)}/>
        <input value={choice} onChange={event => setChoices(list => list.map((item, i) => (i === index ? event.target.value : item)))} maxLength={200} placeholder={`Answer ${index + 1}`} aria-label={`Answer ${index + 1}`}/>
        {choices.length > 2 && <button type="button" className="icon-button" aria-label={`Remove answer ${index + 1}`} onClick={() => { setChoices(list => list.filter((_, i) => i !== index)); setCorrectIndex(value => (value === index ? 0 : value > index ? value - 1 : value)); }}><Icon name="close" size={15}/></button>}
      </div>)}
      {choices.length < 6 && <button type="button" className="learn-link" onClick={() => setChoices(list => [...list, ''])}><Icon name="plus" size={14}/>Add answer</button>}
    </fieldset>
    <div className="form-grid">
      <label>Explanation (shown after answering)<input value={explanation} onChange={event => setExplanation(event.target.value)} maxLength={600}/></label>
      <label>Covers video time (optional)<input value={at} onChange={event => setAt(event.target.value)} placeholder="e.g. 4:30" inputMode="numeric"/></label>
    </div>
    <ErrorNotice message={error}/>
    <div className="form-actions"><button className="learn-button is-primary" type="submit" disabled={busy || !prompt.trim()}>{initial ? 'Save question' : 'Add question'}</button><button className="learn-button is-quiet" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function QuestionsEditor({ lesson, onChanged }) {
  const [editing, setEditing] = useState(null); // question id, 'new' or null
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async action => {
    setBusy(true);
    setError('');
    try {
      await action();
      setEditing(null);
      await onChanged();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return <div className="questions-editor">
    <h4>Checkpoint questions</h4>
    <p className="muted">Asked when a student loses focus. Questions closest to the point they reached are asked first.</p>
    {lesson.questions.length === 0 && editing !== 'new' && <p className="muted">No questions yet. Without questions, QENILO offers a rewind instead.</p>}
    <ul className="question-list">{lesson.questions.map(question => <li key={question.id}>
      {editing === question.id ? <QuestionForm initial={question} busy={busy} onCancel={() => setEditing(null)} onSubmit={values => run(() => api(`/api/learning/questions/${question.id}/`, { method: 'PATCH', body: values }))}/> : <>
        <div><strong>{question.prompt}</strong><small><Meta items={[`Answer: ${question.choices[question.correctIndex]}`, question.atSeconds != null && `At ${clock(question.atSeconds)}`]}/></small></div>
        <div className="row-actions">
          <button type="button" className="icon-button" aria-label="Edit question" onClick={() => setEditing(question.id)}><Icon name="edit" size={15}/></button>
          <button type="button" className="icon-button" aria-label="Delete question" disabled={busy} onClick={() => run(() => api(`/api/learning/questions/${question.id}/`, { method: 'DELETE' }))}><Icon name="trash" size={15}/></button>
        </div>
      </>}
    </li>)}</ul>
    {editing === 'new' ? <QuestionForm busy={busy} onCancel={() => setEditing(null)} onSubmit={values => run(() => api(`/api/learning/lessons/${lesson.id}/questions/`, { method: 'POST', body: values }))}/>
      : <button className="learn-button" type="button" onClick={() => setEditing('new')}><Icon name="plus" size={15}/>Add question</button>}
    <ErrorNotice message={error}/>
  </div>;
}

// ---------- Lessons ----------

function LessonForm({ courseId, lesson, onSaved, onCancel }) {
  const [title, setTitle] = useState(lesson?.title ?? '');
  const [videoMode, setVideoMode] = useState(lesson?.hasUploadedVideo ? 'file' : lesson?.videoUrl ? 'url' : 'file');
  const [videoUrl, setVideoUrl] = useState(lesson?.videoUrl ?? '');
  const [file, setFile] = useState(null);
  const [removeVideo, setRemoveVideo] = useState(false);
  const [notes, setNotes] = useState(lesson?.notes ?? '');
  const [simplified, setSimplified] = useState(lesson?.simplifiedNotes ?? '');
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');

  const submit = async event => {
    event.preventDefault();
    setError('');
    if (videoMode === 'file' && file) {
      if (file.size > MAX_VIDEO_BYTES) return setError('Videos must be 500 MB or smaller.');
      if (!/\.(mp4|webm|ogg|mov)$/i.test(file.name)) return setError('Choose an MP4, WebM, OGG or MOV video.');
    }
    if (videoMode === 'url' && videoUrl.trim() && !/^https:\/\//i.test(videoUrl.trim())) return setError('Use an https:// link to a video file.');
    const form = new FormData();
    form.append('title', title.trim());
    form.append('notes', notes);
    form.append('simplified_notes', simplified);
    if (videoMode === 'url') {
      form.append('video_url', videoUrl.trim());
      if (lesson?.hasUploadedVideo) form.append('remove_video', 'true');
    } else {
      form.append('video_url', '');
      if (file) form.append('video_file', file);
      else if (removeVideo) form.append('remove_video', 'true');
    }
    setProgress(0);
    try {
      const path = lesson ? `/api/learning/lessons/${lesson.id}/` : `/api/learning/courses/${courseId}/lessons/`;
      await upload(path, { method: lesson ? 'PATCH' : 'POST', form, onProgress: setProgress });
      onSaved(lesson ? 'Lesson saved' : 'Lesson added');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setProgress(null);
    }
  };

  const busy = progress !== null;
  return <form className="learn-form lesson-form" onSubmit={submit}>
    <label>Lesson title<input value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required/></label>
    <fieldset className="choice-fieldset">
      <legend>Video</legend>
      <div className="segmented" role="radiogroup" aria-label="Video source">
        <button type="button" role="radio" aria-checked={videoMode === 'file'} className={videoMode === 'file' ? 'is-active' : ''} onClick={() => setVideoMode('file')}><Icon name="upload" size={15}/>Upload a file</button>
        <button type="button" role="radio" aria-checked={videoMode === 'url'} className={videoMode === 'url' ? 'is-active' : ''} onClick={() => setVideoMode('url')}>Link to a video</button>
      </div>
      {videoMode === 'file' ? <>
        <input type="file" accept="video/mp4,video/webm,video/ogg,video/quicktime" onChange={event => setFile(event.target.files?.[0] ?? null)} aria-label="Video file"/>
        <small className="muted">MP4, WebM, OGG or MOV, up to 500 MB.{lesson?.hasUploadedVideo && !file ? ' A video is already uploaded; choose a file only to replace it.' : ''}</small>
        {lesson?.hasUploadedVideo && !file && <label className="inline-check"><input type="checkbox" checked={removeVideo} onChange={event => setRemoveVideo(event.target.checked)}/>Remove the current video</label>}
      </> : <>
        <input type="url" value={videoUrl} onChange={event => setVideoUrl(event.target.value)} placeholder="https://…/lesson.mp4" aria-label="Video link"/>
        <small className="muted">A direct https link to a video file. Page links such as YouTube cannot be paused or rewound by QENILO.</small>
      </>}
    </fieldset>
    <label>Notes<textarea value={notes} onChange={event => setNotes(event.target.value)} rows={6} maxLength={20000} placeholder="The full lesson notes students read alongside the video."/></label>
    <label>Simpler explanation<textarea value={simplified} onChange={event => setSimplified(event.target.value)} rows={4} maxLength={10000} placeholder="A shorter, plain-language version offered when a student seems to be struggling."/></label>
    {busy && <div className="calibration-progress" role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><span style={{ width: `${progress * 100}%` }}/></div>}
    <ErrorNotice message={error}/>
    <div className="form-actions"><button className="learn-button is-primary" type="submit" disabled={busy || !title.trim()}>{busy ? `Saving… ${Math.round(progress * 100)}%` : lesson ? 'Save lesson' : 'Add lesson'}</button><button className="learn-button is-quiet" type="button" onClick={onCancel} disabled={busy}>Cancel</button></div>
  </form>;
}

function LessonRow({ summary, index, analytics, navigate, onChanged, onToast }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const detail = useApiData(open ? `/api/learning/lessons/${summary.id}/` : null);
  const lesson = detail.data?.lesson;

  const remove = async () => {
    try {
      await api(`/api/learning/lessons/${summary.id}/`, { method: 'DELETE' });
      onToast('Lesson deleted');
      onChanged();
    } catch (requestError) {
      onToast(requestError.message);
    }
  };

  return <li className={`editor-lesson ${open ? 'is-open' : ''}`}>
    <div className="editor-lesson-row">
      <span className="lesson-number">{index + 1}</span>
      <button type="button" className="editor-lesson-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <strong>{summary.title}</strong>
        <small><Meta items={[summary.hasVideo ? 'Video' : 'No video', `${summary.questionCount ?? 0} question${summary.questionCount === 1 ? '' : 's'}`, analytics && `${analytics.sessionCount} session${analytics.sessionCount === 1 ? '' : 's'}`, analytics?.attention != null && `Attention ${percent(analytics.attention)}`]}/></small>
      </button>
      <div className="row-actions">
        <button type="button" className="icon-button" aria-label="Lesson analytics" title="Analytics" onClick={() => navigate('lesson-analytics', { lessonId: summary.id })}><Icon name="analytics" size={16}/></button>
        <button type="button" className="icon-button" aria-label="Preview lesson" title="Preview" onClick={() => navigate('study', { lessonId: summary.id })}><Icon name="play" size={16}/></button>
        <button type="button" className="icon-button" aria-label="Delete lesson" title="Delete" onClick={() => setConfirmDelete(true)}><Icon name="trash" size={16}/></button>
      </div>
    </div>
    {open && <div className="editor-lesson-body">
      {detail.loading && !lesson ? <Loading variant="list"/> : detail.error ? <ErrorNotice message={detail.error} onRetry={detail.reload}/> : lesson && (editing
        ? <LessonForm lesson={lesson} onCancel={() => setEditing(false)} onSaved={async message => { setEditing(false); onToast(message); await detail.reload(); onChanged(); }}/>
        : <>
          <div className="lesson-facts">
            <div><span>Video</span><strong>{lesson.hasUploadedVideo ? 'Uploaded file' : lesson.videoUrl ? lesson.videoUrl : 'None'}</strong></div>
            <div><span>Notes</span><strong>{lesson.notes ? `${lesson.notes.length.toLocaleString()} characters` : 'None'}</strong></div>
            <div><span>Simpler explanation</span><strong>{lesson.simplifiedNotes ? 'Added' : 'Not added — the simpler-explanation help is skipped'}</strong></div>
          </div>
          <button className="learn-button" type="button" onClick={() => setEditing(true)}><Icon name="edit" size={15}/>Edit lesson</button>
          <button className="learn-button" type="button" onClick={() => navigate('lesson-analytics', { lessonId: summary.id })}><Icon name="analytics" size={15}/>Engagement analytics</button>
          <QuestionsEditor lesson={lesson} onChanged={async () => { await detail.reload(); onChanged(); }}/>
        </>)}
    </div>}
    {confirmDelete && <Modal title="Delete this lesson?" onClose={() => setConfirmDelete(false)}>
      <p>“{summary.title}”, its video, questions and engagement records will be permanently deleted.</p>
      <div className="intervention-actions"><button className="learn-button is-danger" type="button" onClick={() => { setConfirmDelete(false); remove(); }}>Delete lesson</button><button className="learn-button is-quiet" type="button" onClick={() => setConfirmDelete(false)}>Cancel</button></div>
    </Modal>}
  </li>;
}

export default function CourseEditorPage({ courseId, navigation, navigate, toast, onToast }) {
  const { data, error, loading, reload } = useApiData(`/api/learning/courses/${courseId}/`);
  const stats = useApiData(`/api/learning/courses/${courseId}/analytics/`);
  const [adding, setAdding] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const course = data?.course;
  const lessonStats = Object.fromEntries((stats.data?.analytics.lessons ?? []).map(item => [item.id, item]));
  const totalSeconds = (stats.data?.analytics.lessons ?? []).reduce((sum, item) => sum + item.studySeconds, 0);

  useEffect(() => {
    if (course && !course.canManage) navigate('course', { courseId }, { replace: true });
  }, [course, courseId, navigate]);

  const refresh = async () => { await Promise.all([reload(), stats.reload()]); };

  return <LearningShell navigation={navigation} activePage="teach" toast={toast}>
    {loading && !course ? <Loading/> : error ? <ErrorNotice message={error} onRetry={reload}/> : course && <>
      <PageTitle
        onBack={() => navigate('teach')}
        backLabel="Your courses"
        title={course.title}
        description={`${course.studentCount} student${course.studentCount === 1 ? '' : 's'} enrolled, ${duration(totalSeconds)} of study recorded.`}
        actions={<button className="learn-button is-primary" type="button" onClick={() => navigate('live-class', { courseId })}><Icon name="live" size={16}/>Live class view</button>}
      />
      <CourseDetailsForm course={course} onSaved={message => { onToast(message); reload(); }} onDeleted={() => { onToast('Course deleted'); navigate('teach'); }}/>
      <section className="learn-panel" aria-labelledby="engagement-title">
        <h2 className="panel-title" id="engagement-title">Student engagement analysis</h2>
        <p>Students can optionally enable on-device face tracking when studying. Open Live class view for current estimates or a lesson’s engagement analytics for historical results. Estimates can be inaccurate and should be considered alongside student feedback.</p>
      </section>
      <section className="learn-panel" aria-labelledby="lessons-title">
        <div className="panel-head"><h2 className="panel-title" id="lessons-title">Lessons</h2>{!adding && <div className="form-actions"><button className="learn-button" type="button" onClick={() => setAiOpen(true)}>Generate lessons with Grok</button><button className="learn-button" type="button" onClick={() => setAdding(true)}><Icon name="plus" size={15}/>Add lesson</button></div>}</div>
        {adding && <LessonForm courseId={courseId} onCancel={() => setAdding(false)} onSaved={message => { setAdding(false); onToast(message); refresh(); }}/>}
        {course.lessons.length === 0 && !adding ? <EmptyState icon="video" title="No lessons yet">Add a lesson with a video, notes and a few checkpoint questions.</EmptyState>
          : <ol className="editor-lessons">{course.lessons.map((lesson, index) => <LessonRow key={lesson.id} summary={lesson} index={index} analytics={lessonStats[lesson.id]} navigate={navigate} onChanged={refresh} onToast={onToast}/>)}</ol>}
      </section>
      {aiOpen && <CourseAIDraft course={course} onClose={() => setAiOpen(false)} onSaved={() => { setAiOpen(false); onToast('Lessons added'); refresh(); }}/>}
      <TeacherAssignments course={course} onToast={onToast}/>
    </>}
  </LearningShell>;
}
