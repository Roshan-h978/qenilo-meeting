import React from 'react';
import Icon from '../components/Icon.jsx';
import { AttentionChart, StateShareBar } from './charts.jsx';
import { duration, ErrorNotice, INTERVENTION_LABELS, LearningShell, Loading, PageTitle, percent, Stat, useApiData } from './ui.jsx';

function tips(summary) {
  const list = [];
  const states = summary.states;
  if (!summary.cameraUsed) list.push('Next time, try studying with focus support turned on to see where your attention drifts.');
  if ((states.tab_away ?? 0) > 0.1) list.push('You spent a fair amount of time in other tabs. Closing them before a lesson can help.');
  if ((states.face_not_visible ?? 0) > 0.15) list.push('The camera often lost sight of your face. Sit facing the screen with light in front of you.');
  if ((states.disengaged ?? 0) > 0.25) list.push('Your focus dropped for long stretches. Shorter study blocks with breaks may work better for you.');
  if (summary.attention != null && summary.attention >= 0.75) list.push('Great focus in this lesson — keep the same setup next time.');
  return list;
}

export default function SummaryPage({ sessionId, navigation, navigate, toast }) {
  const { data, error, loading, reload } = useApiData(`/api/learning/sessions/${sessionId}/`);
  const summary = data?.summary;
  const interventionEntries = Object.entries(summary?.interventions.byKind ?? {});

  return <LearningShell navigation={navigation} activePage="learn" toast={toast}>
    {loading && !summary ? <Loading/> : error ? <ErrorNotice message={error} onRetry={reload}/> : summary && <>
      <PageTitle onBack={() => navigate('learn')} backLabel="My learning" eyebrow="FOCUS SUMMARY" title={summary.lessonTitle} description="Here’s how your attention went during this lesson. Only you can see this summary; your lecturer sees class-level patterns."/>
      <div className="stat-row">
        <Stat label="Study time" value={duration(summary.studySeconds)}/>
        <Stat label="Attention" value={summary.cameraUsed ? percent(summary.attention) : '—'} hint={summary.cameraUsed ? 'engaged time, with partly engaged counted as half' : 'camera was off'}/>
        <Stat label="Help offered" value={summary.interventions.total}/>
        <Stat label="Your focus rating" value={summary.selfReport.average ? `${summary.selfReport.average} / 5` : '—'} hint={summary.selfReport.count ? `${summary.selfReport.count} check-in${summary.selfReport.count === 1 ? '' : 's'}` : 'no check-ins'}/>
      </div>
      <div className="learn-panel"><StateShareBar shares={summary.states}/></div>
      {summary.cameraUsed && <div className="learn-panel"><AttentionChart buckets={summary.timeline} bucketSeconds={30} xLabel="Time since you started" title="Your attention during the lesson"/></div>}
      {interventionEntries.length > 0 && <div className="learn-panel">
        <h2 className="panel-title">Help you received</h2>
        <ul className="plain-list">{interventionEntries.map(([kind, outcomes]) => <li key={kind}><strong>{INTERVENTION_LABELS[kind] ?? kind}</strong><span>{Object.entries(outcomes).map(([outcome, count]) => `${count} ${outcome.replace(/_/g, ' ')}`).join(' · ')}</span></li>)}</ul>
      </div>}
      {tips(summary).length > 0 && <div className="learn-panel">
        <h2 className="panel-title"><Icon name="idea" size={17}/>Tips for next time</h2>
        <ul className="tip-list">{tips(summary).map(tip => <li key={tip}>{tip}</li>)}</ul>
      </div>}
      <div className="landing-actions">
        <button className="learn-button is-primary" type="button" onClick={() => navigate('study', { lessonId: summary.lessonId })}><Icon name="rewind" size={16}/>Study this lesson again</button>
        <button className="learn-button" type="button" onClick={() => navigate('learn')}>Back to my learning</button>
      </div>
    </>}
  </LearningShell>;
}
