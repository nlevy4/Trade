// Small shared building blocks for the journal screens.
import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { COLORS, MONO, SANS } from '../theme.js';

export const money = (v) => {
  if (v == null || !Number.isFinite(v)) return '-';
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v >= 0 ? '+' : '-'}$${abs}`;
};
export const plainMoney = (v) => (v == null || !Number.isFinite(v) ? '-' : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const price = (v) => (v == null || !Number.isFinite(v) ? '-' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 }));
export const pct = (v, digits = 1) => (v == null || !Number.isFinite(v) ? '-' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(digits)}%`);
export const rMult = (v) => (v == null || !Number.isFinite(v) ? '-' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`);
export const pnlColor = (v) => (v > 0 ? COLORS.green : v < 0 ? COLORS.red : COLORS.muted);
export const holdLabel = (days) => (days === 0 ? 'Same day' : `${days}d`);
export const fmtDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
export const fmtShort = (iso) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: '2-digit' }) : '-');
export const accountName = (a) => a || 'Robinhood';
export const sideLabel = (t) => (t.isSpread ? (t.spreadType === 'debit' ? 'Debit spread' : 'Credit spread') : t.side === 'short' ? 'Short' : 'Long');

export const STATUS_META = {
  to_review: { label: 'To review', color: COLORS.amber },
  reviewed: { label: 'Reviewed', color: COLORS.green },
  skipped: { label: 'Skipped', color: COLORS.dim },
  old: { label: 'Old', color: COLORS.dim },
  open: { label: 'Open', color: COLORS.text },
};

export const panel = { background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 10 };
export const sectionLabel = { fontSize: 11, letterSpacing: 1, color: COLORS.dim, textTransform: 'uppercase' };
export const inputStyle = { background: COLORS.bg, color: COLORS.text, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: '6px 8px', fontSize: 12.5, fontFamily: SANS, boxSizing: 'border-box', outline: 'none', colorScheme: 'dark' };

export function Btn({ children, onClick, primary, disabled, title, style, small }) {
  return (
    <button onClick={onClick} disabled={disabled} title={title}
      style={{
        background: primary ? COLORS.text : 'none', color: primary ? COLORS.bg : COLORS.muted,
        border: `1px solid ${primary ? COLORS.text : COLORS.border}`, borderRadius: 6,
        padding: small ? '3px 9px' : '6px 13px', fontSize: small ? 11.5 : 12.5, fontWeight: 600,
        cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.45 : 1, fontFamily: SANS, whiteSpace: 'nowrap', ...style,
      }}>
      {children}
    </button>
  );
}

// A selectable chip. dashed = suggested item that isn't saved yet.
export function Chip({ children, active, onClick, dashed, title, color }) {
  const c = color || COLORS.text;
  return (
    <button onClick={onClick} title={title}
      style={{
        background: active ? c : 'none', color: active ? COLORS.bg : dashed ? COLORS.muted : COLORS.text,
        border: `1px ${dashed ? 'dashed' : 'solid'} ${active ? c : COLORS.border}`, borderRadius: 999,
        padding: '3px 10px', fontSize: 12, fontWeight: active ? 700 : 500, cursor: onClick ? 'pointer' : 'default',
        fontFamily: SANS, whiteSpace: 'nowrap',
      }}>
      {children}
    </button>
  );
}

export function StatusBadge({ status, grade }) {
  const m = STATUS_META[status] || STATUS_META.to_review;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 600, color: m.color, whiteSpace: 'nowrap' }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: m.color }} />
      {m.label}
      {grade && <span style={{ fontFamily: MONO, color: COLORS.text, border: `1px solid ${COLORS.border}`, borderRadius: 4, padding: '0 5px' }}>{grade}</span>}
    </span>
  );
}

// Inline "+ New" control: a button that turns into a text box; Enter adds.
export function AddNew({ label = '+ New', onAdd, placeholder = 'Name', groups }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [group, setGroup] = useState(groups ? groups[0] : null);
  const ref = useRef(null);
  useEffect(() => { if (open && ref.current) ref.current.focus(); }, [open]);
  const submit = () => {
    if (text.trim()) onAdd(text.trim(), group);
    setText(''); setOpen(false);
  };
  if (!open) return <Chip dashed onClick={() => setOpen(true)}>{label}</Chip>;
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      {groups && (
        <select value={group} onChange={(e) => setGroup(e.target.value)} style={{ ...inputStyle, padding: '3px 6px', fontSize: 12 }}>
          {groups.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
      )}
      <input ref={ref} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') { setText(''); setOpen(false); } }}
        style={{ ...inputStyle, padding: '3px 8px', fontSize: 12, width: 160 }} />
      <Btn small onClick={submit}>Add</Btn>
      <Btn small onClick={() => { setText(''); setOpen(false); }}>Cancel</Btn>
    </span>
  );
}

// Text box that saves after a short pause and on blur, so typing doesn't
// rewrite the whole journal on every keystroke.
export function DraftText({ value, onSave, placeholder, rows = 3, multiline = true, style }) {
  const [draft, setDraft] = useState(value || '');
  const timer = useRef(null);
  const saved = useRef(value || '');
  const latest = useRef({ draft: value || '', onSave });
  latest.current.onSave = onSave;
  useEffect(() => { setDraft(value || ''); saved.current = value || ''; latest.current.draft = value || ''; }, [value]);
  const flush = (v) => {
    clearTimeout(timer.current);
    if (v !== saved.current) { saved.current = v; latest.current.onSave(v); }
  };
  // Leaving the screen mid-pause still saves what was typed.
  useEffect(() => () => flush(latest.current.draft), []); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (e) => {
    const v = e.target.value;
    latest.current.draft = v;
    setDraft(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(v), 600);
  };
  const common = { value: draft, placeholder, onChange: change, onBlur: () => flush(draft), style: { ...inputStyle, width: '100%', ...style } };
  return multiline ? <textarea rows={rows} {...common} style={{ ...common.style, resize: 'vertical', lineHeight: 1.5 }} /> : <input {...common} />;
}

export const HOLD_COLORS = { long_term: '#60A5FA', bag_hold: '#F0506E' };

// Two small toggle chips: Long term / Bag hold (click again to clear).
// Stops the click from also opening the row it sits in.
export function HoldPicker({ value, onChange, types }) {
  return (
    <span style={{ display: 'inline-flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
      {types.map((h) => {
        const active = value === h.id;
        const c = HOLD_COLORS[h.id];
        return (
          <button key={h.id} onClick={() => onChange(active ? null : h.id)} title={active ? `Clear "${h.label}"` : `Mark as ${h.label.toLowerCase()}`}
            style={{ background: active ? c : 'none', color: active ? COLORS.bg : c, border: `1px ${active ? 'solid' : 'dashed'} ${c}`, borderRadius: 999, padding: '0 8px', fontSize: 10.5, fontWeight: 700, cursor: 'pointer', lineHeight: '17px', fontFamily: SANS, opacity: active ? 1 : 0.75 }}>
            {h.label}
          </button>
        );
      })}
    </span>
  );
}

export function HoldTag({ value, types }) {
  const h = types.find((x) => x.id === value);
  if (!h) return null;
  const c = HOLD_COLORS[h.id];
  return <span style={{ border: `1px solid ${c}`, color: c, borderRadius: 999, padding: '0 7px', fontSize: 10.5, fontWeight: 700, lineHeight: '16px', whiteSpace: 'nowrap' }}>{h.label}</span>;
}

// Compact "⋯" menu to move an open position between Active / Long term /
// Bag hold. Clicks don't reach the row underneath.
export function HoldMenu({ value, onChange, types }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const options = [{ id: null, label: 'Active trade' }, ...types];
  return (
    <span ref={ref} style={{ position: 'relative', display: 'inline-flex' }} onClick={(e) => e.stopPropagation()}>
      <button onClick={() => setOpen((v) => !v)} title="Move to Active / Long term / Bag hold" aria-label="Hold type"
        style={{ background: open ? COLORS.panel2 : 'none', border: `1px solid ${open ? COLORS.border : 'transparent'}`, borderRadius: 6, color: COLORS.dim, cursor: 'pointer', padding: '1px 4px', display: 'flex' }}>
        <MoreHorizontal size={14} />
      </button>
      {open && (
        <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4, zIndex: 20, background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 8, padding: 4, minWidth: 140, boxShadow: '0 8px 24px rgba(0,0,0,0.45)' }}>
          <div style={{ fontSize: 10, color: COLORS.dim, textTransform: 'uppercase', letterSpacing: 0.5, padding: '4px 8px' }}>Move to</div>
          {options.map((o) => {
            const active = (value || null) === o.id;
            const c = o.id ? HOLD_COLORS[o.id] : COLORS.text;
            return (
              <button key={o.id || 'active'} onClick={() => { setOpen(false); if (!active) onChange(o.id); }}
                style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: active ? COLORS.panel2 : 'none', border: 'none', borderRadius: 5, color: COLORS.text, cursor: 'pointer', padding: '6px 8px', fontSize: 12, fontFamily: SANS, textAlign: 'left' }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: c }} />
                {o.label}
                {active && <span style={{ marginLeft: 'auto', color: COLORS.dim, fontSize: 11 }}>✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}
