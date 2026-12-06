/**
 * Dev-only demo switch for the Group B mock screens (Owner: TV2).
 *
 * When it is on, the placeholder components render their `.mock.tsx` sibling and
 * fetch `<endpoint>/mock` instead of the (not yet implemented) real endpoint.
 * The flag alone is persisted; nothing below ever writes mock data anywhere.
 */
import { useSyncExternalStore } from "react";

export const DEMO_MODE_STORAGE_KEY = "docfill.demo_mode";

const ON = "on";

const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof globalThis.localStorage === "undefined" ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function readFromStorage(): boolean {
  try {
    return storage()?.getItem(DEMO_MODE_STORAGE_KEY) === ON;
  } catch {
    return false;
  }
}

let demoMode = readFromStorage();
let watchingStorage = false;

function emit(): void {
  for (const listener of listeners) listener();
}

function watchStorage(): void {
  if (watchingStorage || typeof globalThis.addEventListener !== "function") return;
  watchingStorage = true;
  globalThis.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== DEMO_MODE_STORAGE_KEY) return;
    __syncFromStorage();
  });
}

export function getDemoMode(): boolean {
  return demoMode;
}

export function setDemoMode(on: boolean): void {
  try {
    if (on) storage()?.setItem(DEMO_MODE_STORAGE_KEY, ON);
    else storage()?.removeItem(DEMO_MODE_STORAGE_KEY);
  } catch {
    // Private-mode or disabled storage: keep the in-memory flag.
  }
  if (demoMode === on) return;
  demoMode = on;
  emit();
}

export function subscribeDemoMode(listener: () => void): () => void {
  watchStorage();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Re-read the flag after another tab changed it (exported for the storage test). */
export function __syncFromStorage(): void {
  const next = readFromStorage();
  if (next === demoMode) return;
  demoMode = next;
  emit();
}

export function useDemoMode(): boolean {
  return useSyncExternalStore(subscribeDemoMode, getDemoMode, getDemoMode);
}

/** `<path>/mock` while demo mode is on; the untouched path otherwise. */
export function demoPath(path: string): string {
  if (!demoMode) return path;
  const [base, query] = path.split("?", 2);
  const trimmed = base.replace(/\/+$/, "");
  return query === undefined ? `${trimmed}/mock` : `${trimmed}/mock?${query}`;
}
