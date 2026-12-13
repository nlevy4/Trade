// Review page for one trade: header numbers, fills, then Context / Setup /
// Execution, with a bottom bar to mark it reviewed, skip it, or jump on.
import { useMemo, useState } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight } from 'lucide-react';
import { COLORS, MONO } from '../theme.js';
import {
  HOLD_TYPES, SETUP_TYPES, TRADE_STYLES, tacticFor, tradeStyleOf, LIST_META, canMarkReviewed, comboSetup, findItem, itemLabel, newItem, holdTypeOf, riskOf,
} from '../lib/journal.js';
import {
  AddNew, Btn, Chip, DraftText, HoldPicker, HoldTag, StatusBadge, accountName, fmtShort, holdLabel, inputStyle, money, panel,
  pct, plainMoney, pnlColor, price, rMult, sectionLabel, sideLabel,
} from './ui.jsx';

const GRADES = ['A', 'B', 'C', 'D', 'F'];
const PLAN = [{ id: 'yes', label: 'Yes' }, { id: 'partly', label: 'Partly' }, { id: 'no', label: 'No' }];
const visible = (list) => list.filter((i) => !i.hidden);

function Section({ n, title, children }) {
  return (
    <div style={{ ...panel, padding: 16, marginBottom: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 12 }}><span style={{ color: COLORS.dim, marginRight: 6 }}>{n}</span>{title}</div>
      {children}
    </div>
  );
}

function Field({ label, children, hint }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ ...sectionLabel, fontSize: 10.5, marginBottom: 7 }}>{label}{hint && <span style={{ textTransform: 'none', letterSpacing: 0, marginLeft: 8 }}>{hint}</span>}</div>
      {children}
    </div>
  );
}

