import { describe, it, expect } from 'vitest';
import { computeRealized, parseRobinhoodImport, mergeImportedTrades } from '../src/lib/trades.js';
import {
  buildJournalTrades, linkEntries, saveEntryPatch, tradeStatus, riskOf, canMarkReviewed,
  mergeSettings, comboSetup, findItem, statsBy, itemLabel, holdTypeOf, isDayTrade, tradeStyleOf, tacticFor, foldGambleTactics, pruneDanglingTags, positionMetrics,
} from '../src/lib/journal.js';

const TODAY = '2026-12-12';
const T = (date, symbol, side, qty, price, account = 'Individual') => ({ date, symbol, desc: '', side, qty, price, account });
const build = (rhTrades, extra = {}) => buildJournalTrades({ rhTrades, today: TODAY, ...extra });
const realizedTotal = (rh) => computeRealized(rh).realized.reduce((s, r) => s + r.pnl, 0);
const sum = (trades) => trades.reduce((s, t) => s + t.pnl, 0);

describe('trades: each sold tax lot is a closed trade; open holdings are one position', () => {
  it('scale-in: several buys then one sell is one trade', () => {
    const rh = [T('2026-11-02', 'CRM', 'buy', 3, 156), T('2026-11-03', 'CRM', 'buy', 1, 131), T('2026-11-04', 'CRM', 'buy', 6, 85), T('2026-11-05', 'CRM', 'sell', 10, 100)];
    const [t, ...rest] = build(rh);
    expect(rest).toHaveLength(0);
    expect(t).toMatchObject({ status: 'closed', side: 'long', totalQty: 10, openDate: '2026-11-02', closeDate: '2026-11-05' });
    expect(t.fills.map((f) => f.kind)).toEqual(['open', 'add', 'add', 'close']);
    expect(t.avgEntry).toBeCloseTo((3 * 156 + 131 + 6 * 85) / 10);
    expect(t.avgExit).toBe(100);
    expect(t.pnl).toBeCloseTo(1000 - (468 + 131 + 510));
    expect(t.pnl).toBeCloseTo(realizedTotal(rh));
  });

  it('scale-out: each sell is its own closed trade; what is left stays one open position', () => {
    const rh = [T('2026-11-02', 'NVDA', 'buy', 10, 180), T('2026-11-03', 'NVDA', 'sell', 4, 190), T('2026-11-06', 'NVDA', 'sell', 6, 200)];
    const trades = build(rh);
    expect(trades.map((t) => [t.status, t.totalQty, t.closeDate, Math.round(t.pnl)])).toEqual([
      ['closed', 4, '2026-11-03', 40], ['closed', 6, '2026-11-06', 120]]);
    expect(trades[0].fills.map((f) => f.kind)).toEqual(['open', 'close']);
    expect(new Set(trades.map((t) => t.id)).size).toBe(2);

    const partial = build(rh.slice(0, 2));
    expect(partial.map((t) => [t.status, t.totalQty])).toEqual([['open', 10], ['closed', 4]]);
    expect(partial[0]).toMatchObject({ openQty: 6 });
    expect(partial[1].parentId).toBe(partial[0].id);
  });

  it('sold in tax lots: the CRM-style scale in/out splits into one trade per sale', () => {
    const rh = [
      T('2026-11-12', 'X', 'buy', 2, 163.87), T('2026-11-20', 'X', 'buy', 2, 140.01), T('2026-11-24', 'X', 'sell', 2, 152.21),
      T('2026-11-24', 'X', 'buy', 1, 152.32), T('2026-11-24', 'X', 'sell', 2, 151.98), T('2026-11-25', 'X', 'buy', 4, 148.11),
      T('2026-12-02', 'X', 'sell', 2, 152.01), T('2026-12-02', 'X', 'sell', 2, 149.69), T('2026-12-03', 'X', 'buy', 1, 150.32),
      T('2026-12-03', 'X', 'sell', 2, 149.62),
    ];
    const trades = build(rh);
    expect(trades.every((t) => t.status === 'closed' && t.isLot)).toBe(true);
    expect(trades.length).toBe(computeRealized(rh).realized.length);
    expect(trades.length).toBeGreaterThan(1);
    expect(sum(trades)).toBeCloseTo(realizedTotal(rh));
    // all came from one position, so they share a parent
    expect(new Set(trades.map((t) => t.parentId)).size).toBe(1);
  });

  it('a lot with no review of its own shows its position’s review until edited', () => {
    const rh = [T('2026-11-02', 'NVDA', 'buy', 10, 180), T('2026-11-03', 'NVDA', 'sell', 4, 190), T('2026-11-06', 'NVDA', 'sell', 6, 200)];
    const [lotA, lotB] = build(rh);
    const parentId = lotA.parentId;
    const journal = { [parentId]: { _key: lotA.parentKey, grade: 'B', setups: ['setups:no-setup'], status: 'reviewed' } };
    const links = linkEntries([lotA, lotB], journal);
    expect(links.get(lotA.id)).toMatchObject({ entryId: parentId, inherited: true, entry: { grade: 'B' } });
    const next = saveEntryPatch(journal, lotA, parentId, { grade: 'A' });
    expect(next[parentId].grade).toBe('B');
    expect(next[lotA.id]).toMatchObject({ grade: 'A', status: 'reviewed' });
    expect(linkEntries([lotA, lotB], next).get(lotB.id).entry.grade).toBe('B');
  });

  it('short: sell first, buy back, P&L is entry minus exit', () => {
    const rh = [T('2026-11-02', 'TSLA', 'sell', 5, 300), T('2026-11-04', 'TSLA', 'buy', 5, 280)];
    const [t] = build(rh);
    expect(t).toMatchObject({ side: 'short', status: 'closed', avgEntry: 300, avgExit: 280, pnl: 100 });
    expect(t.pnlPct).toBeCloseTo(100 / 1500);
  });

  it('a sell larger than the position closes one trade and opens a short', () => {
    const rh = [T('2026-11-02', 'AMD', 'buy', 5, 100), T('2026-11-03', 'AMD', 'sell', 8, 110), T('2026-11-05', 'AMD', 'buy', 3, 105)];
    const trades = build(rh);
    expect(trades.map((t) => [t.side, t.totalQty, t.status])).toEqual([['long', 5, 'closed'], ['short', 3, 'closed']]);
    expect(trades[0].pnl).toBeCloseTo(50);
    expect(trades[1].pnl).toBeCloseTo(15);
    expect(sum(trades)).toBeCloseTo(realizedTotal(rh));
  });

  it('option: one contract position, P&L x100', () => {
    const call = 'INTC260717C00150000';
    const [t] = build([T('2026-06-02', call, 'buy', 1, 3.23), T('2026-06-03', call, 'sell', 1, 5.15)]);
    expect(t).toMatchObject({ isOption: true, mult: 100, root: 'INTC', right: 'Call', strike: 150 });
    expect(t.pnl).toBeCloseTo(192);
    expect(t.label).toBe('INTC $150 Call · 7/17/26');
  });

  it('vertical spread: two legs opened and closed together become one trade', () => {
    const long = 'SPY261218C00600000', short = 'SPY261218C00610000';
    const rh = [
      T('2026-11-02', long, 'buy', 2, 8.0), T('2026-11-02', short, 'sell', 2, 5.0),
      T('2026-11-10', long, 'sell', 2, 10.0), T('2026-11-10', short, 'buy', 2, 6.0),
    ];
    const trades = build(rh);
    expect(trades).toHaveLength(1);
    const [s] = trades;
    expect(s).toMatchObject({ isSpread: true, spreadType: 'debit', side: 'long', totalQty: 2, status: 'closed' });
    expect(s.avgEntry).toBeCloseTo(3);
    expect(s.avgExit).toBeCloseTo(4);
    expect(s.pnl).toBeCloseTo(200);
    expect(s.legs).toHaveLength(2);
    expect(s.fills).toHaveLength(4);
    expect(s.label).toBe('SPY $600/$610 Call spread · 12/18/26');
  });

  it('legs that were not opened together stay separate trades', () => {
    const a = 'SPY261218P00500000', b = 'SPY261218P00490000';
    const trades = build([T('2026-11-02', a, 'buy', 1, 5), T('2026-11-03', b, 'sell', 1, 3)]);
    expect(trades).toHaveLength(2);
    expect(trades.some((t) => t.isSpread)).toBe(false);
  });

  it('multi-day hold: hold time counts calendar days; open trades count to today', () => {
    const [closed] = build([T('2026-10-01', 'GLD', 'buy', 2, 380), T('2026-10-15', 'GLD', 'sell', 2, 400)]);
    expect(closed.holdDays).toBe(14);
    const [dayTrade] = build([T('2026-10-01', 'QQQ', 'buy', 1, 500), T('2026-10-01', 'QQQ', 'sell', 1, 501)]);
    expect(dayTrade.holdDays).toBe(0);
    const [open] = build([T('2026-12-02', 'GLD', 'buy', 2, 380)]);
    expect(open).toMatchObject({ status: 'open', holdDays: 10 });
  });

  it('keeps different accounts apart', () => {
    const trades = build([T('2026-11-02', 'AAPL', 'buy', 1, 100, 'Individual'), T('2026-11-02', 'AAPL', 'buy', 1, 100, 'Roth IRA'), T('2026-11-03', 'AAPL', 'sell', 1, 110, 'Roth IRA')]);
    expect(trades.map((t) => [t.account, t.status])).toEqual([['Individual', 'open'], ['Roth IRA', 'closed']]);
    expect(trades[0].id).not.toBe(trades[1].id);
  });

  it('Schwab rows become one trade each, and their P&L is used as given', () => {
    const trades = build([], {
      schwabRealized: [{ symbol: 'SPY', tradeType: 'Call', expiration: '12/19', qty: 2, buyPrice: 1.5, sellPrice: 2.5, openDate: '2026-11-01', closeDate: '2026-11-03', pnl: 199.5, isOption: true, account: 'Schwab' }],
      schwabOpen: [{ symbol: 'AAPL', tradeType: 'shares', expiration: '', qty: 10, buyPrice: 200, openDate: '2026-11-05', account: 'Schwab' }],
    });
    expect(trades.map((t) => [t.account, t.status, t.mult, t.pnl])).toEqual([['Schwab', 'closed', 100, 199.5], ['Schwab', 'open', 1, 0]]);
  });

  it('trade P&L always adds up to the realized total', () => {
    const rh = [];
    for (let i = 0; i < 60; i++) {
      const sym = ['AAA', 'BBB', 'CCC'][i % 3];
      rh.push(T(`2026-10-${String(1 + (i % 28)).padStart(2, '0')}`, sym, i % 4 < 2 ? 'buy' : 'sell', 1 + (i % 3), 10 + (i % 7)));
    }
    rh.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    expect(sum(build(rh))).toBeCloseTo(realizedTotal(rh), 6);
  });
});

