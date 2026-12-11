import { apiJson } from "../../shared/api/http";

import type { AuthUser } from "./types";

export async function fetchCurrentUser(): Promise<AuthUser> {
  return apiJson<AuthUser>("/api/auth/me");
}

export async function syncCurrentUser(displayName?: string): Promise<AuthUser> {
  return apiJson<AuthUser>("/api/auth/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ display_name: displayName ?? null }),
  });
}
