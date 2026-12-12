// Pure trade-matching helpers (no React), shared by the app and its tests.


// Parses OCC-style option symbols like "SPY260616C00754000" or "SPY  260616C00754000"
// into { root, right, strike, dateLabel, label }. Returns null for plain equity tickers.
export function parseOptionSymbol(raw) {
  if (!raw) return null;
  const compact = raw.replace(/\s+/g, '');
  const m = compact.match(/^([A-Z]{1,6})(\d{6})([CP])(\d{8})$/);
  if (!m) return null;
  const [, root, yymmdd, right, strikeRaw] = m;
  const mm = parseInt(yymmdd.slice(2, 4), 10);
  const dd = parseInt(yymmdd.slice(4, 6), 10);
  const yy = yymmdd.slice(0, 2);
  const strike = parseInt(strikeRaw, 10) / 1000;
  const strikeLabel = strike % 1 === 0 ? strike.toFixed(0) : strike.toFixed(2);
  const rightLabel = right === 'C' ? 'Call' : 'Put';
  const dateLabel = `${mm}/${dd}/${yy}`;
  const expirationISO = `20${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  return { root, right: rightLabel, strike, dateLabel, expirationISO, label: `${root} $${strikeLabel} ${rightLabel} · ${dateLabel}` };
}

// Builds a realized-trade row for one matched (lot, closing-transaction) pair.
// isShort true means covering a short (txn is the buy, lot is the short-open sell).
export function closeLot(lot, txn, matched, mult, isShort) {
  return {
    symbol: txn.symbol, desc: txn.desc, qty: matched,
    buyPrice: isShort ? txn.price : lot.price,
    sellPrice: isShort ? lot.price : txn.price,
    openDate: lot.date, closeDate: txn.date,
    pnl: (isShort ? lot.price - txn.price : txn.price - lot.price) * matched * mult,
    isOption: mult === 100, isShort,
    account: lot.account || txn.account,
    // role 'close' = the closing transaction (the sell for a long, the
    // buy-to-close for a short); role 'open' = the opening lot it matched.
    // Merged rows (see the grouping in computeRealized) concatenate these,
    // so always filter by role rather than by position in the array.
    legs: [{ idx: txn._idx, qty: matched, role: 'close' }, { idx: lot.idx, qty: matched, role: 'open' }],
  };
}

// Sums, per raw trades-array index, how much quantity to trim when deleting
// the given realized rows. By default only the closing legs are counted, so
// the opening lots they matched go back to being open positions; pass
// withOpening to also remove those opening lots.
export function legRemovals(rows, withOpening = false) {
  const removeQty = {};
  for (const r of rows) {
    for (const leg of r.legs || []) {
      if (leg.role !== 'close' && !withOpening) continue;
      removeQty[leg.idx] = (removeQty[leg.idx] || 0) + leg.qty;
    }
  }
  return removeQty;
}

// Removes and returns the queue entry matching a manually-picked lot
// (identified by its open date + price, since that survives array edits
// better than a positional index), or null if there's no such lot anymore.
function takeTargetedLot(queue, targetDate, targetPrice) {
  if (targetDate == null || targetPrice == null) return null;
  const pos = queue.findIndex((l) => l.date === targetDate && Math.abs(l.price - targetPrice) < 1e-6);
  if (pos === -1) return null;
  return { lot: queue[pos], pos };
}

// FIFO-match buy/sell legs per symbol. Handles both long trades (buy→sell)
// and short trades like sold puts (sell→buy). Each direction uses its own lot
// queue. A sell (or buy-to-close) can pin itself to a specific lot via
// targetLotDate/targetLotPrice — set from the manual-trade lot picker — to
// support cases like "sell against the lower-cost tax lot", ahead of FIFO.
export function computeRealized(trades) {
  const sorted = trades
    .map((t, idx) => ({ ...t, _idx: idx }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const longLots = {};
  const shortLots = {};
  const realized = [];
  for (const t of sorted) {
    const mult = parseOptionSymbol(t.symbol) ? 100 : 1;
    const key = `${t.account}|${t.symbol}`;
    if (!longLots[key]) longLots[key] = [];
    if (!shortLots[key]) shortLots[key] = [];
    if (t.side === 'buy') {
      if (shortLots[key].length > 0) {
        // Buy-to-close a short position (e.g. buying back a sold put)
        let remaining = t.qty;
        const targeted = takeTargetedLot(shortLots[key], t.targetLotDate, t.targetLotPrice);
        if (targeted) {
          const { lot, pos } = targeted;
          const matched = Math.min(remaining, lot.qty);
          realized.push(closeLot(lot, t, matched, mult, true));
          lot.qty -= matched;
          remaining -= matched;
          if (lot.qty <= 1e-9) shortLots[key].splice(pos, 1);
        }
        while (remaining > 1e-9 && shortLots[key].length) {
          const lot = shortLots[key][0];
          const matched = Math.min(remaining, lot.qty);
          realized.push(closeLot(lot, t, matched, mult, true));
          lot.qty -= matched;
          remaining -= matched;
          if (lot.qty <= 1e-9) shortLots[key].shift();
        }
        if (remaining > 1e-9) longLots[key].push({ qty: remaining, price: t.price, date: t.date, account: t.account, idx: t._idx });
      } else {
        longLots[key].push({ qty: t.qty, price: t.price, date: t.date, account: t.account, idx: t._idx });
      }
    } else {
      if (longLots[key].length > 0) {
        // Sell-to-close a long position
        let remaining = t.qty;
        const targeted = takeTargetedLot(longLots[key], t.targetLotDate, t.targetLotPrice);
        if (targeted) {
          const { lot, pos } = targeted;
          const matched = Math.min(remaining, lot.qty);
          realized.push(closeLot(lot, t, matched, mult, false));
          lot.qty -= matched;
          remaining -= matched;
          if (lot.qty <= 1e-9) longLots[key].splice(pos, 1);
        }
        while (remaining > 1e-9 && longLots[key].length) {
          const lot = longLots[key][0];
          const matched = Math.min(remaining, lot.qty);
          realized.push(closeLot(lot, t, matched, mult, false));
          lot.qty -= matched;
          remaining -= matched;
          if (lot.qty <= 1e-9) longLots[key].shift();
        }
        if (remaining > 1e-9) shortLots[key].push({ qty: remaining, price: t.price, date: t.date, account: t.account, idx: t._idx });
      } else {
        // Sell-to-open a short position (e.g. selling a put)
        shortLots[key].push({ qty: t.qty, price: t.price, date: t.date, account: t.account, idx: t._idx });
      }
    }
  }
  const openPositions = [];
  for (const [key, arr] of Object.entries(longLots)) {
    const remaining = arr.filter((l) => l.qty > 1e-9);
    if (!remaining.length) continue;
    const symbol = key.slice(key.indexOf('|') + 1);
    const totalQty = remaining.reduce((s, l) => s + l.qty, 0);
    const totalCost = remaining.reduce((s, l) => s + l.qty * l.price, 0);
    openPositions.push({
      symbol, qty: totalQty, avgPrice: totalCost / totalQty,
      account: remaining[0]?.account || '',
      openDate: remaining.reduce((min, l) => (!min || l.date < min ? l.date : min), null),
      isShort: false,
      lots: remaining.map((l) => ({ idx: l.idx, qty: l.qty, price: l.price, date: l.date })),
    });
  }
  for (const [key, arr] of Object.entries(shortLots)) {
    const remaining = arr.filter((l) => l.qty > 1e-9);
    if (!remaining.length) continue;
    const symbol = key.slice(key.indexOf('|') + 1);
    const totalQty = remaining.reduce((s, l) => s + l.qty, 0);
    const totalCost = remaining.reduce((s, l) => s + l.qty * l.price, 0);
    openPositions.push({
      symbol, qty: totalQty, avgPrice: totalCost / totalQty,
      account: remaining[0]?.account || '',
      openDate: remaining.reduce((min, l) => (!min || l.date < min ? l.date : min), null),
      isShort: true,
      lots: remaining.map((l) => ({ idx: l.idx, qty: l.qty, price: l.price, date: l.date })),
    });
  }

  // Group legs closed at the same price on the same day (e.g. one sell filled
  // against several buy lots at different prices, or several same-priced sell
  // fills logged as separate records) into a single row with a qty-weighted
  // avg entry price, instead of one row per matched lot/fill. Shares only —
  // options (esp. 0DTE, which often have several distinct same-day trades at
  // the same fill price) are kept as separate rows.
  const groups = new Map();
  realized.forEach((r, i) => {
    const closePrice = r.isShort ? r.buyPrice : r.sellPrice;
    const key = r.isOption ? `opt-${i}` : `${r.symbol}|${r.account}|${r.closeDate}|${closePrice}|${r.isShort}`;
    let g = groups.get(key);
    if (!g) {
      g = { ...r, buyNotional: r.buyPrice * r.qty, sellNotional: r.sellPrice * r.qty, legs: [...r.legs] };
      groups.set(key, g);
    } else {
      g.qty += r.qty;
      g.pnl += r.pnl;
      g.buyNotional += r.buyPrice * r.qty;
      g.sellNotional += r.sellPrice * r.qty;
      g.legs.push(...r.legs);
      if (r.openDate < g.openDate) g.openDate = r.openDate;
    }
  });
  const coalesced = [...groups.values()].map((g) => {
    const { buyNotional, sellNotional, ...rest } = g;
    return { ...rest, buyPrice: buyNotional / g.qty, sellPrice: sellNotional / g.qty };
  });

  return { realized: coalesced, openPositions };
}

// Applies a legRemovals() map to the raw trades array: trims each indexed
// row's qty by the given amount and drops rows that reach zero.
export function applyRemovals(trades, removeQty) {
  return trades
    .map((t, i) => {
      const rem = removeQty[i];
      if (!rem) return t;
      const newQty = t.qty - rem;
      return newQty > 1e-9 ? { ...t, qty: newQty } : null;
    })
    .filter(Boolean);
}

// Parses pasted Robinhood JSON (the import format in the README) into raw
// trade rows. Throws an Error with a user-facing message.
export function parseRobinhoodImport(rawText) {
  const clean = rawText.replace(/```json|```/g, '').trim();
  const start = clean.indexOf('[');
  const end = clean.lastIndexOf(']');
  if (start === -1 || end === -1) throw new Error('Could not find a JSON array in the pasted text');

  const parsed = JSON.parse(clean.slice(start, end + 1));
  const incoming = parsed
    .map((t) => ({ date: t.d || t.date, symbol: t.s || t.symbol, desc: t.n || t.desc || '', side: t.a || t.side, qty: Number(t.q ?? t.qty), price: Number(t.p ?? t.price), account: t.c || t.account || '' }))
    .filter((t) => t.date && t.symbol && t.qty > 0 && t.price > 0 && (t.side === 'buy' || t.side === 'sell'));

  if (!incoming.length) throw new Error('No valid trades found in the pasted data');
  return incoming;
}

// Adds imported rows to the existing history, skipping ones already there
// (matched by date/symbol/side/qty/price, counting duplicates), then sorts by
// date. Existing rows keep their relative order.
export function mergeImportedTrades(trades, incoming) {
  const keyOf = (t) => `${t.date}|${t.symbol}|${t.side}|${t.qty}|${t.price}`;
  const existingCounts = {};
  for (const t of trades) {
    const k = keyOf(t);
    existingCounts[k] = (existingCounts[k] || 0) + 1;
  }
  const merged = [...trades];
  let added = 0;
  for (const t of incoming) {
    const k = keyOf(t);
    const have = existingCounts[k] || 0;
    if (have > 0) { existingCounts[k] = have - 1; } else { merged.push(t); added++; }
  }
  merged.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { merged, added };
}
