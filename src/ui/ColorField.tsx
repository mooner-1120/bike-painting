import { useEffect, useState } from 'react';
import { RAL, nearestRal } from '../data/ral';
import { hexToHsl, hslToHex } from '../engine/color';
import { useStore } from '../state/projectStore';

export function ColorField({ value, onChange, label }: { value: string; onChange: (hex: string, commit?: boolean) => void; label?: string }) {
  const recent = useStore((s) => s.ui.recentColors);
  const pushRecent = useStore((s) => s.pushRecentColor);
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  useEffect(() => setText(value), [value]);
  const [h, s, l] = hexToHsl(value);
  const ral = nearestRal(value);
  const set = (hex: string) => { onChange(hex); };
  const commit = (hex: string) => { onChange(hex, true); pushRecent(hex); };

  return (
    <div className="color-field">
      {label && <div className="label">{label}</div>}
      <div className="row">
        <input type="color" value={value} onChange={(e) => set(e.target.value)} onBlur={() => pushRecent(value)} />
        <input
          className="hex"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (/^#?[0-9a-f]{6}$/i.test(e.target.value)) commit(e.target.value.startsWith('#') ? e.target.value : '#' + e.target.value);
          }}
        />
        <button className="mini" onClick={() => setOpen(!open)} title="RAL 팔레트">RAL</button>
      </div>
      <div className="hsl">
        <label>H<input type="range" min={0} max={360} value={Math.round(h)} onChange={(e) => set(hslToHex(+e.target.value, s, l))} /></label>
        <label>S<input type="range" min={0} max={100} value={Math.round(s)} onChange={(e) => set(hslToHex(h, +e.target.value, l))} /></label>
        <label>L<input type="range" min={0} max={100} value={Math.round(l)} onChange={(e) => set(hslToHex(h, s, +e.target.value))} /></label>
      </div>
      <div className="hint">근사 {ral.code} {ral.name}</div>
      {recent.length > 0 && (
        <div className="swatches">
          {recent.map((c) => <button key={c} className="sw" style={{ background: c }} title={c} onClick={() => commit(c)} />)}
        </div>
      )}
      {open && (
        <div className="swatches ral">
          {RAL.map((c) => (
            <button key={c.code} className="sw" style={{ background: c.hex }} title={`${c.code} ${c.name}`} onClick={() => { commit(c.hex.toLowerCase()); }} />
          ))}
        </div>
      )}
    </div>
  );
}
