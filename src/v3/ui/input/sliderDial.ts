/**
 * The dial (or a controller stick) turns "the slider in use": the slider with focus, else the one last touched.
 *
 * A step goes through the slider itself, so it is the same reversible edit as a drag: the value changes with an input
 * event (the live preview follows), and the change is committed once the dial rests for a moment (a key-up, which is
 * when V3's CommitSlider commits), so one turn of the dial is one Undo step, not one per click.
 * Pressing the dial puts the slider back to Auto: a slider that says its Auto value (`data-auto-value`) is set to it;
 * otherwise it is sent Backspace, which every V3 slider takes as "back to Auto".
 */
export const DIAL_COMMIT_MS = 450;

/** The next value one or more steps away, kept inside the slider and on its step grid. */
export function nextSliderValue(value: number, min: number, max: number, step: number, steps: number): number {
  const size = step > 0 && Number.isFinite(step) ? step : 1;
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) ? max : 100;
  const start = Number.isFinite(value) ? value : lo;
  const raw = start + size * steps;
  const snapped = lo + Math.round((raw - lo) / size) * size;
  const decimals = Math.min(6, (String(size).split('.')[1] ?? '').length);
  return Number(Math.min(hi, Math.max(lo, snapped)).toFixed(decimals));
}

let lastSlider: HTMLElement | null = null;
let commitTimer: ReturnType<typeof setTimeout> | null = null;

const isSlider = (element: Element | null): element is HTMLElement =>
  Boolean(element && (element.matches('input[type="range"]') || element.getAttribute('role') === 'slider'));

/** Follows focus so the dial knows the slider in use. Returns a function that stops following. */
export function trackSliderInUse(root: Document = document): () => void {
  const remember = (event: Event) => {
    const target = event.target as Element | null;
    if (target && isSlider(target)) lastSlider = target as HTMLElement;
  };
  root.addEventListener('focusin', remember);
  root.addEventListener('pointerdown', remember, true);
  return () => {
    root.removeEventListener('focusin', remember);
    root.removeEventListener('pointerdown', remember, true);
  };
}

/** The slider with focus, else the last one used while it is still on the page and enabled. */
export function sliderInUse(): HTMLElement | null {
  const active = typeof document === 'undefined' ? null : document.activeElement;
  if (active && isSlider(active)) return active as HTMLElement;
  if (lastSlider && lastSlider.isConnected && !(lastSlider as HTMLInputElement).disabled) return lastSlider;
  return null;
}

const key = (element: HTMLElement, type: 'keydown' | 'keyup', name: string) =>
  element.dispatchEvent(new KeyboardEvent(type, { key: name, code: name, bubbles: true, cancelable: true }));

function scheduleCommit(element: HTMLElement) {
  if (commitTimer) clearTimeout(commitTimer);
  commitTimer = setTimeout(() => {
    commitTimer = null;
    if (!element.isConnected) return;
    key(element, 'keyup', 'ArrowRight');
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, DIAL_COMMIT_MS);
}

/** Sets a range input the way a person would, so React and the live preview see it. */
function setRangeValue(input: HTMLInputElement, value: number) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(input, String(value)); else input.value = String(value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Moves the slider in use by `steps` (negative for down). False when there is no slider in use. */
export function stepSliderInUse(steps: number): boolean {
  const element = sliderInUse();
  if (!element) return false;
  if (element instanceof HTMLInputElement) {
    const next = nextSliderValue(Number(element.value), Number(element.min || 0), Number(element.max || 100), Number(element.step || 1), steps);
    setRangeValue(element, next);
  } else {
    const name = Math.abs(steps) >= 10 ? (steps > 0 ? 'PageUp' : 'PageDown') : (steps > 0 ? 'ArrowUp' : 'ArrowDown');
    key(element, 'keydown', name);
  }
  scheduleCommit(element);
  return true;
}

/** Puts the slider in use back to Auto. False when there is no slider in use. */
export function resetSliderInUse(): boolean {
  const element = sliderInUse();
  if (!element) return false;
  const auto = element.getAttribute('data-auto-value');
  if (element instanceof HTMLInputElement && auto !== null && Number.isFinite(Number(auto))) {
    setRangeValue(element, Number(auto));
    scheduleCommit(element);
  } else {
    key(element, 'keydown', 'Backspace');
    key(element, 'keyup', 'Backspace');
  }
  return true;
}