const chipRow = { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' };

// Single-select chips from a list, plus "+ New".
function SinglePick({ list, settings, value, onPick, onAddItem }) {
  const items = settings.lists[list];
  const current = value ? findItem(settings, list, value) : null;
  return (
    <div style={chipRow}>
      {visible(items).map((i) => <Chip key={i.id} active={value === i.id} onClick={() => onPick(value === i.id ? null : i.id)}>{itemLabel(list, i)}</Chip>)}
      {current && current.hidden && <Chip active onClick={() => onPick(null)}>{itemLabel(list, current)} (hidden)</Chip>}
      <AddNew onAdd={(label) => onAddItem(list, newItem(list, label), true)} />
    </div>
  );
}

// Multi-select chips from a list, plus "+ New".
function MultiPick({ list, settings, values = [], onChange, onAddItem }) {
  const items = settings.lists[list];
  const toggle = (id) => onChange(values.includes(id) ? values.filter((v) => v !== id) : [...values, id]);
  const hiddenSelected = items.filter((i) => i.hidden && values.includes(i.id));
  return (
    <div style={chipRow}>
      {visible(items).map((i) => <Chip key={i.id} active={values.includes(i.id)} onClick={() => toggle(i.id)}>{itemLabel(list, i)}</Chip>)}
      {hiddenSelected.map((i) => <Chip key={i.id} active onClick={() => toggle(i.id)}>{i.label} (hidden)</Chip>)}
      <AddNew onAdd={(label) => onAddItem(list, newItem(list, label), true)} />
    </div>
  );
}

// A setup chip with a tiny × in its top-right corner on hover to delete the
// setup from your list (asks first).
function SetupChip({ item, active, onToggle, onDelete }) {
  const [hover, setHover] = useState(false);
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <Chip active={active} onClick={onToggle}>{item.label}</Chip>
      {onDelete && hover && (
        <button onClick={(e) => { e.stopPropagation(); onDelete(item); }} title={`Delete “${item.label}”`} aria-label={`Delete ${item.label}`}
          style={{ position: 'absolute', top: -6, right: -6, width: 15, height: 15, borderRadius: '50%', border: `1px solid ${COLORS.border}`, background: COLORS.panel2, color: COLORS.muted, fontSize: 10, lineHeight: '12px', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          ×
        </button>
      )}
    </span>
  );
}

function SetupPicker({ settings, values = [], onChange, onAddItem, onEditSetups, onDeleteSetup }) {
  const [type, setType] = useState('combo');
  const [query, setQuery] = useState('');
  const [action, setAction] = useState(null);
  const [level, setLevel] = useState(null);
  const setups = settings.lists.setups;
  const toggle = (id) => onChange(values.includes(id) ? values.filter((v) => v !== id) : [...values, id]);
  const selected = values.map((id) => findItem(settings, 'setups', id)).filter(Boolean);
  const q = query.trim().toLowerCase();
  const shown = visible(setups).filter((s) => (q ? s.label.toLowerCase().includes(q) : (s.type || 'pattern') === type && !s.standalone));
  const standalone = visible(setups).filter((s) => s.type === 'combo' && s.standalone);
  const actionItem = action && findItem(settings, 'actions', action);
  const levelItem = level && findItem(settings, 'levels', level);
  const combo = actionItem && levelItem ? comboSetup(actionItem, levelItem) : null;
  const saved = combo && setups.find((s) => s.id === combo.id || (s.type === 'combo' && s.label.toLowerCase() === combo.label.toLowerCase()));
  const levelGroups = LIST_META.levels.groups;

  return (
    <div>
      <div style={{ ...chipRow, marginBottom: 10, minHeight: 26 }}>
        {selected.length
          ? selected.map((s) => <Chip key={s.id} active onClick={() => toggle(s.id)} title="Remove">{s.label} ×</Chip>)
          : <span style={{ fontSize: 12, color: COLORS.dim }}>No setup picked yet</span>}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        {SETUP_TYPES.map((t) => (
          <Btn key={t.id} small primary={!q && type === t.id} onClick={() => { setType(t.id); setQuery(''); }}>{t.label}</Btn>
        ))}
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search my setups…"
          style={{ ...inputStyle, padding: '3px 8px', fontSize: 12, width: 170 }} />
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <Btn small onClick={onEditSetups}>Edit setups</Btn>
        </span>
      </div>

      {!q && type === 'combo' && (
        <div style={{ background: COLORS.bg, border: `1px solid ${COLORS.border}`, borderRadius: 8, padding: 10, marginBottom: 10 }}>
          <div style={{ fontSize: 11, color: COLORS.dim, marginBottom: 6 }}>Action</div>
          <div style={{ ...chipRow, marginBottom: 10 }}>
            {visible(settings.lists.actions).map((a) => <Chip key={a.id} active={action === a.id} onClick={() => setAction(action === a.id ? null : a.id)}>{a.label}</Chip>)}
          </div>
          {levelGroups.map((g) => {
            const lv = visible(settings.lists.levels).filter((l) => l.group === g);
            const extra = g === 'Other' ? standalone : [];
            if (!lv.length && !extra.length) return null;
            return (
              <div key={g} style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginBottom: 6 }}>
                <div style={{ fontSize: 11, color: COLORS.dim, width: 52, flexShrink: 0 }}>{g}</div>
                <div style={chipRow}>
                  {lv.map((l) => <Chip key={l.id} active={level === l.id} onClick={() => setLevel(level === l.id ? null : l.id)}>{g === 'AVWAP' ? l.label.replace(/^AVWAP /, '') : l.label}</Chip>)}
                  {extra.map((s) => <SetupChip key={s.id} item={s} active={values.includes(s.id)} onToggle={() => toggle(s.id)} onDelete={onDeleteSetup} />)}
                </div>
              </div>
            );
          })}
          {combo && (
            <div style={{ ...chipRow, marginTop: 8 }}>
              <span style={{ fontSize: 11.5, color: COLORS.dim }}>{saved ? 'In My setups:' : 'New combo — tap to add:'}</span>
              {saved
                ? <Chip active={values.includes(saved.id)} onClick={() => toggle(saved.id)}>{saved.label}</Chip>
                : <Chip dashed onClick={() => { onAddItem('setups', combo, false); onChange([...values, combo.id]); }}>{combo.label}</Chip>}
            </div>
          )}
        </div>
      )}

      <div style={chipRow}>
        {shown.map((s) => <SetupChip key={s.id} item={s} active={values.includes(s.id)} onToggle={() => toggle(s.id)} onDelete={s.type === 'none' ? null : onDeleteSetup} />)}
        {!shown.length && <span style={{ fontSize: 12, color: COLORS.dim }}>{q ? 'No setups match.' : 'None saved yet.'}</span>}
        {(q || type === 'pattern' || type === 'catalyst' || type === 'daytrade') && (
          <AddNew label="+ New setup" groups={['Pattern', 'Catalyst', 'Day trade']}
            onAdd={(label, group) => {
              // Same name already saved: pick that one instead of adding a copy.
              const existing = setups.find((s) => s.label.trim().toLowerCase() === label.trim().toLowerCase());
              const item = existing ? { ...existing, hidden: false } : newItem('setups', label, { type: (SETUP_TYPES.find((t) => t.label === group) || SETUP_TYPES[1]).id });
              onAddItem('setups', item, false);
              if (!values.includes(item.id)) onChange([...values, item.id]);
            }} />
        )}
      </div>
    </div>
  );
}

