import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "docfill.demo_mode";

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
}

async function loadModule() {
  vi.resetModules();
  return import("../demoMode");
}

describe("demoMode", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", fakeStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to off and is remembered once switched on", async () => {
    const demoMode = await loadModule();
    expect(demoMode.getDemoMode()).toBe(false);

    demoMode.setDemoMode(true);
    expect(demoMode.getDemoMode()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe("on");

    const reloaded = await loadModule();
    expect(reloaded.getDemoMode()).toBe(true);

    demoMode.setDemoMode(false);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("suppresses and clears demo mode once non-development is detected", async () => {
    const demoMode = await loadModule();
    demoMode.setDemoMode(true);
    expect(demoMode.getDemoMode()).toBe(true);
    expect(demoMode.getDevEnabled()).toBeNull();

    demoMode.setDevEnabled(false);
    expect(demoMode.getDevEnabled()).toBe(false);
    expect(demoMode.getDemoMode()).toBe(false);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(demoMode.demoPath("/api/tasks/1")).toBe("/api/tasks/1");
  });

  it("does not re-enable demo mode while non-development is detected", async () => {
    const demoMode = await loadModule();
    demoMode.setDevEnabled(false);
    demoMode.setDemoMode(true);

    expect(demoMode.getDemoMode()).toBe(false);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps a stored preference while the backend is in development", async () => {
    const demoMode = await loadModule();
    demoMode.setDevEnabled(true);
    demoMode.setDemoMode(true);

    expect(demoMode.getDemoMode()).toBe(true);
  });

  it("notifies subscribers once per change and stops after unsubscribe", async () => {
    const demoMode = await loadModule();
    const listener = vi.fn();
    const unsubscribe = demoMode.subscribeDemoMode(listener);

    demoMode.setDemoMode(true);
    demoMode.setDemoMode(true);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    demoMode.setDemoMode(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("follows a storage change made by another tab", async () => {
    const demoMode = await loadModule();
    const listener = vi.fn();
    demoMode.subscribeDemoMode(listener);

    localStorage.setItem(KEY, "on");
    demoMode.__syncFromStorage();

    expect(demoMode.getDemoMode()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("only rewrites the path to /mock while demo mode is on, keeping the query", async () => {
    const demoMode = await loadModule();
    const path = "/api/tasks/5/submissions";

    expect(demoMode.demoPath(path)).toBe(path);
    expect(demoMode.demoPath("/api/workspaces/1/members?active=true")).toBe(
      "/api/workspaces/1/members?active=true",
    );

    demoMode.setDemoMode(true);
    expect(demoMode.demoPath(path)).toBe("/api/tasks/5/submissions/mock");
    expect(demoMode.demoPath("/api/tasks/5/submissions/")).toBe("/api/tasks/5/submissions/mock");
    expect(demoMode.demoPath("/api/workspaces/1/members?active=true")).toBe(
      "/api/workspaces/1/members/mock?active=true",
    );
  });
});
