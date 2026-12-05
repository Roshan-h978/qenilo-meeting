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

/** Daily study time as bars, with that day's attention as a line on a 0-100 % scale. */
export function DailyProgressChart({ days, title = 'Your last 30 days' }) {
  const frameRef = useRef(null);
  const WIDTH = useWidth(frameRef);
  const [hover, setHover] = useState(null);
  if (!days?.some(day => day.studySeconds > 0)) return <p className="chart-empty" ref={frameRef}>Finish a lesson to start your progress chart.</p>;
  const pad = { top: 16, right: 44, bottom: 30, left: 44 };
  const plotW = WIDTH - pad.left - pad.right;
  const plotH = HEIGHT - pad.top - pad.bottom;
  const maxMinutes = Math.max(5, ...days.map(day => Math.ceil(day.studySeconds / 60)));
  const step = plotW / days.length;
  const barW = Math.max(3, step * 0.62);
  const xMid = index => pad.left + step * index + step / 2;
  const yMinutes = minutes => pad.top + (1 - minutes / maxMinutes) * plotH;
  const yAttention = value => pad.top + (1 - value) * plotH;
  const linePoints = days.map((day, index) => ({ day, index })).filter(({ day }) => day.attention != null);
  const line = linePoints.map(({ day, index }, i) => `${i ? 'L' : 'M'}${xMid(index).toFixed(1)},${yAttention(day.attention).toFixed(1)}`).join(' ');
  const label = iso => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const hovered = hover != null ? days[hover] : null;
  return <figure className="chart">
    <figcaption className="chart-title">{title}</figcaption>
    <div className="chart-frame" ref={frameRef}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${title}: study minutes per day and attention`} onPointerLeave={() => setHover(null)}>
        {[0, 0.5, 1].map(value => <g key={value}>
          <line className="chart-grid" x1={pad.left} x2={WIDTH - pad.right} y1={yAttention(value)} y2={yAttention(value)}/>
          <text className="chart-axis" x={pad.left - 8} y={yAttention(value) + 4} textAnchor="end">{Math.round(maxMinutes * value)}m</text>
          <text className="chart-axis" x={WIDTH - pad.right + 8} y={yAttention(value) + 4}>{value * 100}%</text>
        </g>)}
        {days.map((day, index) => <g key={day.date} onPointerEnter={() => setHover(index)}>
          <rect x={pad.left + step * index} y={pad.top} width={step} height={plotH} fill="transparent"/>
          {day.studySeconds > 0 && <rect x={xMid(index) - barW / 2} y={yMinutes(day.studySeconds / 60)} width={barW} height={Math.max(2, plotH - (yMinutes(day.studySeconds / 60) - pad.top))} rx="3" fill="#93b4fb" opacity={hover == null || hover === index ? 1 : 0.5}/>}
        </g>)}
        {line && <path d={line} fill="none" stroke={LINE} strokeWidth="2" strokeLinejoin="round" pointerEvents="none"/>}
        {linePoints.map(({ day, index }) => <circle key={day.date} cx={xMid(index)} cy={yAttention(day.attention)} r={hover === index ? 5 : 3} fill={LINE} pointerEvents="none"/>)}
        {[0, Math.floor(days.length / 2), days.length - 1].map(index => <text key={index} className="chart-axis" x={xMid(index)} y={HEIGHT - 8} textAnchor="middle">{label(days[index].date)}</text>)}
      </svg>
      {hovered && <div className="chart-tooltip" style={{ left: `${Math.min(Math.max(xMid(hover), 70), WIDTH - 70)}px` }}>
        <strong>{label(hovered.date)}</strong><span>{Math.round(hovered.studySeconds / 60)} min studied</span><span>Attention {percent(hovered.attention)}</span>
      </div>}
    </div>
    <ul className="state-legend"><li><i style={{ background: '#93b4fb' }} aria-hidden="true"/>Minutes studied</li><li><i style={{ background: LINE }} aria-hidden="true"/>Attention</li></ul>
  </figure>;
}
