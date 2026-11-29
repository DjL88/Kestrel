// Verdicts are saved on the phone first: an append-only log in IndexedDB. Nothing is ever edited or deleted;
// an undo is a new record that points at the verdict it cancels.
import { APP_VERSION } from './version.js';
import { mergeRecords } from './records.js';
import { unifiedFields, taskOfMode } from './cards.js';
import { randomId } from './rng.js';

export class MemoryBackend {
  constructor() { this.rows = []; }
  async append(rec) { this.rows.push(JSON.parse(JSON.stringify(rec))); }
  async all() { return this.rows.map((r) => JSON.parse(JSON.stringify(r))); }
}

export class IdbBackend {
  constructor(name = 'inflight-swipe') { this.name = name; this.db = null; }
  async open() {
    if (this.db) return this.db;
    this.db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(this.name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('records', { keyPath: 'seq', autoIncrement: true });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.db;
  }
  async append(rec) {
    const db = await this.open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite');
      tx.objectStore('records').add(rec);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async all() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction('records').objectStore('records').getAll();
      req.onsuccess = () => resolve(req.result.map(({ seq, ...rest }) => rest));
      req.onerror = () => reject(req.error);
    });
  }
}

export class LabelStore {
  constructor(backend, { sessionId = randomId('s'), appVersion = APP_VERSION, now = () => new Date().toISOString() } = {}) {
    this.backend = backend;
    this.sessionId = sessionId;
    this.appVersion = appVersion;
    this.now = now;
    this.raw = [];
    this.reviewer = ''; // who is judging; written on every record
  }
  async load() { this.raw = await this.backend.all(); return this; }
  effective() { return mergeRecords(this.raw); }
  rawRecords() { return this.raw.slice(); }

  // Returns the record at once (it counts immediately, so the next card needs no wait) and the disk save as a promise.
  addVerdictNow(fields) {
    const rec = {
      type: 'verdict', id: randomId('r'), appVersion: this.appVersion, sessionId: this.sessionId, ts: this.now(),
      tags: [], reshowOf: null, ...fields,
    };
    // the one record schema (task, item_id, photo_hash, candidate, reviewer, round, session, app_version), beside the older names
    Object.assign(rec, unifiedFields({ task: fields.task || taskOfMode(fields.mode), itemId: fields.itemId, hash: fields.hash, candidate: fields.candidate ?? (fields.variants ? { variants: fields.variants, picked: fields.picked ?? null } : null),
      reviewer: fields.reviewer ?? this.reviewer, round: fields.round, sessionId: this.sessionId, appVersion: this.appVersion }));
    this.raw.push(rec);
    const saved = this.backend.append(rec).catch((e) => { this.raw.splice(this.raw.indexOf(rec), 1); throw e; });
    return { rec, saved };
  }
  async addVerdict(fields) { const { rec, saved } = this.addVerdictNow(fields); await saved; return rec; }

  // Cancels this session's latest standing verdict. Returns it, or null when there is nothing to undo.
  async undoLast() {
    const mine = this.effective().filter((r) => r.sessionId === this.sessionId);
    const target = mine[mine.length - 1];
    if (!target) return null;
    const undo = { type: 'undo', id: randomId('u'), undoes: target.id, sessionId: this.sessionId, ts: this.now(), appVersion: this.appVersion };
    this.raw.push(undo);
    try { await this.backend.append(undo); } catch (e) { this.raw.splice(this.raw.indexOf(undo), 1); throw e; }
    return target;
  }

  // Photos already judged in a mode (by the hash of the original file's bytes), so a resumed batch skips them.
  doneSources(mode) {
    return new Set(this.effective().filter((r) => r.mode === mode && (r.cardKey || r.srcHash) && !r.reshowOf).map((r) => r.cardKey || r.srcHash));
  }
  sessionCount() { return this.effective().filter((r) => r.sessionId === this.sessionId && !r.reshowOf).length; }

  // Adds records from an earlier export. Returns how many were new.
  async importRecords(records) {
    const known = new Set(this.raw.map((r) => r.id));
    let added = 0;
    for (const r of records) {
      if (!r || typeof r.id !== 'string' || known.has(r.id) || (r.type !== 'verdict' && r.type !== 'undo')) continue;
      await this.backend.append(r);
      this.raw.push(r);
      known.add(r.id);
      added++;
    }
    return added;
  }
}
