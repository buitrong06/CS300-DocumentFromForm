import { createContext, useContext } from "react";

import type { AuthMode, AuthStatus, AuthUser } from "./types";

export interface AuthContextValue {
  mode: AuthMode;
  status: AuthStatus;
  user: AuthUser | null;
  error: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, displayName: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const DEFAULT_AUTH_CONTEXT: AuthContextValue = {
  mode: "dev",
  status: "authenticated",
  user: null,
  error: null,
  signIn: async () => {},
  signUp: async () => {},
  signInWithGoogle: async () => {},
  resetPassword: async () => {},
  signOut: async () => {},
};

export const AuthContext = createContext<AuthContextValue>(DEFAULT_AUTH_CONTEXT);

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

export function userInitials(displayName: string | null | undefined, fallback = "LP"): string {
  const cleaned = (displayName ?? "").trim();
  if (!cleaned) return fallback;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  const first = parts[0]?.[0] ?? "";
  const last = parts[parts.length - 1]?.[0] ?? "";
  return `${first}${last}`.toUpperCase() || fallback;
}
