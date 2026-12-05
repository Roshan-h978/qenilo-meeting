import React, { useState } from 'react';
import Icon from '../components/Icon.jsx';
import { api } from '../lib/api.js';
import { StudentAssignments } from './teaching.jsx';
import { EmptyState, ErrorNotice, LearningShell, Loading, Meta, PageTitle, useApiData } from './ui.jsx';

export default function CoursePage({ courseId, navigation, navigate, toast, onToast }) {
  const { data, error, loading, reload } = useApiData(`/api/learning/courses/${courseId}/`);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const course = data?.course;

  const changeEnrollment = async enrol => {
    setBusy(true);
    setActionError('');
    try {
      await api(`/api/learning/courses/${courseId}/enrollment/`, { method: enrol ? 'POST' : 'DELETE' });
      onToast(enrol ? 'You joined this course' : 'You left this course');
      await reload();
    } catch (requestError) {
      setActionError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return <LearningShell navigation={navigation} activePage="learn" toast={toast}>
    {loading && !course ? <Loading variant="list"/> : error ? <ErrorNotice message={error} onRetry={reload}/> : course && <>
      <PageTitle
        onBack={() => navigate('learn')}
        backLabel="All courses"
        eyebrow={`Course by ${course.instructor.username}`}
        title={course.title}
        description={course.description}
        actions={course.canManage
          ? <button className="learn-button" type="button" onClick={() => navigate('course-editor', { courseId })}><Icon name="edit" size={16}/>Manage course</button>
          : course.enrolled
            ? <button className="learn-button is-quiet" type="button" disabled={busy} onClick={() => changeEnrollment(false)}>Leave course</button>
            : <button className="learn-button is-primary" type="button" disabled={busy} onClick={() => changeEnrollment(true)}>{busy ? 'Joining…' : 'Join course'}</button>}
      />
      <ErrorNotice message={actionError}/>
      {!course.enrolled && !course.canManage ? <EmptyState icon="learn" title={`${course.lessonCount} lesson${course.lessonCount === 1 ? '' : 's'} inside`}>Join the course to open its lessons.</EmptyState>
        : course.lessons.length === 0 ? <EmptyState title="No lessons yet">The instructor hasn’t added any lessons to this course.</EmptyState>
          : <ol className="lesson-list">{course.lessons.map((lesson, index) => <li key={lesson.id}>
            <span className="lesson-number">{index + 1}</span>
            <span className="lesson-list-body"><strong>{lesson.title}</strong><small><Meta items={[lesson.hasVideo ? 'Video lesson' : 'Reading', lesson.questionCount && `${lesson.questionCount} checkpoint question${lesson.questionCount === 1 ? '' : 's'}`]}/></small></span>
            <button className="learn-button is-primary" type="button" onClick={() => navigate('study', { lessonId: lesson.id })}><Icon name="play" size={15}/>{course.canManage ? 'Preview' : 'Study'}</button>
          </li>)}</ol>}
      {course.enrolled && !course.canManage && <StudentAssignments courseId={courseId} onToast={onToast}/>}
    </>}
  </LearningShell>;
}
