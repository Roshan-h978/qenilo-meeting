// Decides when and how to help a student who is losing focus.
// Interventions are gentle and dismissible, and a cooldown separates them (see IR section 2.1.7).
import { DISENGAGED, NO_FACE } from './classifier.js';
import { TAB_AWAY } from './tracker.js';

export const DEFAULT_POLICY = {
  inattentiveAfter: 15, // seconds of sustained disengagement before helping (objective: respond within 30 s)
  lowFocusAfter: 45, // seconds of partial engagement before offering a simpler explanation
  cooldown: 90, // minimum seconds between interventions
  selfReportEvery: 300, // seconds of study between short focus check-ins
  selfReportGap: 45, // keep check-ins away from interventions
};

export const KIND = { CHECKPOINT: 'checkpoint', SIMPLIFY: 'simplify', REWIND: 'rewind', BREAK: 'break' };

/** Picks the unanswered question closest to (and not after) the current point in the video. */
export function pickQuestion(questions, askedIds, videoSeconds) {
  const open = questions.filter(question => !askedIds.has(question.id));
  if (!open.length) return null;
  const before = open.filter(question => question.atSeconds == null || question.atSeconds <= videoSeconds + 5);
  const pool = before.length ? before : open;
  return pool.sort((a, b) => Math.abs((a.atSeconds ?? videoSeconds) - videoSeconds) - Math.abs((b.atSeconds ?? videoSeconds) - videoSeconds))[0];
}

/**
 * @param context {
 *   now, tracker, lastInterventionAt, interventionOpen, videoPlaying, videoSeconds,
 *   focusLostAtVideo, questions, askedQuestionIds, hasSimplified, simplifyOffered
 * }
 * @returns null or { kind, triggerState, question?, rewindTo? }
 */
export function decideIntervention(context, policy = DEFAULT_POLICY) {
  const { now, tracker } = context;
  if (context.interventionOpen) return null;
  if (context.lastInterventionAt != null && now - context.lastInterventionAt < policy.cooldown) return null;

  const state = tracker.state;
  if (tracker.inattentiveFor(now) >= policy.inattentiveAfter) {
    // A student who paused the video and left the tab has chosen to step away; do not interrupt them.
    if (state === TAB_AWAY && !context.videoPlaying) return null;
    const triggerState = state;
    const rewindTo = Math.max(0, Math.min(context.focusLostAtVideo ?? context.videoSeconds, context.videoSeconds) - 5);
    if (tracker.cause === 'fatigue') return { kind: KIND.BREAK, triggerState };
    if (state === TAB_AWAY || state === NO_FACE) return { kind: KIND.REWIND, triggerState, rewindTo };
    const question = pickQuestion(context.questions ?? [], context.askedQuestionIds ?? new Set(), context.videoSeconds);
    if (question) return { kind: KIND.CHECKPOINT, triggerState, question };
    return { kind: KIND.REWIND, triggerState: triggerState ?? DISENGAGED, rewindTo };
  }
  if (context.hasSimplified && !context.simplifyOffered && tracker.lowFocusFor(now) >= policy.lowFocusAfter && context.videoPlaying) {
    return { kind: KIND.SIMPLIFY, triggerState: state };
  }
  return null;
}

export function shouldAskSelfReport({ studySeconds, lastSelfReportAt, lastInterventionAt, now, interventionOpen }, policy = DEFAULT_POLICY) {
  if (interventionOpen) return false;
  if (lastInterventionAt != null && now - lastInterventionAt < policy.selfReportGap) return false;
  const since = lastSelfReportAt == null ? studySeconds : now - lastSelfReportAt;
  return since >= policy.selfReportEvery;
}
