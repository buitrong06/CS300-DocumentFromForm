// @vitest-environment jsdom

import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskCommentView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { TaskDiscussion } from "../TaskDiscussion";
import { createTaskComment, listTaskComments } from "../api";
import { commentSegments, insertMention, mentionsAfterEdit } from "../commentMentions";
import { click, createTestView, typeText } from "./dom";

vi.mock("../api", () => ({
  createTaskComment: vi.fn(),
  listTaskComments: vi.fn(),
  listMentionOptions: vi.fn(),
}));

const mention = { offset: 6, length: 9, type: "field", id: 60 } as const;
const body = "😀 Hỏi @Kinh phí";
const route = "/app/tasks/50?tab=discussion&assignmentId=40";
const props = { taskId: 50, myAssignmentId: 40, canComment: true };
const view = createTestView();
const toastView = createTestView({ toasts: true });

const fieldComment: TaskCommentView = {
  id: 14, task_id: 50, assignment_id: 40, author_id: 5, author_display_name: "Người giao",
  created_at: "2026-12-06T08:00:00Z", body,
  mentions: [{ ...mention, field_key: "kinh_phi", label: "Kinh phí" }],
};
const submissionComment: TaskCommentView = {
  ...fieldComment, id: 15, body: "Mở @SUB-12",
  mentions: [{ offset: 3, length: 7, type: "submission", id: 12, public_code: "SUB-12" }],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listTaskComments).mockResolvedValue({ items: [], next_cursor: null });
});

function LoginTarget() {
  const { state } = useLocation();
  return <output>{state?.returnTo}</output>;
}

