import { useCallback, useEffect, useRef, useState } from 'react';
import { loadBestClassifier } from '../engagement/classifier.js';
import { loadFaceLandmarker, resetFaceLandmarker, startFaceTracking } from '../engagement/faceTracker.js';
import { calibrationBaseline, FrameWindow } from '../engagement/window.js';

function cameraErrorMessage(error) {
  if (error?.name === 'NotAllowedError') return 'Camera permission was blocked. Allow the camera for this site in your browser settings, or study without it.';
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'No camera was found on this device. You can study without it.';
  if (error?.name === 'NotReadableError') return 'The camera is in use by another app. Close that app and try again.';
  if (!window.isSecureContext) return 'The camera only works on a secure (https) page.';
  return error?.message || 'The face tracker could not start.';
}

/**
 * Camera + face tracking + classification, entirely in the browser.
 * The latest window of cues is kept in memory and replaced continuously; nothing is stored.
 */
export default function useEngagementDetector(enabled) {
  const [status, setStatus] = useState('off'); // off | starting | ready | error
  const [error, setError] = useState('');
  const [stream, setStream] = useState(null);
  const [fps, setFps] = useState(0);
  const [faceVisible, setFaceVisible] = useState(null);
  const [classifierName, setClassifierName] = useState('');
  const videoRef = useRef(null);
  const windowRef = useRef(new FrameWindow());
  const lastFrameRef = useRef(null);
  const baselineRef = useRef(null);
  const calibrationRef = useRef(null);
  const classifierRef = useRef(null);

  useEffect(() => {
    if (!enabled) {
      setStatus('off');
      setFps(0);
      return undefined;
    }
    let cancelled = false;
    let stopTracking = null;
    let mediaStream = null;
    let lastFace = null;
    let faceStreak = 0;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    videoRef.current = video;
    setStatus('starting');
    setError('');
    setFaceVisible(null);

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open the camera.');
        mediaStream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
        if (cancelled) { mediaStream.getTracks().forEach(track => track.stop()); return; }
        video.srcObject = mediaStream;
        await video.play();
        const [landmarker, classifier] = await Promise.all([loadFaceLandmarker(), classifierRef.current ?? loadBestClassifier()]);
        if (cancelled) return;
        classifierRef.current = classifier;
        setClassifierName(classifier.name);
        windowRef.current.clear();
        stopTracking = startFaceTracking(video, landmarker, frame => {
          if (lastFace === frame.face) faceStreak += 1;
          else { lastFace = frame.face; faceStreak = 1; }
          if (faceStreak === 3) setFaceVisible(frame.face);
          lastFrameRef.current = frame;
          windowRef.current.push(frame);
          calibrationRef.current?.push(frame);
        }, value => setFps(Math.round(value)), () => {
          resetFaceLandmarker();
          mediaStream?.getTracks().forEach(track => track.stop());
          setStream(null);
          setFaceVisible(null);
          setFps(0);
          setError('Face tracking stopped. Retry or continue without the camera.');
          setStatus('error');
        });
        mediaStream.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (cancelled) return;
          stopTracking?.();
          setStream(null);
          setFaceVisible(null);
          setFps(0);
          setError('The camera was disconnected. Reconnect it and retry, or continue without it.');
          setStatus('error');
        }, { once: true });
        setStream(mediaStream);
        setStatus('ready');
      } catch (startError) {
        if (cancelled) return;
        mediaStream?.getTracks().forEach(track => track.stop());
        setError(cameraErrorMessage(startError));
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      stopTracking?.();
      mediaStream?.getTracks().forEach(track => track.stop());
      video.srcObject = null;
      setStream(null);
      setFaceVisible(null);
      lastFrameRef.current = null;
    };
  }, [enabled]);

  /** Collects frames for `seconds` while the student looks at the screen and returns their baseline. */
  const calibrate = useCallback(seconds => new Promise(resolve => {
    calibrationRef.current = [];
    window.setTimeout(() => {
      const frames = calibrationRef.current ?? [];
      calibrationRef.current = null;
      const baseline = calibrationBaseline(frames);
      if (baseline) baselineRef.current = baseline;
      resolve(baseline);
    }, seconds * 1000);
  }), []);

  /** Classifies the last ten seconds of cues. Returns null when tracking is not running. */
  const predict = useCallback(async () => {
    if (status !== 'ready' || !classifierRef.current) return null;
    const frames = windowRef.current.frames;
    const latest = frames[frames.length - 1];
    // No fresh frames (for example the tab was hidden) means there is nothing to judge.
    if (!latest || performance.now() / 1000 - latest.t > 2) return null;
    const features = windowRef.current.features(baselineRef.current);
    const prediction = await classifierRef.current.predict(features);
    setClassifierName(classifierRef.current.name);
    return { ...prediction, features };
  }, [status]);

  return {
    status,
    error,
    stream,
    fps,
    faceVisible,
    classifierName,
    baseline: baselineRef,
    lastFrame: lastFrameRef,
    calibrate,
    predict,
    calibrationFaceRatio: () => {
      const frames = calibrationRef.current ?? [];
      return frames.length ? frames.filter(frame => frame.face).length / frames.length : 0;
    },
  };
}
