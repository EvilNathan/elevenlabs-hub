import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, Download, Gauge } from 'lucide-react';

/** Bar gelombang deterministik dari seed teks — murni visual, bukan data audio asli. */
function barsFromSeed(seedStr: string, count = 56): number[] {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const out: number[] = [];
  let x = h >>> 0;
  for (let i = 0; i < count; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out.push(0.25 + ((x >> 8) % 100) / 100 * 0.75);
  }
  return out;
}

function fmtTime(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export default function Player({
  audioUrl, seedText, fileName, compact,
}: {
  audioUrl: string;
  seedText: string;
  fileName: string;
  compact?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    setPlaying(false); setCurrent(0); setDuration(0);
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.currentTime = 0; }
  }, [audioUrl]);

  const bars = useMemo(() => barsFromSeed(seedText), [seedText]);
  const progress = duration > 0 ? current / duration : 0;

  function toggle() {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) a.play().catch(() => {}); else a.pause();
  }

  function seekByBar(i: number) {
    const a = audioRef.current;
    if (!a || !duration) return;
    a.currentTime = (i / bars.length) * duration;
  }

  function cycleRate() {
    const rates = [1, 1.25, 1.5, 0.75];
    const next = rates[(rates.indexOf(rate) + 1) % rates.length];
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }

  return (
    <div className={compact ? '' : 'player-box'}>
      <audio
        ref={audioRef} src={audioUrl} preload="metadata"
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { setDuration(e.currentTarget.duration); e.currentTarget.playbackRate = rate; }}
        onEnded={() => { setPlaying(false); setCurrent(0); }}
      />
      <div className="player-main">
        <button className="play-btn" onClick={toggle} aria-label={playing ? 'Jeda' : 'Putar'} style={compact ? { width: 42, height: 42 } : undefined}>
          {playing ? <Pause size={compact ? 18 : 22} fill="currentColor" /> : <Play size={compact ? 18 : 22} fill="currentColor" style={{ marginLeft: 2 }} />}
        </button>
        <div className="grow">
          <div className="wave-bars" aria-hidden>
            {bars.map((h, i) => (
              <div
                key={i}
                className={`wave-bar clickable${i / bars.length <= progress ? ' played' : ''}`}
                style={{ height: `${Math.round(h * 100)}%` }}
                onClick={() => seekByBar(i)}
              />
            ))}
          </div>
          <div className="seek-row">
            <span>{fmtTime(current)}</span>
            <input
              type="range" min={0} max={duration || 0} step={0.1} value={current} disabled={!duration}
              onChange={(e) => { const v = parseFloat(e.target.value); setCurrent(v); if (audioRef.current) audioRef.current.currentTime = v; }}
            />
            <span>{fmtTime(duration)}</span>
          </div>
        </div>
      </div>
      <div className="flex-row mt-8">
        <button className="btn sm" onClick={cycleRate} title="Kecepatan putar (hanya di browser, tidak mengubah file)"><Gauge size={14} /> {rate}x</button>
        <a className="btn sm" href={audioUrl} download={fileName}><Download size={14} /> Download</a>
      </div>
    </div>
  );
}
