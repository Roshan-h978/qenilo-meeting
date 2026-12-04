import React from 'react';
import Brand from '../components/Brand.jsx';
import Icon from '../components/Icon.jsx';
import PageHeader from '../components/PageHeader.jsx';

const STEPS = [
  { title: 'Agree and calibrate', text: 'Turn the camera on for this lesson and look at the screen for 30 seconds, so QENILO learns how you normally sit.' },
  { title: 'Study as usual', text: 'Every second, your head direction, gaze and eye closure are read on your own computer. Nothing is recorded.' },
  { title: 'Get help when focus slips', text: 'After about 15 seconds away, QENILO pauses and offers one thing: a quick question, a rewind or a short break.' },
  { title: 'See how it went', text: 'Finish the lesson to get your focus summary. Your lecturer sees patterns for the whole class, not you.' },
];

const AUDIENCES = [
  {
    title: 'For students',
    lead: 'Stay with the lesson instead of drifting through it.',
    points: ['Help you can dismiss with one click', 'Simpler notes when a topic is not landing', 'A focus summary after every lesson', 'Study without the camera whenever you like'],
  },
  {
    title: 'For lecturers',
    lead: 'See the minutes where a lesson loses the class.',
    points: ['Upload videos, notes and checkpoint questions', 'A live view of who is engaged right now', 'Attention across the video, with the biggest drops', 'Which kinds of help students accept'],
  },
];

const STAYS = ['Camera video', 'Face landmarks and head pose', 'Calibration frames'];
const SAVED = ['One engagement state per second', 'Help offered and your response', 'Your 1–5 focus check-ins'];

const SECTIONS = [
  { id: 'how-it-works', label: 'How it works' },
  { id: 'for-you', label: 'Students and lecturers' },
  { id: 'privacy', label: 'Privacy' },
];

function scrollToSection(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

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
          <span className="hero-side-title">Focus</span>
          <span className="hero-pill"><i/>Engaged</span>
          <div className="hero-meter"><span/></div>
          <p>Analysed on this device. No video is sent or saved.</p>
          <div className="hero-bars">{[72, 88, 64, 92, 40, 78, 95].map((height, index) => <span key={index} style={{ height: `${height}%` }}/>)}</div>
        </div>
      </div>
    </div>
  </div>;
}

export default function LandingPage({ navigation, onSignIn, onRegister }) {
  const sectionLinks = SECTIONS.map(section => ({ ...section, onClick: () => scrollToSection(section.id) }));
  return <div className="app-shell"><main className="dashboard-main">
    <PageHeader {...navigation} sectionLinks={sectionLinks} activePage="home"/>
    <div className="learn-content landing">
      <section className="landing-hero">
        <div className="landing-hero-copy">
          <h1>Online lessons that <span>notice you.</span></h1>
          <p>QENILO sees when your attention slips during a lesson and helps you back on track, using an ordinary webcam. Your video never leaves your computer.</p>
          <div className="landing-actions">
            <button className="learn-button is-primary is-large" type="button" onClick={onRegister}>Create a free account</button>
            <button className="learn-button is-large" type="button" onClick={onSignIn}>Sign in</button>
          </div>
          <p className="landing-note">Works in Chrome, Edge or Firefox on an ordinary laptop. The camera is optional.</p>
        </div>
        <HeroPreview/>
      </section>

      <section className="landing-section" id="how-it-works" aria-labelledby="how-title">
        <h2 id="how-title">How a lesson works</h2>
        <ol className="landing-steps">{STEPS.map((step, index) => <li key={step.title}>
          <span className="landing-step-number" aria-hidden="true">{index + 1}</span>
          <h3>{step.title}</h3>
          <p>{step.text}</p>
        </li>)}</ol>
      </section>

      <section className="landing-section landing-audiences" id="for-you" aria-label="Who QENILO is for">
        {AUDIENCES.map(audience => <article key={audience.title}>
          <h2>{audience.title}</h2>
          <p className="landing-lead">{audience.lead}</p>
          <ul>{audience.points.map(point => <li key={point}><Icon name="check" size={16}/><span>{point}</span></li>)}</ul>
        </article>)}
      </section>

      <section className="landing-section landing-privacy" id="privacy" aria-labelledby="privacy-title">
        <div className="landing-privacy-intro">
          <h2 id="privacy-title">Your camera stays yours</h2>
          <p>Face tracking runs inside the browser with MediaPipe. Only a single state for each second, such as “engaged”, reaches the server. You can turn the camera off at any time, and export or delete your data in Settings.</p>
        </div>
        <div className="landing-privacy-table">
          <div>
            <h3><Icon name="shield" size={18}/>Stays on your computer</h3>
            <ul>{STAYS.map(item => <li key={item}>{item}</li>)}</ul>
          </div>
          <div>
            <h3><Icon name="upload" size={18}/>Saved to your account</h3>
            <ul>{SAVED.map(item => <li key={item}>{item}</li>)}</ul>
          </div>
        </div>
      </section>

      <section className="landing-cta">
        <h2>Start with your next lesson</h2>
        <p>Sign up as a student to study, or as a lecturer to build a course.</p>
        <div className="landing-actions">
          <button className="learn-button is-primary is-large" type="button" onClick={onRegister}>Create a free account</button>
          <button className="learn-button is-large" type="button" onClick={onSignIn}>Sign in</button>
        </div>
      </section>

      <footer className="landing-footer">
        <Brand/>
        <span>A Final Year Project at Asia Pacific University of Technology and Innovation, supporting quality education (SDG 4).</span>
      </footer>
    </div>
  </main></div>;
}
