import { describe, it, expect } from 'vitest';
import {
  APP_DATA_KEYS, BACKUP_META_KEY, buildBackup, parseBackup, applyBackup, summarizeData,
  readBackupMeta, recordExport, snoozeReminder, backupReminder,
} from '../src/lib/backup.js';

class FakeStorage {
  constructor(init = {}) { this.map = new Map(Object.entries(init)); this.failOn = null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { if (this.failOn === k) throw new Error('QuotaExceededError'); this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

const rh = { trades: [{ date: '2026-11-02', symbol: 'CRM', side: 'buy', qty: 3, price: 156, account: 'Individual' }], lastSynced: null, notes: 'hi', tradeNotes: { k: 'note' } };
const sw = { realized: [{ symbol: 'SPY', pnl: 10 }], open: [], notes: '', tradeNotes: {} };
const journal = { abc123: { status: 'reviewed', grade: 'A', setups: ['9 EMA bounce'] } };
const seeded = () => new FakeStorage({
  'trades-data': JSON.stringify(rh),
  'trades-data-schwab': JSON.stringify(sw),
  'trade-journal': JSON.stringify(journal),
  [BACKUP_META_KEY]: JSON.stringify({ lastExportAt: '2026-01-01T00:00:00.000Z' }),
  'unrelated-key': 'x',
});

describe('backup export', () => {
  it('includes every app key that has data, and nothing else', () => {
    const b = buildBackup(seeded(), { appVersion: 28, now: new Date('2026-12-12T15:00:00Z') });
    expect(b.format).toBe('trade-tracker-backup');
    expect(b.exportedAt).toBe('2026-12-12T15:00:00.000Z');
    expect(Object.keys(b.data).sort()).toEqual(['trade-journal', 'trades-data', 'trades-data-schwab']);
    expect(b.data['trades-data']).toEqual(rh);
    expect(APP_DATA_KEYS).toEqual(expect.arrayContaining(['trade-journal', 'journal-settings', 'app-settings']));
  });

  it('round-trips into an empty browser', () => {
    const text = JSON.stringify(buildBackup(seeded()));
    const target = new FakeStorage();
    applyBackup(target, parseBackup(text).data);
    expect(JSON.parse(target.getItem('trades-data'))).toEqual(rh);
    expect(JSON.parse(target.getItem('trade-journal'))).toEqual(journal);
    expect(target.getItem(BACKUP_META_KEY)).toBeNull();
  });
});

describe('backup import', () => {
  it('accepts the older two-key backup format', () => {
    const legacy = JSON.stringify({ 'trades-data': rh, 'trades-data-schwab': sw });
    const { data } = parseBackup(legacy);
    expect(Object.keys(data).sort()).toEqual(['trades-data', 'trades-data-schwab']);
    expect(summarizeData(data)).toBe('1 Robinhood transaction, 1 Schwab closed / 0 open rows');
  });

  it('rejects junk and damaged files with a readable message', () => {
    expect(() => parseBackup('not json')).toThrow(/valid JSON/);
    expect(() => parseBackup('[]')).toThrow(/isn’t a Trade Tracker backup/);
    expect(() => parseBackup('{"foo":1}')).toThrow(/No Trade Tracker data/);
    expect(() => parseBackup(JSON.stringify({ 'trades-data': { trades: 'nope' } }))).toThrow(/damaged/);
  });

  it('only replaces keys that are in the file', () => {
    const target = seeded();
    applyBackup(target, parseBackup(JSON.stringify({ 'trades-data': { ...rh, notes: 'new' } })).data);
    expect(JSON.parse(target.getItem('trades-data')).notes).toBe('new');
    expect(JSON.parse(target.getItem('trade-journal'))).toEqual(journal);
  });

  it('is all-or-nothing when storage runs out of space', () => {
    const target = seeded();
    const before = new Map(target.map);
    target.failOn = 'trade-journal';
    const { data } = parseBackup(JSON.stringify(buildBackup(new FakeStorage({
      'trades-data': JSON.stringify({ trades: [] }),
      'trade-journal': JSON.stringify({}),
    }))));
    expect(() => applyBackup(target, data)).toThrow(/Nothing was changed/);
    expect(target.map).toEqual(before);
  });
});

describe('backup reminder', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  it('is hidden when there is no data', () => {
    expect(backupReminder({}, { hasData: false, now }).show).toBe(false);
  });
  it('shows when there has never been an export', () => {
    expect(backupReminder({}, { hasData: true, now })).toEqual({ show: true, daysSince: null });
  });
  it('shows after 7 days, not before', () => {
    expect(backupReminder({ lastExportAt: '2026-12-06T12:00:00Z' }, { hasData: true, now })).toEqual({ show: false, daysSince: 6 });
    expect(backupReminder({ lastExportAt: '2026-12-05T12:00:00Z' }, { hasData: true, now })).toEqual({ show: true, daysSince: 7 });
  });
  it('records exports and honours a one-day snooze', () => {
    const s = new FakeStorage();
    snoozeReminder(s, now);
    expect(backupReminder(readBackupMeta(s), { hasData: true, now }).show).toBe(false);
    expect(backupReminder(readBackupMeta(s), { hasData: true, now: new Date('2026-12-13T12:00:01Z') }).show).toBe(true);
    recordExport(s, now);
    expect(readBackupMeta(s)).toEqual({ lastExportAt: now.toISOString(), snoozeUntil: null });
    expect(backupReminder(readBackupMeta(s), { hasData: true, now }).show).toBe(false);
  });
});
