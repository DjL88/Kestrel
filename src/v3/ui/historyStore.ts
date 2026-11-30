/**
 * History for Edit's More › History (package P6a). The engine keeps each photo's Undo steps but has no list of their
 * names (contract need for the integrator: `engine.history(id)`), so the tabs that make steps name them here, each with
 * the state it left. Going back to a step walks the engine's own Undo or Redo until the photo's state matches, so the
 * list can never disagree with Undo. Steps made elsewhere (the Auto tab, a paste) show as "Other change".
 */
import type { V3Engine } from '../contract';
import { editSignature, HistoryLog } from './adjustLogic';

export const historyLog = new HistoryLog();

const listeners = new Set<() => void>();
let version = 0;
export const historyVersion = () => version;
export function subscribeHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const told = () => { version += 1; for (const listener of listeners) listener(); };

export function photoSignature(engine: V3Engine, id: string): string | null {
  const photo = engine.snapshot().photos.find((p) => p.id === id);
  return photo ? editSignature(photo.edit) : null;
}

/** Run one engine call that is one Undo step, and list it under this name. */
export function namedStep(engine: V3Engine, id: string, label: string, run: () => void): void {
  const before = photoSignature(engine, id);
  run();
  const after = photoSignature(engine, id);
  if (before !== null && after !== null) {
    historyLog.record(id, label, before, after);
    told();
  }
}

/** Walk Undo or Redo until the photo is in a listed step's state. False when it could not be reached. */
export function goToStep(engine: V3Engine, id: string, index: number): boolean {
  const entry = historyLog.entries(id)[index];
  if (!entry) return false;
  const walk = (direction: 'undo' | 'redo') => {
    for (let i = 0; i < 100; i += 1) {
      const now = photoSignature(engine, id);
      if (now === entry.signature) return true;
      if (direction === 'undo') engine.undo(id); else engine.redo(id);
      if (photoSignature(engine, id) === now) return false; // nothing more to undo or redo
    }
    return photoSignature(engine, id) === entry.signature;
  };
  const now = photoSignature(engine, id);
  const at = now === null ? -1 : historyLog.position(id, now);
  const first: 'undo' | 'redo' = at >= 0 && index > at ? 'redo' : 'undo';
  const reached = walk(first) || walk(first === 'undo' ? 'redo' : 'undo');
  told();
  return reached;
}
