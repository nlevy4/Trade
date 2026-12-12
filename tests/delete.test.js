import { describe, it, expect } from 'vitest';
import { computeRealized, legRemovals, applyRemovals } from '../src/lib/trades.js';

const T = (date, symbol, side, qty, price, account = 'Individual') => ({ date, symbol, desc: '', side, qty, price, account });
const openQty = (trades, symbol) => computeRealized(trades).openPositions
  .filter((p) => p.symbol === symbol).reduce((s, p) => s + (p.isShort ? -p.qty : p.qty), 0);

// The scenario from the spec: one sell of 6 fills against three buy lots and
// shows as a single merged realized row.
const scaleIn = [
  T('2026-11-02', 'CRM', 'buy', 3, 156),
  T('2026-11-03', 'CRM', 'buy', 1, 131),
  T('2026-11-04', 'CRM', 'buy', 6, 85),
  T('2026-11-05', 'CRM', 'sell', 6, 90),
];

describe('deleting a realized trade', () => {
  it('merges a sell that closed several lots into one row with several closing legs', () => {
    const { realized } = computeRealized(scaleIn);
    expect(realized).toHaveLength(1);
    expect(realized[0].qty).toBe(6);
    expect(realized[0].legs.filter((l) => l.role === 'close')).toHaveLength(3);
    expect(realized[0].legs.filter((l) => l.role === 'open')).toHaveLength(3);
  });

  it('removes only the sell by default, leaving all 10 shares open', () => {
    const row = computeRealized(scaleIn).realized[0];
    const after = applyRemovals(scaleIn, legRemovals([row]));
    expect(after.filter((t) => t.side === 'sell')).toHaveLength(0);
    expect(after.filter((t) => t.side === 'buy').map((t) => t.qty)).toEqual([3, 1, 6]);
    expect(openQty(after, 'CRM')).toBe(10);
    expect(computeRealized(after).realized).toHaveLength(0);
  });

  it('"Delete trade and its buys" also removes the matched buy shares', () => {
    const row = computeRealized(scaleIn).realized[0];
    const after = applyRemovals(scaleIn, legRemovals([row], true));
    expect(after).toEqual([T('2026-11-04', 'CRM', 'buy', 4, 85)]);
    expect(openQty(after, 'CRM')).toBe(4);
  });

  it('for a short, removes only the buy-to-close so the short goes back to open', () => {
    const put = 'IREN261127P00010000';
    const trades = [T('2026-11-20', put, 'sell', 2, 0.32), T('2026-11-23', put, 'buy', 2, 0.03)];
    const row = computeRealized(trades).realized[0];
    expect(row.isShort).toBe(true);
    const after = applyRemovals(trades, legRemovals([row]));
    expect(after).toEqual([trades[0]]);
    expect(openQty(after, put)).toBe(-2);
    expect(applyRemovals(trades, legRemovals([row], true))).toEqual([]);
  });

  it('a partial delete trims only the matched qty of a sell shared by two rows', () => {
    // Options rows are never merged, so one sell of 2 against two lots gives two rows.
    const call = 'NVDA261218C00200000';
    const trades = [T('2026-11-02', call, 'buy', 1, 3), T('2026-11-03', call, 'buy', 1, 4), T('2026-11-05', call, 'sell', 2, 5)];
    const rows = computeRealized(trades).realized;
    expect(rows).toHaveLength(2);
    const after = applyRemovals(trades, legRemovals([rows[0]]));
    expect(after.find((t) => t.side === 'sell').qty).toBe(1);
    expect(after.filter((t) => t.side === 'buy')).toHaveLength(2);
  });

  it('deleting a whole day removes every closing leg that day and no buys', () => {
    const trades = [
      T('2026-11-02', 'AAPL', 'buy', 5, 100), T('2026-11-02', 'MSFT', 'buy', 2, 400),
      T('2026-11-05', 'AAPL', 'sell', 5, 105), T('2026-11-05', 'MSFT', 'sell', 2, 390),
    ];
    const day = computeRealized(trades).realized.filter((r) => r.closeDate === '2026-11-05');
    expect(day).toHaveLength(2);
    const after = applyRemovals(trades, legRemovals(day));
    expect(after.every((t) => t.side === 'buy')).toBe(true);
    expect(openQty(after, 'AAPL')).toBe(5);
    expect(openQty(after, 'MSFT')).toBe(2);
  });
});
