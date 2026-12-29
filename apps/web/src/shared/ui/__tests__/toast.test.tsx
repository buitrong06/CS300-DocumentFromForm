// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppToastProvider } from "../ToastProvider";
import { useAppToast } from "../toastContext";

function ToastTrigger({
  onReady,
}: {
  onReady: (showToast: ReturnType<typeof useAppToast>["showToast"]) => void;
}) {
  const { showToast } = useAppToast();
  onReady(showToast);
  return null;
}

describe("AppToastProvider", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("renders a dismiss button and the success checkmark, and dismisses on click", async () => {
    let showToast: ReturnType<typeof useAppToast>["showToast"] | null = null;
    await act(async () => {
      root.render(
        <AppToastProvider>
          <ToastTrigger onReady={(fn) => (showToast = fn)} />
        </AppToastProvider>,
      );
    });
    expect(showToast).not.toBeNull();

    await act(async () => {
      showToast?.("Đã gửi bình luận.", "Chi tiết phản hồi từ máy chủ", "success");
    });
    await act(async () => {
      await Promise.resolve();
    });

    const body = document.body;
    const dismiss = body.querySelector("button[aria-label='Đóng thông báo']");
    expect(dismiss).not.toBeNull();
    const toast = body.querySelector(".fui-Toast");
    // Exactly one intent icon — no duplicate checkmark in the toast.
    expect(toast?.querySelectorAll(".fui-ToastTitle__media").length).toBe(1);
    expect(toast?.querySelector(".app-toast-check")).not.toBeNull();
    expect(body.textContent).toContain("Đã gửi bình luận.");
    // Toast body renders when provided (ISS-026).
    const toastBody = toast?.querySelector(".fui-ToastBody");
    expect(toastBody).not.toBeNull();
    expect(toastBody?.textContent).toContain("Chi tiết phản hồi từ máy chủ");

    await act(async () => {
      (dismiss as HTMLButtonElement).click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(body.querySelector("button[aria-label='Đóng thông báo']")).toBeNull();
  });

  it("omits ToastBody when no detail body is provided", async () => {
    let showToast: ReturnType<typeof useAppToast>["showToast"] | null = null;
    await act(async () => {
      root.render(
        <AppToastProvider>
          <ToastTrigger onReady={(fn) => (showToast = fn)} />
        </AppToastProvider>,
      );
    });

    await act(async () => {
      showToast?.("Đã lưu.", undefined, "info");
    });
    await act(async () => {
      await Promise.resolve();
    });

    const toast = document.body.querySelector(".fui-Toast");
    expect(toast).not.toBeNull();
    expect(toast?.querySelector(".fui-ToastBody")).toBeNull();
  });
});
