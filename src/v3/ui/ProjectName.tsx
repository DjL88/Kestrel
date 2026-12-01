/**
 * The open project's name, renamable where it is shown (owner, V3 test on V2Proto, 1 Dec 2026: "what if I want a new
 * project? How do I name it?"): a quiet button with the name; pressed, a text field with Save and Cancel. Enter saves,
 * Esc cancels, and focus goes back to the button. An empty name is never saved.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { T, say } from './text';

export function ProjectName({ name, onRename, testId = 'v3-project-name', label }: { name: string; onRename: (name: string) => void; testId?: string; label?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!editing) setDraft(name); }, [name, editing]);
  useEffect(() => { if (editing) field.current?.select(); }, [editing]);
  const close = () => { setEditing(false); requestAnimationFrame(() => button.current?.focus()); };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const next = draft.trim();
    if (next && next !== name) onRename(next);
    close();
  };
  if (!editing) {
    return (
      <button ref={button} type="button" className="v3-link-button v3-project-name" data-testid={testId}
        title={T.projectRenameTip} aria-label={`${say('projectInHeader', { name })}. ${T.projectRenameTip}`} onClick={() => setEditing(true)}>
        {label ?? name}
      </button>
    );
  }
  return (
    <form className="v3-row v3-project-name-edit" onSubmit={save} data-testid={`${testId}-edit`}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
      <label className="v3-sr-only" htmlFor={`${testId}-field`}>{T.projectNameLabel}</label>
      <input ref={field} id={`${testId}-field`} className="v3-input" value={draft} maxLength={120} onChange={(event) => setDraft(event.currentTarget.value)} />
      <button type="submit" className="v3-button" disabled={!draft.trim()}>{T.projectSave}</button>
      <button type="button" className="v3-button v3-quiet" onClick={close}>{T.cancel}</button>
    </form>
  );
}

/**
 * "New project…" on Add: a name (the day's default, editable) and Create and add photos. The project open now is kept
 * in Projects; the new one opens empty and the photo picker opens for it.
 */
export function NewProjectForm({ defaultName, onCreate, onCancel }: { defaultName: string; onCreate: (name: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(defaultName);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.select(); }, []);
  return (
    <form className="v3-card v3-new-project" data-testid="v3-new-project-form"
      onSubmit={(event) => { event.preventDefault(); onCreate(draft.trim() || defaultName); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel(); } }}>
      <p className="v3-muted">{T.newProjectTip}</p>
      <label className="v3-field">
        <span>{T.projectNameLabel}</span>
        <input ref={field} className="v3-input" value={draft} maxLength={120} onChange={(event) => setDraft(event.currentTarget.value)} data-testid="v3-new-project-name" />
      </label>
      <div className="v3-row">
        <button type="submit" className="v3-primary" data-testid="v3-new-project-create">{T.newProjectCreate}</button>
        <button type="button" className="v3-button v3-quiet" onClick={onCancel}>{T.cancel}</button>
      </div>
    </form>
  );
}
