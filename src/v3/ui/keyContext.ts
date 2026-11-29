import type { KeyContext } from './keys';

/** Where a key was pressed: fields and sliders keep their own keys, buttons keep Space and Enter. */
export function keyContext(target: EventTarget | null): KeyContext {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') return { inField: false, onButton: false };
  const inField = Boolean(element.closest('input, select, textarea, [contenteditable="true"], [role="slider"]'));
  const onButton = Boolean(element.closest('button, a[href], [role="button"], summary, label'));
  return { inField, onButton };
}
