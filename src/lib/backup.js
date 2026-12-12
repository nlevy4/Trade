// Full-app backup / restore and the "back up recently?" reminder.
// Pure functions over a Storage-like object (localStorage in the app, a fake
// in tests), so nothing here touches React.

// Every localStorage key that holds app data. Anything stored by the app
// belongs in this list so Export picks it up — Phase 2's journal keys are
// included now so a backup made today restores cleanly later.
export const APP_DATA_KEYS = [
  'trades-data',          // Robinhood trades, notes, per-trade notes
  'trades-data-schwab',   // Schwab realized + open rows, notes
  'trade-journal',        // per-trade review entries (Phase 2)
  'journal-settings',     // editable journal choice lists (Phase 2)
  'journal-day-notes',    // one note per trading day (Phase 2)
  'app-settings',         // account sizes and other settings
];

// Bookkeeping for the reminder. Deliberately not part of a backup, so
// restoring an old file doesn't make the app think it was just backed up.
export const BACKUP_META_KEY = 'backup-meta';
export const BACKUP_FORMAT = 'trade-tracker-backup';
export const REMIND_AFTER_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Reads every app key that has data into { key: parsedValue }.
export function collectAppData(storage) {
  const data = {};
  for (const key of APP_DATA_KEYS) {
    const raw = storage.getItem(key);
    if (raw == null) continue;
    try { data[key] = JSON.parse(raw); } catch (_) { /* skip unreadable key */ }
  }
  return data;
}

export function buildBackup(storage, { appVersion, now = new Date() } = {}) {
  return {
    format: BACKUP_FORMAT,
    formatVersion: 1,
    exportedAt: now.toISOString(),
    appVersion: appVersion ?? null,
    data: collectAppData(storage),
  };
}

// Checks the shape of each key's value before anything is written, so a bad
// file can't half-load. Returns a list of problems (empty = OK).
function validateData(data) {
  const problems = [];
  const rh = data['trades-data'];
  if (rh !== undefined && !(isPlainObject(rh) && Array.isArray(rh.trades))) {
    problems.push('Robinhood data ("trades-data") has no trades list.');
  }
  const sw = data['trades-data-schwab'];
  if (sw !== undefined && !(isPlainObject(sw) && (Array.isArray(sw.realized) || Array.isArray(sw.open)))) {
    problems.push('Schwab data ("trades-data-schwab") has no realized or open list.');
  }
  for (const key of ['trade-journal', 'journal-settings', 'journal-day-notes', 'app-settings']) {
    if (data[key] !== undefined && !isPlainObject(data[key])) problems.push(`"${key}" is not an object.`);
  }
  return problems;
}

// Parses pasted or uploaded backup text. Accepts the current format and the
// older Backup format ({ "trades-data": ..., "trades-data-schwab": ... }).
// Returns { data, exportedAt, ignoredKeys } or throws an Error whose message
// is fit to show the user.
export function parseBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    throw new Error('That doesn’t look like valid JSON.');
  }
  if (!isPlainObject(parsed)) throw new Error('That JSON isn’t a Trade Tracker backup.');

  const isCurrent = parsed.format === BACKUP_FORMAT && isPlainObject(parsed.data);
  const source = isCurrent ? parsed.data : parsed;
  const data = {};
  const ignoredKeys = [];
  for (const [key, value] of Object.entries(source)) {
    if (APP_DATA_KEYS.includes(key)) data[key] = value;
    else if (!isCurrent || key !== BACKUP_META_KEY) ignoredKeys.push(key);
  }
  if (!Object.keys(data).length) throw new Error('No Trade Tracker data found in that JSON.');
  const problems = validateData(data);
  if (problems.length) throw new Error(`That backup looks damaged: ${problems.join(' ')}`);
  return { data, exportedAt: isCurrent ? parsed.exportedAt ?? null : null, ignoredKeys: isCurrent ? ignoredKeys : [] };
}

// A short human summary of what a backup holds, for the confirm prompt.
export function summarizeData(data) {
  const parts = [];
  const rh = data['trades-data'];
  if (rh) parts.push(`${rh.trades.length} Robinhood transaction${rh.trades.length === 1 ? '' : 's'}`);
  const sw = data['trades-data-schwab'];
  if (sw) {
    const r = (sw.realized || []).length, o = (sw.open || []).length;
    parts.push(`${r} Schwab closed / ${o} open row${o === 1 ? '' : 's'}`);
  }
  const j = data['trade-journal'];
  if (j) parts.push(`${Object.keys(j).length} journal entr${Object.keys(j).length === 1 ? 'y' : 'ies'}`);
  if (data['journal-settings']) parts.push('journal choices');
  if (data['journal-day-notes']) parts.push(`${Object.keys(data['journal-day-notes']).length} day notes`);
  if (data['app-settings']) parts.push('settings');
  return parts.join(', ');
}

// Writes every key in data. All-or-nothing: if any write fails (e.g. the
// browser's storage quota), every key is put back the way it was and the
// error is rethrown. Keys not in data are left untouched.
export function applyBackup(storage, data) {
  const previous = {};
  for (const key of Object.keys(data)) previous[key] = storage.getItem(key);
  try {
    for (const [key, value] of Object.entries(data)) storage.setItem(key, JSON.stringify(value));
  } catch (err) {
    for (const [key, raw] of Object.entries(previous)) {
      try {
        if (raw == null) storage.removeItem(key);
        else storage.setItem(key, raw);
      } catch (_) { /* best effort */ }
    }
    throw new Error('Could not save that backup — browser storage may be full. Nothing was changed.');
  }
}

export function readBackupMeta(storage) {
  try {
    const meta = JSON.parse(storage.getItem(BACKUP_META_KEY) || '{}');
    return isPlainObject(meta) ? meta : {};
  } catch (_) {
    return {};
  }
}

function writeBackupMeta(storage, patch) {
  const next = { ...readBackupMeta(storage), ...patch };
  try { storage.setItem(BACKUP_META_KEY, JSON.stringify(next)); } catch (_) {}
  return next;
}

export const recordExport = (storage, now = new Date()) =>
  writeBackupMeta(storage, { lastExportAt: now.toISOString(), snoozeUntil: null });

export const snoozeReminder = (storage, now = new Date(), days = 1) =>
  writeBackupMeta(storage, { snoozeUntil: new Date(now.getTime() + days * DAY_MS).toISOString() });

// Whether to show the reminder banner. Never shown when there's no data yet.
// daysSince is null when there has never been an export.
export function backupReminder(meta, { hasData, now = new Date() }) {
  const last = meta.lastExportAt ? new Date(meta.lastExportAt) : null;
  const daysSince = last ? Math.floor((now - last) / DAY_MS) : null;
  if (!hasData) return { show: false, daysSince };
  if (meta.snoozeUntil && new Date(meta.snoozeUntil) > now) return { show: false, daysSince };
  return { show: daysSince === null || daysSince >= REMIND_AFTER_DAYS, daysSince };
}

export const backupFileName = (now = new Date()) => {
  const d = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return `trade-tracker-backup-${d}.json`;
};
