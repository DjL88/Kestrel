/**
 * Pointer capture that never throws. `setPointerCapture` throws when the browser no longer knows the pointer (it was
 * already released, or the events came from an assistive tool that sends its own): the release walkthrough (1 Dec)
 * saw "No active pointer with the given id is found", and on the Before button that stopped Before from showing.
 * Capture is a nicety (the drag keeps going outside the element); without it the gesture still works.
 */
export function capturePointer(element: Element, pointerId: number): void {
  try { element.setPointerCapture?.(pointerId); } catch { /* the pointer is gone; nothing to hold */ }
}
