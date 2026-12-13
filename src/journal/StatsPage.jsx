// Stats per setup / tactic / mistake / tag / grade, over closed trades,
// filtered by account and close date.
import { useMemo, useState } from 'react';
import { COLORS, MONO } from '../theme.js';
import { STAT_DIMENSIONS, statsBy, tradeStyleOf } from '../lib/journal.js';
import { Btn, accountName, inputStyle, money, panel, pnlColor, rMult } from './ui.jsx';

export default function StatsPage({ rows, settings, accounts }) {
  const [pickedDim, setDim] = useState('setups');
  const [account, setAccount] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // Day trades or swing trades (no combined view); last pick is remembered.
  const [style, setStyleState] = useState(() => { try { return localStorage.getItem('stats-trade-type') === 'day' ? 'day' : 'swing'; } catch (_) { return 'swing'; } });
  const setStyle = (v) => { setStyleState(v); try { localStorage.setItem('stats-trade-type', v); } catch (_) { /* view preference only */ } };

  const scoped = useMemo(() => rows.filter((r) => r.trade.status === 'closed' && r.status !== 'old'
    && (account === 'all' || accountName(r.trade.account) === account)
    && (!from || r.trade.closeDate >= from) && (!to || r.trade.closeDate <= to)
    && (style === 'day') === (tradeStyleOf(r.trade, r.entry) === 'day')), [rows, account, from, to, style]);
  // Day trades are reviewed by entry tactic only, so no Setup breakdown there.
  const dims = style === 'day' ? STAT_DIMENSIONS.filter((d) => d.id !== 'setups') : STAT_DIMENSIONS;
  const dim = dims.some((d) => d.id === pickedDim) ? pickedDim : 'entryTactic';
  const table = useMemo(() => statsBy(scoped, dim, settings), [scoped, dim, settings]);
  const tagged = scoped.filter((r) => r.entry).length;
  const reviewed = scoped.filter((r) => r.status === 'reviewed').length;
  const sel = { ...inputStyle, padding: '4px 6px', fontSize: 12 };
  const th = { padding: '6px 10px', fontWeight: 500, color: COLORS.dim, fontSize: 10.5, textTransform: 'uppercase', letterSpacing: 0.5 };
  const td = { padding: '7px 10px', fontFamily: MONO, textAlign: 'right' };
  const dimLabel = STAT_DIMENSIONS.find((d) => d.id === dim).label;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>Stats</div>
        <div style={{ fontSize: 12, color: COLORS.dim }}>{scoped.length} closed trades · {tagged} with journal entries · {reviewed} reviewed</div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        {dims.map((d) => <Btn key={d.id} small primary={dim === d.id} onClick={() => setDim(d.id)}>{d.label}</Btn>)}
        <span style={{ width: 10 }} />
        <select value={account} onChange={(e) => setAccount(e.target.value)} style={sel} aria-label="Account">
          <option value="all">All accounts</option>
          {accounts.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={style} onChange={(e) => setStyle(e.target.value)} style={sel} aria-label="Trade type">
          <option value="day">Day trades</option>
          <option value="swing">Swing trades</option>
        </select>
        <span style={{ fontSize: 11.5, color: COLORS.dim }}>Closed</span>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={sel} aria-label="From" />
        <span style={{ fontSize: 11.5, color: COLORS.dim }}>to</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={sel} aria-label="To" />
        {(account !== 'all' || from || to) && <Btn small onClick={() => { setAccount('all'); setFrom(''); setTo(''); }}>Clear</Btn>}
      </div>

      <div style={{ ...panel, overflowX: 'auto' }}>
        {table.length === 0 ? (
          <div style={{ padding: 30, textAlign: 'center', color: COLORS.dim, fontSize: 13 }}>
            No closed trades have a {dimLabel.toLowerCase()} yet. Review some trades in the Journal first.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: 'left' }}>{dimLabel}</th>
                <th style={{ ...th, textAlign: 'right' }}>Trades</th>
                <th style={{ ...th, textAlign: 'right' }}>Win rate</th>
                <th style={{ ...th, textAlign: 'right' }}>Avg R</th>
                <th style={{ ...th, textAlign: 'right' }}>Total P&amp;L</th>
                <th style={{ ...th, textAlign: 'right' }}>Avg hold</th>
              </tr>
            </thead>
            <tbody>
              {table.map((r) => (
                <tr key={r.id} style={{ borderTop: `1px solid ${COLORS.border}` }}>
                  <td style={{ padding: '7px 10px', fontWeight: 600 }}>{r.label}</td>
                  <td style={td}>{r.count}</td>
                  <td style={td}>{Math.round(r.winRate * 100)}%</td>
                  <td style={{ ...td, color: r.avgR == null ? COLORS.dim : pnlColor(r.avgR) }}>{rMult(r.avgR)}</td>
                  <td style={{ ...td, color: pnlColor(r.totalPnl), fontWeight: 700 }}>{money(r.totalPnl)}</td>
                  <td style={td}>{r.avgHold < 0.05 ? '0DTE' : `${r.avgHold.toFixed(1)}d`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div style={{ fontSize: 11, color: COLORS.dim, marginTop: 8 }}>
        A trade with several {dimLabel.toLowerCase()}s counts under each. Avg R only uses trades with an initial stop.
      </div>
    </div>
  );
}
