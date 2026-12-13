// Journal list: open positions pinned on top, then closed trades grouped by
// the day they closed (newest first), with filters and day notes.
import { useMemo, useState } from 'react';
import { AlertCircle, StickyNote } from 'lucide-react';
import { COLORS, MONO } from '../theme.js';
import { HOLD_TYPES, findItem, holdTypeOf, itemLabel, riskOf } from '../lib/journal.js';
import {
  Btn, Chip, DraftText, HoldPicker, HoldTag, StatusBadge, accountName, fmtDay, inputStyle, money, panel, pct, pnlColor,
  price, rMult, sectionLabel, sideLabel,
} from './ui.jsx';

const DAYS_PER_PAGE = 14;
export const EMPTY_FILTERS = { status: 'all', account: 'all', from: '', to: '', setup: 'all', mistake: 'all' };
const GRID = 'minmax(150px,1.5fr) minmax(110px,1.5fr) minmax(70px,0.9fr) 112px 58px 62px 104px';

// Applies the list filters. Returns { open, closed } rows; closed is sorted
// newest close first — the same order the review page steps through.
export function filterRows(rows, f) {
  const acct = (r) => f.account === 'all' || accountName(r.trade.account) === f.account;
  const open = rows.filter((r) => r.trade.status === 'open' && acct(r))
    .sort((a, b) => (a.trade.openDate < b.trade.openDate ? 1 : -1));
  const closed = rows.filter((r) => {
    if (r.trade.status !== 'closed' || !acct(r)) return false;
    if (f.status !== 'all' && r.status !== f.status) return false;
    if (f.from && r.trade.closeDate < f.from) return false;
    if (f.to && r.trade.closeDate > f.to) return false;
    if (f.setup !== 'all' && !(r.entry?.setups || []).includes(f.setup)) return false;
    if (f.mistake !== 'all' && !(r.entry?.mistakes || []).includes(f.mistake)) return false;
    return true;
  }).sort((a, b) => (a.trade.closeDate < b.trade.closeDate ? 1 : a.trade.closeDate > b.trade.closeDate ? -1
    : a.trade.label.localeCompare(b.trade.label)));
  return { open, closed };
}

function TradeRow({ row, settings, accountSizes, onOpen, onHoldType }) {
  const { trade, entry, status } = row;
  const { r } = riskOf(trade, entry, accountSizes[accountName(trade.account)]);
  const stop = entry?.currentStop || entry?.initialStop;
  const setups = (entry?.setups || []).map((id) => findItem(settings, 'setups', id)).filter(Boolean);
  const tactic = entry?.entryTactic ? findItem(settings, 'tactics', entry.entryTactic) : null;
  const isOpen = trade.status === 'open';
  return (
    <div onClick={onOpen} role="button"
      style={{ display: 'grid', gridTemplateColumns: GRID, gap: 10, alignItems: 'center', padding: '8px 12px', borderTop: `1px solid ${COLORS.border}`, cursor: 'pointer', fontSize: 12.5 }}
      onMouseEnter={(e) => { e.currentTarget.style.background = COLORS.panel2; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={trade.label}>{trade.label}</div>
        <div style={{ fontSize: 11, color: COLORS.dim }}>
          {sideLabel(trade)} · {accountName(trade.account)}{isOpen ? ` · ${trade.openQty} open` : ''}
        </div>
        {isOpen && onHoldType && (
          <div style={{ marginTop: 4 }}><HoldPicker value={holdTypeOf(entry)} types={HOLD_TYPES} onChange={(v) => onHoldType(row, v)} /></div>
        )}
        {!isOpen && holdTypeOf(entry) && <div style={{ marginTop: 4 }}><HoldTag value={holdTypeOf(entry)} types={HOLD_TYPES} /></div>}
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', minWidth: 0 }}>
        {setups.length ? setups.map((s) => <Chip key={s.id}>{s.label}</Chip>) : <span style={{ color: COLORS.dim }}>-</span>}
      </div>
      <div style={{ color: tactic ? COLORS.text : COLORS.dim, fontSize: 12 }}>{tactic ? itemLabel('tactics', tactic) : '-'}</div>
      <div style={{ fontFamily: MONO, textAlign: 'right' }}>
        <div style={{ color: pnlColor(trade.pnl), fontWeight: 700 }}>{money(trade.pnl)}</div>
        <div style={{ fontSize: 11, color: COLORS.dim }}>{isOpen ? 'realized' : pct(trade.pnlPct)}</div>
      </div>
      <div style={{ fontFamily: MONO, textAlign: 'right', color: r == null ? COLORS.dim : pnlColor(r) }}>{rMult(r)}</div>
      <div style={{ fontFamily: MONO, textAlign: 'right', color: stop ? COLORS.text : COLORS.amber }} title={stop ? '' : 'No stop set'}>
        {stop ? price(Number(stop)) : <AlertCircle size={12} />}
      </div>
      <div><StatusBadge status={status} grade={entry?.grade} /></div>
    </div>
  );
}

function ColumnHeads() {
  const h = { fontSize: 10, color: COLORS.dim, textTransform: 'uppercase', letterSpacing: 0.5 };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: GRID, gap: 10, padding: '6px 12px' }}>
      <span style={h}>Trade</span><span style={h}>Setups</span><span style={h}>Tactic</span>
      <span style={{ ...h, textAlign: 'right' }}>P&amp;L</span><span style={{ ...h, textAlign: 'right' }}>R</span>
      <span style={{ ...h, textAlign: 'right' }}>Stop</span><span style={h}>Status</span>
    </div>
  );
}

