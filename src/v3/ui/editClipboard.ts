/**
 * The edit last copied (Edit's Copy edit, Ctrl+Shift+C, or Choose's photo menu): one photo id for this session, so a
 * copy made in Edit can be pasted on several photos ticked in Choose. Never stored: it is gone when the app closes.
 */
let copied: string | null = null;

export function copiedEdit(): string | null { return copied; }
export function setCopiedEdit(id: string | null): void { copied = id; }
