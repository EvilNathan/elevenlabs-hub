import React from 'react';

export function SliderField({
  label, desc, value, min, max, step, onChange, disabled, format,
}: {
  label: string;
  desc?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  format?: (v: number) => string;
}) {
  return (
    <div className="slider-field">
      <div className="slider-top">
        <span className="slider-label">{label}</span>
        <span className="slider-value">{format ? format(value) : value.toFixed(2)}</span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
      {desc && <div className="slider-desc">{desc}</div>}
    </div>
  );
}

export function Switch({ on, onToggle, disabled }: { on: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={`switch${on ? ' on' : ''}`} onClick={onToggle} disabled={disabled} aria-pressed={on} />
  );
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    active: { label: 'Aktif', cls: 'ok' },
    exhausted: { label: 'Kredit Habis', cls: 'bad' },
    invalid: { label: 'Invalid', cls: 'bad' },
    rate_limited: { label: 'Rate Limit', cls: 'warn' },
    unknown: { label: 'Belum dicek', cls: '' },
  };
  const m = map[status] || { label: status, cls: '' };
  return <span className={`chip ${m.cls}`} style={{ fontSize: 11 }}>{m.label}</span>;
}
