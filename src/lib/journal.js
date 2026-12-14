// Trade journal: turns raw transactions into "trades" — each sale of a tax
// lot is a closed trade; what's still held is one open position per symbol —
// links them to journal entries, and computes risk / R / stats.
// Pure functions only — no React, no storage — so it's all unit-testable.
import { computeRealized, parseOptionSymbol } from './trades.js';

const EPS = 1e-9;
const DAY_MS = 86400000;

// ── Ids ──────────────────────────────────────────────────────────────────────

// Two independent 32-bit FNV-style hashes → ~13 base-36 chars. Collisions on
// a few thousand trades are vanishingly unlikely; exact duplicates are
// disambiguated by assignIds() anyway.
export function hashString(s) {
  let h1 = 0x811c9dc5, h2 = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822507);
    h2 ^= h2 >>> 13;
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

const num6 = (v) => String(Math.round(Number(v) * 1e6) / 1e6);

// Stable id = hash of account + symbol/contract + first open date + first
// open price + total qty. "First open price" is the qty-weighted average of
// the opening fills on the first open date, so the id doesn't depend on the
// order same-day fills happen to be stored in. `key` is the same minus the
// total qty: it lets an entry follow an open trade whose qty grows (scale-in).
function identity(account, contract, openDate, firstPrice, totalQty) {
  const key = `${account}|${contract}|${openDate}|${num6(firstPrice)}`;
  return { key, id: `t_${hashString(`${key}|${num6(totalQty)}`)}` };
}

// Exact duplicates (same identity twice) get "-2", "-3"… in order.
function assignIds(trades) {
  const seen = {};
  for (const t of trades) {
    const n = (seen[t.id] || 0) + 1;
    seen[t.id] = n;
    if (n > 1) t.id = `${t.id}-${n}`;
  }
  return trades;
}

// ── Labels ───────────────────────────────────────────────────────────────────

function contractInfo(symbol) {
  const opt = parseOptionSymbol(symbol);
  if (!opt) return { isOption: false, mult: 1, root: symbol, label: symbol };
  return {
    isOption: true, mult: 100, root: opt.root, label: opt.label,
    right: opt.right, strike: opt.strike, expirationISO: opt.expirationISO, dateLabel: opt.dateLabel,
  };
}

const daysBetween = (a, b) => Math.max(0, Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / DAY_MS));
const wavg = (fills) => {
  const q = fills.reduce((s, f) => s + f.qty, 0);
  return q > EPS ? fills.reduce((s, f) => s + f.qty * f.price, 0) / q : null;
};

// Fills in the derived numbers shared by every kind of trade.
function finish(t, today) {
  const opening = t.fills.filter((f) => f.kind === 'open' || f.kind === 'add');
  const closing = t.fills.filter((f) => f.kind === 'reduce' || f.kind === 'close');
  if (t.avgEntry === undefined) t.avgEntry = wavg(opening);
  if (t.avgExit === undefined) t.avgExit = wavg(closing);
  if (t.totalQty === undefined) t.totalQty = opening.reduce((s, f) => s + f.qty, 0);
  t.entryValue = (t.avgEntry || 0) * t.totalQty * t.mult;
  t.pnlPct = t.entryValue > EPS ? t.pnl / t.entryValue : null;
  t.fees = t.fills.reduce((s, f) => s + (Number(f.fees) || 0), 0);
  t.holdDays = daysBetween(t.openDate, t.closeDate || today);
  return t;
}

// ── Robinhood: transactions → trades ─────────────────────────────────────────

