import { useCallback, useEffect, useState } from 'react';

// Hash routes keep every page linkable and survive a refresh without server routing.
const ROUTES = [
  ['learn', /^\/learn$/],
  ['progress', /^\/progress$/],
  ['inbox', /^\/inbox$/],
  ['course', /^\/courses\/(?<courseId>\d+)$/],
  ['study', /^\/study\/(?<lessonId>\d+)$/],
  ['summary', /^\/summaries\/(?<sessionId>[0-9a-f-]{36})$/],
  ['new-course', /^\/teach\/new$/],
  ['teach', /^\/teach$/],
  ['course-editor', /^\/teach\/courses\/(?<courseId>\d+)$/],
  ['live-class', /^\/teach\/courses\/(?<courseId>\d+)\/live$/],
  ['lesson-analytics', /^\/teach\/lessons\/(?<lessonId>\d+)\/analytics$/],
  ['meetings', /^\/meetings$/],
  ['meeting', /^\/meeting(?:\/(?<code>[A-Za-z0-9]{12}))?$/],
  ['join', /^\/join\/(?<code>[A-Za-z0-9]{12})$/],
  ['left', /^\/left\/(?<code>[A-Za-z0-9]{12})$/],
  ['recent', /^\/recent$/],
  ['calendar', /^\/calendar$/],
  ['settings', /^\/settings$/],
  ['sign-in', /^\/sign-in$/],
  ['register', /^\/register$/],
];

export function parseHash(hash) {
  const path = (hash || '').replace(/^#/, '') || '/';
  for (const [name, pattern] of ROUTES) {
    const match = path.match(pattern);
    if (match) return { name, params: { ...(match.groups || {}) } };
  }
  return { name: 'home', params: {} };
}

export function routePath(name, params = {}) {
  switch (name) {
    case 'home': return '/';
    case 'course': return `/courses/${params.courseId}`;
    case 'study': return `/study/${params.lessonId}`;
    case 'summary': return `/summaries/${params.sessionId}`;
    case 'course-editor': return `/teach/courses/${params.courseId}`;
    case 'new-course': return '/teach/new';
    case 'live-class': return `/teach/courses/${params.courseId}/live`;
    case 'meeting': return params.code ? `/meeting/${params.code}` : '/meeting';
    case 'join': return `/join/${params.code}`;
    case 'left': return `/left/${params.code}`;
    case 'lesson-analytics': return `/teach/lessons/${params.lessonId}/analytics`;
    default: return `/${name}`;
  }
}

export default function useHashRoute() {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));

  useEffect(() => {
    const update = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  const navigate = useCallback((name, params = {}, { replace = false } = {}) => {
    const hash = `#${routePath(name, params)}`;
    if (window.location.hash === hash) {
      setRoute(parseHash(hash));
      return;
    }
    if (replace) {
      window.history.replaceState(null, '', hash);
      setRoute(parseHash(hash));
    } else {
      window.location.hash = hash;
    }
  }, []);

  return [route, navigate];
}
