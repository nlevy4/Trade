// "Edit choices": journal settings plus add / rename / hide for every list.
// Items are referenced by id, so renaming updates every trade that uses one,
// and hiding keeps old trades intact while removing it from the pickers.
import { useEffect, useState } from 'react';
import { COLORS, MONO } from '../theme.js';
import { LIST_META, SETUP_TYPES, newItem } from '../lib/journal.js';
import { AddNew, Btn, DraftText, inputStyle, panel, sectionLabel } from './ui.jsx';

const ORDER = ['setups', 'actions', 'levels', 'tactics', 'market', 'sector', 'mistakes'];
const typeLabel = (t) => (SETUP_TYPES.find((x) => x.id === t) || SETUP_TYPES[1]).label;

function ListEditor({ name, settings, store, usage }) {
  const meta = LIST_META[name];
  const items = settings.lists[name];
  const [showHidden, setShowHidden] = useState(false);
  const update = (fn) => store.updateSettings((s) => ({ ...s, lists: { ...s.lists, [name]: fn(s.lists[name]) } }));
  const rename = (id, label) => { if (label.trim()) update((list) => list.map((i) => (i.id === id ? { ...i, label: label.trim() } : i))); };
  const toggleHidden = (id) => update((list) => list.map((i) => (i.id === id ? { ...i, hidden: !i.hidden } : i)));
  const remove = (item) => {
    const n = usage[item.id] || 0;
    if (!window.confirm(`Delete “${item.label}”?${n ? `

${n} trade${n === 1 ? '' : 's'} use it and will lose that tag. Use Hide instead to keep it on old trades.` : ''}`)) return;
    update((list) => list.filter((i) => i.id !== item.id));
  };
  const add = (label, group) => {
    const extra = name === 'setups' ? { type: (SETUP_TYPES.find((t) => t.label === group) || SETUP_TYPES[1]).id } : meta.groups ? { group } : {};
    update((list) => [...list, newItem(name, label, extra)]);
  };
  const hiddenCount = items.filter((i) => i.hidden).length;
  const rows = items.filter((i) => showHidden || !i.hidden);
  const groupsInOrder = meta.groups || (name === 'setups' ? SETUP_TYPES.map((t) => t.id) : [null]);
  const groupOf = (i) => (name === 'setups' ? i.type || 'pattern' : meta.groups ? i.group : null);

  return (
    <div id={`choices-${name}`} style={{ ...panel, padding: 14, marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700 }}>{meta.title}</div>
        <div style={{ fontSize: 11.5, color: COLORS.dim }}>{items.length - hiddenCount} shown{hiddenCount ? ` · ${hiddenCount} hidden` : ''}</div>
        {hiddenCount > 0 && <Btn small style={{ marginLeft: 'auto' }} onClick={() => setShowHidden((v) => !v)}>{showHidden ? 'Hide hidden' : 'Show hidden'}</Btn>}
      </div>
      {name === 'setups' && (
        <div style={{ fontSize: 11.5, color: COLORS.dim, marginBottom: 10 }}>
          Action + Level setups (like “9 EMA bounce”) are added from a trade’s review page by picking an action and a level. The overextension setups show in that builder’s Other row.
        </div>
      )}
      {groupsInOrder.map((g) => {
        const inGroup = rows.filter((i) => groupOf(i) === g || (g === null));
        if (!inGroup.length) return null;
        return (
          <div key={g || 'all'} style={{ marginBottom: 6 }}>
            {g && <div style={{ fontSize: 11, color: COLORS.dim, margin: '6px 0 4px' }}>{name === 'setups' ? typeLabel(g) : g}</div>}
            {inGroup.map((i) => (
              <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' }}>
                <DraftText multiline={false} value={i.label} onSave={(v) => rename(i.id, v)}
                  style={{ maxWidth: 280, padding: '4px 8px', opacity: i.hidden ? 0.5 : 1 }} />
                <span style={{ fontSize: 11, color: COLORS.dim, fontFamily: MONO, minWidth: 54 }}>{usage[i.id] ? `${usage[i.id]} trade${usage[i.id] === 1 ? '' : 's'}` : ''}</span>
                <Btn small onClick={() => toggleHidden(i.id)}>{i.hidden ? 'Show' : 'Hide'}</Btn>
                {name === 'setups' && i.type !== 'none' && <Btn small onClick={() => remove(i)} title="Delete this setup">Delete</Btn>}
              </div>
            ))}
          </div>
        );
      })}
      <div style={{ marginTop: 8 }}>
        <AddNew label="+ Add" groups={name === 'setups' ? ['Pattern', 'Catalyst', 'Day trade'] : meta.groups} onAdd={add} />
      </div>
    </div>
  );
}

export default function ChoicesPage({ settings, store, accounts, usage, focus, onBack }) {
  const [cutoff, setCutoff] = useState(settings.skipBefore || '');
  useEffect(() => {
    if (!focus) return;
    const el = document.getElementById(`choices-${focus}`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' });
  }, [focus]);
  const sel = { ...inputStyle, padding: '4px 6px', fontSize: 12 };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <Btn onClick={onBack}>← Back</Btn>
        <div style={{ fontSize: 18, fontWeight: 700 }}>Edit choices</div>
      </div>

      <div id="choices-settings" style={{ ...panel, padding: 14, marginBottom: 14 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 12 }}>Settings</div>
        <div style={{ ...sectionLabel, fontSize: 10.5, marginBottom: 6 }}>Journal start date</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5, marginBottom: 6 }}>
          <span style={{ color: COLORS.muted }}>Journal trades closed from</span>
          <input type="date" value={cutoff} onChange={(e) => setCutoff(e.target.value)} style={sel} />
          <Btn small primary disabled={cutoff === (settings.skipBefore || '')}
            onClick={() => store.updateSettings((s) => ({ ...s, skipBefore: cutoff || null }))}>Save</Btn>
          {settings.skipBefore && <Btn small onClick={() => { setCutoff(''); store.updateSettings((s) => ({ ...s, skipBefore: null })); }}>Remove date</Btn>}
        </div>
        <div style={{ fontSize: 11.5, color: COLORS.dim, marginBottom: 16 }}>
          Trades closed before this date are left out of the Journal and Stats (they’re still on the Dashboard). Nothing is deleted. Remove the date to bring them back.
        </div>

        <div style={{ ...sectionLabel, fontSize: 10.5, marginBottom: 6 }}>Account sizes</div>
        <div style={{ fontSize: 11.5, color: COLORS.dim, marginBottom: 8 }}>Used for risk % (and position size on the Positions page later).</div>
        {accounts.length === 0 && <div style={{ fontSize: 12, color: COLORS.dim }}>No accounts yet.</div>}
        {accounts.map((a) => (
          <div key={a} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 12.5 }}>
            <span style={{ width: 110, color: COLORS.muted }}>{a}</span>
            <span style={{ color: COLORS.dim }}>$</span>
            <DraftText multiline={false} value={store.accountSizes[a] != null ? String(store.accountSizes[a]) : ''}
              onSave={(v) => store.setAccountSize(a, v.replace(/[$,\s]/g, ''))} placeholder="e.g. 25000"
              style={{ width: 130, fontFamily: MONO, padding: '4px 8px' }} />
          </div>
        ))}
      </div>

      {ORDER.map((name) => <ListEditor key={name} name={name} settings={settings} store={store} usage={usage} />)}
    </div>
  );
}
