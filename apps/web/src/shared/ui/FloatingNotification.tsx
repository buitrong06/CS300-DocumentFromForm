import {
  CheckmarkCircle16Filled,
  Dismiss16Regular,
  ErrorCircle16Filled,
  Info16Filled,
} from "@fluentui/react-icons";
import { useEffect } from "react";

export interface FloatingNotificationProps {
  message: string | null;
  intent?: "info" | "success" | "error";
  durationMs?: number;
  onDismiss: () => void;
}

/** Floating top-center notification that auto-dismisses without shifting page layout. */
export function FloatingNotification({
  message,
  intent = "info",
  durationMs = 5000,
  onDismiss,
}: FloatingNotificationProps) {
  useEffect(() => {
    if (!message || durationMs <= 0) return undefined;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [message, durationMs, onDismiss]);

  if (!message) return null;

  const icon =
    intent === "success" ? (
      <CheckmarkCircle16Filled />
    ) : intent === "error" ? (
      <ErrorCircle16Filled />
    ) : (
      <Info16Filled />
    );

  return (
    <div
      className={`ui-floating-notice ui-floating-notice--${intent}`}
      role={intent === "error" ? "alert" : "status"}
      aria-live="polite"
    >
      <span className="ui-floating-notice-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="ui-floating-notice-text">{message}</span>
      <button
        type="button"
        className="ui-floating-notice-close"
        aria-label="Đóng thông báo"
        onClick={onDismiss}
      >
        <Dismiss16Regular />
      </button>
    </div>
  );
}
