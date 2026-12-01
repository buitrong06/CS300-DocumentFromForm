import type { CandidateStatus } from "./formGeneration";

const SELECTED_BINDING_CLASS = "pa04-selected-binding";
const STATUS_CLASSES: Record<CandidateStatus, string> = {
  proposed: "pa04-binding-proposed",
  accepted: "pa04-binding-accepted",
  rejected: "pa04-binding-rejected",
};

export function bindingStatusClass(status: CandidateStatus | undefined): string | null {
  return status ? STATUS_CLASSES[status] : null;
}

export function computePreviewFitScale(availableWidth: number, naturalWidth: number): number {
  if (!Number.isFinite(availableWidth) || !Number.isFinite(naturalWidth) || naturalWidth <= 0) {
    return 1;
  }
  const raw = availableWidth / naturalWidth;
  return Math.round(Math.min(1, Math.max(0.45, raw)) * 1000) / 1000;
}

export function clampPreviewZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.round(Math.min(1.5, Math.max(0.45, scale)) * 100) / 100;
}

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

/** Reflect each Field's review status directly onto its rendered DOCX preview controls. */
export function syncSourcePreviewStatuses(
  viewport: HTMLElement,
  statuses: ReadonlyMap<string, CandidateStatus>,
): void {
  const allStatusClasses = Object.values(STATUS_CLASSES);
  for (const control of viewport.querySelectorAll<HTMLElement>("[data-field-id]")) {
    const activeClass = bindingStatusClass(statuses.get(control.dataset.fieldId ?? ""));
    for (const className of allStatusClasses) {
      control.classList.toggle(className, className === activeClass);
    }
  }
}

/** Prevent misleading typing into static template preview controls; clicks select the Field instead. */
export function lockSourcePreviewControls(viewport: HTMLElement): void {
  for (const control of viewport.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    "input[data-field-id], textarea[data-field-id]",
  )) {
    if (control instanceof HTMLInputElement && control.type === "checkbox") {
      control.tabIndex = -1;
    } else {
      control.readOnly = true;
    }
  }
}

export function resolveClickedFieldId(
  fieldId: string | undefined,
  knownFieldIds: ReadonlySet<string>,
): string | null {
  return fieldId && knownFieldIds.has(fieldId) ? fieldId : null;
}
