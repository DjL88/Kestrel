/**
 * What the shell offers every place (packages P4 to P7 use these; nothing here knows about a particular place):
 * - `useShellLayout()`: phone, tablet, desktop or wide (see dock/dockLayout.ts);
 * - `useRegisterCommands({ 'edit.undo': run, ... })`: the place runs these commands, from its keys, the top bar's Undo
 *   and Redo, macro pads, dials and game controllers alike (see input/commands.ts);
 * - `<PlacePrimary>`: the place's one primary button, put in the top bar on a computer and in the thumb row (the bottom
 *   third, above the tab bar) on a phone;
 * - `<PlaceTitle>`: words for the top bar (the shoot name, "3 of 32");
 * - `useSay()`: a message that hides by itself after 3 to 5 s (paused while read), and stays in Recent messages;
 * - the dock registry, so Ctrl/Cmd+Shift+D moves the panel of the place on screen.
 */
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ShellLayout } from './dock/dockRules';
import type { V3CommandId } from './input/commands';
import type { MessageKind } from './messageQueue';

export type CommandPhase = 'press' | 'release';
export type CommandHandler = (phase: CommandPhase) => void;

/** Handlers per command; the newest registration wins, so an open overlay can take Back from its place. */
export class CommandRegistry {
  private stacks = new Map<V3CommandId, { token: object; run: () => CommandHandler }[]>();
  private listeners = new Set<() => void>();

  add(handlers: Partial<Record<V3CommandId, () => CommandHandler>>): () => void {
    const token = {};
    for (const [id, run] of Object.entries(handlers) as [V3CommandId, () => CommandHandler][]) {
      const stack = this.stacks.get(id) ?? [];
      stack.push({ token, run });
      this.stacks.set(id, stack);
    }
    this.changed();
    return () => {
      for (const [id, stack] of this.stacks) {
        const kept = stack.filter((entry) => entry.token !== token);
        if (kept.length) this.stacks.set(id, kept); else this.stacks.delete(id);
      }
      this.changed();
    };
  }

  handler(id: V3CommandId): CommandHandler | null {
    const stack = this.stacks.get(id);
    return stack?.length ? stack[stack.length - 1].run() : null;
  }

  registered(): Set<V3CommandId> {
    return new Set(this.stacks.keys());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed() { for (const listener of this.listeners) listener(); }
}

export interface DockEntry {
  id: string;
  cycle: () => void;
  element: () => HTMLElement | null;
}

export class DockRegistry {
  private entries: DockEntry[] = [];
  add(entry: DockEntry): () => void {
    this.entries.push(entry);
    return () => { this.entries = this.entries.filter((e) => e !== entry); };
  }
  /** The panel with focus inside it, else the first one on screen. False when there is none. */
  cycle(): boolean {
    const active = typeof document === 'undefined' ? null : document.activeElement;
    const target = this.entries.find((entry) => active && entry.element()?.contains(active)) ?? this.entries[0];
    if (!target) return false;
    target.cycle();
    return true;
  }
}

export interface ShellApi {
  layout: ShellLayout;
  commands: CommandRegistry;
  docks: DockRegistry;
  say: (kind: MessageKind, text: string) => void;
  primarySlot: HTMLElement | null;
  titleSlot: HTMLElement | null;
  /** The top bar's place for a place's own icon buttons, left of Undo and Redo (Edit's Full screen). */
  toolSlot?: HTMLElement | null;
  /** Opens the Jobs list (the Jobs bar, or the sheet on a phone); Share's progress line points at it. */
  openJobs?: () => void;
}

const fallback: ShellApi = {
  layout: 'desktop', commands: new CommandRegistry(), docks: new DockRegistry(), say: () => {}, primarySlot: null, titleSlot: null,
};

export const ShellContext = createContext<ShellApi>(fallback);

export const useShell = () => useContext(ShellContext);
export const useShellLayout = () => useContext(ShellContext).layout;
export const useSay = () => useContext(ShellContext).say;

/**
 * The place runs these commands while it is mounted (and `active`). Handlers may change every render; the newest is
 * always the one run.
 */
export function useRegisterCommands(handlers: Partial<Record<V3CommandId, CommandHandler>>, active = true): void {
  const { commands } = useShell();
  const latest = useRef(handlers);
  latest.current = handlers;
  const ids = Object.keys(handlers).sort().join(' ');
  useEffect(() => {
    if (!active || !ids) return undefined;
    const entries = Object.fromEntries(ids.split(' ').map((id) => [id, () => (phase: CommandPhase) => latest.current[id as V3CommandId]?.(phase)]));
    return commands.add(entries as Partial<Record<V3CommandId, () => CommandHandler>>);
  }, [commands, ids, active]);
}

/** The place's primary button: in the top bar on a computer, in the thumb row on a phone; inline if there is no shell. */
export function PlacePrimary({ children }: { children: ReactNode }) {
  const { primarySlot } = useShell();
  return primarySlot ? createPortal(children, primarySlot) : <>{children}</>;
}

/** Words for the top bar beside the place's name. Nothing is shown when there is no shell. */
/** Icon buttons for the top bar, left of Undo and Redo (computer and tablet). Nothing is shown when there is no slot. */
export function PlaceTools({ children }: { children: ReactNode }) {
  const { toolSlot } = useShell();
  return toolSlot ? createPortal(children, toolSlot) : null;
}

export function PlaceTitle({ children }: { children: ReactNode }) {
  const { titleSlot } = useShell();
  return titleSlot ? createPortal(children, titleSlot) : null;
}
