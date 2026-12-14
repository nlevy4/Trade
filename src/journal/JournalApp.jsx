// Routes between the journal screens. The list filters live here so they
// survive a trip to a review page and back.
import { useMemo, useState } from 'react';
import { COLORS } from '../theme.js';
import JournalList, { DEFAULT_FILTERS } from './JournalList.jsx';
import ReviewPage from './ReviewPage.jsx';
import ChoicesPage from './ChoicesPage.jsx';
import StatsPage from './StatsPage.jsx';
import PositionsPage from './PositionsPage.jsx';
import { Btn, panel } from './ui.jsx';

export default function JournalApp({ view, navigate, rows, store, accounts }) {
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const settings = store.settings;
  const byId = useMemo(() => new Map(rows.map((r) => [r.trade.id, r])), [rows]);

  // How many trades use each choice, shown on the Edit choices screen.
  const usage = useMemo(() => {
    const u = {};
    const bump = (id) => { if (id) u[id] = (u[id] || 0) + 1; };
    for (const r of rows) {
      const e = r.entry;
      if (!e) continue;
      [e.market, e.sector, e.entryTactic].forEach(bump);
      [...(e.setups || []), ...(e.mistakes || [])].forEach(bump);
    }
    return u;
  }, [rows]);

  const editChoices = (focus) => navigate({ name: 'choices', focus, back: view });

  if (view.name === 'stats') return <StatsPage rows={rows} settings={settings} accounts={accounts} />;

  if (view.name === 'positions') {
    return <PositionsPage rows={rows} store={store}
      onOpen={(tradeId, queue) => navigate({ name: 'review', tradeId, queue, from: 'positions' })}
      onEditChoices={() => navigate({ name: 'choices', focus: 'settings', back: view })} />;
  }

  if (view.name === 'choices') {
    return <ChoicesPage settings={settings} store={store} accounts={accounts} usage={usage} focus={view.focus}
      onBack={() => navigate(view.back || { name: 'journal' })} />;
  }

  if (view.name === 'review') {
    const queue = (view.queue || []).filter((id) => byId.has(id));
    const row = byId.get(view.tradeId);
    const back = () => navigate({ name: view.from || 'journal' });
    if (!row) {
      return (
        <div style={{ ...panel, padding: 30, textAlign: 'center', color: COLORS.dim, fontSize: 13 }}>
          That trade isn’t in your history any more (it may have been deleted or edited).
          <div style={{ marginTop: 12 }}><Btn onClick={back}>Back</Btn></div>
        </div>
      );
    }
    const index = Math.max(0, queue.indexOf(row.trade.id));
    const list = queue.length ? queue : [row.trade.id];
    const go = (i) => navigate({ ...view, tradeId: list[i] });
    // Next trade in this list that still needs review, wrapping around.
    let nextToReview = null;
    for (let k = 1; k <= list.length; k++) {
      const id = list[(index + k) % list.length];
      if (id !== row.trade.id && byId.get(id)?.status === 'to_review') { nextToReview = id; break; }
    }
    if (!nextToReview) {
      const anyId = rows.find((r) => r.status === 'to_review' && r.trade.id !== row.trade.id)?.trade.id;
      if (anyId) nextToReview = anyId;
    }
    return (
      <ReviewPage key={row.trade.id} row={row} index={index} total={list.length}
        onPrev={() => go(index - 1)} onNext={() => go(index + 1)} onBack={back}
        hasNextToReview={!!nextToReview}
        onNextToReview={() => navigate({ ...view, tradeId: nextToReview, queue: list.includes(nextToReview) ? list : rows.filter((r) => r.status === 'to_review').map((r) => r.trade.id) })}
        settings={settings} store={store} onEditChoices={editChoices} />
    );
  }

  return (
    <JournalList rows={rows} settings={settings} store={store} accounts={accounts} filters={filters} setFilters={setFilters}
      onOpen={(tradeId, queue) => navigate({ name: 'review', tradeId, queue, from: 'journal' })}
      onEditChoices={() => editChoices(null)} onOpenPositions={() => navigate({ name: 'positions' })} />
  );
}
