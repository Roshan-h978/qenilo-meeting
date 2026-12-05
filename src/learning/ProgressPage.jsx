import React, { useState } from 'react';
import Icon from '../components/Icon.jsx';
import { DailyProgressChart, StateShareBar } from './charts.jsx';
import { duration, EmptyState, ErrorNotice, INTERVENTION_LABELS, LearningShell, Loading, PageTitle, percent, shortDate, Stat, useApiData } from './ui.jsx';

function trendHint(thisWeek, lastWeek) {
  if (thisWeek == null) return 'no camera data this week';
  if (lastWeek == null) return 'this week';
  const change = Math.round((thisWeek - lastWeek) * 100);
  if (change === 0) return 'same as last week';
  return `${change > 0 ? '▲' : '▼'} ${Math.abs(change)} points vs last week`;
}

function learnerTips(learning) {
  const tips = [];
  const states = learning.states || {};
  if (learning.sessionCount && learning.cameraSessions === 0) tips.push('Turn on focus support in your next lesson to see when your attention drifts.');
  if ((states.tab_away ?? 0) > 0.1) tips.push('You often switch to other tabs while studying. Close them before you start a lesson.');
  if ((states.face_not_visible ?? 0) > 0.15) tips.push('The camera often loses your face. Sit facing the screen with light in front of you.');
  if ((states.disengaged ?? 0) > 0.25) tips.push('Long unfocused stretches: try shorter study blocks with a short break between them.');
  if (learning.checkpoints.incorrect > learning.checkpoints.correct) tips.push('Checkpoint questions are tricky for you; use “Simpler notes” and rewind the parts you missed.');
  if (learning.attentionThisWeek != null && learning.attentionLastWeek != null && learning.attentionThisWeek > learning.attentionLastWeek) tips.push('Your focus is improving compared with last week. Keep the same routine.');
  if (learning.streakDays >= 3) tips.push(`${learning.streakDays} days in a row — a steady routine is the best way to learn.`);
  return tips;
}

function LearningView({ learning, navigate }) {
  if (!learning.sessionCount) return <EmptyState icon="chart" title="No lessons finished yet" action={<button className="learn-button is-primary" type="button" onClick={() => navigate('learn')}><Icon name="learn" size={16}/>Find a lesson</button>}>
    Study a lesson with focus support and your attention, study time and progress will appear here.
  </EmptyState>;
  const tips = learnerTips(learning);
  const answered = learning.checkpoints.correct + learning.checkpoints.incorrect;
  const interventions = Object.entries(learning.interventions.byKind);
  return <>
    <div className="stat-row">
      <Stat label="Average attention" value={percent(learning.attention)} hint={trendHint(learning.attentionThisWeek, learning.attentionLastWeek)}/>
      <Stat label="Study time" value={duration(learning.studySeconds)} hint={`${learning.sessionCount} lesson session${learning.sessionCount === 1 ? '' : 's'}`}/>
      <Stat label="Study streak" value={`${learning.streakDays} day${learning.streakDays === 1 ? '' : 's'}`} hint="days in a row with a finished lesson"/>
      <Stat label="Checkpoint score" value={answered ? percent(learning.checkpoints.correct / answered) : '—'} hint={answered ? `${learning.checkpoints.correct} of ${answered} correct` : 'no questions answered yet'}/>
    </div>
    <div className="learn-panel"><DailyProgressChart days={learning.daily}/></div>
    <div className="analytics-columns">
      <div className="learn-panel"><StateShareBar shares={learning.states} title="Where your study time went"/></div>
      <div className="learn-panel">
        <h2 className="panel-title">Your courses</h2>
        <ul className="plain-list progress-list">{learning.courses.map(course => <li key={course.id}>
          <button type="button" onClick={() => navigate('course', { courseId: course.id })}>
            <span><strong>{course.title}</strong><small>{course.lessons} lesson{course.lessons === 1 ? '' : 's'} studied · last {shortDate(course.lastStudiedAt)}</small></span>
            <span className="progress-meter" aria-label={`Attention ${percent(course.attention)}`}><i style={{ width: `${Math.round((course.attention ?? 0) * 100)}%` }}/></span>
            <strong>{percent(course.attention)}</strong>
          </button>
        </li>)}</ul>
      </div>
    </div>
    <div className="analytics-columns">
      <div className="learn-panel">
        <h2 className="panel-title">Help QENILO gave you</h2>
        {interventions.length ? <ul className="plain-list">{interventions.map(([kind, outcomes]) => <li key={kind}><strong>{INTERVENTION_LABELS[kind] ?? kind}</strong><span>{Object.values(outcomes).reduce((sum, count) => sum + count, 0)} time{Object.values(outcomes).reduce((sum, count) => sum + count, 0) === 1 ? '' : 's'}</span></li>)}</ul>
          : <p className="chart-empty">No help was needed — your focus stayed steady.</p>}
        <p className="progress-note">Your own focus rating: <strong>{learning.selfReport.average ? `${learning.selfReport.average} / 5` : '—'}</strong>{learning.selfReport.count ? ` from ${learning.selfReport.count} check-ins` : ''}</p>
      </div>
      <div className="learn-panel">
        <h2 className="panel-title"><Icon name="idea" size={17}/>What to try next</h2>
        {tips.length ? <ul className="tip-list">{tips.map(tip => <li key={tip}>{tip}</li>)}</ul> : <p className="chart-empty">Keep going — more lessons give better advice.</p>}
      </div>
    </div>
  </>;
}

