/**
 * One headed section of a panel: a `<section>` named by its own heading (a noun phrase for the job, "Subject", "Save
 * options"), with a divider and the same spacing everywhere. `hint` is one short line under the heading.
 */
import { useId, type ReactNode } from 'react';

export function Section({ title, hint, children, testId, className }: { title: string; hint?: string; children: ReactNode; testId?: string; className?: string }) {
  const id = useId();
  return (
    <section className={`v3-section${className ? ` ${className}` : ''}`} aria-labelledby={id} data-testid={testId}>
      <h3 id={id} className="v3-small-heading">{title}</h3>
      {hint && <p className="v3-hint v3-section-hint">{hint}</p>}
      {children}
    </section>
  );
}
