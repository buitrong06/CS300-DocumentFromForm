import type { ReactNode } from "react";

export interface EmptyStateProps {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
}

/** Concise office empty state with optional icon and primary action. */
export function EmptyState({ title, icon, action }: EmptyStateProps) {
  return (
    <div className="ui-empty">
      {icon && (
        <span className="ui-empty-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <p className="ui-empty-title">{title}</p>
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  );
}