// style 'day' shows the day-trade tactics (1M / 5M); 'swing' the rest.
function TacticPicker({ settings, value, onPick, onAddItem, style = 'swing' }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const groups = style === 'day' ? ['1M', '5M', 'Other'] : LIST_META.tactics.groups;
  const all = visible(settings.lists.tactics).filter((t) => tacticFor(t, style) && (!q || itemLabel('tactics', t).toLowerCase().includes(q)));
  const current = value ? findItem(settings, 'tactics', value) : null;
  return (
    <div>
      <div style={{ ...chipRow, marginBottom: 8 }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tactics…"
          style={{ ...inputStyle, padding: '3px 8px', fontSize: 12, width: 170 }} />
        {current && <span style={{ fontSize: 12, color: COLORS.muted }}>Picked: <b style={{ color: COLORS.text }}>{itemLabel('tactics', current)}</b></span>}
      </div>
      {groups.map((g) => {
        const ts = all.filter((t) => t.group === g);
        if (!ts.length) return null;
        return (
          <div key={g} style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginBottom: 6 }}>
            <div style={{ fontSize: 11, color: COLORS.dim, width: 40, flexShrink: 0 }}>{g}</div>
            <div style={chipRow}>
              {ts.map((t) => <Chip key={t.id} active={value === t.id} onClick={() => onPick(value === t.id ? null : t.id)}>{t.label}</Chip>)}
            </div>
          </div>
        );
      })}
      <div style={{ marginTop: 6 }}>
        <AddNew label="+ New tactic" groups={groups}
          onAdd={(label, group) => onAddItem('tactics', newItem('tactics', label, style === 'day' ? { group, scope: 'day' } : { group }), true)} />
      </div>
    </div>
  );
}

function HeaderStat({ label, value, color, sub }) {
  return (
    <div style={{ minWidth: 86 }}>
      <div style={{ fontSize: 10, color: COLORS.dim, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 3 }}>{label}</div>
      <div style={{ fontFamily: MONO, fontWeight: 700, fontSize: 14, color: color || COLORS.text }}>{value}</div>
      {sub && <div style={{ fontFamily: MONO, fontSize: 11, color: COLORS.dim }}>{sub}</div>}
    </div>
  );
}