describe('re-importing keeps journal entries', () => {
  const history = [
    T('2026-11-02', 'CRM', 'buy', 3, 156), T('2026-11-02', 'CRM', 'buy', 1, 131), T('2026-11-05', 'CRM', 'sell', 4, 150),
    T('2026-11-06', 'NVDA', 'buy', 10, 180),
  ];
  const toPaste = (rows) => JSON.stringify(rows.map((t) => ({ d: t.date, s: t.symbol, a: t.side, q: t.qty, p: t.price, c: t.account })));

  it('the same trades pasted again (in any order) keep their ids and entries', () => {
    const before = build(history);
    let journal = {};
    for (const t of before) journal = saveEntryPatch(journal, t, null, { grade: 'A', setups: ['setups:no-setup'], status: 'reviewed' });

    const shuffled = [...history].reverse();
    const { merged, added } = mergeImportedTrades(history, parseRobinhoodImport(toPaste(shuffled)));
    expect(added).toBe(0);
    const after = build(merged);
    expect(after.map((t) => t.id)).toEqual(before.map((t) => t.id));
    const links = linkEntries(after, journal);
    for (const t of after) expect(links.get(t.id).entry.grade).toBe('A');
  });

  it('a fresh import of the same history (empty app) keeps ids too', () => {
    const before = build(history);
    const { merged } = mergeImportedTrades([], parseRobinhoodImport(toPaste([...history].reverse())));
    expect(build(merged).map((t) => t.id).sort()).toEqual(before.map((t) => t.id).sort());
  });

  it('new fills on an open trade keep its entry (found by key) and move it to the new id', () => {
    const before = build(history);
    const nvda = before.find((t) => t.symbol === 'NVDA');
    const journal = saveEntryPatch({}, nvda, null, { initialStop: 170, entryNote: 'plan' });

    const { merged, added } = mergeImportedTrades(history, parseRobinhoodImport(toPaste([...history, T('2026-11-09', 'NVDA', 'buy', 5, 185)])));
    expect(added).toBe(1);
    const grown = build(merged).find((t) => t.symbol === 'NVDA');
    expect(grown.id).not.toBe(nvda.id);
    expect(grown.key).toBe(nvda.key);
    const link = linkEntries([grown], journal).get(grown.id);
    expect(link).toMatchObject({ entryId: nvda.id, entry: { entryNote: 'plan' } });

    const moved = saveEntryPatch(journal, grown, link.entryId, { currentStop: 175 });
    expect(Object.keys(moved)).toEqual([grown.id]);
    expect(moved[grown.id]).toMatchObject({ entryNote: 'plan', initialStop: 170, currentStop: 175 });
  });
});

