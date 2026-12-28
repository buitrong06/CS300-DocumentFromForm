// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppToastContext } from "../../../shared/ui/toastContext";
import { mockDialogMethods } from "../../workspaces/__tests__/dom";
import { SubmitAssignmentAction } from "../SubmitAssignmentAction";

afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-testid="toast"]').forEach((node) => node.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UC-B04 SubmitAssignmentAction", () => {
  it("renders nothing when the Assignment cannot be submitted", () => {
    const html = renderToString(
      <SubmitAssignmentAction
        assignmentId={4}
        draftVersion={2}
        canSubmit={false}
        submitAllowed
      />,
    );

    expect(html).toBe("");
  });

  it("renders a disabled submit button while deterministic rules block Submit", () => {
    const html = renderToString(
      <SubmitAssignmentAction assignmentId={4} draftVersion={2} canSubmit submitAllowed={false} />,
    );

    expect(html).toContain("<button");
    expect(html).toContain("disabled");
  });

  it("renders an enabled submit button when Submit is allowed", () => {
    const html = renderToString(
      <SubmitAssignmentAction assignmentId={4} draftVersion={2} canSubmit submitAllowed />,
    );

    expect(html).toContain("<button");
    expect(html).toContain("Nộp bài");
    expect(html).not.toContain("disabled");
  });

  it("UC-B04 TC04 keeps a dropped network retryable and posts the flushed version once", async () => {
    const { confirmSubmit } = await import("../submitAssignment");
    const onBeforeSubmit = vi.fn(async () => 5);
    const onSubmitted = vi.fn();
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ submission: { id: 9 }, assignment: { status: "submitted" } }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    const failed = await confirmSubmit({
      assignmentId: 4,
      draftVersion: 2,
      onBeforeSubmit,
      onSubmitted,
    });

    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.message.length).toBeGreaterThan(0);
      expect(failed.retryable).toBe(true);
    }
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(onBeforeSubmit).toHaveBeenCalledOnce();

    const retried = await confirmSubmit({
      assignmentId: 4,
      draftVersion: 2,
      onBeforeSubmit,
      onSubmitted,
    });

    expect(retried.ok).toBe(true);
    expect(onSubmitted).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
    const flushedCalls = fetch.mock.calls.filter(([, init]) => {
      const body = typeof init?.body === "string" ? init.body : "";
      return body.includes('"expected_draft_version":5');
    });
    expect(flushedCalls).toHaveLength(2);
    expect(String(flushedCalls[1]?.[0])).toContain("/api/submissions");
    expect(flushedCalls[1]?.[1]).toEqual(expect.objectContaining({ method: "POST" }));
  });
});

describe("UC-B04 Submit dialog", () => {
  mockDialogMethods();
  const respond = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const created = () => respond(201, { submission: { public_code: "SUB-9" }, assignment: {} });
  const confirm = (name = "Xác nhận nộp") => fireEvent.click(screen.getByRole("button", { name }));

  /** Success is announced through the app toast: title + "Mã bài nộp: …" body. */
  const showToast = vi.fn((title: string, message?: string) => {
    const toast = document.createElement("div");
    toast.setAttribute("role", "status");
    toast.dataset.testid = "toast";
    toast.textContent = [title, message].filter(Boolean).join(" ");
    document.body.append(toast);
  });

  function openDialog(props: { scopeDescription?: string; onSubmitted?: () => void } = {}) {
    render(
      <AppToastContext.Provider value={{ showToast }}>
        <MemoryRouter>
          <SubmitAssignmentAction assignmentId={4} draftVersion={2} canSubmit submitAllowed {...props} />
        </MemoryRouter>
      </AppToastContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
  }

  it("names the Fields that will be submitted", () => {
    openDialog({ scopeDescription: "Kinh phí, Địa điểm" });

    expect(screen.getByRole("dialog").textContent).toContain("Phạm vi nộp: Kinh phí, Địa điểm.");
  });

  it("lists only the failed findings when the server blocks the Submission", async () => {
    const finding = (status: string, message: string) => ({ code: message, status, message });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        respond(422, {
          detail: {
            code: "SUBMISSION_BLOCKED",
            message: "Còn trường chưa điền.",
            validation: {
              findings: [
                finding("failed", "Thiếu kinh phí."),
                finding("warning", "Nên ghi rõ địa điểm."),
                finding("passed", "Tiêu đề đạt."),
              ],
              gate: { blocking_codes: ["required.kinh_phi"] },
            },
          },
        }),
      ),
    );
    openDialog();

    confirm();

    const items = await screen.findAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["Thiếu kinh phí."]);
    expect(screen.queryByRole("button", { name: "Thử lại" })).toBeNull();
  });

  it("offers a retry after a lost connection, then reports the Submission code", async () => {
    const onSubmitted = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(created()),
    );
    openDialog({ onSubmitted });
    confirm();
    await screen.findByRole("button", { name: "Thử lại" });
    expect(onSubmitted).not.toHaveBeenCalled();

    confirm("Thử lại");

    expect((await screen.findByRole("status")).textContent).toContain("SUB-9");
    expect(showToast).toHaveBeenLastCalledWith(
      "Đã nộp bài thành công.",
      "Mã bài nộp: SUB-9",
      "success",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onSubmitted).toHaveBeenCalledTimes(1);
  });

  it("cannot be confirmed twice or closed while submitting", async () => {
    let finish: (response: Response) => void = () => {};
    const fetch = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
    vi.stubGlobal("fetch", fetch);
    openDialog();
    confirm();

    const pending = screen.getByRole<HTMLButtonElement>("button", { name: "Đang nộp…" });
    expect(pending.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Hủy" }).disabled).toBe(true);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    finish(created());
    await screen.findByRole("status");
    expect(showToast).toHaveBeenCalledWith(
      "Đã nộp bài thành công.",
      "Mã bài nộp: SUB-9",
      "success",
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