function DayGroup({ day, rows, note, onNote, settings, accountSizes, onOpenRow }) {
  const [editing, setEditing] = useState(false);
  const pnl = rows.reduce((s, r) => s + r.trade.pnl, 0);
  const toReview = rows.filter((r) => r.status === 'to_review').length;
  return (
    <div style={{ ...panel, marginBottom: 12, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 700, fontSize: 13 }}>{fmtDay(day)}</div>
        <div style={{ fontSize: 11.5, color: COLORS.dim }}>
          {rows.length} trade{rows.length === 1 ? '' : 's'}
          {toReview > 0 && <span style={{ color: COLORS.amber }}> · {toReview} to review</span>}
        </div>
        <div style={{ marginLeft: 'auto', fontFamily: MONO, fontWeight: 700, color: pnlColor(pnl) }}>{money(pnl)}</div>
        <button onClick={() => setEditing((v) => !v)} title={note ? 'Edit day note' : 'Add a day note'}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: note ? COLORS.amber : COLORS.dim, padding: 2, display: 'flex' }}>
          <StickyNote size={14} />
        </button>
      </div>
      {(editing || note) && (
        <div style={{ padding: '0 12px 10px' }}>
          {editing
            ? <DraftText value={note} onSave={onNote} placeholder="How did the day go? Market, mindset, lessons…" rows={2} />
            : <div onClick={() => setEditing(true)} style={{ fontSize: 12, color: COLORS.muted, lineHeight: 1.5, whiteSpace: 'pre-wrap', cursor: 'text' }}>{note}</div>}
        </div>
      )}
      {rows.map((r) => <TradeRow key={r.trade.id} row={r} settings={settings} accountSizes={accountSizes} onOpen={() => onOpenRow(r)} />)}
    </div>
  );
}

const firstOfMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };

