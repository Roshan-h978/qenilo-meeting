import React from 'react';
import Icon from '../components/Icon.jsx';
import { duration, EmptyState, ErrorNotice, LearningShell, Loading, Meta, PageTitle, percent, shortDate, useApiData } from './ui.jsx';

export function CourseCard({ course, onOpen, footer }) {
  return <button className="course-card" type="button" onClick={onOpen}>
    <span className="course-card-icon"><Icon name="book" size={20}/></span>
    <span className="course-card-body">
      <strong>{course.title}</strong>
      <small>{course.description || 'No description yet.'}</small>
    </span>
    <span className="course-card-meta">
      <span>{course.lessonCount ?? 0} lesson{course.lessonCount === 1 ? '' : 's'}</span>
      <span>{footer ?? `by ${course.instructor.username}`}</span>
    </span>
  </button>;
}

export default function LearnPage({ navigation, navigate, toast, username }) {
  const catalog = useApiData('/api/learning/courses/');
  const history = useApiData('/api/learning/sessions/mine/');
  const courses = catalog.data?.courses ?? [];
  const enrolled = courses.filter(course => course.enrolled);
  const available = courses.filter(course => !course.enrolled);
  const sessions = (history.data?.sessions ?? []).slice(0, 6);

  return <LearningShell navigation={navigation} activePage="learn" toast={toast}>
    <PageTitle title={`Welcome back${username ? `, ${username}` : ''}`} description="Pick up a lesson. QENILO notices when your focus drifts and helps you get back on track — your camera video never leaves this device."/>
    <ErrorNotice message={catalog.error} onRetry={catalog.reload}/>
    {catalog.loading && !catalog.data ? <Loading variant="cards"/> : <>
      <section className="learn-section" aria-labelledby="my-courses">
        <h2 id="my-courses">My courses</h2>
        {enrolled.length ? <div className="course-grid">{enrolled.map(course => <CourseCard key={course.id} course={course} onOpen={() => navigate('course', { courseId: course.id })}/>)}</div>
          : <EmptyState title="You haven’t joined a course yet">Choose a course below to start learning.</EmptyState>}
      </section>
      <section className="learn-section" aria-labelledby="browse-courses">
        <h2 id="browse-courses">Browse courses</h2>
        {available.length ? <div className="course-grid">{available.map(course => <CourseCard key={course.id} course={course} onOpen={() => navigate('course', { courseId: course.id })}/>)}</div>
          : <EmptyState icon="sparkles" title="No other courses right now">New courses appear here when instructors publish them.</EmptyState>}
      </section>
    </>}
    <section className="learn-section" aria-labelledby="recent-focus">
      <h2 id="recent-focus">Recent focus summaries</h2>
      <ErrorNotice message={history.error} onRetry={history.reload}/>
      {sessions.length ? <ul className="summary-list">{sessions.map(session => <li key={session.sessionId}>
        <button type="button" onClick={() => navigate('summary', { sessionId: session.sessionId })}>
          <span><strong>{session.lessonTitle}</strong><small><Meta items={[session.courseTitle, shortDate(session.endedAt)]}/></small></span>
          <span className="summary-list-stats"><span>{duration(session.studySeconds)}</span><span>{session.cameraUsed ? `Attention ${percent(session.attention)}` : 'Camera off'}</span></span>
          <Icon name="forward" size={17}/>
        </button>
      </li>)}</ul> : !history.loading && <EmptyState icon="chart" title="No lessons finished yet">After each lesson you’ll see a short summary of your focus here.</EmptyState>}
    </section>
  </LearningShell>;
}