describe('choice list upgrade (v2)', () => {
  const labels = (s, list) => s.lists[list].map((i) => (i.group ? `${i.group} ${i.label}` : i.label));
  it('saved v2 lists get the overextension setups once, after the user’s own', () => {
    const v2 = mergeSettings(null);
    v2.version = 2;
    v2.lists = { ...v2.lists, setups: [{ id: 'setups:mine', label: 'Mine', type: 'pattern', hidden: false }] };
    const up = mergeSettings(v2);
    expect(up.lists.setups.map((x) => x.label)).toEqual(['Mine', 'Overextension reversal', 'Overextension short']);
    const removed = { ...up, lists: { ...up.lists, setups: [up.lists.setups[0]] } };
    expect(mergeSettings(removed).lists.setups.map((x) => x.label)).toEqual(['Mine']);
  });
  it('v6 moves the overextension setups into Action + Level, keeping their ids', () => {
    const v5 = mergeSettings(null);
    v5.version = 5;
    v5.lists = { ...v5.lists, setups: v5.lists.setups.map((x) => (/^Overextension/.test(x.label) ? { id: x.id, label: x.label, type: 'pattern', hidden: false } : x)) };
    const up = mergeSettings(v5);
    const ox = up.lists.setups.filter((x) => /^Overextension/.test(x.label));
    expect(ox.map((x) => [x.id, x.type, x.standalone])).toEqual([
      ['setups:overextension-reversal', 'combo', true], ['setups:overextension-short', 'combo', true]]);
    expect(up.lists.setups.find((x) => x.label === 'Pennant or flag breakout').type).toBe('pattern');
  });
  it('new installs get the trimmed defaults', () => {
    const s = mergeSettings(null);
    expect(labels(s, 'levels').filter((l) => l.startsWith('Daily'))).toEqual(['Daily 9 EMA', 'Daily 21 EMA', 'Daily 50 EMA', 'Daily 200 EMA']);
    expect(labels(s, 'levels').some((l) => /AVWAP|SMA/.test(l))).toBe(false);
    expect(labels(s, 'tactics')).toContain('5M TTF');
    expect(s.lists.setups.some((x) => x.label === 'Day trade scalp')).toBe(false);
  });
  it('upgrades saved v1 lists once, keeping the user’s own items', () => {
    const v1 = mergeSettings(null);
    v1.version = 1;
    v1.lists = { ...v1.lists,
      levels: [...v1.lists.levels.filter((l) => l.label !== '50 EMA' && l.label !== '200 EMA'),
        { id: 'levels:daily:4-ema', label: '4 EMA', group: 'Daily' }, { id: 'levels:daily:50-sma', label: '50 SMA', group: 'Daily' },
        { id: 'levels:avwap:x', label: 'AVWAP from ATH', group: 'AVWAP' }, { id: 'levels:other:50-sma-atr', label: '50 SMA ATR extension', group: 'Other' },
        { id: 'levels:other:mine', label: 'My level', group: 'Other' }],
      tactics: v1.lists.tactics.filter((t) => t.label !== 'TTF'),
      setups: v1.lists.setups.filter((t) => t.label !== 'Day trade scalp') };
    const up = mergeSettings(v1);
    expect(up.version).toBe(8);
    expect(up.lists.setups.filter((x) => /^Overextension (reversal|short)$/.test(x.label)).map((x) => x.type)).toEqual(['combo', 'combo']);
    const l = labels(up, 'levels');
    expect(l).toEqual(expect.arrayContaining(['Daily 50 EMA', 'Daily 200 EMA', 'Other My level', 'Other 8 EMA ATR extension']));
    expect(l.some((x) => /4 EMA|SMA|AVWAP/.test(x))).toBe(false);
    expect(labels(up, 'tactics').filter((x) => x === '5M TTF')).toHaveLength(1);
    // already v2: a level the user adds back by hand stays
    const again = mergeSettings({ ...up, lists: { ...up.lists, levels: [...up.lists.levels, { id: 'levels:daily:50-sma', label: '50 SMA', group: 'Daily' }] } });
    expect(labels(again, 'levels')).toContain('Daily 50 SMA');
  });
});

