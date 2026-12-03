import React from 'react';
import Brand from '../components/Brand.jsx';
import Icon from '../components/Icon.jsx';
import PageHeader from '../components/PageHeader.jsx';

const FEATURES = [
  { icon: 'eye', title: 'Notices when focus drifts', text: 'Head pose, gaze and eye closure are read from your webcam in real time, right in the browser.' },
  { icon: 'idea', title: 'Helps you get back on track', text: 'A quick checkpoint question, a simpler explanation, a rewind or a short break — always easy to dismiss.' },
  { icon: 'chart', title: 'Shows lecturers where lessons lose students', text: 'A live class view and lesson analytics point to the exact minutes that need work.' },
  { icon: 'shield', title: 'Private by design', text: 'Video never leaves your device. Only engagement scores are saved, and you can export or delete them.' },
];

export default function LandingPage({ navigation, onSignIn, onRegister }) {
  return <div className="app-shell"><main className="dashboard-main">
    <PageHeader {...navigation} activePage="home"/>
    <div className="learn-content">
      <section className="landing-hero">
        <div>
          <div className="eyebrow">QENILO · ENGAGEMENT-AWARE LEARNING</div>
          <h1>Online lessons that<br/><span>notice you.</span></h1>
          <p>QENILO detects when your attention slips during a lesson and adapts the content to help — without sending any video to a server.</p>
          <div className="landing-actions">
            <button className="learn-button is-primary" type="button" onClick={onRegister}>Create an account<Icon name="arrow" size={17}/></button>
            <button className="learn-button" type="button" onClick={onSignIn}>Sign in</button>
          </div>
        </div>
        <div className="welcome-art" aria-hidden="true"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="art-core"><Brand compact/></div></div>
      </section>
      <section className="landing-features" aria-label="What QENILO does">
        {FEATURES.map(feature => <article key={feature.title}><span className="course-card-icon"><Icon name={feature.icon} size={20}/></span><h2>{feature.title}</h2><p>{feature.text}</p></article>)}
      </section>
    </div>
  </main></div>;
}
