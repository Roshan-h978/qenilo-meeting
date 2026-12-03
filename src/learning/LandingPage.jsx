import React from 'react';
import Brand from '../components/Brand.jsx';
import Icon from '../components/Icon.jsx';
import PageHeader from '../components/PageHeader.jsx';

const FACTS = [
  { value: '0 bytes', label: 'of video sent to the server' },
  { value: '~15 fps', label: 'face tracking in your browser' },
  { value: '30 s', label: 'to notice focus drifting and help' },
  { value: '3 levels', label: 'engaged, partly engaged, disengaged' },
];

const STEPS = [
  { icon: 'shield', title: 'Agree and calibrate', text: 'Choose to use the camera, then look at the screen for 30 seconds so QENILO learns your normal posture.' },
  { icon: 'eye', title: 'Study as usual', text: 'Head direction, gaze and eye closure are read on your device every second. Nothing is recorded.' },
  { icon: 'idea', title: 'Get help when focus slips', text: 'A quick question, a rewind, a simpler explanation or a short break — never more than one at a time.' },
  { icon: 'chart', title: 'See how it went', text: 'A focus summary after each lesson, and class-level analytics for your lecturer.' },
];

const AUDIENCES = [
  {
    icon: 'learn',
    eyebrow: 'FOR STUDENTS',
    title: 'Stay with the lesson',
    points: ['Gentle, dismissible help instead of a lecture you drift away from', 'Simpler notes when a topic is not landing', 'A personal focus summary after every lesson', 'Study without the camera whenever you like'],
  },
  {
    icon: 'book',
    eyebrow: 'FOR LECTURERS',
    title: 'Find where lessons lose people',
    points: ['Upload videos, notes and checkpoint questions', 'Live class view of who is engaged right now', 'Attention across the video with the biggest drop points', 'Which interventions students accept or dismiss'],
  },
];

const PRIVACY = [
  'Video is analysed in the browser and never leaves the device',
  'Results describe attention behaviour, not emotions',
  'The camera can be turned off at any moment',
  'Students can export or delete their data in Settings',
];

function HeroPreview() {
  return <div className="hero-preview" aria-hidden="true">
    <div className="hero-window">
      <div className="hero-window-bar"><i/><i/><i/><span>Normalisation: 1NF to 3NF</span></div>
      <div className="hero-window-body">
        <div className="hero-video">
          <div className="hero-video-play"><Icon name="play" size={22}/></div>
          <div className="hero-video-progress"><span/></div>
          <div className="hero-checkpoint">
            <strong><Icon name="idea" size={15}/>Quick checkpoint</strong>
            <span>Which rule does first normal form add?</span>
            <em>Every column holds one value</em>
          </div>
        </div>
        <div className="hero-side">
          <small>FOCUS SUPPORT</small>
          <span className="hero-pill"><i/>Engaged</span>
          <div className="hero-meter"><span/></div>
          <p>Analysed on this device. No video is sent or saved.</p>
          <div className="hero-bars">{[72, 88, 64, 92, 40, 78, 95].map((height, index) => <span key={index} style={{ height: `${height}%` }}/>)}</div>
        </div>
      </div>
    </div>
    <div className="hero-float"><Icon name="shield" size={16}/>Video stays on this device</div>
  </div>;
}

const SECTIONS = [
  { id: 'how-it-works', label: 'How it works' },
  { id: 'for-you', label: 'Students & lecturers' },
  { id: 'privacy', label: 'Privacy' },
];

function scrollToSection(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function LandingPage({ navigation, onSignIn, onRegister }) {
  const sectionLinks = SECTIONS.map(section => ({ ...section, onClick: () => scrollToSection(section.id) }));
  return <div className="app-shell"><main className="dashboard-main">
    <PageHeader {...navigation} sectionLinks={sectionLinks} activePage="home"/>
    <div className="learn-content landing">
      <section className="landing-hero">
        <div className="landing-hero-copy">
          <div className="landing-badge"><span/>Engagement-aware online learning</div>
          <h1>Online lessons that <span>notice you.</span></h1>
          <p>QENILO notices when your attention slips during a lesson and adapts the content to help you back on track — using an ordinary webcam, without sending any video to a server.</p>
          <div className="landing-actions">
            <button className="learn-button is-primary is-large" type="button" onClick={onRegister}>Get started free<Icon name="arrow" size={17}/></button>
            <button className="learn-button is-large" type="button" onClick={onSignIn}>Sign in</button>
          </div>
          <ul className="landing-checks">
            <li><Icon name="check" size={15}/>No extra hardware</li>
            <li><Icon name="check" size={15}/>Works in the browser</li>
            <li><Icon name="check" size={15}/>Camera optional</li>
          </ul>
        </div>
        <HeroPreview/>
      </section>

      <section className="landing-facts" aria-label="QENILO in numbers">
        {FACTS.map(fact => <div key={fact.label}><strong>{fact.value}</strong><span>{fact.label}</span></div>)}
      </section>

      <section className="landing-section" id="how-it-works" aria-labelledby="how-title">
        <div className="landing-section-head"><div className="eyebrow">HOW IT WORKS</div><h2 id="how-title">From distraction to back on track in four steps</h2></div>
        <ol className="landing-steps">{STEPS.map((step, index) => <li key={step.title}>
          <span className="landing-step-number">{index + 1}</span>
          <span className="course-card-icon"><Icon name={step.icon} size={20}/></span>
          <h3>{step.title}</h3>
          <p>{step.text}</p>
        </li>)}</ol>
      </section>

      <section className="landing-section landing-audiences" id="for-you" aria-label="Who QENILO is for">
        {AUDIENCES.map(audience => <article key={audience.title}>
          <span className="course-card-icon"><Icon name={audience.icon} size={20}/></span>
          <div className="eyebrow">{audience.eyebrow}</div>
          <h2>{audience.title}</h2>
          <ul>{audience.points.map(point => <li key={point}><Icon name="check" size={16}/><span>{point}</span></li>)}</ul>
        </article>)}
      </section>

      <section className="landing-section landing-privacy" id="privacy" aria-labelledby="privacy-title">
        <div>
          <div className="eyebrow">PRIVATE BY DESIGN</div>
          <h2 id="privacy-title">Your camera stays yours</h2>
          <p>Engagement detection runs entirely on the student’s computer with MediaPipe. Only a score for each second — such as “engaged” — is saved, so lecturers see patterns, never faces.</p>
        </div>
        <ul>{PRIVACY.map(point => <li key={point}><Icon name="shield" size={17}/><span>{point}</span></li>)}</ul>
      </section>

      <section className="landing-cta">
        <div><h2>Ready for lessons that keep up with you?</h2><p>Create a free account as a student or a lecturer.</p></div>
        <div className="landing-actions">
          <button className="learn-button is-large is-light" type="button" onClick={onRegister}>Create an account<Icon name="arrow" size={17}/></button>
          <button className="learn-button is-large is-ghost-light" type="button" onClick={onSignIn}>I already have one</button>
        </div>
      </section>

      <footer className="landing-footer">
        <Brand/>
        <span>Supports SDG 4 — quality education for all.</span>
        <span>Final Year Project · Asia Pacific University of Technology and Innovation</span>
      </footer>
    </div>
  </main></div>;
}
