import React from 'react';
import { AttentionChart, StateShareBar } from './charts.jsx';
import { clock, duration, EmptyState, ErrorNotice, INTERVENTION_LABELS, LearningShell, Loading, PageTitle, percent, Stat, useApiData } from './ui.jsx';

const OUTCOME_LABELS = {
  accepted: 'Accepted',
  dismissed: 'Dismissed',
  answered_correct: 'Answered correctly',
  answered_incorrect: 'Answered incorrectly',
  pending: 'No response',
};

export default function LessonAnalyticsPage({ lessonId, navigation, navigate, toast }) {
  const lesson = useApiData(`/api/learning/lessons/${lessonId}/`);
  const { data, error, loading, reload } = useApiData(`/api/learning/lessons/${lessonId}/analytics/`);
  const analytics = data?.analytics;
  const courseId = lesson.data?.lesson.courseId;
  const interventionEntries = Object.entries(analytics?.interventions.byKind ?? {});

  return <LearningShell navigation={navigation} activePage="teach" toast={toast}>
    {loading && !analytics ? <Loading/> : error ? <ErrorNotice message={error} onRetry={reload}/> : analytics && <>
      <PageTitle
        onBack={() => (courseId ? navigate('course-editor', { courseId }) : navigate('teach'))}
        backLabel={lesson.data?.lesson.courseTitle ?? 'Course'}
        eyebrow="Lesson analytics"
        title={analytics.lessonTitle}
        description="Estimated engagement from students who used focus support. Use the drop points to identify parts of the lesson that may need clarification."
        actions={<>
          {courseId && <button className="learn-button" type="button" onClick={() => navigate('live-class', { courseId })}>Live class view</button>}
          <button className="learn-button" type="button" onClick={reload}>Refresh</button>
        </>}
      />
      {analytics.sessionCount === 0 ? <EmptyState icon="chart" title="No study sessions yet">Analytics appear once enrolled students study this lesson.</EmptyState> : <>
        <div className="stat-row">
          <Stat label="Students" value={analytics.studentCount} hint={`${analytics.sessionCount} session${analytics.sessionCount === 1 ? '' : 's'}`}/>
          <Stat label="Study time" value={duration(analytics.studySeconds)}/>
          <Stat label="Estimated attention" value={percent(analytics.attention)} hint={`${duration(analytics.measuredSeconds ?? 0)} of measured time`}/>
          <Stat label="Self-rated focus" value={analytics.selfReport.average ? `${analytics.selfReport.average} / 5` : '—'} hint={`${analytics.selfReport.count} check-in${analytics.selfReport.count === 1 ? '' : 's'}`}/>
        </div>
        <p className="progress-note">Estimates use observable cues such as head direction and eye closure. They can be inaccurate and should be reviewed alongside student feedback.</p>
        <div className="learn-panel"><AttentionChart buckets={analytics.timeline} dropPoints={analytics.dropPoints} title="Class attention across the video"/></div>
        <div className="analytics-columns">
          <div className="learn-panel">
            <h2 className="panel-title">Where attention drops</h2>
            {analytics.dropPoints.length ? <ol className="drop-list">{analytics.dropPoints.map(point => <li key={point.start}><strong>{clock(point.start)}–{clock(point.start + 10)}</strong><span>attention {percent(point.attention)}</span></li>)}</ol>
              : <p className="muted">No part of the video falls clearly below the lesson average yet.</p>}
          </div>
          <div className="learn-panel"><StateShareBar shares={analytics.states} title="Class time in each state"/></div>
        </div>
        <div className="learn-panel">
          <h2 className="panel-title">Interventions</h2>
          {interventionEntries.length ? <table className="learn-table">
            <thead><tr><th scope="col">Help offered</th>{Object.keys(OUTCOME_LABELS).map(key => <th scope="col" key={key}>{OUTCOME_LABELS[key]}</th>)}</tr></thead>
            <tbody>{interventionEntries.map(([kind, outcomes]) => <tr key={kind}><th scope="row">{INTERVENTION_LABELS[kind] ?? kind}</th>{Object.keys(OUTCOME_LABELS).map(key => <td key={key}>{outcomes[key] ?? 0}</td>)}</tr>)}</tbody>
          </table> : <p className="muted">No interventions were triggered in this lesson.</p>}
        </div>
        <div className="learn-panel">
          <h2 className="panel-title">Students</h2>
          <table className="learn-table">
            <thead><tr><th scope="col">Student</th><th scope="col">Sessions</th><th scope="col">Study time</th><th scope="col">Attention</th></tr></thead>
            <tbody>{analytics.students.map(student => <tr key={student.id}><th scope="row">{student.username}</th><td>{student.sessions}</td><td>{duration(student.studySeconds)}</td><td>{percent(student.attention)}</td></tr>)}</tbody>
          </table>
        </div>
      </>}
    </>}
  </LearningShell>;
}
