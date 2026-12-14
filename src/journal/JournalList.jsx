// Journal list: open positions pinned on top, then closed trades grouped by
// the day they closed (newest first), with filters and day notes.
import { useMemo, useState } from 'react';
import { AlertCircle, ChevronDown, ChevronRight, StickyNote } from 'lucide-react';
import { COLORS, MONO } from '../theme.js';
import { HOLD_TYPES, findItem, holdTypeOf, itemLabel, riskOf, tradeStyleOf } from '../lib/journal.js';
import {
  Btn, Chip, DraftText, HOLD_COLORS, HoldMenu, HoldTag, StatusBadge, accountName, fmtDay, inputStyle, money, panel, pct, pnlColor,
  price, rMult, sectionLabel, sideLabel,
} from './ui.jsx';

const DAYS_PER_PAGE = 14;
export const EMPTY_FILTERS = { status: 'all', account: 'all', from: '', to: '', setup: 'all', mistake: 'all' };
// The Journal opens on the review queue.
export const DEFAULT_FILTERS = { ...EMPTY_FILTERS, status: 'to_review' };
const GRID = 'minmax(150px,1.5fr) minmax(110px,1.5fr) minmax(70px,0.9fr) 112px 58px 62px 104px';

// Applies the list filters. Returns { open, closed } rows; closed is sorted
// newest close first — the same order the review page steps through.
export function filterRows(rows, f) {
  const acct = (r) => f.account === 'all' || accountName(r.trade.account) === f.account;
  const open = rows.filter((r) => r.trade.status === 'open' && acct(r))
    .sort((a, b) => (a.trade.openDate < b.trade.openDate ? 1 : -1));
  const closed = rows.filter((r) => {
    // Trades before the journal start date aren't journaled; they stay on the Dashboard only.
    if (r.trade.status !== 'closed' || r.status === 'old' || !acct(r)) return false;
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
  const isDay = tradeStyleOf(trade, entry) === 'day';
  return (
    <div onClick={onOpen} role="button"
      style={{ display: 'grid', gridTemplateColumns: GRID, gap: 10, alignItems: 'center', padding: '8px 12px', borderTop: `1px solid ${COLORS.border}`, cursor: 'pointer', fontSize: 12.5 }}
      onMouseEnter={(e) => { e.currentTarget.style.background = COLORS.panel2; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}>
      <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={trade.label}>{trade.label}</div>
          <div style={{ fontSize: 11, color: COLORS.dim }}>
            {sideLabel(trade)} · {accountName(trade.account)}{isOpen ? ` · ${trade.openQty} open` : ''}
          </div>
          {!isOpen && holdTypeOf(entry) && <div style={{ marginTop: 4 }}><HoldTag value={holdTypeOf(entry)} types={HOLD_TYPES} /></div>}
        </div>
        {isOpen && onHoldType && <HoldMenu value={holdTypeOf(entry)} types={HOLD_TYPES} onChange={(v) => onHoldType(row, v)} />}
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', minWidth: 0 }}>
        {setups.length ? setups.map((s) => <Chip key={s.id}>{s.label}</Chip>) : isDay ? <span style={{ fontSize: 11, color: COLORS.dim, border: `1px dashed ${COLORS.border}`, borderRadius: 999, padding: '1px 8px' }}>Day trade</span> : <span style={{ color: COLORS.dim }}>-</span>}
      </div>
      <div style={{ color: tactic ? COLORS.text : COLORS.dim, fontSize: 12 }}>{tactic ? itemLabel('tactics', tactic) : '-'}</div>
      <div style={{ fontFamily: MONO, textAlign: 'right' }}>
        <div style={{ color: pnlColor(trade.pnl), fontWeight: 700 }}>{money(trade.pnl)}</div>
        <div style={{ fontSize: 11, color: COLORS.dim }}>{isOpen ? 'realized' : pct(trade.pnlPct)}</div>
      </div>
      <div style={{ fontFamily: MONO, textAlign: 'right', color: r == null ? COLORS.dim : pnlColor(r) }}>{rMult(r)}</div>
      <div style={{ fontFamily: MONO, textAlign: 'right', color: stop ? COLORS.text : isDay ? COLORS.dim : COLORS.amber }} title={stop || isDay ? '' : 'No stop set'}>
        {stop ? price(Number(stop)) : isDay ? '-' : <AlertCircle size={12} />}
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

// Which days are minimized. mode 'closed' = collapse all by default; flip
// holds the days toggled away from that default. Saved as a view preference.
const DAYS_UI_KEY = 'journal-collapsed-days';
const readDaysUi = () => { try { const v = JSON.parse(localStorage.getItem(DAYS_UI_KEY)); return v && v.flip ? v : { mode: 'open', flip: {} }; } catch { return { mode: 'open', flip: {} }; } };

function DayGroup({ day, rows, note, onNote, settings, accountSizes, onOpenRow, collapsed, onToggle }) {
  const [editing, setEditing] = useState(false);
  const pnl = rows.reduce((s, r) => s + r.trade.pnl, 0);
  const toReview = rows.filter((r) => r.status === 'to_review').length;
  const wins = rows.filter((r) => r.trade.pnl > 0).length;
  const symbols = [...new Set(rows.map((r) => r.trade.root || r.trade.symbol))].join(', ');
  const Chev = collapsed ? ChevronRight : ChevronDown;
  return (
    <div style={{ ...panel, marginBottom: collapsed ? 6 : 12, overflow: 'hidden' }}>
      <div onClick={onToggle} title={collapsed ? 'Expand day' : 'Minimize day'}
        style={{ display: 'flex', alignItems: 'center', gap: 12, padding: collapsed ? '7px 12px' : '10px 12px', cursor: 'pointer', userSelect: 'none' }}>
        <Chev size={14} color={COLORS.dim} style={{ flexShrink: 0, marginRight: -6 }} />
        <div style={{ fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap' }}>{fmtDay(day)}</div>
        <div style={{ fontSize: 11.5, color: COLORS.dim, whiteSpace: 'nowrap' }}>
          {rows.length} trade{rows.length === 1 ? '' : 's'}{collapsed && ` · ${wins}W ${rows.length - wins}L`}
          {toReview > 0 && <span style={{ color: COLORS.amber }}> · {toReview} to review</span>}
        </div>
        {collapsed && <div style={{ fontSize: 11.5, color: COLORS.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: '0 1 auto' }}>{symbols}</div>}
        <div style={{ marginLeft: 'auto', fontFamily: MONO, fontWeight: 700, color: pnlColor(pnl), whiteSpace: 'nowrap' }}>{money(pnl)}</div>
        <button onClick={(e) => { e.stopPropagation(); if (collapsed) onToggle(); setEditing((v) => (collapsed ? true : !v)); }} title={note ? 'Edit day note' : 'Add a day note'}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: note ? COLORS.amber : COLORS.dim, padding: 2, display: 'flex' }}>
          <StickyNote size={14} />
        </button>
      </div>
      {!collapsed && (editing || note) && (
        <div style={{ padding: '0 12px 10px' }}>
          {editing
            ? <DraftText value={note} onSave={onNote} placeholder="How did the day go? Market, mindset, lessons…" rows={2} />
            : <div onClick={() => setEditing(true)} style={{ fontSize: 12, color: COLORS.muted, lineHeight: 1.5, whiteSpace: 'pre-wrap', cursor: 'text' }}>{note}</div>}
        </div>
      )}
      {!collapsed && rows.map((r) => <TradeRow key={r.trade.id} row={r} settings={settings} accountSizes={accountSizes} onOpen={() => onOpenRow(r)} />)}
    </div>
  );
}

// Open positions as a compact tabbed strip: Active trades get full rows (the
// day-to-day focus); long-term and bag holds are small tiles so they don't
// push the journal down. Tab and collapsed state are remembered.
const OPEN_UI_KEY = 'journal-open-ui';
const readOpenUi = () => { try { return JSON.parse(localStorage.getItem(OPEN_UI_KEY)) || {}; } catch { return {}; } };

function HoldTile({ row, color, onOpen, onHoldType }) {
  const { trade, entry } = row;
  return (
    <div role="button" onClick={onOpen} title={`${trade.label} · opened ${trade.openDate}`}
      style={{ display: 'flex', alignItems: 'center', gap: 6, background: COLORS.bg, border: `1px solid ${COLORS.border}`, borderLeft: `3px solid ${color}`, borderRadius: 7, padding: '6px 6px 6px 9px', cursor: 'pointer', minWidth: 0 }}
      onMouseEnter={(e) => { e.currentTarget.style.background = COLORS.panel2; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = COLORS.bg; }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 700, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{trade.label}</div>
        <div style={{ fontSize: 10.5, color: COLORS.dim, fontFamily: MONO, whiteSpace: 'nowrap' }}>
          {trade.openQty} · {trade.holdDays}d{trade.account ? ` · ${accountName(trade.account)}` : ''}
        </div>
      </div>
      <HoldMenu value={holdTypeOf(entry)} types={HOLD_TYPES} onChange={(v) => onHoldType(row, v)} />
    </div>
  );
}

function OpenPositions({ groups, total, settings, accountSizes, onOpenRow, onHoldType }) {
  const [ui, setUi] = useState(readOpenUi);
  const update = (patch) => {
    const next = { ...ui, ...patch };
    setUi(next);
    try { localStorage.setItem(OPEN_UI_KEY, JSON.stringify(next)); } catch { /* just a view preference */ }
  };
  // Default to the first tab that has positions.
  const tabId = groups.some((g) => (g.id || 'active') === ui.tab && g.rows.length) ? ui.tab : (groups.find((g) => g.rows.length).id || 'active');
  const current = groups.find((g) => (g.id || 'active') === tabId);
  const collapsed = !!ui.collapsed;
  const color = (g) => (g.id ? HOLD_COLORS[g.id] : COLORS.text);
  return (
    <div style={{ ...panel, marginBottom: 18, overflow: 'visible' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', flexWrap: 'wrap' }}>
        <button onClick={() => update({ collapsed: !collapsed })} title={collapsed ? 'Show open positions' : 'Hide open positions'}
          style={{ background: 'none', border: 'none', color: COLORS.dim, cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          <span style={sectionLabel}>Open</span>
          <span style={{ fontFamily: MONO, fontSize: 11.5, color: COLORS.muted }}>{total}</span>
        </button>
        <div style={{ display: 'inline-flex', background: COLORS.bg, border: `1px solid ${COLORS.border}`, borderRadius: 8, padding: 2, gap: 2 }}>
          {groups.map((g) => {
            const id = g.id || 'active';
            const on = !collapsed && id === tabId;
            const empty = !g.rows.length;
            return (
              <button key={id} disabled={empty} onClick={() => update({ tab: id, collapsed: false })}
                style={{ display: 'flex', alignItems: 'center', gap: 6, background: on ? COLORS.panel2 : 'none', border: 'none', borderRadius: 6, padding: '4px 10px', fontSize: 12, fontWeight: on ? 700 : 500, color: empty ? COLORS.dim : on ? COLORS.text : COLORS.muted, cursor: empty ? 'default' : 'pointer', opacity: empty ? 0.5 : 1 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: color(g), opacity: g.id ? 1 : 0.6 }} />
                {g.id ? g.label : 'Active'}
                <span style={{ fontFamily: MONO, fontSize: 11, color: COLORS.dim }}>{g.rows.length}</span>
              </button>
            );
          })}
        </div>
      </div>
      {!collapsed && current && (current.id ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 6, padding: '2px 10px 10px' }}>
          {current.rows.map((r) => <HoldTile key={r.trade.id} row={r} color={color(current)} onOpen={() => onOpenRow(r)} onHoldType={onHoldType} />)}
        </div>
      ) : (
        <div>
          {current.rows.map((r) => (
            <TradeRow key={r.trade.id} row={r} settings={settings} accountSizes={accountSizes} onOpen={() => onOpenRow(r)} onHoldType={onHoldType} />
          ))}
        </div>
      ))}
    </div>
  );
}

const firstOfMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };

export default function JournalList({ rows, settings, store, accounts, filters, setFilters, onOpen, onEditChoices }) {
  const [daysShown, setDaysShown] = useState(DAYS_PER_PAGE);
  const [cutoff, setCutoff] = useState(firstOfMonth);
  const [daysUi, setDaysUi] = useState(readDaysUi);
  const saveDaysUi = (next) => { setDaysUi(next); try { localStorage.setItem(DAYS_UI_KEY, JSON.stringify(next)); } catch { /* view preference */ } };
  const isCollapsed = (day) => (daysUi.mode === 'closed') !== !!daysUi.flip[day];
  const toggleDay = (day) => { const flip = { ...daysUi.flip }; if (flip[day]) delete flip[day]; else flip[day] = true; saveDaysUi({ ...daysUi, flip }); };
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
    return groups;
  }, [open]);
  const openIds = useMemo(() => openGroups.flatMap((g) => g.rows.map((r) => r.trade.id)), [openGroups]);
  const set = (patch) => { setFilters({ ...filters, ...patch }); setDaysShown(DAYS_PER_PAGE); };
  const filtered = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);
  const visibleSetups = settings.lists.setups;
  const sel = { ...inputStyle, padding: '4px 6px', fontSize: 12 };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>Journal</div>
        <div style={{ fontSize: 12, color: COLORS.dim }}>
          <span style={{ color: COLORS.amber }}>{counts.to_review} to review</span> · {counts.reviewed} reviewed · {counts.skipped} skipped
          {settings.skipBefore && <> · journaling trades closed from {settings.skipBefore}</>}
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
        {filtered && <Btn small onClick={() => set(DEFAULT_FILTERS)}>Reset filters</Btn>}
      </div>

      {open.length > 0 && (
        <OpenPositions groups={openGroups} total={open.length} settings={settings} accountSizes={store.accountSizes}
          onOpenRow={(r) => onOpen(r.trade.id, openIds)}
          onHoldType={(row, v) => store.updateEntry(row.trade, row.entryId, { holdType: v })} />
      )}

      {days.length === 0 ? (
        <div style={{ ...panel, padding: 30, textAlign: 'center', color: COLORS.dim, fontSize: 13 }}>
          {!rows.length ? 'No trades yet — import trades on the Dashboard first.'
            : filters.status === 'to_review' && JSON.stringify({ ...filters, status: 'all' }) === JSON.stringify(EMPTY_FILTERS) ? 'All caught up — nothing to review. Pick “All statuses” to see reviewed trades.'
            : 'No closed trades match these filters.'}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 2 }}>
            <Btn small onClick={() => saveDaysUi({ mode: daysUi.mode === 'closed' ? 'open' : 'closed', flip: {} })}>
              {daysUi.mode === 'closed' ? 'Expand all days' : 'Minimize all days'}
            </Btn>
          </div>
          <ColumnHeads />
          {days.slice(0, daysShown).map(([day, dayRows]) => (
            <DayGroup key={day} day={day} rows={dayRows} note={store.dayNotes[day] || ''} onNote={(v) => store.setDayNote(day, v)}
              collapsed={isCollapsed(day)} onToggle={() => toggleDay(day)}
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
