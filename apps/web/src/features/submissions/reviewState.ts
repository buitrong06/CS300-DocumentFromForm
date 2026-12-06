/** Review decisions for the TV3 submission demo (Owner: TV2 mock, real logic is TV3's). */

export type ReviewDecision = "approved" | "revision_requested";

export interface ReviewableRow {
  id: number;
  decision: ReviewDecision | null;
}

/**
 * Record one decision locally. A row that already has a decision, and an unknown
 * row, both refuse, so a double click can never rewrite history.
 */
export function reviewSubmission<T extends ReviewableRow>(
  rows: readonly T[],
  id: number,
  decision: ReviewDecision,
): T[] {
  const row = rows.find((item) => item.id === id);
  if (!row) throw new Error("UNKNOWN_ROW");
  if (row.decision !== null) throw new Error("ALREADY_REVIEWED");
  return rows.map((item) => (item.id === id ? { ...item, decision } : item));
}
