// Smooths per-second classifications into stable engagement states and tracks how long each has lasted.
import { DISENGAGED, ENGAGED, NO_FACE, PARTIAL } from './classifier.js';

export const TAB_AWAY = 'tab_away';
export const CAMERA_OFF = 'camera_off';
export const INATTENTIVE_STATES = new Set([DISENGAGED, NO_FACE, TAB_AWAY]);

const SMOOTHING = 0.35;
const HYSTERESIS = 0.05;

export class EngagementTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this.smoothed = null;
    this.state = null;
    this.cause = null;
    this.stateSince = null;
    this.inattentiveSince = null;
    this.partialSince = null;
  }

  /**
   * @param now seconds since the session started
   * @param input { cameraOn, tabHidden, prediction: { state, score, cause } | null }
   * @returns { state, score, cause }
   */
  update(now, { cameraOn, tabHidden, prediction }) {
    let state;
    let score = null;
    let cause = null;
    if (!cameraOn) {
      state = CAMERA_OFF;
      this.smoothed = null;
    } else if (tabHidden) {
      state = TAB_AWAY;
      score = 0;
      cause = 'tab';
    } else if (!prediction) {
      state = CAMERA_OFF;
      this.smoothed = null;
    } else if (prediction.state === NO_FACE) {
      state = NO_FACE;
      score = 0;
      cause = 'face';
    } else {
      this.smoothed = this.smoothed == null ? prediction.score : this.smoothed + SMOOTHING * (prediction.score - this.smoothed);
      score = this.smoothed;
      state = this.levelWithHysteresis(score);
      cause = prediction.cause;
    }

    if (state !== this.state) {
      this.state = state;
      this.stateSince = now;
    }
    this.cause = cause;
    if (INATTENTIVE_STATES.has(state)) this.inattentiveSince ??= now;
    else this.inattentiveSince = null;
    if (state === PARTIAL) this.partialSince ??= now;
    else if (state !== DISENGAGED) this.partialSince = null;
    return { state, score, cause };
  }

  levelWithHysteresis(score) {
    const current = [ENGAGED, PARTIAL, DISENGAGED].includes(this.state) ? this.state : null;
    if (current === ENGAGED) return score >= 0.7 - HYSTERESIS ? ENGAGED : score >= 0.4 ? PARTIAL : DISENGAGED;
    if (current === PARTIAL) {
      if (score >= 0.7 + HYSTERESIS) return ENGAGED;
      if (score < 0.4 - HYSTERESIS) return DISENGAGED;
      return PARTIAL;
    }
    if (current === DISENGAGED) return score >= 0.7 ? ENGAGED : score >= 0.4 + HYSTERESIS ? PARTIAL : DISENGAGED;
    return score >= 0.7 ? ENGAGED : score >= 0.4 ? PARTIAL : DISENGAGED;
  }

  inattentiveFor(now) {
    return this.inattentiveSince == null ? 0 : now - this.inattentiveSince;
  }

  lowFocusFor(now) {
    return this.partialSince == null ? 0 : now - this.partialSince;
  }
}
