/**
 * Undo and Redo for Choose (owner's release walkthrough, 1 Dec: "picks and rejects with Undo"; the Neurodivergent
 * review: "Undo for everything"). Choose's decisions (Keep, Set aside, Undecided), stars and picks went straight to the
 * engine with no way back except doing the opposite by hand. Every one now goes through `ChoiceUndo.wrap`, which notes
 * each photo's choices before the change; changes made by one action (a key on a selection of twenty photos, a
 * button) are one step. Ctrl/Cmd+Z and the top bar's Undo put them back exactly as they were; Redo does them again.
 * Nothing here decides: it only puts back what the person themselves had chosen, through the same engine calls.
 */
import type { V3Decision, V3Engine } from '../contract';

interface Choice { decision: V3Decision; picked: boolean; rating: number }
interface Step { before: Map<string, Choice>; after: Map<string, Choice> | null }

type ChoiceEngine = Pick<V3Engine, 'snapshot' | 'setDecision' | 'setPicked' | 'setRating'>;

export class ChoiceUndo {
  private past: Step[] = [];
  private future: Step[] = [];
  private open: Step | null = null;

  constructor(private readonly engine: ChoiceEngine, private readonly limit = 100) {}

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  private now(id: string): Choice | null {
    const photo = this.engine.snapshot().photos.find((p) => p.id === id);
    return photo ? { decision: photo.decision, picked: photo.picked, rating: photo.rating } : null;
  }

  /** Notes a photo's choices before a change. Changes in the same turn of the event loop are one step. */
  record(id: string): void {
    if (!this.open) {
      const step: Step = { before: new Map(), after: null };
      this.open = step;
      this.past.push(step);
      if (this.past.length > this.limit) this.past.shift();
      this.future = [];
      queueMicrotask(() => { if (this.open === step) this.open = null; });
    }
    if (!this.open.before.has(id)) {
      const choice = this.now(id);
      if (choice) this.open.before.set(id, choice);
    }
  }

  /** Puts each photo back to these choices, changing only what differs (so nothing else is marked as touched). */
  private apply(choices: Map<string, Choice>): void {
    for (const [id, want] of choices) {
      const have = this.now(id);
      if (!have) continue;
      if (have.decision !== want.decision) this.engine.setDecision(id, want.decision);
      // Setting aside also drops a pick; so the pick is put back after the decision.
      if (this.now(id)?.picked !== want.picked) this.engine.setPicked(id, want.picked);
      if (have.rating !== want.rating) this.engine.setRating(id, want.rating);
    }
  }

  /** Takes back the last step: how many photos it put back (0 when there was nothing to undo). */
  undo(): number {
    this.open = null;
    const step = this.past.pop();
    if (!step) return 0;
    step.after = new Map();
    for (const id of step.before.keys()) {
      const choice = this.now(id);
      if (choice) step.after.set(id, choice);
    }
    this.apply(step.before);
    this.future.push(step);
    return step.before.size;
  }

  /** Does the last undone step again: how many photos it changed (0 when there was nothing to redo). */
  redo(): number {
    this.open = null;
    const step = this.future.pop();
    if (!step?.after) return 0;
    this.apply(step.after);
    this.past.push(step);
    return step.after.size;
  }

  /** The engine with Choose's choices recorded; everything else passes straight through. */
  wrap<E extends ChoiceEngine>(engine: E): E {
    const recording = {
      setDecision: (id: string, decision: V3Decision) => { this.record(id); engine.setDecision(id, decision); },
      setPicked: (id: string, picked: boolean) => { this.record(id); engine.setPicked(id, picked); },
      setRating: (id: string, rating: number) => { this.record(id); engine.setRating(id, rating); },
    };
    return new Proxy(engine, {
      get(target, key, receiver) {
        if (key in recording) return recording[key as keyof typeof recording];
        const value = Reflect.get(target, key, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }
}
