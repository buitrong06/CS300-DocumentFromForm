export type DraftSaveState = "loading" | "saved" | "unsaved" | "saving" | "error" | "conflict";

export interface DraftFieldConflict {
  fieldKey: string;
  serverValue: string | undefined;
}

export function mergeDraftValues(
  base: Record<string, string>,
  local: Record<string, string>,
  server: Record<string, string>,
  editableKeys: string[],
): { values: Record<string, string>; conflicts: DraftFieldConflict[] } {
  const values = { ...server };
  const conflicts: DraftFieldConflict[] = [];

  for (const fieldKey of editableKeys) {
    const baseValue = base[fieldKey] ?? "";
    const localValue = local[fieldKey] ?? "";
    const serverValue = server[fieldKey] ?? "";
    if (localValue === baseValue || localValue === serverValue) continue;

    values[fieldKey] = localValue;
    if (serverValue !== baseValue) {
      conflicts.push({ fieldKey, serverValue: server[fieldKey] });
    }
  }

  return { values, conflicts };
}

export function hasUnsavedDraftEdits(
  localValues: Record<string, string>,
  persistedValues: Record<string, string>,
): boolean {
  const localKeys = Object.keys(localValues);
  const persistedKeys = Object.keys(persistedValues);
  if (localKeys.length !== persistedKeys.length) return true;
  return localKeys.some((key) => localValues[key] !== persistedValues[key]);
}

export function canExportPersistedDraft(
  state: DraftSaveState,
  localValues: Record<string, string>,
  persistedValues: Record<string, string>,
): boolean {
  return state === "saved" && !hasUnsavedDraftEdits(localValues, persistedValues);
}

/** Network, server and rate-limit failures are transient; other 4xx need the filler. */
export function isRetryableSaveStatus(status: number | null): boolean {
  return status === null || status === 408 || status === 429 || status >= 500;
}

export function saveRetryDelayMs(failedAttempts: number): number {
  return Math.min(30_000, 2_000 * 2 ** Math.max(0, failedAttempts - 1));
}

/** Editors may emit change events while mounting; only a different value is an edit. */
export function isRealEdit(
  values: Record<string, string>,
  fieldKey: string,
  next: string,
): boolean {
  return (values[fieldKey] ?? "") !== next;
}

/**
 * Delay before requesting a new PDF preview snapshot.
 * Renders immediately on initial open, pauses while typing/saving, and debounces after autosave.
 */
export function previewRefreshDelayMs(
  hasExistingPreview: boolean,
  saveState: DraftSaveState,
): number | null {
  if (saveState === "loading" || saveState === "unsaved" || saveState === "saving") return null;
  return hasExistingPreview ? 1_200 : 0;
}