export default function JournalList({ rows, settings, store, accounts, filters, setFilters, onOpen, onEditChoices }) {
  const [daysShown, setDaysShown] = useState(DAYS_PER_PAGE);
  const [cutoff, setCutoff] = useState(firstOfMonth);
  const { open, closed } = useMemo(() => filterRows(rows, filters), [rows, filters]);
  const days = useMemo(() => {
    const map = new Map();
    for (const r of closed) {
      if (!map.has(r.trade.closeDate)) map.set(r.trade.closeDate, []);
      map.get(r.trade.closeDate).push(r);
    }
    return [...map.entries()];
  }, [closed]);
  const counts = useMemo(() => {
    const c = { to_review: 0, reviewed: 0, skipped: 0, old: 0 };
    for (const r of rows) if (c[r.status] !== undefined) c[r.status] += 1;
    return c;
  }, [rows]);
  const closedIds = useMemo(() => closed.map((r) => r.trade.id), [closed]);
  // Open positions split into active trades, then long-term holds, then bag
  // holds; the review page steps through them in that same order.
  const openGroups = useMemo(() => {
    const groups = [{ id: null, label: 'Active trades', rows: [] }, ...HOLD_TYPES.map((h) => ({ ...h, rows: [] }))];
    for (const r of open) groups.find((g) => g.id === holdTypeOf(r.entry)).rows.push(r);
    return groups.filter((g) => g.rows.length);
  }, [open]);
  const openIds = useMemo(() => openGroups.flatMap((g) => g.rows.map((r) => r.trade.id)), [openGroups]);
  const set = (patch) => { setFilters({ ...filters, ...patch }); setDaysShown(DAYS_PER_PAGE); };
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);
  const visibleSetups = settings.lists.setups;
  const sel = { ...inputStyle, padding: '4px 6px', fontSize: 12 };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>Journal</div>
        <div style={{ fontSize: 12, color: COLORS.dim }}>
          <span style={{ color: COLORS.amber }}>{counts.to_review} to review</span> · {counts.reviewed} reviewed · {counts.skipped} skipped
          {settings.skipBefore && <> · {counts.old} old (closed before {settings.skipBefore}, not in the review queue)</>}
        </div>
        <div style={{ marginLeft: 'auto' }}><Btn onClick={onEditChoices}>Edit choices</Btn></div>
      </div>

      {!settings.skipBefore && counts.to_review > 25 && (
        <div style={{ ...panel, borderColor: COLORS.amber, padding: '10px 14px', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5 }}>
          <span style={{ color: COLORS.amber, flex: '1 1 260px' }}>
            {counts.to_review} closed trades are waiting for review. Skip the old ones so the queue only holds recent trades.
          </span>
          <span style={{ color: COLORS.muted }}>Skip trades closed before</span>
          <input type="date" value={cutoff} onChange={(e) => setCutoff(e.target.value)} style={sel} />
          <Btn primary disabled={!cutoff} onClick={() => store.updateSettings((s) => ({ ...s, skipBefore: cutoff }))}>Skip older trades</Btn>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <select value={filters.status} onChange={(e) => set({ status: e.target.value })} style={sel} aria-label="Status">
          <option value="all">All statuses</option>
          <option value="to_review">To review</option>
          <option value="reviewed">Reviewed</option>
          <option value="skipped">Skipped</option>
          {settings.skipBefore && <option value="old">Old (before {settings.skipBefore})</option>}
        </select>
        <select value={filters.account} onChange={(e) => set({ account: e.target.value })} style={sel} aria-label="Account">
          <option value="all">All accounts</option>
          {accounts.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <span style={{ fontSize: 11.5, color: COLORS.dim }}>Closed</span>
        <input type="date" value={filters.from} onChange={(e) => set({ from: e.target.value })} style={sel} aria-label="From" />
        <span style={{ fontSize: 11.5, color: COLORS.dim }}>to</span>
        <input type="date" value={filters.to} onChange={(e) => set({ to: e.target.value })} style={sel} aria-label="To" />
        <select value={filters.setup} onChange={(e) => set({ setup: e.target.value })} style={sel} aria-label="Setup">
          <option value="all">Any setup</option>
          {visibleSetups.map((s) => <option key={s.id} value={s.id}>{s.label}{s.hidden ? ' (hidden)' : ''}</option>)}
        </select>
        <select value={filters.mistake} onChange={(e) => set({ mistake: e.target.value })} style={sel} aria-label="Mistake">
          <option value="all">Any mistake</option>
          {settings.lists.mistakes.map((m) => <option key={m.id} value={m.id}>{m.label}{m.hidden ? ' (hidden)' : ''}</option>)}
        </select>
        {filtered && <Btn small onClick={() => set(EMPTY_FILTERS)}>Clear filters</Btn>}
      </div>

      {open.length > 0 && (
        <div style={{ ...panel, marginBottom: 18, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', flexWrap: 'wrap' }}>
            <span style={sectionLabel}>Open positions</span>
            <span style={{ fontSize: 11.5, color: COLORS.dim }}>
              {open.length} open{openGroups.filter((g) => g.id).map((g) => ` · ${g.rows.length} ${g.label.toLowerCase()}`).join('')}
            </span>
          </div>
          {openGroups.map((g) => (
            <div key={g.id || 'active'}>
              {openGroups.length > 1 && (
                <div style={{ padding: '6px 12px', fontSize: 11, color: COLORS.dim, borderTop: `1px solid ${COLORS.border}`, background: COLORS.panel2 }}>
                  {g.label} · {g.rows.length}
                </div>
              )}
              {g.rows.map((r) => (
                <TradeRow key={r.trade.id} row={r} settings={settings} accountSizes={store.accountSizes}
                  onOpen={() => onOpen(r.trade.id, openIds)}
                  onHoldType={(row, v) => store.updateEntry(row.trade, row.entryId, { holdType: v })} />
              ))}
            </div>
          ))}
        </div>
      )}

      {days.length === 0 ? (
        <div style={{ ...panel, padding: 30, textAlign: 'center', color: COLORS.dim, fontSize: 13 }}>
          {rows.length ? 'No closed trades match these filters.' : 'No trades yet — import trades on the Dashboard first.'}
        </div>
      ) : (
        <>
          <ColumnHeads />
          {days.slice(0, daysShown).map(([day, dayRows]) => (
            <DayGroup key={day} day={day} rows={dayRows} note={store.dayNotes[day] || ''} onNote={(v) => store.setDayNote(day, v)}
              settings={settings} accountSizes={store.accountSizes} onOpenRow={(r) => onOpen(r.trade.id, closedIds)} />
          ))}
          {daysShown < days.length && (
            <div style={{ textAlign: 'center', margin: '6px 0 20px' }}>
              <Btn onClick={() => setDaysShown((n) => n + DAYS_PER_PAGE)}>Show more days ({days.length - daysShown} left)</Btn>
            </div>
          )}
        </>
      )}
    </div>
  );
}
