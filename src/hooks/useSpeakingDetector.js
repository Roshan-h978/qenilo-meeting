import { useEffect, useRef, useState } from 'react';

const SPEAKING_LEVEL = 0.035;
const CHECK_EVERY_MS = 220;
const HOLD_MS = 700;

/**
 * Highlights whoever is talking, like the speaking ring in Google Meet. One shared AudioContext, one small
 * analyser per stream, checked a few times a second; state changes only when someone starts or stops
 * talking, so the meeting does not re-render on every audio frame.
 */
export default function useSpeakingDetector(entries) {
  const [speaking, setSpeaking] = useState(() => new Set());
  const contextRef = useRef(null);
  const nodesRef = useRef(new Map());

  const signature = entries.map(({ key, stream }) => `${key}:${stream.id}:${stream.getAudioTracks().map(track => track.id).join(',')}`).join('|');

  useEffect(() => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return undefined;
    const nodes = nodesRef.current;
    const wanted = new Map(entries.filter(({ stream }) => stream.getAudioTracks().some(track => track.readyState === 'live')).map(entry => [entry.key, entry.stream]));
    if (!wanted.size && !nodes.size) return undefined;
    if (!contextRef.current) {
      try { contextRef.current = new AudioContextClass(); } catch { return undefined; }
    }
    const context = contextRef.current;
    if (context.state === 'suspended') context.resume().catch(() => {});

    for (const [key, node] of nodes) {
      if (wanted.get(key) === node.stream) continue;
      try { node.source.disconnect(); } catch { /* already disconnected */ }
      nodes.delete(key);
    }
    for (const [key, stream] of wanted) {
      if (nodes.has(key)) continue;
      try {
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        nodes.set(key, { stream, source, analyser, buffer: new Uint8Array(analyser.fftSize), lastLoudAt: 0 });
      } catch { /* a stream without usable audio */ }
    }
    return undefined;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const now = performance.now();
      const next = new Set();
      for (const [key, node] of nodesRef.current) {
        node.analyser.getByteTimeDomainData(node.buffer);
        let sum = 0;
        for (let index = 0; index < node.buffer.length; index += 2) {
          const value = (node.buffer[index] - 128) / 128;
          sum += value * value;
        }
        if (Math.sqrt(sum / (node.buffer.length / 2)) > SPEAKING_LEVEL) node.lastLoudAt = now;
        if (now - node.lastLoudAt < HOLD_MS) next.add(key);
      }
      setSpeaking(current => (current.size === next.size && [...next].every(key => current.has(key)) ? current : next));
    }, CHECK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => () => {
    for (const node of nodesRef.current.values()) {
      try { node.source.disconnect(); } catch { /* already disconnected */ }
    }
    nodesRef.current.clear();
    contextRef.current?.close().catch(() => {});
    contextRef.current = null;
  }, []);

  return speaking;
}