describe("UC-B07 discussion", () => {
  it("builds and renders the contract's Unicode code-point span", () => {
    const prefix = "😀 Hỏi ";
    const inserted = insertMention(prefix, prefix.length, prefix.length, [], {
      type: "field", label: "Kinh phí", id: 60,
    });
    expect(inserted.body).toBe(`${body} `);
    expect(inserted.mentions).toEqual([mention]);
    expect(commentSegments(body, [mention])).toEqual([
      { text: prefix }, { text: "@Kinh phí", mention }, { text: "" },
    ]);
    expect(commentSegments(body, [])).toEqual([{ text: body }]);
  });

  it("keeps structured mentions after surrounding edits and drops spans edited inside", () => {
    expect(mentionsAfterEdit(body, `👍${body}!`, [mention])).toEqual([]);
    expect(mentionsAfterEdit(body, `👍${body}`, [mention])).toEqual([{ ...mention, offset: 7 }]);
    expect(mentionsAfterEdit(body, `${body}!`, [mention])).toEqual([mention]);
    expect(mentionsAfterEdit(body, body.replace("Kinh", "Tổng"), [mention])).toEqual([]);
  });

  it("shows plain text for mentions that overlap or run past the comment", () => {
    const first = { offset: 0, length: 3, type: "field", id: 1 } as const;
    const overlapping = { offset: 2, length: 3, type: "field", id: 2 } as const;
    const tooLong = { offset: 4, length: 9, type: "field", id: 3 } as const;
    const empty = { offset: 3, length: 0, type: "field", id: 4 } as const;

    expect(commentSegments("@ab cd", [tooLong, overlapping, empty, first])).toEqual([
      { text: "" },
      { text: "@ab", mention: first },
      { text: " cd" },
    ]);
  });

  it("replaces the selected text and shifts later mentions by code points, not UTF-16 units", () => {
    const text = "😀 xem abc @Kinh phí";
    const start = text.indexOf("abc");
    const later = { offset: 10, length: 9, type: "field", id: 60 } as const;
    expect(commentSegments(text, [later])[1]?.text).toBe("@Kinh phí");

    const result = insertMention(text, start, start + 3, [later], {
      type: "submission", label: "SUB-1", id: 12,
    });

    expect(result.body).toBe("😀 xem @SUB-1  @Kinh phí");
    expect(result.body.slice(0, result.caret)).toBe("😀 xem @SUB-1 ");
    expect(commentSegments(result.body, result.mentions).filter((item) => item.mention)).toEqual([
      { text: "@SUB-1", mention: expect.objectContaining({ type: "submission", id: 12 }) },
      { text: "@Kinh phí", mention: expect.objectContaining({ type: "field", id: 60 }) },
    ]);
  });

  it("shows channel choices for an authorized Assignee and honors view capabilities", async () => {
    await view.render(
      <MemoryRouter initialEntries={[route]}><TaskDiscussion {...props} canViewDiscussion /></MemoryRouter>,
    );
    const channel = view.element<HTMLSelectElement>("select");
    expect(channel.selectedOptions[0].textContent).toBe("Riêng: Phân công của tôi");
    expect(channel.value).toBe("40");
    await view.render(
      <MemoryRouter initialEntries={[route]}><TaskDiscussion {...props} canViewDiscussion={false} /></MemoryRouter>,
    );
    expect(view.container.textContent).toContain("Bạn không có quyền xem thảo luận");
    expect(view.container.querySelector("select")).toBeNull();
  });

  it.each([92, null])("links Field mentions only when the viewer has a Draft (%s)", async (draftId) => {
    vi.mocked(listTaskComments).mockResolvedValue({ items: [fieldComment, submissionComment], next_cursor: null });
    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion myDraftId={draftId} />
      </MemoryRouter>,
    );
    const fieldLink = [...view.container.querySelectorAll("a")].find((link) => link.textContent === "@Kinh phí");
    if (draftId === null) {
      expect(fieldLink).toBeUndefined();
      expect(view.container.textContent).toContain(body);
    } else {
      expect(fieldLink?.getAttribute("href")).toBe(`/app/drafts/${draftId}?field=kinh_phi`);
    }
    const snapshotLink = view.element<HTMLAnchorElement>('a[href="/app/tasks/50/submissions/12"]');
    expect(snapshotLink.textContent).toBe("@SUB-12");
  });

  it("leaves Submission mentions as text in the shared channel", async () => {
    vi.mocked(listTaskComments).mockResolvedValue({
      items: [{ ...submissionComment, assignment_id: null }], next_cursor: null,
    });
    await view.render(
      <MemoryRouter initialEntries={["/app/tasks/50?tab=discussion"]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    expect(view.container.querySelector('a[href="/app/tasks/50/submissions/12"]')).toBeNull();
    expect(view.container.textContent).toContain(submissionComment.body);
  });

  it("redirects on an unauthorized comment POST and retains the channel URL", async () => {
    vi.mocked(createTaskComment).mockRejectedValue(new ApiError("Đăng nhập lại.", 401));
    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDiscussion {...props} canViewDiscussion />} />
          <Route path="/app/login" element={<LoginTarget />} />
        </Routes>
      </MemoryRouter>,
    );
    await typeText(view.element<HTMLTextAreaElement>("textarea"), "Cần xác nhận nội dung.");
    await click(view.button("Gửi bình luận"));
    expect(createTaskComment).toHaveBeenCalledExactlyOnceWith(50, 40, "Cần xác nhận nội dung.", []);
    expect(view.element("output").textContent).toBe(route);
    expect(listTaskComments).toHaveBeenCalledTimes(1);
  });

  it("keeps the typed message and offers a retry when Send fails (UC-B07 TC04)", async () => {
    vi.mocked(createTaskComment).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.mocked(createTaskComment).mockResolvedValueOnce(fieldComment);
    await toastView.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    const input = toastView.element<HTMLTextAreaElement>("textarea");
    await typeText(input, "Xin hỏi về định mức chi");
    await click(toastView.button("Gửi bình luận"));

    expect(createTaskComment).toHaveBeenCalledTimes(1);
    expect(toastView.showToast).toHaveBeenCalledWith(
      "Không thể gửi bình luận.",
      "Failed to fetch",
      "error",
    );
    expect(input.value).toBe("Xin hỏi về định mức chi");

    // The retry path asks to reload the history first, then re-posts the same message.
    await click(toastView.button("Kiểm tra lịch sử trước khi gửi lại"));
    await click(toastView.button("Gửi bình luận"));
    expect(createTaskComment).toHaveBeenCalledTimes(2);
    expect(vi.mocked(createTaskComment).mock.calls[1]).toEqual([
      50, 40, "Xin hỏi về định mức chi", [],
    ]);
    expect(input.value).toBe("");
  });
});
