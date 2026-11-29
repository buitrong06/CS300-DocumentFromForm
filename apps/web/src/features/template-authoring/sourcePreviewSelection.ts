const SELECTED_BINDING_CLASS = "pa04-selected-binding";

export function previewScrollDelta(
  start: number,
  end: number,
  viewportStart: number,
  viewportSize: number,
): number {
  if (start < viewportStart) return start - viewportStart;

  const visibleEnd = Math.min(end, start + viewportSize);
  return Math.max(0, visibleEnd - (viewportStart + viewportSize));
}

/** The DOCX renderer emits the same Field ID on every control for its saved Bindings. */
export function syncSourcePreviewSelection(viewport: HTMLElement, fieldId: string | null): void {
  let first: HTMLElement | undefined;
  for (const control of viewport.querySelectorAll<HTMLElement>("[data-field-id]")) {
    const highlighted = fieldId !== null && control.dataset.fieldId === fieldId;
    control.classList.toggle(SELECTED_BINDING_CLASS, highlighted);
    if (highlighted) first ??= control;
  }
  if (!first) return;

  const bounds = viewport.getBoundingClientRect();
  const target = first.getBoundingClientRect();
  const left = previewScrollDelta(
    target.left, target.right, bounds.left + viewport.clientLeft, viewport.clientWidth,
  );
  const top = previewScrollDelta(
    target.top, target.bottom, bounds.top + viewport.clientTop, viewport.clientHeight,
  );

  // Scroll this panel directly so the other panes and the surrounding page stay in place.
  if (left || top) viewport.scrollBy({ left, top });
}
