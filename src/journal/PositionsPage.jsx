// Positions: every open position with its size, cost, stop and the risk at
// that stop, as a percent of the account. No live prices, so no live P/L —
// everything here comes from your imported fills and the stops you set.
import { useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { COLORS, MONO } from '../theme.js';
import { HOLD_TYPES, holdTypeOf, positionMetrics } from '../lib/journal.js';
import { Btn, Chip, DraftText, HoldMenu, HoldTag, accountName, fmtShort, panel, plainMoney, price, sideLabel } from './ui.jsx';

const pctCell = (v, digits = 2) => (v == null ? '-' : `${v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(digits)}%`);
const daysSince = (iso) => {
  if (!iso) return null;
  const a = new Date(`${iso}T12:00:00`); const b = new Date(); b.setHours(12, 0, 0, 0);
  return Math.max(0, Math.round((b - a) / 86400000));
};
const ACCT_KEY = 'positions-account';
const FILTERS = [{ id: 'all', label: 'All' }, { id: null, label: 'Active' }, ...HOLD_TYPES];

export default function PositionsPage({ rows, store, onOpen, onEditChoices }) {
  const [filter, setFilter] = useState('all');
  const [acctPick, setAcctPick] = useState(() => { try { return localStorage.getItem(ACCT_KEY) || ''; } catch { return ''; } });
  const allOpen = useMemo(() => rows.filter((r) => r.trade.status === 'open'), [rows]);
  // One account at a time (Individual / Roth IRA) so Size and Risk totals
  // are percents of a single account.
  const accounts = useMemo(() => [...new Set(allOpen.map((r) => accountName(r.trade.account)))].sort(), [allOpen]);
  const acct = accounts.includes(acctPick) ? acctPick : accounts.includes('Individual') ? 'Individual' : accounts[0];
  const pickAcct = (a) => { setAcctPick(a); try { localStorage.setItem(ACCT_KEY, a); } catch { /* view preference */ } };
  const open = useMemo(() => allOpen.filter((r) => accountName(r.trade.account) === acct), [allOpen, acct]);
  const multiAccount = false;
  const order = (r) => [null, ...HOLD_TYPES.map((h) => h.id)].indexOf(holdTypeOf(r.entry));
  const shown = useMemo(() => open
    .filter((r) => filter === 'all' || holdTypeOf(r.entry) === filter)
    .map((r) => ({ ...r, m: positionMetrics(r.trade, r.entry, store.accountSizes[accountName(r.trade.account)]) }))
    .sort((a, b) => order(a) - order(b) || (b.m.basis || 0) - (a.m.basis || 0)),
  [open, filter, store.accountSizes]); // eslint-disable-line react-hooks/exhaustive-deps
  const ids = shown.map((r) => r.trade.id);
  const missingSize = shown.some((r) => r.m.sizePct == null);
  const total = shown.reduce((t, r) => ({
    size: t.size + (r.m.sizePct || 0),
    risk: t.risk + (r.m.riskPct || 0),
    noStop: t.noStop + (r.m.stop == null ? 1 : 0),
  }), { size: 0, risk: 0, noStop: 0 });
  const countFor = (id) => (id === 'all' ? open.length : open.filter((r) => holdTypeOf(r.entry) === id).length);

  const cols = `minmax(170px,2fr) ${multiAccount ? '90px ' : ''}70px 70px 64px 86px 52px 104px 70px`;
  const head = { fontSize: 10.5, letterSpacing: 0.6, textTransform: 'uppercase', color: COLORS.dim, fontWeight: 600 };
  const R = { textAlign: 'right' };
  const num = { fontFamily: MONO, textAlign: 'right' };

  return (
    <div>
      <div style={{ ...panel, padding: '16px 18px', maxWidth: 1200, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 22, fontWeight: 800 }}>Positions</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: COLORS.dim }}>{open.length} open</div>
          {accounts.length > 1 && (
            <div style={{ display: 'flex', alignSelf: 'center', background: COLORS.bg, border: `1px solid ${COLORS.border}`, borderRadius: 8, padding: 3, gap: 2, marginLeft: 6 }}>
              {accounts.map((a) => (
                <button key={a} onClick={() => pickAcct(a)}
                  style={{ background: acct === a ? COLORS.text : 'none', color: acct === a ? COLORS.bg : COLORS.muted, border: 'none', borderRadius: 6, padding: '4px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                  {a} <span style={{ opacity: 0.7, fontFamily: MONO }}>{allOpen.filter((r) => accountName(r.trade.account) === a).length}</span>
                </button>
              ))}
            </div>
          )}
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {FILTERS.map((f) => {
              const n = countFor(f.id);
              if (f.id !== 'all' && !n) return null;
              return <Chip key={f.id || 'active'} active={filter === f.id} onClick={() => setFilter(f.id)}>{f.label} {n}</Chip>;
            })}
          </div>
        </div>
        <div style={{ fontSize: 11.5, color: COLORS.dim, margin: '4px 0 14px' }}>
          From your imported trades · size and risk as a percent of the account · no live prices
        </div>

        {open.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: COLORS.dim, fontSize: 13 }}>No open positions.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: multiAccount ? 780 : 690 }}>
              <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 10, padding: '0 8px 8px', borderBottom: `1px solid ${COLORS.border}` }}>
                <span style={head}>Position</span>
                {multiAccount && <span style={head}>Account</span>}
                <span style={head}>Side</span>
                <span style={{ ...head, ...R }}>Qty</span>
                <span style={{ ...head, ...R }}>Size</span>
                <span style={{ ...head, ...R }}>Cost</span>
                <span style={{ ...head, ...R }}>Held</span>
                <span style={{ ...head, ...R }}>Stop</span>
                <span style={{ ...head, ...R }}>Risk</span>
              </div>

              {shown.map((r) => {
                const { trade, entry, m } = r;
                const short = trade.side === 'short';
                const stopColor = m.stop == null ? COLORS.dim : m.locked ? COLORS.green : COLORS.amber;
                const held = daysSince(trade.openDate);
                return (
                  <div key={trade.id} role="button" onClick={() => onOpen(trade.id, ids)}
                    style={{ display: 'grid', gridTemplateColumns: cols, gap: 10, alignItems: 'center', padding: '9px 8px', borderBottom: `1px solid ${COLORS.border}`, cursor: 'pointer', fontSize: 13 }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = COLORS.panel2; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}>
                    <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={trade.label}>{trade.label}</span>
                      {m.stop == null && <span title="No stop set"><AlertCircle size={13} color={COLORS.amber} /></span>}
                      <HoldTag value={holdTypeOf(entry)} types={HOLD_TYPES} />
                      <span style={{ marginLeft: 'auto' }}><HoldMenu value={holdTypeOf(entry)} types={HOLD_TYPES} onChange={(v) => store.updateEntry(trade, r.entryId, { holdType: v })} /></span>
                    </div>
                    {multiAccount && <span style={{ fontSize: 12, color: COLORS.muted }}>{accountName(trade.account)}</span>}
                    <span style={{ color: short ? COLORS.red : COLORS.green, fontWeight: 600, fontSize: 12.5 }}>{trade.isSpread ? sideLabel(trade).replace(' spread', '') : short ? 'Short' : 'Long'}</span>
                    <span style={{ ...num, color: COLORS.muted }}>{trade.openQty}</span>
                    <span style={num} title={m.basis != null ? `Cost basis ${plainMoney(m.basis)}` : ''}>{pctCell(m.sizePct, 1)}</span>
                    <span style={{ ...num, color: COLORS.muted }}>{m.cost != null ? `$${price(m.cost)}` : '-'}</span>
                    <span style={{ ...num, color: COLORS.muted, fontSize: 12 }} title={`Opened ${fmtShort(trade.openDate)}`}>{held == null ? '-' : `${held}d`}</span>
                    <span style={{ display: 'flex', justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
                      <DraftText multiline={false} value={entry?.currentStop || entry?.initialStop || ''}
                        onSave={(v) => store.updateEntry(trade, r.entryId, { currentStop: v.trim() })} placeholder="add stop"
                        style={{ width: 92, padding: '3px 6px', fontFamily: MONO, textAlign: 'right', color: stopColor, fontWeight: 600, background: 'transparent', borderColor: 'transparent' }} />
                    </span>
                    <span style={{ ...num, color: m.riskPct == null ? COLORS.dim : m.riskPct < 0 ? COLORS.red : COLORS.green, fontWeight: 600 }}
                      title={m.riskDollars != null ? `Loss at stop ${plainMoney(m.riskDollars)}` : 'No stop'}>
                      {m.riskPct == null ? (m.riskDollars === 0 ? '0%' : '-') : m.riskPct === 0 ? '0%' : pctCell(m.riskPct)}
                    </span>
                  </div>
                );
              })}

              <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 10, alignItems: 'center', padding: '12px 8px 4px', fontSize: 13.5, fontWeight: 700 }}>
                <span>Total{total.noStop > 0 && <span style={{ fontSize: 11.5, fontWeight: 500, color: COLORS.amber }}> · {total.noStop} without a stop</span>}</span>
                {multiAccount && <span />}
                <span /><span />
                <span style={num}>{pctCell(total.size, 1)}</span>
                <span /><span /><span />
                <span style={{ ...num, color: total.risk < 0 ? COLORS.red : COLORS.green }}>{total.risk === 0 ? '0%' : pctCell(total.risk)}</span>
              </div>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 12, fontSize: 11, color: COLORS.dim }}>
          <span>Size: cost basis ÷ account · Stop: <span style={{ color: COLORS.green }}>green</span> locks in profit, <span style={{ color: COLORS.amber }}>amber</span> doesn’t · Risk: the loss if the stops hit · Click a stop to edit it</span>
          {missingSize && <Btn small style={{ marginLeft: 'auto' }} onClick={onEditChoices}>Set account size for Size and Risk %</Btn>}
        </div>
      </div>
    </div>
  );
}
