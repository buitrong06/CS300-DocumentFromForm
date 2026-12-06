/** Local-only Apply bookkeeping for the TV5 demo (Owner: TV2 mock; real Apply is TV5's). */

export type ApplyMode = "direct" | "combine" | "rewrite";

export interface ApplySelection {
  submissionIds: number[];
  fieldKey: string;
  mode: ApplyMode;
  value: string;
}

export interface ProvenanceEntry {
  at: string;
  mode: ApplyMode;
  field_key: string;
  value_before: string;
  value_after: string;
}

export interface ApplyState {
  targetValues: Record<string, string>;
  provenance: ProvenanceEntry[];
}

const COMBINE_SEPARATOR = " · ";

/**
 * Apply one selected value into the demo target. Refuses an empty source list
 * and an empty target field, so a stray click cannot write a provenance row.
 */
export function applySelection(
  state: ApplyState,
  selection: ApplySelection,
  now: Date = new Date(),
): ApplyState {
  if (selection.submissionIds.length === 0) throw new Error("NO_SOURCE");
  if (selection.fieldKey === "") throw new Error("NO_TARGET");

  const before = state.targetValues[selection.fieldKey] ?? "";
  const after =
    selection.mode === "combine" && before !== "" && selection.value !== ""
      ? `${before}${COMBINE_SEPARATOR}${selection.value}`
      : selection.value;

  return {
    targetValues: { ...state.targetValues, [selection.fieldKey]: after },
    provenance: [
      ...state.provenance,
      {
        at: now.toISOString(),
        mode: selection.mode,
        field_key: selection.fieldKey,
        value_before: before,
        value_after: after,
      },
    ],
  };
}
