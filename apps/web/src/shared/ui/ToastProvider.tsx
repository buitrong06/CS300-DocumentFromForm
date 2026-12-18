import {
  Toast,
  ToastBody,
  Toaster,
  ToastTitle,
  useId,
  useToastController,
} from "@fluentui/react-components";
import { useCallback, useMemo, type ReactNode } from "react";
import { AppToastContext, type ToastIntent } from "./toastContext";

/** Fluent Toaster provider for non-blocking office action feedback. */
export function AppToastProvider({ children }: { children: ReactNode }) {
  const toasterId = useId("app-toaster");
  const { dispatchToast } = useToastController(toasterId);

  const showToast = useCallback(
    (title: string, body?: string, intent: ToastIntent = "info") => {
      dispatchToast(
        <Toast>
          <ToastTitle>{title}</ToastTitle>
          {body ? <ToastBody>{body}</ToastBody> : null}
        </Toast>,
        { intent, timeout: 4000 },
      );
    },
    [dispatchToast],
  );

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <AppToastContext.Provider value={value}>
      <Toaster toasterId={toasterId} position="bottom-end" />
      {children}
    </AppToastContext.Provider>
  );
}
