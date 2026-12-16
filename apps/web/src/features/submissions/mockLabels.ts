/** Chip copy for the submission demo rows (Owner: TV2 mock). */
import type { ReviewDecision } from "./reviewState";

const DECISION_CHIP: Record<ReviewDecision | "pending", { label: string; className: string }> = {
  approved: { label: "Đã duyệt", className: "fapp-chip fapp-chip-green" },
  revision_requested: { label: "Cần chỉnh sửa", className: "fapp-chip fapp-chip-yellow" },
  pending: { label: "Chờ duyệt", className: "fapp-chip fapp-chip-gray" },
};

export function decisionChip(decision: ReviewDecision | null): {
  label: string;
  className: string;
} {
  return DECISION_CHIP[decision ?? "pending"];
}
