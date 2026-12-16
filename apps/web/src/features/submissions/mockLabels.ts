/** Chip copy for the submission demo rows (Owner: TV2 mock). */
import type { ReviewDecision } from "./reviewState";

const DECISION_CHIP: Record<ReviewDecision | "pending", { label: string; className: string }> = {
  approved: { label: "Đã duyệt", className: "app-chip app-chip-green" },
  revision_requested: { label: "Cần chỉnh sửa", className: "app-chip app-chip-yellow" },
  pending: { label: "Chờ duyệt", className: "app-chip app-chip-gray" },
};

export function decisionChip(decision: ReviewDecision | null): {
  label: string;
  className: string;
} {
  return DECISION_CHIP[decision ?? "pending"];
}
