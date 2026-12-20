import React, { useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api } from '../lib/api.js';
import { CourseCard } from './LearnPage.jsx';
import CourseAIDraft from './CourseAIDraft.jsx';
import { EmptyState, ErrorNotice, LearningShell, Loading, Modal, PageTitle, useApiData } from './ui.jsx';

export default function TeachPage({ navigation, navigate, toast, onToast, startCreating = false }) {
  const { data, error, loading, reload } = useApiData('/api/learning/courses/?scope=teaching');
  const [creating, setCreating] = useState(startCreating);
  const [aiOpen, setAiOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const courses = data?.courses ?? [];
  const closeCreate = () => {
    setCreating(false);
    setFormError('');
    if (startCreating) navigate('teach', {}, { replace: true });
  };

  const create = async event => {
    event.preventDefault();
    setBusy(true);
    setFormError('');
    try {
      const response = await api('/api/learning/courses/', { method: 'POST', body: { title: title.trim(), description: description.trim() } });
      onToast('Course created');
      navigate('course-editor', { courseId: response.course.id });
    } catch (requestError) {
      setFormError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return <LearningShell navigation={navigation} activePage="teach" toast={toast}>
    <PageTitle title="Your courses" description="Create lessons, add checkpoint questions, and see where students lose focus." actions={<><button className="learn-button" type="button" onClick={() => setAiOpen(true)}>Generate with Grok</button> <button className="learn-button is-primary" type="button" onClick={() => setCreating(true)}><Icon name="plus" size={16}/>New course</button></>}/>
    <ErrorNotice message={error} onRetry={reload}/>
    {loading && !data ? <Loading variant="cards"/> : courses.length ? <div className="course-grid">{courses.map(course => <CourseCard
      key={course.id}
      course={course}
      onOpen={() => navigate('course-editor', { courseId: course.id })}
      footer={`${course.studentCount} student${course.studentCount === 1 ? '' : 's'}, ${course.isPublished ? 'published' : 'draft'}`}
    />)}</div> : !error && <EmptyState icon="learn" title="No courses yet" action={<button className="learn-button is-primary" type="button" onClick={() => setCreating(true)}><Icon name="plus" size={16}/>Create your first course</button>}>Start with a course, then add lessons with a video, notes and checkpoint questions.</EmptyState>}
    {creating && !aiOpen && <Modal title="New course" onClose={closeCreate}>
      <form className="learn-form" onSubmit={create}>
        <label>Course title<input value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required autoFocus/></label>
        <label>Description<textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={2000} rows={4} placeholder="What will students learn?"/></label>
        <ErrorNotice message={formError}/>
        <div className="intervention-actions"><button className="learn-button is-primary" type="submit" disabled={busy || !title.trim()}>{busy ? 'Creating…' : 'Create course'}</button><button className="learn-button" type="button" disabled={busy} onClick={() => setAiOpen(true)}>Generate with Grok</button><button className="learn-button is-quiet" type="button" onClick={closeCreate}>Cancel</button></div>
      </form>
    </Modal>}
    {aiOpen && <CourseAIDraft onClose={() => setAiOpen(false)} onSaved={course => {
      setAiOpen(false); setCreating(false); onToast('Course draft saved'); navigate('course-editor', { courseId: course.id });
    }}/>}
  </LearningShell>;
}