export default function ReviewPage({ row, index, total, onPrev, onNext, onBack, onNextToReview, hasNextToReview, settings, store, onEditChoices }) {
  const { trade, entry = {}, entryId, status } = row;
  const e = entry || {};
  const save = (patch) => store.updateEntry(trade, entryId, patch);
  const accountSize = store.accountSizes[accountName(trade.account)];
  const risk = riskOf(trade, e, accountSize);
  const isOpen = trade.status === 'open';
  const style = tradeStyleOf(trade, e);
  const isDay = style === 'day';
  const reviewable = canMarkReviewed(e, trade);

  // Adds a new choice to a list; when select is set the caller's field is
  // updated by the picker's own onPick (single) — here we just store it.
  const deleteSetup = (item) => {
    if (!window.confirm(`Delete “${item.label}” from your setups?

Trades already tagged with it lose that tag. To keep it on old trades, use Hide in Edit choices instead.`)) return;
    store.updateSettings((s) => ({ ...s, lists: { ...s.lists, setups: s.lists.setups.filter((i) => i.id !== item.id) } }));
    if ((e.setups || []).includes(item.id)) save({ setups: e.setups.filter((id) => id !== item.id) });
  };
  const addItem = (list, item, select) => {
    store.updateSettings((s) => {
      const cur = s.lists[list];
      const next = cur.some((i) => i.id === item.id) ? cur.map((i) => (i.id === item.id ? item : i)) : [...cur, item];
      return { ...s, lists: { ...s.lists, [list]: next } };
    });
    if (!select) return;
    if (list === 'market') save({ market: item.id });
    else if (list === 'sector') save({ sector: item.id });
    else if (list === 'tactics') save({ entryTactic: item.id });
    else if (list === 'mistakes') save({ mistakes: [...(e.mistakes || []), item.id] });
  };

  const fills = useMemo(() => trade.fills.map((f, i) => ({ ...f, i })), [trade]);

  return (
    <div style={{ paddingBottom: 70 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <Btn onClick={onBack}>← Back to list</Btn>
        <span style={{ fontSize: 12, color: COLORS.dim, fontFamily: MONO }}>{index + 1} of {total}</span>
        <Btn small onClick={onPrev} disabled={index <= 0} title="Previous trade"><ChevronLeft size={13} style={{ verticalAlign: -2 }} /></Btn>
        <Btn small onClick={onNext} disabled={index >= total - 1} title="Next trade"><ChevronRight size={13} style={{ verticalAlign: -2 }} /></Btn>
      </div>

      <div style={{ ...panel, padding: 16, marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{trade.label}</div>
          <div style={{ fontSize: 12.5, color: COLORS.muted }}>{sideLabel(trade)} · {accountName(trade.account)}</div>
          {isOpen ? <HoldPicker value={holdTypeOf(e)} types={HOLD_TYPES} onChange={(v) => save({ holdType: v })} /> : holdTypeOf(e) && <HoldTag value={holdTypeOf(e)} types={HOLD_TYPES} />}
          <div style={{ marginLeft: 'auto' }}><StatusBadge status={status} grade={e.grade} /></div>
        </div>
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          <HeaderStat label="Qty" value={trade.totalQty} sub={isOpen ? `${trade.openQty} open` : trade.isOption ? 'contracts' : 'shares'} />
          <HeaderStat label="Opened" value={fmtShort(trade.openDate)} sub={trade.closeDate ? `closed ${fmtShort(trade.closeDate)}` : 'still open'} />
          <HeaderStat label="Avg entry" value={price(trade.avgEntry)} />
          <HeaderStat label="Avg exit" value={price(trade.avgExit)} />
          <HeaderStat label={isOpen ? 'Realized P&L' : 'P&L'} value={money(trade.pnl)} color={pnlColor(trade.pnl)} sub={isOpen ? null : pct(trade.pnlPct, 2)} />
          <HeaderStat label="R" value={rMult(risk.r)} color={risk.r == null ? COLORS.dim : pnlColor(risk.r)} />
          <HeaderStat label="Hold" value={holdLabel(trade.holdDays)} sub={isOpen ? 'so far' : null} />
        </div>
        <div style={{ fontSize: 11, color: COLORS.dim, marginTop: 10 }}>
          {trade.fees > 0 ? `P&L is after ${plainMoney(trade.fees)} in fees.` : 'Fees: none recorded (imports don’t include fees), so P&L is before fees.'}
        </div>

        <div style={{ ...sectionLabel, fontSize: 10.5, margin: '16px 0 6px' }}>Fills</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: MONO }}>
            <thead>
              <tr style={{ color: COLORS.dim, textAlign: 'left' }}>
                <th style={{ padding: '4px 8px', fontWeight: 500 }}>Date</th>
                {trade.isSpread && <th style={{ padding: '4px 8px', fontWeight: 500 }}>Leg</th>}
                <th style={{ padding: '4px 8px', fontWeight: 500 }}>Action</th>
                <th style={{ padding: '4px 8px', fontWeight: 500, textAlign: 'right' }}>Qty</th>
                <th style={{ padding: '4px 8px', fontWeight: 500, textAlign: 'right' }}>Price</th>
                <th style={{ padding: '4px 8px', fontWeight: 500, textAlign: 'right' }}>Value</th>
              </tr>
            </thead>
            <tbody>
              {fills.map((f) => (
                <tr key={f.i} style={{ borderTop: `1px solid ${COLORS.border}` }}>
                  <td style={{ padding: '5px 8px' }}>{fmtShort(f.date)}</td>
                  {trade.isSpread && <td style={{ padding: '5px 8px' }}>{f.leg}</td>}
                  <td style={{ padding: '5px 8px', color: f.side === 'buy' ? COLORS.green : COLORS.red }}>
                    {f.side === 'buy' ? 'Buy' : 'Sell'} <span style={{ color: COLORS.dim }}>· {f.kind}</span>
                  </td>
                  <td style={{ padding: '5px 8px', textAlign: 'right' }}>{f.qty}</td>
                  <td style={{ padding: '5px 8px', textAlign: 'right' }}>{price(f.price)}</td>
                  <td style={{ padding: '5px 8px', textAlign: 'right' }}>{plainMoney(f.qty * f.price * trade.mult)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Section n="1" title="Context">
        <Field label="Trade type" hint={e.tradeStyle ? null : isDay ? 'same-day trade' : 'held overnight'}>
          <div style={chipRow}>
            {TRADE_STYLES.map((s) => <Chip key={s.id} active={style === s.id} onClick={() => style !== s.id && save({ tradeStyle: s.id })}>{s.label}</Chip>)}
          </div>
        </Field>
        <Field label="Market">
          <SinglePick list="market" settings={settings} value={e.market} onPick={(v) => save({ market: v })} onAddItem={addItem} />
        </Field>
        <Field label="Sector">
          <SinglePick list="sector" settings={settings} value={e.sector} onPick={(v) => save({ sector: v })} onAddItem={addItem} />
        </Field>
      </Section>

      {isDay ? (
      <Section n="2" title="Entry">
        <Field label="Entry tactic">
          <TacticPicker key="day" style="day" settings={settings} value={e.entryTactic} onPick={(v) => save({ entryTactic: v })} onAddItem={addItem} />
        </Field>
        <Field label="Entry note">
          <DraftText value={e.entryNote} onSave={(v) => save({ entryNote: v })} placeholder="What did you see? Why this entry?" />
        </Field>
      </Section>
      ) : (
      <Section n="2" title="Setup">
        <Field label="Setup" hint="pick one or more">
          <SetupPicker settings={settings} values={e.setups || []} onChange={(v) => save({ setups: v })} onAddItem={addItem}
            onEditSetups={() => onEditChoices('setups')} onDeleteSetup={deleteSetup} />
        </Field>
        <Field label="Entry tactic">
          <TacticPicker key="swing" style="swing" settings={settings} value={e.entryTactic} onPick={(v) => save({ entryTactic: v })} onAddItem={addItem} />
        </Field>
        <Field label="Order plan">
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11.5, color: COLORS.muted }}>
              Initial stop<br />
              <DraftText multiline={false} value={e.initialStop ?? ''} onSave={(v) => save({ initialStop: v.trim() })} placeholder={trade.isSpread ? 'spread price' : 'price'} style={{ width: 110, fontFamily: MONO, marginTop: 4 }} />
            </label>
            <label style={{ fontSize: 11.5, color: COLORS.muted }}>
              Current stop<br />
              <DraftText multiline={false} value={e.currentStop ?? ''} onSave={(v) => save({ currentStop: v.trim() })} placeholder="price" style={{ width: 110, fontFamily: MONO, marginTop: 4 }} />
            </label>
            <HeaderStat label="Risk $" value={risk.riskDollars == null ? '-' : plainMoney(risk.riskDollars)} />
            <HeaderStat label="Risk %" value={risk.riskPct == null ? '-' : `${(risk.riskPct * 100).toFixed(2)}%`}
              sub={risk.riskDollars != null && !accountSize ? 'set account size' : null} />
            <HeaderStat label="R" value={rMult(risk.r)} color={risk.r == null ? COLORS.dim : pnlColor(risk.r)} />
          </div>
          {risk.stop == null && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', color: COLORS.amber, fontSize: 12, marginTop: 10 }}>
              <AlertCircle size={13} /> No stop set — risk and R can’t be worked out.
            </div>
          )}
          {risk.riskDollars != null && !accountSize && (
            <div style={{ fontSize: 11.5, color: COLORS.dim, marginTop: 8 }}>
              Risk % needs the {accountName(trade.account)} account size — <button onClick={() => onEditChoices('settings')} style={{ background: 'none', border: 'none', color: COLORS.muted, textDecoration: 'underline', cursor: 'pointer', padding: 0, fontSize: 11.5 }}>set it in Edit choices</button>.
            </div>
          )}
          <div style={{ fontSize: 11, color: COLORS.dim, marginTop: 8 }}>
            Risk $ = |avg entry − initial stop| × {trade.totalQty}{trade.mult === 100 ? ' × 100' : ''}. R = P&amp;L ÷ risk $.
          </div>
        </Field>
        <Field label="Entry note">
          <DraftText value={e.entryNote} onSave={(v) => save({ entryNote: v })} placeholder="Why did you take it? What was the plan?" />
        </Field>
      </Section>
      )}

      <Section n="3" title="Execution">
        <Field label="Grade">
          <div style={chipRow}>
            {GRADES.map((g) => <Chip key={g} active={e.grade === g} onClick={() => save({ grade: e.grade === g ? null : g })}>{g}</Chip>)}
          </div>
        </Field>
        <Field label="Followed the plan">
          <div style={chipRow}>
            {PLAN.map((p) => <Chip key={p.id} active={e.followedPlan === p.id} onClick={() => save({ followedPlan: e.followedPlan === p.id ? null : p.id })}>{p.label}</Chip>)}
          </div>
        </Field>
        <Field label="Mistakes">
          <MultiPick list="mistakes" settings={settings} values={e.mistakes} onChange={(v) => save({ mistakes: v })} onAddItem={addItem} />
        </Field>
        <Field label="Exit note">
          <DraftText value={e.exitNote} onSave={(v) => save({ exitNote: v })} placeholder="How did you manage and exit it? What would you do differently?" />
        </Field>
      </Section>

      <div style={{ position: 'sticky', bottom: 0, background: COLORS.bg, borderTop: `1px solid ${COLORS.border}`, padding: '10px 0', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', zIndex: 5 }}>
        {isOpen ? (
          <span style={{ fontSize: 12, color: COLORS.dim }}>Still open — it joins the review queue once it’s closed. Your notes save as you go.</span>
        ) : (
          <>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: reviewable || status === 'reviewed' ? 'pointer' : 'default', opacity: reviewable || status === 'reviewed' ? 1 : 0.5 }}
              title={reviewable ? '' : isDay ? 'Pick a grade and an entry tactic first' : 'Pick a grade and at least one setup first'}>
              <input type="checkbox" checked={status === 'reviewed'} disabled={!reviewable && status !== 'reviewed'}
                onChange={(ev) => save({ status: ev.target.checked ? 'reviewed' : 'to_review' })} />
              Reviewed
            </label>
            {!reviewable && status !== 'reviewed' && <span style={{ fontSize: 11.5, color: COLORS.dim }}>{isDay ? 'needs a grade and an entry tactic' : 'needs a grade and a setup'}</span>}
            <Btn onClick={() => save({ status: status === 'skipped' ? 'to_review' : 'skipped' })}>{status === 'skipped' ? 'Unskip' : 'Skip'}</Btn>
          </>
        )}
        <span style={{ marginLeft: 'auto' }} />
        <Btn primary onClick={onNextToReview} disabled={!hasNextToReview}>Next to review →</Btn>
      </div>
    </div>
  );
}
