// Journal storage: entries, choice lists, day notes and app settings, each in
// its own localStorage key (kept apart from the trades data on purpose, so
// re-importing trades never touches them). Every write reports failure
// instead of failing silently.
import { useCallback, useMemo, useRef, useState } from 'react';
import { foldGambleTactics, mergeSettings, pruneDanglingTags, saveEntryPatch } from '../lib/journal.js';

export const JOURNAL_KEY = 'trade-journal';
export const SETTINGS_KEY = 'journal-settings';
export const DAY_NOTES_KEY = 'journal-day-notes';
export const APP_SETTINGS_KEY = 'app-settings';

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? JSON.parse(raw) : fallback;
    return v && typeof v === 'object' ? v : fallback;
  } catch (_) {
    return fallback;
  }
}

export function useJournalStore() {
  // One-time tidy on load (e.g. a hand-made "1M Gamble" folds into Gamble).
  const [initial] = useState(() => {
    const r = foldGambleTactics(read(SETTINGS_KEY, null), read(JOURNAL_KEY, {}));
    // Only when saved choices exist: with none (or unreadable ones) every
    // custom tag would look deleted.
    if (r.settings && r.settings.lists && r.settings.lists.setups) {
      const pruned = pruneDanglingTags(mergeSettings(r.settings), r.journal);
      if (pruned.changed) { r.journal = pruned.journal; r.changed = true; }
    }
    if (r.changed) {
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(r.settings));
        localStorage.setItem(JOURNAL_KEY, JSON.stringify(r.journal));
      } catch (_) { /* kept in memory; saved with the next change */ }
    }
    return r;
  });
  const [journal, setJournal] = useState(initial.journal);
  const [rawSettings, setRawSettings] = useState(initial.settings);
  const [dayNotes, setDayNotes] = useState(() => read(DAY_NOTES_KEY, {}));
  const [appSettings, setAppSettings] = useState(() => read(APP_SETTINGS_KEY, {}));
  const [saveError, setSaveError] = useState(null);
  // Latest values, so a burst of quick edits never builds on a stale copy.
  const ref = useRef({ journal, rawSettings, dayNotes, appSettings });

  const write = useCallback((key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      setSaveError(null);
    } catch (_) {
      setSaveError('Couldn’t save your last change — browser storage may be full. Download a backup now.');
    }
  }, []);

  const settings = useMemo(() => mergeSettings(rawSettings), [rawSettings]);

  const updateEntry = useCallback((trade, linkedEntryId, patch) => {
    const next = saveEntryPatch(ref.current.journal, trade, linkedEntryId, patch);
    ref.current.journal = next;
    setJournal(next);
    write(JOURNAL_KEY, next);
  }, [write]);

  // fn receives the full merged settings and returns the next settings.
  // If a choice was deleted, every trade tagged with it drops that tag too.
  const updateSettings = useCallback((fn) => {
    const next = fn(mergeSettings(ref.current.rawSettings));
    ref.current.rawSettings = next;
    setRawSettings(next);
    write(SETTINGS_KEY, next);
    const pruned = pruneDanglingTags(mergeSettings(next), ref.current.journal);
    if (pruned.changed) {
      ref.current.journal = pruned.journal;
      setJournal(pruned.journal);
      write(JOURNAL_KEY, pruned.journal);
    }
  }, [write]);

  const setDayNote = useCallback((date, text) => {
    const next = { ...ref.current.dayNotes };
    if (text && text.trim()) next[date] = text; else delete next[date];
    ref.current.dayNotes = next;
    setDayNotes(next);
    write(DAY_NOTES_KEY, next);
  }, [write]);

  const setAccountSize = useCallback((account, value) => {
    const sizes = { ...(ref.current.appSettings.accountSizes || {}) };
    const n = Number(value);
    if (value === '' || !Number.isFinite(n) || n <= 0) delete sizes[account]; else sizes[account] = n;
    const next = { ...ref.current.appSettings, accountSizes: sizes };
    ref.current.appSettings = next;
    setAppSettings(next);
    write(APP_SETTINGS_KEY, next);
  }, [write]);

  return {
    journal, settings, dayNotes, appSettings, saveError,
    accountSizes: appSettings.accountSizes || {},
    updateEntry, updateSettings, setDayNote, setAccountSize,
  };
}
