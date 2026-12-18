import { createContext, useContext } from "react";

export type ToastIntent = "success" | "info" | "warning" | "error";

export interface AppToastContextValue {
  showToast: (title: string, body?: string, intent?: ToastIntent) => void;
}

export const AppToastContext = createContext<AppToastContextValue>({
  showToast: () => {},
});

export function useAppToast(): AppToastContextValue {
  return useContext(AppToastContext);
}
