import { useEffect, useRef, useState } from 'react';
import { autoFrameCount, clampTrim, formatTime, frameTimes } from '../../../content/videoFrames';

export type VideoUse = 'video' | 'frames' | 'both';
export interface VideoPartChoice { start: number; end: number; duration: number; use: VideoUse; frames: number }

/**
 * Creator: choose which part of an uploaded video to use, and whether it plays as a video layer,
 * is split into still-frame layers (like separate pictures), or both.
 */
export function VideoPartSheet({ file, url, remaining, onCancel, onConfirm }: {
  file: File; url: string; remaining: number;
  onCancel: () => void; onConfirm: (choice: VideoPartChoice) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [use, setUse] = useState<VideoUse>('video');
  const [frames, setFrames] = useState(4);
  const [framesTouched, setFramesTouched] = useState(false);
  const [problem, setProblem] = useState('');
  const length = Math.max(0, end - start);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const loaded = () => {
      const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      if (!d) { setProblem('This video has no readable length. It will play whole.'); return; }
      setDuration(d); setStart(0); setEnd(+d.toFixed(2));
      setFrames(autoFrameCount(d));
    };
    const failed = () => setProblem('This video could not be opened here. You can still add it as it is.');
    v.addEventListener('loadedmetadata', loaded);
    v.addEventListener('error', failed);
    if (v.readyState >= 1) loaded();
    return () => {
      v.removeEventListener('loadedmetadata', loaded); v.removeEventListener('error', failed);
      // Free the preview's decoder as soon as the sheet closes (phones have only a few).
      v.pause(); v.removeAttribute('src'); v.load();
    };
  }, [url]);

  // The preview plays only the chosen part, looping, so the creator sees exactly what will play.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !duration) return;
    const keep = () => { if (v.currentTime < start - 0.2 || v.currentTime >= end - 0.03) v.currentTime = start; };
    v.addEventListener('timeupdate', keep);
    return () => v.removeEventListener('timeupdate', keep);
  }, [start, end, duration]);

  // Auto frame count follows the length until the creator sets it.
  useEffect(() => { if (!framesTouched && length > 0) setFrames(autoFrameCount(length)); }, [length, framesTouched]);

  const show = (t: number) => { const v = videoRef.current; if (v) { v.pause(); v.currentTime = t; } };
  const setPart = (s: number, e: number, which: 'start' | 'end') => {
    const [a, b] = clampTrim(s, e, duration);
    setStart(a); setEnd(b);
    show(which === 'start' ? a : Math.max(a, b - 0.05));
  };
  const marks = duration && use !== 'video' ? frameTimes(start, end, frames) : [];
  const maxFrames = Math.max(1, Math.min(12, remaining));

  return <div className="lpv-video-sheet-backdrop" role="presentation" onClick={onCancel}>
    <div className="lpv-video-sheet" role="dialog" aria-modal="true" aria-label="Use this video" onClick={(e) => e.stopPropagation()}>
      <div className="lpv-video-sheet-head">
        <b>Use this video</b>
        <small title={file.name}>{file.name}</small>
      </div>
      <video ref={videoRef} src={url} muted playsInline autoPlay loop className="lpv-video-sheet-preview" aria-label="Video preview" />
      {problem ? <small role="status">{problem}</small> : <>
        <div className="lpv-video-part">
          <div className="lpv-video-track" aria-hidden="true">
            <span className="lpv-video-track-part" style={{ left: `${duration ? (start / duration) * 100 : 0}%`, width: `${duration ? (length / duration) * 100 : 100}%` }} />
            {marks.map((t) => <i key={t} style={{ left: `${(t / Math.max(duration, 0.001)) * 100}%` }} />)}
          </div>
          <label>Start <output>{formatTime(start)}</output>
            <input type="range" aria-label="Video start" min={0} max={duration || 1} step={0.05} value={start}
              onChange={(e) => setPart(Number(e.target.value), end, 'start')} /></label>
          <label>End <output>{formatTime(end)}</output>
            <input type="range" aria-label="Video end" min={0} max={duration || 1} step={0.05} value={end}
              onChange={(e) => setPart(start, Number(e.target.value), 'end')} /></label>
          <small>Using {formatTime(length)} of {formatTime(duration)}</small>
        </div>
        <div className="lpv-chip-row" role="group" aria-label="Add it as">
          {([['video', 'Video layer'], ['frames', 'Frame layers'], ['both', 'Both']] as const).map(([value, label]) =>
            <button key={value} type="button" className="lpv-chip" aria-pressed={use === value} onClick={() => setUse(value)}>{label}</button>)}
        </div>
        {use !== 'video' && <label className="lpv-video-frames">Frames <output>{Math.min(frames, maxFrames)}</output>
          <input type="range" aria-label="Number of frames" min={1} max={maxFrames} step={1} value={Math.min(frames, maxFrames)}
            onChange={(e) => { setFramesTouched(true); setFrames(Number(e.target.value)); }} />
          <small>Picked evenly from the part above. Each becomes a picture layer you can move, hide or reorder.</small>
        </label>}
      </>}
      <div className="lpv-video-sheet-actions">
        <button type="button" className="lpv-btn-wide" onClick={onCancel}>Cancel</button>
        <button type="button" className="lpv-btn-wide primary" onClick={() => onConfirm({
          start: problem ? 0 : start, end: problem ? 0 : (end >= duration - 0.05 ? 0 : end), duration,
          use: problem ? 'video' : use, frames: Math.min(frames, maxFrames),
        })}>Add</button>
      </div>
    </div>
  </div>;
}