function TeachingView({ teaching, navigate }) {
  if (!teaching.courseCount) return <EmptyState icon="book" title="You aren’t teaching a course yet" action={<button className="learn-button is-primary" type="button" onClick={() => navigate('teach')}><Icon name="plus" size={16}/>Create a course</button>}>
    Anyone can teach on QENILO. Create a course, add lessons, and you’ll see here how focused your students are.
  </EmptyState>;
  return <>
    <div className="stat-row">
      <Stat label="Students' attention" value={percent(teaching.attention)} hint="across all your courses"/>
      <Stat label="Students" value={teaching.studentCount} hint={`${teaching.sessionCount} study session${teaching.sessionCount === 1 ? '' : 's'}`}/>
      <Stat label="Time studied" value={duration(teaching.studySeconds)} hint="by your students"/>
      <Stat label="Courses" value={teaching.courseCount} hint={`${teaching.publishedCount} published · ${teaching.lessonCount} lessons`}/>
    </div>
    <div className="analytics-columns">
      <div className="learn-panel">
        <h2 className="panel-title">Your courses</h2>
        <ul className="plain-list progress-list">{teaching.courses.map(course => <li key={course.id}>
          <button type="button" onClick={() => navigate('course-editor', { courseId: course.id })}>
            <span><strong>{course.title}</strong><small>{course.isPublished ? 'Published' : 'Draft'} · {course.students} student{course.students === 1 ? '' : 's'} · {course.lessons} lesson{course.lessons === 1 ? '' : 's'}</small></span>
            <span className="progress-meter" aria-label={`Attention ${percent(course.attention)}`}><i style={{ width: `${Math.round((course.attention ?? 0) * 100)}%` }}/></span>
            <strong>{percent(course.attention)}</strong>
          </button>
        </li>)}</ul>
      </div>
      <div className="learn-panel">
        <h2 className="panel-title"><Icon name="alert" size={17}/>Lessons that lose attention</h2>
        {teaching.weakestLessons.length ? <ul className="plain-list progress-list">{teaching.weakestLessons.map(lesson => <li key={lesson.id}>
          <button type="button" onClick={() => navigate('lesson-analytics', { lessonId: lesson.id })}>
            <span><strong>{lesson.title}</strong><small>{lesson.courseTitle} · {duration(lesson.studySeconds)} studied</small></span>
            <strong>{percent(lesson.attention)}</strong>
            <Icon name="forward" size={16}/>
          </button>
        </li>)}</ul> : <p className="chart-empty">Once students study your lessons with focus support, the weakest ones show up here so you know what to improve.</p>}
      </div>
    </div>
  </>;
}

/** One place where every user sees their own performance, as a learner and as a teacher. */
export default function ProgressPage({ navigation, navigate, toast }) {
  const { data, error, loading, reload } = useApiData('/api/learning/me/progress/');
  const [view, setView] = useState('learning');
  return <LearningShell navigation={navigation} activePage="progress" toast={toast}>
    <PageTitle eyebrow="Your performance" title="Progress" description="How focused you are when you learn, and how your students do in the courses you teach. Only you can see this page."/>
    <div className="progress-tabs" role="tablist" aria-label="Performance views">
      <button type="button" role="tab" aria-selected={view === 'learning'} className={view === 'learning' ? 'is-active' : ''} onClick={() => setView('learning')}><Icon name="learn" size={16}/>As a learner</button>
      <button type="button" role="tab" aria-selected={view === 'teaching'} className={view === 'teaching' ? 'is-active' : ''} onClick={() => setView('teaching')}><Icon name="book" size={16}/>As a teacher</button>
    </div>
    <ErrorNotice message={error} onRetry={reload}/>
    {loading && !data ? <Loading/> : data && (view === 'learning' ? <LearningView learning={data.learning} navigate={navigate}/> : <TeachingView teaching={data.teaching} navigate={navigate}/>)}
  </LearningShell>;
}
