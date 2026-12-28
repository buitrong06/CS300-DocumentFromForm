import {
  Toast,
  ToastBody,
  Toaster,
  ToastTitle,
  useId,
  useToastController,
} from "@fluentui/react-components";
import { CheckmarkCircle16Filled, Dismiss16Regular } from "@fluentui/react-icons";
import { useCallback, useMemo, type ReactNode } from "react";
import { AppToastContext, type ToastIntent } from "./toastContext";
import "./toast.css";

/** Auto-dismiss delay for action-feedback toasts (ms). */
const TOAST_TIMEOUT_MS = 3000;

/** Fluent Toaster provider for non-blocking office action feedback. */
export function AppToastProvider({ children }: { children: ReactNode }) {
  const toasterId = useId("app-toaster");
  const { dispatchToast, dismissToast } = useToastController(toasterId);

  const showToast = useCallback(
    (title: string, body?: string, intent: ToastIntent = "info") => {
      const toastId = `${toasterId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const detail = body?.trim();
      dispatchToast(
        <Toast>
          <ToastTitle
            media={
              intent === "success" ? (
                <span className="app-toast-check" aria-hidden="true">
                  <CheckmarkCircle16Filled />
                </span>
              ) : undefined
            }
            action={
              <button
                type="button"
                className="app-toast-dismiss"
                aria-label="Đóng thông báo"
                onClick={() => dismissToast(toastId)}
              >
                <Dismiss16Regular aria-hidden="true" />
              </button>
            }
          >
            <span className="app-toast-title-text">{title}</span>
          </ToastTitle>
          {detail ? <ToastBody className="app-toast-body">{detail}</ToastBody> : null}
        </Toast>,
        { toastId, intent, timeout: TOAST_TIMEOUT_MS },
      );
    },
    [dismissToast, dispatchToast, toasterId],
  );

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <AppToastContext.Provider value={value}>
      <Toaster toasterId={toasterId} position="top" />
      {children}
    </AppToastContext.Provider>
  );
}