// Walks each account+symbol's transactions in the same order computeRealized
// uses, splitting them into episodes: a trade starts when the position leaves
// zero and ends when it gets back to zero. A transaction that crosses zero
// (sell more than you hold) closes one trade and opens the next. P&L comes
// from the FIFO matches computeRealized already made (each closing leg is
// credited to the trade whose lot it closed), so totals always agree with the
// calendar and stats.
export function buildRobinhoodTrades(rawTrades, today, realizedRows) {
  const realized = realizedRows || computeRealized(rawTrades).realized;
  const sorted = rawTrades
    .map((t, idx) => ({ ...t, _idx: idx }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const episodes = [];
  const current = {};
  const openedBy = {}; // raw idx → episode it opened or added to

  for (const t of sorted) {
    const key = `${t.account}|${t.symbol}`;
    const signed = t.side === 'buy' ? t.qty : -t.qty;
    let remaining = signed;
    let ep = current[key];
    const base = { idx: t._idx, date: t.date, side: t.side, price: t.price, fees: t.fees };

    if (ep && Math.sign(ep.pos) !== Math.sign(signed)) {
      const closeQty = Math.min(Math.abs(signed), Math.abs(ep.pos));
      ep.pos += Math.sign(signed) * closeQty;
      remaining = signed - Math.sign(signed) * closeQty;
      const flat = Math.abs(ep.pos) <= EPS;
      ep.fills.push({ ...base, qty: closeQty, kind: flat ? 'close' : 'reduce' });
      if (flat) { ep.closeDate = t.date; current[key] = null; ep = null; }
    }
    if (Math.abs(remaining) > EPS) {
      let kind = 'add';
      if (!ep) {
        ep = { account: t.account || '', symbol: t.symbol, side: remaining > 0 ? 'long' : 'short', fills: [], pos: 0, pnl: 0, openDate: t.date, closeDate: null };
        episodes.push(ep);
        current[key] = ep;
        kind = 'open';
      }
      ep.fills.push({ ...base, qty: Math.abs(remaining), kind });
      ep.pos += remaining;
      openedBy[t._idx] = ep;
    }
  }

  // Credit each FIFO match to the trade whose lot it closed. Realized rows hold
  // their legs as [close, open] pairs (merged rows concatenate the pairs).
  for (const r of realized) {
    const legs = r.legs || [];
    for (let k = 0; k + 1 < legs.length; k += 2) {
      const close = legs[k], open = legs[k + 1];
      const ep = openedBy[open.idx];
      if (!ep) continue;
      const mult = parseOptionSymbol(rawTrades[close.idx].symbol) ? 100 : 1;
      const closePx = rawTrades[close.idx].price, openPx = rawTrades[open.idx].price;
      ep.pnl += (r.isShort ? openPx - closePx : closePx - openPx) * close.qty * mult;
    }
  }

  const trades = episodes.map((ep) => {
    const info = contractInfo(ep.symbol);
    const firstDay = ep.fills.filter((f) => (f.kind === 'open' || f.kind === 'add') && f.date === ep.openDate);
    const t = {
      source: 'robinhood', account: ep.account, symbol: ep.symbol, ...info,
      side: ep.side, status: ep.closeDate ? 'closed' : 'open',
      openDate: ep.openDate, closeDate: ep.closeDate,
      fills: ep.fills, pnl: ep.pnl, openQty: Math.abs(ep.pos),
    };
    finish(t, today);
    Object.assign(t, identity(t.account, t.symbol, t.openDate, wavg(firstDay), t.totalQty));
    t._ep = ep;
    return t;
  });

  // Positions (open → flat, spreads paired). Only the open ones are journal
  // trades; closed ones are kept as "parents" so the lots they were sold in
  // can fall back to a review written for the whole position.
  const positions = assignIds(groupVerticalSpreads(trades, today));
  const positionOf = new Map();
  for (const p of positions) for (const leg of p.isSpread ? p.legs : [p]) positionOf.set(leg._ep, p);

  // Closed trades = tax lots: one per realized row (each sell and the lot(s)
  // it closed — the same rows the Dashboard shows).
  const lots = realized.map((r) => {
    const legs = r.legs || [];
    const byIdx = (role) => {
      const m = new Map();
      for (const l of legs) if (l.role === role) m.set(l.idx, (m.get(l.idx) || 0) + l.qty);
      return [...m.entries()].map(([idx, qty]) => {
        const raw = rawTrades[idx] || {};
        const fees = Number(raw.fees) && raw.qty ? (Number(raw.fees) * qty) / raw.qty : 0;
        return { idx, date: raw.date, side: raw.side, price: raw.price, qty, fees };
      }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    };
    const opens = byIdx('open').map((f, i) => ({ ...f, kind: i ? 'add' : 'open' }));
    const closes = byIdx('close').map((f) => ({ ...f, kind: 'close' }));
    const info = contractInfo(r.symbol);
    const parent = positionOf.get(opens.length ? openedBy[opens[0].idx] : null) || null;
    const t = {
      source: 'robinhood', account: r.account || '', symbol: r.symbol, ...info,
      side: r.isShort ? 'short' : 'long', status: 'closed',
      openDate: r.openDate, closeDate: r.closeDate,
      fills: [...opens, ...closes], pnl: r.pnl, openQty: 0, totalQty: r.qty,
      isLot: true, parentId: parent ? parent.id : null, parentKey: parent ? parent.key : null,
      legKey: legs.length >= 2 ? `${legs[0].idx}:${legs[1].idx}` : null,
    };
    finish(t, today);
    const firstDay = opens.filter((f) => f.date === t.openDate);
    Object.assign(t, identity(t.account, t.symbol, t.openDate, wavg(firstDay), t.totalQty));
    return t;
  });
  const lotTrades = groupVerticalSpreads(lots, today).map((t) => (t.isSpread
    ? Object.assign(t, { isLot: true, parentId: t.legs[0].parentId, parentKey: t.legs[0].parentKey })
    : t));

  return [...positions.filter((p) => p.status === 'open'), ...lotTrades]
    .sort((a, b) => (a.openDate < b.openDate ? -1 : a.openDate > b.openDate ? 1 : 0));
}

// ── Vertical spreads ─────────────────────────────────────────────────────────

// Two option trades are one vertical spread when they're in the same account,
// on the same underlying, expiration and right (call/put), at different
// strikes, one long and one short, opened the same day in the same qty, and
// closed the same day (or both still open). Anything that doesn't pair up
// cleanly stays a single-leg trade.
export function groupVerticalSpreads(trades, today) {
  const groups = new Map();
  const out = [];
  for (const t of trades) {
    if (!t.isOption) { out.push(t); continue; }
    const k = [t.account, t.root, t.expirationISO, t.right, t.openDate, num6(t.totalQty), t.status, t.closeDate || ''].join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  for (const legs of groups.values()) {
    const longs = legs.filter((t) => t.side === 'long');
    const shorts = legs.filter((t) => t.side === 'short');
    const used = new Set();
    for (const l of longs) {
      const s = shorts.find((x) => !used.has(x) && x.strike !== l.strike);
      if (!s) continue;
      used.add(s); used.add(l);
      out.push(makeSpread(l, s, today));
    }
    for (const t of legs) if (!used.has(t)) out.push(t);
  }
  out.sort((a, b) => (a.openDate < b.openDate ? -1 : a.openDate > b.openDate ? 1 : 0));
  return out;
}

function makeSpread(longLeg, shortLeg, today) {
  const debit = longLeg.avgEntry >= shortLeg.avgEntry;
  const net = (a, b) => (a == null || b == null ? null : debit ? a - b : b - a);
  const [lo, hi] = [longLeg.strike, shortLeg.strike].sort((a, b) => a - b);
  const fmtK = (k) => (k % 1 === 0 ? k.toFixed(0) : k.toFixed(2));
  const legTag = (leg) => leg.fills.map((f) => ({ ...f, leg: `${fmtK(leg.strike)} ${leg.right}` }));
  const t = {
    source: longLeg.source, account: longLeg.account,
    symbol: `${longLeg.symbol}/${shortLeg.symbol}`,
    isOption: true, isSpread: true, mult: 100, root: longLeg.root,
    right: longLeg.right, expirationISO: longLeg.expirationISO, dateLabel: longLeg.dateLabel,
    label: `${longLeg.root} $${fmtK(lo)}/$${fmtK(hi)} ${longLeg.right} spread · ${longLeg.dateLabel}`,
    side: debit ? 'long' : 'short', spreadType: debit ? 'debit' : 'credit',
    status: longLeg.status, openDate: longLeg.openDate, closeDate: longLeg.closeDate,
    fills: [...legTag(longLeg), ...legTag(shortLeg)].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    legs: [longLeg, shortLeg],
    pnl: longLeg.pnl + shortLeg.pnl,
    totalQty: longLeg.totalQty, openQty: longLeg.openQty,
    avgEntry: net(longLeg.avgEntry, shortLeg.avgEntry),
    avgExit: net(longLeg.avgExit, shortLeg.avgExit),
  };
  finish(t, today);
  const contract = `spread:${[longLeg.symbol, shortLeg.symbol].sort().join('+')}`;
  Object.assign(t, identity(t.account, contract, t.openDate, t.avgEntry, t.totalQty));
  return t;
}

// ── Schwab: each imported row is already a round trip ────────────────────────

function schwabInfo(r) {
  const isOption = (r.tradeType || 'shares').toLowerCase() !== 'shares';
  const label = isOption ? `${r.symbol} ${r.tradeType}${r.expiration ? ` · ${r.expiration}` : ''}` : r.symbol;
  return { isOption, mult: isOption ? 100 : 1, root: r.symbol, label };
}

export function buildSchwabTrades(realizedRows = [], openRows = [], today) {
  const make = (r, closed) => {
    const info = schwabInfo(r);
    const fills = [{ date: r.openDate, side: 'buy', qty: r.qty, price: r.buyPrice, kind: 'open' }];
    if (closed) fills.push({ date: r.closeDate, side: 'sell', qty: r.qty, price: r.sellPrice, kind: 'close' });
    const t = {
      source: 'schwab', account: 'Schwab', symbol: r.symbol, ...info,
      side: 'long', status: closed ? 'closed' : 'open',
      openDate: r.openDate, closeDate: closed ? r.closeDate : null,
      fills, pnl: closed ? Number(r.pnl) || 0 : 0, openQty: closed ? 0 : r.qty,
    };
    finish(t, today);
    const contract = `${r.symbol}|${r.tradeType || 'shares'}|${r.expiration || ''}`;
    Object.assign(t, identity('Schwab', contract, r.openDate, r.buyPrice, r.qty));
    return t;
  };
  return [...realizedRows.map((r) => make(r, true)), ...openRows.map((r) => make(r, false))];
}

// Every trade the journal knows about, Robinhood and Schwab, with ids.
export function buildJournalTrades({ rhTrades = [], rhRealized, schwabRealized = [], schwabOpen = [], today = todayISO() } = {}) {
  return assignIds([
    ...buildRobinhoodTrades(rhTrades, today, rhRealized),
    ...buildSchwabTrades(schwabRealized, schwabOpen, today),
  ]);
}

export const todayISO = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// ── Journal entries ──────────────────────────────────────────────────────────

// Finds each trade's entry: by id, or — for an entry whose id no longer
// matches any trade (an open trade that has since grown) — by its saved _key.
// Returns Map(tradeId → { entryId, entry }).
export function linkEntries(trades, journal) {
  const links = new Map();
  const ids = new Set(trades.map((t) => t.id));
  const orphansByKey = new Map();
  for (const [entryId, entry] of Object.entries(journal || {})) {
    if (!ids.has(entryId) && entry && entry._key && !orphansByKey.has(entry._key)) orphansByKey.set(entry._key, entryId);
  }
  let byKey = null; // _key → entryId, for parents whose id has moved
  for (const t of trades) {
    if (journal && journal[t.id]) { links.set(t.id, { entryId: t.id, entry: journal[t.id] }); continue; }
    if (t.isLot) {
      // A sold lot with no review of its own shows its position's review.
      let pid = t.parentId && journal && journal[t.parentId] ? t.parentId : null;
      if (!pid && t.parentKey && journal) {
        if (!byKey) { byKey = new Map(); for (const [id, e] of Object.entries(journal)) if (e && e._key && !byKey.has(e._key)) byKey.set(e._key, id); }
        pid = byKey.get(t.parentKey) || null;
      }
      if (pid) links.set(t.id, { entryId: pid, entry: journal[pid], inherited: true });
      continue;
    }
    const orphan = orphansByKey.get(t.key);
    if (orphan) {
      orphansByKey.delete(t.key);
      links.set(t.id, { entryId: orphan, entry: journal[orphan] });
    }
  }
  return links;
}

// Returns the next journal object after saving a patch to one trade's entry.
// An entry found through its _key is moved to the trade's current id.
export function saveEntryPatch(journal, trade, linkedEntryId, patch, now = new Date()) {
  const next = { ...(journal || {}) };
  const prev = (linkedEntryId && next[linkedEntryId]) || next[trade.id] || {};
  // Moved for an open trade that grew; copied (left in place) for a sold lot
  // using its position's review, since sibling lots may still use it.
  if (linkedEntryId && linkedEntryId !== trade.id && !trade.isLot) delete next[linkedEntryId];
  next[trade.id] = { ...prev, ...patch, _key: trade.key, updatedAt: now.toISOString() };
  return next;
}

// Day trade: opened and fully closed on the same day. Everything else is a swing.
export const isDayTrade = (trade) => trade.status === 'closed' && trade.holdDays === 0;

export function tradeStatus(trade, entry, settings) {
  if (trade.status === 'open') return 'open';
  if (entry && entry.status) return entry.status;
  if (settings && settings.skipBefore && trade.closeDate < settings.skipBefore) return 'old';
  return 'to_review';
}

// Day trade or swing, as picked on the review page; until then a trade
// opened and closed the same day counts as a day trade.
export const TRADE_STYLES = [{ id: 'swing', label: 'Swing trade' }, { id: 'day', label: 'Day trade' }];
export const tradeStyleOf = (trade, entry) => (entry && (entry.tradeStyle === 'day' || entry.tradeStyle === 'swing')
  ? entry.tradeStyle : trade && isDayTrade(trade) ? 'day' : 'swing');

// Reviewed needs a grade plus a setup (swing) or an entry tactic (day trade).
export const canMarkReviewed = (entry, trade) => {
  if (!entry || !entry.grade) return false;
  if (tradeStyleOf(trade, entry) === 'day') return !!entry.entryTactic;
  return Array.isArray(entry.setups) && entry.setups.length > 0;
};

// Which review mode an entry tactic shows in: 'day' = day trades only,
// 'both' = day and swing, anything else = swing only.
export const tacticFor = (item, style) => (style === 'day' ? item.scope === 'day' || item.scope === 'both' : item.scope !== 'day');

// ── Risk / R ─────────────────────────────────────────────────────────────────

const toNum = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

// Risk $ = |avg entry − initial stop| × qty × multiplier (100 for options).
// R = P&L ÷ risk $. Everything is null ("-") when there's no stop.
export function riskOf(trade, entry, accountSize) {
  const stop = toNum(entry && entry.initialStop);
  if (stop == null || trade.avgEntry == null) return { stop: null, riskDollars: null, riskPct: null, r: null };
  const riskDollars = Math.abs(trade.avgEntry - stop) * trade.totalQty * trade.mult;
  const size = toNum(accountSize);
  return {
    stop,
    riskDollars,
    riskPct: size && size > 0 ? riskDollars / size : null,
    r: riskDollars > EPS ? trade.pnl / riskDollars : null,
  };
}

// ── Choice lists (journal-settings) ──────────────────────────────────────────

const slug = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const items = (list, labels, extra = {}) => labels.map((label) => ({ id: `${list}:${slug(extra.group || '')}${extra.group ? ':' : ''}${slug(label)}`, label, hidden: false, ...extra }));
const grouped = (list, groups) => Object.entries(groups).flatMap(([group, labels]) => items(list, labels, { group }));

export const LIST_META = {
  market:   { title: 'Market' },
  sector:   { title: 'Sector' },
  setups:   { title: 'My setups' },
  actions:  { title: 'Setup actions' },
  levels:   { title: 'Setup levels', groups: ['Daily', 'Weekly', 'Other'] },
  tactics:  { title: 'Entry tactics', groups: ['1M', '5M', '15M', '30M', 'Other'] },
  tags:     { title: 'Tags' },
  mistakes: { title: 'Mistakes' },
};

export const SETUP_TYPES = [
  { id: 'combo', label: 'Action + Level' },
  { id: 'pattern', label: 'Pattern' },
  { id: 'catalyst', label: 'Catalyst' },
  { id: 'none', label: 'No setup' },
];

export function defaultLists() {
  return {
    market: items('market', ['Bullish', 'Neutral', 'Bearish', 'Choppy']),
    sector: items('sector', ['Strong', 'Weak', 'Neutral', 'N/A']),
    actions: items('actions', ['Bounce', 'Undercut & Rally', 'Breakout']),
    levels: grouped('levels', {
      Daily: ['9 EMA', '21 EMA', '50 EMA', '200 EMA'],
      Weekly: ['9 WK EMA', '21 WK EMA'],
      Other: ['Support', 'Resistance', '8 EMA ATR extension', 'ATH'],
    }),
    setups: [
      { id: 'setups:pennant-or-flag-breakout', label: 'Pennant or flag breakout', type: 'pattern', hidden: false },
      ...OVEREXTENSION_SETUPS,
      { id: 'setups:no-setup', label: 'No setup', type: 'none', hidden: false },
    ],
    tactics: withTacticScope(grouped('tactics', {
      '1M': DAY_BOUNCES,
      '5M': ['ORB', 'TTF', '9 EMA Bounce', '21 EMA Bounce', '50 EMA Bounce', '200 EMA Bounce', 'VWAP Bounce', 'Flag Break'],
      '15M': ['Pivot', 'ORB'],
      '30M': ['Pivot', 'ORB'],
      Other: ['Gamble', 'VWAP Bounce', 'PDH/L Break', 'Through VWAP', 'LOD/HOD Break', 'No Trigger', 'N/A'],
    })),
    tags: items('tags', ['Option flow', 'High daily RS', 'Anticipation', 'Intuition', 'High daily RW', 'Day trade']),
    mistakes: items('mistakes', [
      'Chased the entry', 'Oversized', 'Moved the stop', 'Revenge trade', 'Exited early', "Didn't take the stop",
      'No stop', 'FOMO', 'No entry tactic', 'Wrong trade', 'Gambling', 'No setup', 'Copied', 'Added prematurely',
      'Against the trend', 'Accidentally closed', 'Stop too tight',
    ]),
  };
}

const DAY_TRADE_SCALP = { id: 'setups:day-trade-scalp', label: 'Day trade scalp', type: 'daytrade', hidden: false };
const OVEREXTENSION_SETUPS = [
  { id: 'setups:overextension-reversal', label: 'Overextension reversal', type: 'combo', standalone: true, hidden: false },
  { id: 'setups:overextension-short', label: 'Overextension short', type: 'combo', standalone: true, hidden: false },
];
const SETTINGS_VERSION = 8;
// v8: no "Day trade" setup tab (day trades use entry tactics). Its setups are
// hidden, not deleted, so trades already tagged keep their label.
const retireDayTradeSetups = (lists) => ({ ...lists, setups: lists.setups.map((x) => (x.type === 'daytrade' ? { ...x, type: 'pattern', hidden: true } : x)) });
// v7: "Gamble" day-trade entry tactic (no timeframe).
const GAMBLE = { id: 'tactics:other:gamble', label: 'Gamble', group: 'Other', hidden: false, scope: 'day' };
const addGamble = (lists) => ({ ...lists, tactics: addMissing(lists.tactics, GAMBLE) });
// v6: the overextension setups sit in Action + Level (the "Other" row) as
// one-tap setups instead of under Pattern.
const OVEREXT_IDS = ['setups:overextension-reversal', 'setups:overextension-short'];
const moveOverextension = (lists) => ({ ...lists, setups: lists.setups.map((x) => (OVEREXT_IDS.includes(x.id) ? { ...x, type: 'combo', standalone: true } : x)) });
const DAY_BOUNCES = ['9 EMA Bounce', '21 EMA Bounce', '50 EMA Bounce', '200 EMA Bounce', 'VWAP Bounce'];
const BOTH_5M = ['ORB', 'TTF', '9 EMA Bounce', '21 EMA Bounce'];
function withTacticScope(tactics) {
  return tactics.map((t) => {
    if (t.group === '1M' && DAY_BOUNCES.includes(t.label)) return { ...t, scope: 'day' };
    if (t.group === '5M' && BOTH_5M.includes(t.label)) return { ...t, scope: 'both' };
    if (t.group === '5M' && DAY_BOUNCES.includes(t.label)) return { ...t, scope: 'day' };
    if (t.group === 'Other' && t.label === 'Gamble') return { ...t, scope: 'day' };
    return t;
  });
}
// v5: the 1M / 5M EMA and VWAP tactics are called "Touch", not "Bounce".
// Ids stay the same, so trades already tagged keep their tactic. Defaults are
// still built with the Bounce names so the older upgrades can find them.
const touchName = (t) => ((t.group === '1M' || t.group === '5M') && DAY_BOUNCES.includes(t.label)
  ? { ...t, label: t.label.replace(/ Bounce$/, ' Touch') } : t);
const renameTouch = (lists) => ({ ...lists, tactics: lists.tactics.map(touchName) });

// v3 → v4: day-trade entry tactics (1M and 5M bounces; 5M ORB, TTF and the
// 9/21 EMA bounces shared with swing trades).
function upgradeV4(lists, defaults) {
  let tactics = lists.tactics.map((t) => (t.group === '5M' && BOTH_5M.includes(t.label) && !t.scope ? { ...t, scope: 'both' } : t));
  const def = (group, label) => defaults.tactics.find((t) => t.group === group && t.label === label);
  let after = (t) => t.group === '5M' && t.label === '21 EMA Bounce';
  for (const label of ['50 EMA Bounce', '200 EMA Bounce', 'VWAP Bounce']) {
    tactics = addMissing(tactics, def('5M', label), after);
    after = ((l) => (t) => t.group === '5M' && t.label === l)(label);
  }
  // Put 5M in the default order (ORB, TTF, bounces, Flag Break); the user's own 5M items follow.
  const order = defaults.tactics.filter((t) => t.group === '5M').map((t) => t.label);
  const rank = (t) => { const i = order.indexOf(t.label); return i < 0 ? order.length : i; };
  const fiveMin = tactics.filter((t) => t.group === '5M').sort((x, y) => rank(x) - rank(y));
  const firstAt = tactics.findIndex((t) => t.group === '5M');
  if (firstAt >= 0) tactics = [...tactics.slice(0, firstAt).filter((t) => t.group !== '5M'), ...fiveMin, ...tactics.slice(firstAt).filter((t) => t.group !== '5M')];
  const oneMin = DAY_BOUNCES.map((label) => def('1M', label));
  tactics = [...oneMin.filter((item) => !tactics.some((t) => t.id === item.id)), ...tactics];
  return { ...lists, tactics };
}

// v1 → v2: trim the setup levels (no 4 EMA / SMAs / AVWAPs / SMA ATR
// extension; 50 EMA and 200 EMA instead), add the "Day trade scalp" setup and
// the 5M TTF entry tactic. Only touches the lists, and only once.
const DROPPED_LEVEL = (l) => l.group === 'AVWAP' || /^(4 EMA|50 SMA|100 SMA|200 SMA)$/i.test(l.label) || /SMA ATR extension/i.test(l.label);
const addMissing = (list, item, after) => {
  if (list.some((i) => i.id === item.id || (i.label.toLowerCase() === item.label.toLowerCase() && i.group === item.group))) return list;
  const at = after ? list.findIndex(after) : -1;
  return at < 0 ? [...list, item] : [...list.slice(0, at + 1), item, ...list.slice(at + 1)];
};
// v2 → v3: add the two overextension setups.
function upgradeV3(lists) {
  return { ...lists, setups: OVEREXTENSION_SETUPS.reduce((l, item) => addMissing(l, item), lists.setups) };
}
function upgradeV2(lists, defaults) {
  const level = (label) => defaults.levels.find((l) => l.label === label);
  let levels = lists.levels.filter((l) => !DROPPED_LEVEL(l));
  levels = addMissing(levels, level('50 EMA'), (l) => l.group === 'Daily' && l.label === '21 EMA');
  levels = addMissing(levels, level('200 EMA'), (l) => l.group === 'Daily' && l.label === '50 EMA');
  const ttf = defaults.tactics.find((t) => t.group === '5M' && t.label === 'TTF');
  return {
    ...lists,
    levels,
    setups: addMissing(lists.setups, DAY_TRADE_SCALP),
    tactics: addMissing(lists.tactics, ttf, (t) => t.group === '5M' && t.label === 'ORB'),
  };
}

// Saved settings with any missing lists filled from the defaults.
export function mergeSettings(stored) {
  const s = stored && typeof stored === 'object' ? stored : {};
  const defaults = defaultLists();
  let lists = {};
  const hasList = (name) => Array.isArray(s.lists && s.lists[name]);
  for (const name of Object.keys(LIST_META)) lists[name] = hasList(name) ? s.lists[name] : defaults[name];
  if (s.lists && !(s.version >= 2)) lists = upgradeV2(lists, defaults);
  if (s.lists && !(s.version >= 3)) lists = upgradeV3(lists);
  if (s.lists && !(s.version >= 4)) lists = upgradeV4(lists, defaults);
  if (!hasList('tactics') || !(s.version >= 5)) lists = renameTouch(lists);
  if (s.lists && !(s.version >= 6)) lists = moveOverextension(lists);
  if (s.lists && !(s.version >= 7)) lists = addGamble(lists);
  if (s.lists && !(s.version >= 8)) lists = retireDayTradeSetups(lists);
  return { version: SETTINGS_VERSION, skipBefore: s.skipBefore || null, lists };
}

// Gamble has no timeframe: any "1M Gamble" tactic (added by hand) is removed
// and trades tagged with it move to the built-in Gamble. Returns the same
// objects when there's nothing to fold.
export function foldGambleTactics(rawSettings, journal) {
  const settings = mergeSettings(rawSettings);
  const strays = settings.lists.tactics.filter((t) => t.group === '1M' && /^gamble$/i.test(String(t.label).trim()));
  if (!strays.length) return { settings: rawSettings, journal, changed: false };
  const ids = new Set(strays.map((t) => t.id));
  let tactics = settings.lists.tactics.filter((t) => !ids.has(t.id));
  if (!tactics.some((t) => t.id === GAMBLE.id)) tactics = addMissing(tactics, GAMBLE);
  const nextJournal = { ...(journal || {}) };
  for (const [k, e] of Object.entries(nextJournal)) {
    if (e && ids.has(e.entryTactic)) nextJournal[k] = { ...e, entryTactic: GAMBLE.id };
  }
  return { settings: { ...settings, lists: { ...settings.lists, tactics } }, journal: nextJournal, changed: true };
}

// Removes tags that point at choices no longer in the lists (e.g. a setup
// that was deleted while other trades still had it). Those are invisible on
// the review page, so they could never be taken off by hand.
const ENTRY_REFS = [['setups', 'setups', true], ['mistakes', 'mistakes', true], ['entryTactic', 'tactics', false], ['market', 'market', false], ['sector', 'sector', false]];
export function pruneDanglingTags(settings, journal) {
  const known = {};
  for (const [, list] of ENTRY_REFS) known[list] = new Set((settings.lists[list] || []).map((i) => i.id));
  let changed = false;
  const next = { ...(journal || {}) };
  for (const [k, e] of Object.entries(next)) {
    if (!e || typeof e !== 'object') continue;
    let patch = null;
    for (const [field, list, multi] of ENTRY_REFS) {
      const v = e[field];
      if (multi && Array.isArray(v)) {
        const kept = v.filter((id) => known[list].has(id));
        if (kept.length !== v.length) (patch = patch || {})[field] = kept;
      } else if (!multi && v && !known[list].has(v)) {
        (patch = patch || {})[field] = null;
      }
    }
    if (patch) { next[k] = { ...e, ...patch }; changed = true; }
  }
  return { journal: changed ? next : journal, changed };
}

// Display label for a list item ("5M ORB" for timeframe tactics).
export function itemLabel(list, item) {
  if (!item) return '';
  if (list === 'tactics' && item.group && item.group !== 'Other') return `${item.group} ${item.label}`;
  return item.label;
}

export function findItem(settings, list, id) {
  return (settings.lists[list] || []).find((i) => i.id === id) || null;
}

// "9 EMA" + "Bounce" → "9 EMA bounce".
export function comboSetup(action, level) {
  return {
    id: `setups:combo:${action.id.split(':').pop()}+${level.id.split(':').slice(1).join('-')}`,
    label: `${level.label} ${action.label.toLowerCase()}`,
    type: 'combo', hidden: false,
  };
}

export function newItem(list, label, extra = {}) {
  const base = `${list}:${extra.group ? `${slug(extra.group)}:` : ''}${slug(label) || 'item'}`;
  return { id: `${base}-${Date.now().toString(36)}`, label: label.trim(), hidden: false, ...extra };
}

// ── Stats ────────────────────────────────────────────────────────────────────

export const STAT_DIMENSIONS = [
  { id: 'setups', label: 'Setup', list: 'setups', multi: true },
  { id: 'entryTactic', label: 'Entry tactic', list: 'tactics' },
  { id: 'mistakes', label: 'Mistake', list: 'mistakes', multi: true },
  { id: 'grade', label: 'Grade' },
];

// rows: [{ trade, entry }] for closed trades. A trade with several setups
// (tags, mistakes) counts once under each. Avg R only uses trades with a stop.
export function statsBy(rows, dimensionId, settings, accountSizes = {}) {
  const dim = STAT_DIMENSIONS.find((d) => d.id === dimensionId);
  const acc = new Map();
  for (const { trade, entry } of rows) {
    if (trade.status !== 'closed' || !entry) continue;
    const raw = entry[dimensionId];
    const values = dim.multi ? (Array.isArray(raw) ? raw : []) : raw ? [raw] : [];
    const { r } = riskOf(trade, entry, accountSizes[trade.account]);
    for (const v of values) {
      if (!acc.has(v)) acc.set(v, { id: v, count: 0, wins: 0, pnl: 0, rSum: 0, rCount: 0, holdSum: 0 });
      const a = acc.get(v);
      a.count += 1;
      if (trade.pnl > 0) a.wins += 1;
      a.pnl += trade.pnl;
      a.holdSum += trade.holdDays;
      if (r != null) { a.rSum += r; a.rCount += 1; }
    }
  }
  return [...acc.values()]
    .map((a) => ({
      id: a.id,
      label: dim.list ? itemLabel(dim.list, findItem(settings, dim.list, a.id)) : a.id,
      count: a.count,
      winRate: a.count ? a.wins / a.count : 0,
      avgR: a.rCount ? a.rSum / a.rCount : null,
      totalPnl: a.pnl,
      avgHold: a.count ? a.holdSum / a.count : 0,
    }))
    .filter((x) => x.label) // tags whose choice was deleted
    .sort((x, y) => y.count - x.count || y.totalPnl - x.totalPnl);
}

// ── Hold type (open positions) ───────────────────────────────────────────────

// How an open position is being held. Stored on the entry as holdType; no
// value means an active trade.
export const HOLD_TYPES = [
  { id: 'long_term', label: 'Long term' },
  { id: 'bag_hold', label: 'Bag hold' },
];
export const holdTypeOf = (entry) => (entry && HOLD_TYPES.some((h) => h.id === entry.holdType) ? entry.holdType : null);

// ── Open positions (no live prices) ──────────────────────────────────────────
// Size = cost basis ÷ account size. Stop = current stop, else initial stop.
// Risk = what's lost if the stop hits, as a negative fraction of the account
// (0 when the stop is at or better than cost). locked = stop protects profit.
export function positionMetrics(trade, entry, accountSize) {
  const qty = trade.openQty || 0;
  const mult = trade.mult || 1;
  const cost = trade.avgEntry;
  const basis = cost == null ? null : Math.abs(cost) * qty * mult;
  const size = toNum(accountSize);
  const acct = size && size > 0 ? size : null;
  const stop = toNum(entry && entry.currentStop) ?? toNum(entry && entry.initialStop);
  const short = trade.side === 'short';
  let riskDollars = null; let locked = null;
  if (stop != null && cost != null) {
    const lossPerUnit = short ? stop - cost : cost - stop;
    locked = lossPerUnit <= EPS;
    riskDollars = locked ? 0 : lossPerUnit * qty * mult;
  }
  return {
    cost, basis, stop, locked, riskDollars,
    sizePct: basis != null && acct ? basis / acct : null,
    riskPct: riskDollars != null && acct ? -riskDollars / acct : null,
  };
}
