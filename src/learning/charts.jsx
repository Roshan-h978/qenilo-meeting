import React, { useEffect, useMemo, useRef, useState } from 'react';
import { clock, percent, STATES } from './ui.jsx';

const HEIGHT = 220;
const PAD = { top: 16, right: 16, bottom: 30, left: 44 };

/** Width of an element in CSS pixels, so the chart is drawn at its real size and its text never shrinks. */
function useWidth(ref, fallback = 720) {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
const LINE = '#2563eb';

/** Attention over time: one series, 0-100 %, with a crosshair tooltip and optional drop-point markers. */
export function AttentionChart({ buckets, bucketSeconds = 10, dropPoints = [], xLabel = 'Video time', title = 'Attention over the video' }) {
  const svgRef = useRef(null);
  const frameRef = useRef(null);
  const WIDTH = useWidth(frameRef);
  const [hover, setHover] = useState(null);
  const points = useMemo(() => buckets.filter(bucket => bucket.attention != null), [buckets]);
  if (!points.length) return <p className="chart-empty" ref={frameRef}>No camera-based engagement data yet.</p>;

  const maxX = Math.max(points[points.length - 1].start + bucketSeconds, bucketSeconds * 2);
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = seconds => PAD.left + (seconds / maxX) * plotW;
  const y = value => PAD.top + (1 - value) * plotH;
  const mid = bucket => bucket.start + bucketSeconds / 2;
  const line = points.map((bucket, i) => `${i ? 'L' : 'M'}${x(mid(bucket)).toFixed(1)},${y(bucket.attention).toFixed(1)}`).join(' ');
  const area = `${line} L${x(mid(points[points.length - 1])).toFixed(1)},${y(0)} L${x(mid(points[0])).toFixed(1)},${y(0)} Z`;
  const tickStep = niceStep(maxX / Math.max(2, Math.floor(plotW / 90)));
  const xTicks = [];
  for (let tick = 0; tick <= maxX; tick += tickStep) xTicks.push(tick);
  const dropStarts = new Set(dropPoints.map(point => point.start));

  const onMove = event => {
    const rect = svgRef.current.getBoundingClientRect();
    const seconds = ((event.clientX - rect.left) / rect.width * WIDTH - PAD.left) / plotW * maxX;
    let nearest = points[0];
    for (const bucket of points) if (Math.abs(mid(bucket) - seconds) < Math.abs(mid(nearest) - seconds)) nearest = bucket;
    setHover(nearest);
  };

  return <figure className="chart">
    <figcaption className="chart-title">{title}</figcaption>
    <div className="chart-frame" ref={frameRef}>
      <svg ref={svgRef} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${title}. Average ${percent(points.reduce((s, p) => s + p.attention, 0) / points.length)}.`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map(value => <g key={value}>
          <line className="chart-grid" x1={PAD.left} x2={WIDTH - PAD.right} y1={y(value)} y2={y(value)}/>
          <text className="chart-axis" x={PAD.left - 8} y={y(value) + 4} textAnchor="end">{value * 100}%</text>
        </g>)}
        {xTicks.map(tick => <text key={tick} className="chart-axis" x={x(tick)} y={HEIGHT - 8} textAnchor="middle">{clock(tick)}</text>)}
        <path d={area} fill={LINE} opacity="0.14"/>
        <path d={line} fill="none" stroke={LINE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>
        {points.filter(bucket => dropStarts.has(bucket.start)).map(bucket => <circle key={bucket.start} cx={x(mid(bucket))} cy={y(bucket.attention)} r="5" fill="#dc2626" stroke="var(--chart-surface)" strokeWidth="2"/>)}
        {hover && <g pointerEvents="none">
          <line className="chart-crosshair" x1={x(mid(hover))} x2={x(mid(hover))} y1={PAD.top} y2={PAD.top + plotH}/>
          <circle cx={x(mid(hover))} cy={y(hover.attention)} r="5" fill={LINE} stroke="var(--chart-surface)" strokeWidth="2"/>
        </g>}
      </svg>
      {hover && <div className="chart-tooltip" style={{ left: `${Math.min(Math.max(x(mid(hover)), 70), WIDTH - 70)}px` }}>
        <strong>{clock(hover.start)}–{clock(hover.start + bucketSeconds)}</strong>
        <span>Attention {percent(hover.attention)}</span>
        <span>{hover.seconds} s measured</span>
      </div>}
    </div>
    <p className="chart-note">{xLabel}. Attention counts engaged time fully and partly engaged time as half.{dropPoints.length > 0 && ' Red dots mark the biggest drops.'}</p>
    <table className="visually-hidden"><caption>{title}</caption><thead><tr><th>From</th><th>Attention</th></tr></thead>
      <tbody>{points.map(bucket => <tr key={bucket.start}><td>{clock(bucket.start)}</td><td>{percent(bucket.attention)}</td></tr>)}</tbody></table>
  </figure>;
}

function niceStep(raw) {
  const steps = [10, 15, 30, 60, 120, 300, 600, 900, 1800];
  return steps.find(step => step >= raw) ?? 3600;
}

/** Share of time in each engagement state as one stacked bar with a labelled legend. */
export function StateShareBar({ shares, title = 'Time in each state' }) {
  const [hover, setHover] = useState(null);
  const visible = STATES.filter(state => (shares?.[state.id] ?? 0) > 0);
  if (!visible.length) return <p className="chart-empty">No study time recorded yet.</p>;
  return <figure className="chart state-share">
    <figcaption className="chart-title">{title}</figcaption>
    <div className="state-bar" role="img" aria-label={visible.map(state => `${state.label} ${percent(shares[state.id])}`).join(', ')}>
      {visible.map(state => <span
        key={state.id}
        style={{ flexGrow: shares[state.id], background: state.color }}
        onPointerEnter={() => setHover(state.id)}
        onPointerLeave={() => setHover(null)}
        className={hover && hover !== state.id ? 'is-dimmed' : ''}
      />)}
    </div>
    <ul className="state-legend">
      {visible.map(state => <li key={state.id} className={hover === state.id ? 'is-active' : ''}><i style={{ background: state.color }} aria-hidden="true"/>{state.label}<strong>{percent(shares[state.id])}</strong></li>)}
    </ul>
  </figure>;
}
