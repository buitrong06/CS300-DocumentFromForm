import {
  CheckmarkCircle16Filled,
  ClipboardTask16Regular,
  DismissCircle16Regular,
  Edit16Regular,
  ErrorCircle16Filled,
  Send16Filled,
  Warning16Filled,
} from "@fluentui/react-icons";
import type { ReactNode } from "react";

export type StatusKind =
  | "approved"
  | "published"
  | "pass"
  | "in_progress"
  | "draft"
  | "assigned"
  | "submitted"
  | "revision_needed"
  | "warning"
  | "overdue"
  | "error"
  | "cancelled"
  | "archived";

type StatusTone = "success" | "info" | "neutral" | "warning" | "danger" | "muted";

interface StatusConfig {
  icon: ReactNode;
  tone: StatusTone;
}

const CONFIG_BY_STATUS: Record<StatusKind, StatusConfig> = {
  approved: { icon: <CheckmarkCircle16Filled />, tone: "success" },
  published: { icon: <CheckmarkCircle16Filled />, tone: "success" },
  pass: { icon: <CheckmarkCircle16Filled />, tone: "success" },
  in_progress: { icon: <Edit16Regular />, tone: "info" },
  draft: { icon: <Edit16Regular />, tone: "info" },
  assigned: { icon: <ClipboardTask16Regular />, tone: "neutral" },
  submitted: { icon: <Send16Filled />, tone: "info" },
  revision_needed: { icon: <Warning16Filled />, tone: "warning" },
  warning: { icon: <Warning16Filled />, tone: "warning" },
  overdue: { icon: <ErrorCircle16Filled />, tone: "danger" },
  error: { icon: <ErrorCircle16Filled />, tone: "danger" },
  cancelled: { icon: <DismissCircle16Regular />, tone: "muted" },
  archived: { icon: <DismissCircle16Regular />, tone: "muted" },
};

export interface StatusIndicatorProps {
  status: StatusKind;
  label: string;
  className?: string;
}

/** Leading Fluent status icon paired with a concise text label (no pill badge). */
export function StatusIndicator({ status, label, className }: StatusIndicatorProps) {
  const cfg = CONFIG_BY_STATUS[status];
  return (
    <span className={`ui-status ui-status--${cfg.tone}${className ? ` ${className}` : ""}`}>
      <span className="ui-status-icon" aria-hidden="true">
        {cfg.icon}
      </span>
      <span>{label}</span>
    </span>
  );
}