describe('day trade vs swing review', () => {
  it('style defaults from the hold, can be overridden, and decides what review needs', () => {
    const [day] = build([T('2026-11-02', 'CRM', 'buy', 10, 100), T('2026-11-02', 'CRM', 'sell', 10, 101)]);
    const [swing] = build([T('2026-11-02', 'CRM', 'buy', 10, 100), T('2026-11-04', 'CRM', 'sell', 10, 101)]);
    expect(tradeStyleOf(day, null)).toBe('day');
    expect(tradeStyleOf(swing, null)).toBe('swing');
    expect(tradeStyleOf(swing, { tradeStyle: 'day' })).toBe('day');
    expect(canMarkReviewed({ grade: 'A', entryTactic: 'tactics:5m:orb' }, day)).toBe(true);
    expect(canMarkReviewed({ grade: 'A', entryTactic: 'tactics:5m:orb' }, swing)).toBe(false);
    expect(canMarkReviewed({ grade: 'A', setups: ['x'] }, swing)).toBe(true);
  });
  it('day trades get 1M + 5M bounces, ORB and TTF; swing keeps its own list', () => {
    const t = mergeSettings(null).lists.tactics;
    const day = t.filter((x) => tacticFor(x, 'day')).map((x) => `${x.group} ${x.label}`);
    expect(day).toEqual([
      '1M 9 EMA Touch', '1M 21 EMA Touch', '1M 50 EMA Touch', '1M 200 EMA Touch', '1M VWAP Touch',
      '5M ORB', '5M TTF', '5M 9 EMA Touch', '5M 21 EMA Touch', '5M 50 EMA Touch', '5M 200 EMA Touch', '5M VWAP Touch', 'Other Gamble',
    ]);
    expect(itemLabel('tactics', t.find((x) => x.label === 'Gamble'))).toBe('Gamble');
    const swing = t.filter((x) => tacticFor(x, 'swing')).map((x) => `${x.group} ${x.label}`);
    expect(swing).toContain('5M Flag Break');
    expect(swing).toContain('15M Pivot');
    expect(swing.some((x) => x.startsWith('1M') || x === '5M VWAP Touch' || x === 'Other Gamble')).toBe(false);
  });
  it('saved v3 lists get the day-trade tactics once, named Touch, ids kept', () => {
    const tac = (group, label) => ({ id: `tactics:${group.toLowerCase()}:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, label, group, hidden: false });
    const v3 = { version: 3, skipBefore: null, lists: { ...mergeSettings(null).lists, tactics: [
      ...['21 EMA Bounce', '9 EMA Bounce', 'Flag Break', 'ORB', 'TTF', 'My 5M'].map((l) => tac('5M', l)),
      tac('15M', 'Pivot'), tac('Other', 'VWAP Bounce'),
    ] } };
    const up = mergeSettings(v3);
    expect(up.version).toBe(8);
    expect(up.lists.tactics.filter((x) => tacticFor(x, 'day'))).toHaveLength(13);
    expect(up.lists.tactics.find((x) => x.label === 'Gamble')).toMatchObject({ group: 'Other', scope: 'day' });
    expect(up.lists.tactics.filter((x) => x.group === '5M').map((x) => x.label)).toEqual(
      ['ORB', 'TTF', '9 EMA Touch', '21 EMA Touch', '50 EMA Touch', '200 EMA Touch', 'VWAP Touch', 'Flag Break', 'My 5M']);
    expect(up.lists.tactics.find((x) => x.label === '9 EMA Touch' && x.group === '5M').id).toBe('tactics:5m:9-ema-bounce');
    expect(up.lists.tactics.find((x) => x.group === 'Other').label).toBe('VWAP Bounce');
    expect(mergeSettings(up).lists.tactics).toEqual(up.lists.tactics);
    // already v5: a tactic the user renames back stays renamed
    const back = { ...up, lists: { ...up.lists, tactics: up.lists.tactics.map((x) => (x.id === 'tactics:1m:vwap-bounce' ? { ...x, label: 'VWAP Bounce' } : x)) } };
    expect(mergeSettings(back).lists.tactics.find((x) => x.id === 'tactics:1m:vwap-bounce').label).toBe('VWAP Bounce');
  });
});

describe('day trade setup tab removed (v8)', () => {
  it('hides saved day-trade setups instead of deleting them', () => {
    const v7 = mergeSettings(null);
    v7.version = 7;
    v7.lists = { ...v7.lists, setups: [...v7.lists.setups, { id: 'setups:day-trade-scalp', label: 'Day trade scalp', type: 'daytrade', hidden: false }] };
    const up = mergeSettings(v7);
    expect(up.lists.setups.find((x) => x.id === 'setups:day-trade-scalp')).toMatchObject({ type: 'pattern', hidden: true });
    expect(findItem(up, 'setups', 'setups:day-trade-scalp').label).toBe('Day trade scalp');
  });
});

describe('deleted choices', () => {
  it('prunes tags that point at deleted choices, keeps hidden ones, and Stats has no (deleted) row', () => {
    const st = mergeSettings(null);
    const hidden = { id: 'setups:old', label: 'Old one', type: 'pattern', hidden: true };
    const settings = { ...st, lists: { ...st.lists, setups: [...st.lists.setups, hidden] } };
    const journal = {
      a: { setups: ['setups:daily-os-dup', 'setups:pennant-or-flag-breakout'], entryTactic: 'tactics:gone', grade: 'B' },
      b: { setups: ['setups:old'], entryTactic: 'tactics:5m:orb' },
    };
    const r = pruneDanglingTags(settings, journal);
    expect(r.changed).toBe(true);
    expect(r.journal.a).toEqual({ setups: ['setups:pennant-or-flag-breakout'], entryTactic: null, grade: 'B' });
    expect(r.journal.b).toBe(journal.b);
    expect(pruneDanglingTags(settings, r.journal).changed).toBe(false);
    const [t] = build([T('2026-11-02', 'CRM', 'buy', 10, 100), T('2026-11-04', 'CRM', 'sell', 10, 99)]);
    const table = statsBy([{ trade: t, entry: journal.a }], 'setups', settings);
    expect(table.map((x) => x.label)).toEqual(['Pennant or flag breakout']);
  });
});

describe('1M Gamble clean-up', () => {
  it('removes a hand-made 1M Gamble and moves its trades to Gamble', () => {
    const base = mergeSettings(null);
    const stray = { id: 'tactics:1m:gamble-abc', label: 'Gamble ', group: '1M', hidden: false, scope: 'day' };
    const raw = { ...base, lists: { ...base.lists, tactics: [stray, ...base.lists.tactics] } };
    const journal = { a: { entryTactic: stray.id, grade: 'C' }, b: { entryTactic: 'tactics:5m:orb' } };
    const r = foldGambleTactics(raw, journal);
    expect(r.changed).toBe(true);
    expect(r.settings.lists.tactics.some((t) => t.group === '1M' && /gamble/i.test(t.label))).toBe(false);
    expect(r.settings.lists.tactics.filter((t) => t.label === 'Gamble')).toHaveLength(1);
    expect(r.journal.a).toEqual({ entryTactic: 'tactics:other:gamble', grade: 'C' });
    expect(r.journal.b).toBe(journal.b);
    const again = foldGambleTactics(r.settings, r.journal);
    expect(again.changed).toBe(false);
    expect(foldGambleTactics(null, {}).changed).toBe(false);
  });
});

describe('hold type (long term / bag hold)', () => {
  it('reads only known values and survives new fills on the open trade', () => {
    expect(holdTypeOf(null)).toBe(null);
    expect(holdTypeOf({ holdType: 'junk' })).toBe(null);
    expect(holdTypeOf({ holdType: 'bag_hold' })).toBe('bag_hold');
    const history = [T('2026-11-02', 'PLTR', 'buy', 10, 30)];
    const [t] = build(history);
    const journal = saveEntryPatch({}, t, null, { holdType: 'long_term' });
    const grown = build([...history, T('2026-11-09', 'PLTR', 'buy', 5, 25)])[0];
    expect(grown.id).not.toBe(t.id);
    expect(holdTypeOf(linkEntries([grown], journal).get(grown.id).entry)).toBe('long_term');
    expect(holdTypeOf(saveEntryPatch(journal, t, t.id, { holdType: null })[t.id])).toBe(null);
  });
});

describe('review status, risk and R', () => {
  const [closed] = build([T('2026-11-02', 'CRM', 'buy', 10, 100), T('2026-11-05', 'CRM', 'sell', 10, 110)]);
  const [open] = build([T('2026-11-02', 'CRM', 'buy', 10, 100)]);

  it('closed trades start as to review; open trades are open', () => {
    expect(tradeStatus(closed, null, {})).toBe('to_review');
    expect(tradeStatus(open, null, {})).toBe('open');
    expect(tradeStatus(closed, { status: 'reviewed' }, {})).toBe('reviewed');
  });

  it('the skip-before cutoff marks older closed trades old (not skipped) unless set by hand', () => {
    expect(tradeStatus(closed, null, { skipBefore: '2026-11-06' })).toBe('old');
    expect(tradeStatus(closed, { status: 'skipped' }, { skipBefore: '2026-11-06' })).toBe('skipped');
    expect(tradeStatus(closed, null, { skipBefore: '2026-11-05' })).toBe('to_review');
    expect(tradeStatus(closed, { status: 'reviewed' }, { skipBefore: '2026-12-01' })).toBe('reviewed');
  });

  it('day trade = opened and closed the same day; anything held overnight is a swing', () => {
    const [day] = build([T('2026-11-02', 'CRM', 'buy', 10, 100), T('2026-11-02', 'CRM', 'sell', 10, 101)]);
    expect(isDayTrade(day)).toBe(true);
    expect(isDayTrade(closed)).toBe(false);
  });

  it('reviewed needs a grade and at least one setup', () => {
    expect(canMarkReviewed({ grade: 'B' })).toBe(false);
    expect(canMarkReviewed({ setups: ['x'] })).toBe(false);
    expect(canMarkReviewed({ grade: 'B', setups: ['x'] })).toBe(true);
  });

  it('risk $ = |entry - stop| x qty, R = P&L / risk, % of account size', () => {
    expect(riskOf(closed, { initialStop: 95 }, 50000)).toEqual({ stop: 95, riskDollars: 50, riskPct: 0.001, r: 2 });
    expect(riskOf(closed, {}, 50000)).toEqual({ stop: null, riskDollars: null, riskPct: null, r: null });
    const [opt] = build([T('2026-11-02', 'INTC260717C00150000', 'buy', 2, 3), T('2026-11-03', 'INTC260717C00150000', 'sell', 2, 4)]);
    expect(riskOf(opt, { initialStop: 2 }).riskDollars).toBe(200);
    expect(riskOf(opt, { initialStop: 2 }).r).toBe(1);
  });
});

describe('choices and stats', () => {
  it('fills missing lists with defaults and builds combo setups', () => {
    const s = mergeSettings(null);
    expect(s.lists.setups.map((i) => i.label)).toEqual(['Pennant or flag breakout', 'Overextension reversal', 'Overextension short', 'No setup']);
    const bounce = findItem(s, 'actions', 'actions:bounce');
    const ema9 = s.lists.levels.find((l) => l.label === '9 EMA');
    expect(comboSetup(bounce, ema9).label).toBe('9 EMA bounce');
    const orb15 = s.lists.tactics.find((t) => t.group === '15M' && t.label === 'ORB');
    expect(itemLabel('tactics', orb15)).toBe('15M ORB');
    const all = s.lists.tactics.map((t) => t.label);
    expect(all).not.toContain('6/20');
    expect(all.some((l) => /RDR/.test(l))).toBe(false);
  });

  it('stats per setup: count, win rate, avg R, total P&L, avg hold', () => {
    const settings = mergeSettings(null);
    const trades = build([
      T('2026-11-02', 'A', 'buy', 10, 100), T('2026-11-04', 'A', 'sell', 10, 110),
      T('2026-11-02', 'B', 'buy', 10, 100), T('2026-11-02', 'B', 'sell', 10, 95),
    ]);
    const a = trades.find((t) => t.symbol === 'A'), b = trades.find((t) => t.symbol === 'B');
    const rows = [
      { trade: a, entry: { setups: ['setups:no-setup'], initialStop: 95 } },
      { trade: b, entry: { setups: ['setups:no-setup', 'setups:pennant-or-flag-breakout'], initialStop: 97.5 } },
    ];
    const bySetup = statsBy(rows, 'setups', settings);
    expect(bySetup[0]).toMatchObject({ label: 'No setup', count: 2, winRate: 0.5, totalPnl: 50, avgHold: 1 });
    expect(bySetup[0].avgR).toBeCloseTo((2 + -2) / 2);
    expect(bySetup[1]).toMatchObject({ label: 'Pennant or flag breakout', count: 1, winRate: 0 });
  });
});

describe('positionMetrics (Positions page)', () => {
  it('long stock: size, risk at stop, and stop under cost is not locked', () => {
    const m = positionMetrics({ side: 'long', openQty: 100, mult: 1, avgEntry: 50 }, { initialStop: '48' }, 10000);
    expect(m.basis).toBe(5000);
    expect(m.sizePct).toBeCloseTo(0.5);
    expect(m.riskDollars).toBeCloseTo(200);
    expect(m.riskPct).toBeCloseTo(-0.02);
    expect(m.locked).toBe(false);
  });
  it('current stop wins over initial; stop above cost locks profit and risk is 0', () => {
    const m = positionMetrics({ side: 'long', openQty: 10, mult: 1, avgEntry: 100 }, { initialStop: '90', currentStop: '105' }, 5000);
    expect(m.stop).toBe(105);
    expect(m.locked).toBe(true);
    expect(m.riskDollars).toBe(0);
  });
  it('short and options use the right direction and multiplier', () => {
    const s = positionMetrics({ side: 'short', openQty: 10, mult: 1, avgEntry: 100 }, { currentStop: '104' }, 10000);
    expect(s.riskDollars).toBeCloseTo(40);
    const o = positionMetrics({ side: 'long', openQty: 2, mult: 100, avgEntry: 3 }, { currentStop: '2' }, 10000);
    expect(o.basis).toBe(600);
    expect(o.riskDollars).toBeCloseTo(200);
  });
  it('no stop or no account size gives blanks, not zeros', () => {
    const m = positionMetrics({ side: 'long', openQty: 5, mult: 1, avgEntry: 20 }, null, null);
    expect(m.stop).toBeNull();
    expect(m.riskDollars).toBeNull();
    expect(m.sizePct).toBeNull();
  });
});
