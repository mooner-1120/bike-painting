import type { ReactNode } from 'react';
import { partName } from '../../types';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="field">
      <div className="label">{label}</div>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, unit = '', onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void;
}) {
  return (
    <div className="slider">
      <div className="label">
        <span>{label}</span>
        <input type="number" value={Number(value.toFixed(3))} step={step} onChange={(e) => { const v = parseFloat(e.target.value); if (!Number.isNaN(v)) onChange(v); }} />
        {unit && <span className="unit">{unit}</span>}
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </div>
  );
}

export function PartMulti({ partIds, value, onChange }: { partIds: string[]; value: string[] | 'all'; onChange: (v: string[] | 'all') => void }) {
  const all = value === 'all';
  const list = all ? [] : value;
  return (
    <div className="part-multi">
      <label className="chk"><input type="checkbox" checked={all} onChange={(e) => onChange(e.target.checked ? 'all' : [])} />전체</label>
      {partIds.filter((id) => id !== 'exclude').map((id) => (
        <label key={id} className={'chk' + (all ? ' dim' : '')}>
          <input
            type="checkbox"
            disabled={all}
            checked={all || list.includes(id)}
            onChange={(e) => onChange(e.target.checked ? [...list, id] : list.filter((x) => x !== id))}
          />
          {partName(id)}
        </label>
      ))}
    </div>
  );
}

export function PartSelect({ partIds, value, onChange }: { partIds: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {!partIds.includes(value) && <option value={value}>{partName(value)} (없음)</option>}
      {partIds.filter((id) => id !== 'exclude').map((id) => <option key={id} value={id}>{partName(id)}</option>)}
    </select>
  );
}
