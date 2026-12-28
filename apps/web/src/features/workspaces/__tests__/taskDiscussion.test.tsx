// @vitest-environment jsdom

import { act } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskCommentView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { useDemoMode } from "../../../app/demoMode";
import { TaskDiscussion } from "../TaskDiscussion";
import { createTaskComment, listMentionOptions, listTaskComments } from "../api";
import { commentSegments, insertMention, mentionsAfterEdit } from "../commentMentions";
import { click, createTestView, typeText } from "./dom";

vi.mock("../api", () => ({
  createTaskComment: vi.fn(),
  listTaskComments: vi.fn(),
  listMentionOptions: vi.fn(),
}));

vi.mock("../../../app/demoMode", () => ({
  useDemoMode: vi.fn(() => false),
}));

vi.mock("../TaskDiscussion.mock", () => ({
  TaskDiscussionMock: ({ taskId }: { taskId: number }) => (
    <div data-testid="discussion-mock">Mock #{taskId}</div>
  ),
}));

const mention = { offset: 6, length: 9, type: "field", id: 60 } as const;
const body = "😀 Hỏi @Kinh phí";
const route = "/app/tasks/50?tab=discussion&assignmentId=40";
const props = { taskId: 50, myAssignmentId: 40, canComment: true };
const view = createTestView({ toasts: true });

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
  vi.mocked(useDemoMode).mockReturnValue(false);
  vi.mocked(listTaskComments).mockResolvedValue({ items: [], next_cursor: null });
  vi.mocked(listMentionOptions).mockResolvedValue({ items: [], next_cursor: null });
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
    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    const input = view.element<HTMLTextAreaElement>("textarea");
    await typeText(input, "Xin hỏi về định mức chi");
    await click(view.button("Gửi bình luận"));

    expect(createTaskComment).toHaveBeenCalledTimes(1);
    expect(view.showToast).toHaveBeenCalledWith(
      "Không thể gửi bình luận.",
      "Failed to fetch",
      "error",
    );
    expect(input.value).toBe("Xin hỏi về định mức chi");

    // The retry path asks to reload the history first, then re-posts the same message.
    await click(view.button("Kiểm tra lịch sử trước khi gửi lại"));
    await click(view.button("Gửi bình luận"));
    expect(createTaskComment).toHaveBeenCalledTimes(2);
    expect(vi.mocked(createTaskComment).mock.calls[1]).toEqual([
      50, 40, "Xin hỏi về định mức chi", [],
    ]);
    expect(input.value).toBe("");
  });

  it("renders TaskDiscussionMock when demo mode is enabled", async () => {
    vi.mocked(useDemoMode).mockReturnValue(true);
    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    expect(view.container.querySelector('[data-testid="discussion-mock"]')?.textContent).toBe(
      "Mock #50",
    );
  });

  it.each(["abc", "0", "-5"])("rejects invalid assignmentId=%s with a link back to shared channel", async (badId) => {
    await view.render(
      <MemoryRouter initialEntries={[`/app/tasks/50?tab=discussion&assignmentId=${badId}`]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    expect(view.element('[role="alert"]').textContent).toContain("Mã phân công không hợp lệ.");
    expect(view.element<HTMLAnchorElement>("a.app-back").getAttribute("href")).toBe(
      "/app/tasks/50?tab=discussion",
    );
  });

  it("populates private channels from assignments/unknown URL and switches channel via select", async () => {
    function SearchProbe() {
      return <output data-testid="search">{useLocation().search}</output>;
    }
    await view.render(
      <MemoryRouter initialEntries={["/app/tasks/50?tab=discussion&assignmentId=99"]}>
        <SearchProbe />
        <TaskDiscussion
          taskId={50}
          myAssignmentId={40}
          canViewDiscussion
          canComment
          assignments={[{ id: 10, assignee_display_name: "Phó ban Chi" }]}
        />
      </MemoryRouter>,
    );

    const select = view.element<HTMLSelectElement>("select.dsc-channel-select");
    const labels = [...select.options].map((opt) => opt.textContent);
    expect(labels).toEqual(["Chung", "Riêng: Phó ban Chi", "Riêng: Phân công của tôi", "Kênh riêng"]);

    await act(async () => {
      select.value = "10";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(view.element('[data-testid="search"]').textContent).toBe("?tab=discussion&assignmentId=10");

    await act(async () => {
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(view.element('[data-testid="search"]').textContent).toBe("?tab=discussion");
  });

  it("renders author initials for empty, single-word, and multi-word names and sorts comments deterministically", async () => {
    vi.mocked(listTaskComments).mockResolvedValue({
      items: [
        { ...fieldComment, id: 30, author_display_name: "   ", created_at: "2026-12-06T08:00:00+00:00", body: "Sau cùng" },
        { ...fieldComment, id: 20, author_display_name: "An", created_at: "2026-12-06T08:00:00Z", body: "Đầu tiên" },
        { ...fieldComment, id: 25, author_display_name: "Nguyễn Văn Bình", created_at: "2026-12-06T07:00:00Z", body: "Sớm nhất" },
      ],
      next_cursor: null,
    });
    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );

    const avatars = [...view.container.querySelectorAll(".dsc-avatar")].map((el) => el.textContent);
    const bodies = [...view.container.querySelectorAll(".dsc-comment-body")].map((el) => el.textContent);
    expect(avatars).toEqual(["NB", "AN", "?"]);
    expect(bodies).toEqual(["Sớm nhất", "Đầu tiên", "Sau cùng"]);
  });

  it("submits a comment, appends it, resets composer, and keeps whitespace-only submit disabled", async () => {
    const created: TaskCommentView = {
      ...fieldComment, id: 99, body: "Đã cập nhật số liệu.", mentions: [],
    };
    vi.mocked(createTaskComment).mockResolvedValue(created);

    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );

    const textarea = view.element<HTMLTextAreaElement>("textarea");
    await typeText(textarea, "   ");
    expect(view.button("Gửi bình luận").disabled).toBe(true);

    await typeText(textarea, "Đã cập nhật số liệu.");
    await click(view.button("Gửi bình luận"));

    expect(view.container.textContent).toContain("Đã cập nhật số liệu.");
    expect(textarea.value).toBe("");
    expect(view.showToast).toHaveBeenCalledWith("Đã gửi bình luận.", undefined, "success");
  });

  it("requires checking history after a 500 submit failure, paginates history, and unlocks resending", async () => {
    vi.mocked(createTaskComment).mockRejectedValueOnce(new ApiError("Lỗi máy chủ", 500));
    vi.mocked(listTaskComments)
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockResolvedValueOnce({ items: [fieldComment], next_cursor: "c2" })
      .mockResolvedValueOnce({ items: [submissionComment], next_cursor: null });

    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );

    await typeText(view.element<HTMLTextAreaElement>("textarea"), "Tin bị lỗi 500");
    await click(view.button("Gửi bình luận"));

    expect(view.showToast).toHaveBeenCalledWith("Không thể gửi bình luận.", "Lỗi máy chủ", "error");
    expect(view.element<HTMLTextAreaElement>("textarea").value).toBe("Tin bị lỗi 500");

    await click(view.button("Kiểm tra lịch sử trước khi gửi lại"));

    expect(view.showToast).toHaveBeenCalledWith(
      "Đã tải lại lịch sử.",
      "Kiểm tra bình luận trước khi gửi lại.",
      "info",
    );
    expect(view.container.textContent).toContain("Mở @SUB-12");
    expect(view.button("Gửi bình luận").disabled).toBe(false);
  });

  it("handles 401 and 403/generic errors while checking history", async () => {
    vi.mocked(createTaskComment).mockRejectedValue(new Error("Mất mạng"));
    vi.mocked(listTaskComments)
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockRejectedValueOnce(new ApiError("Bị thu hồi quyền", 403))
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockRejectedValueOnce(new ApiError("Hết phiên", 401));

    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDiscussion {...props} canViewDiscussion />} />
          <Route path="/app/login" element={<LoginTarget />} />
        </Routes>
      </MemoryRouter>,
    );

    await typeText(view.element<HTMLTextAreaElement>("textarea"), "Thử lại");
    await click(view.button("Gửi bình luận"));
    await click(view.button("Kiểm tra lịch sử trước khi gửi lại"));
    expect(view.showToast).toHaveBeenCalledWith(
      "Không thể tải lại lịch sử.",
      "Bị thu hồi quyền",
      "error",
    );

    await click(view.button("Kiểm tra lịch sử trước khi gửi lại"));
    expect(view.element("output").textContent).toBe(route);
  });

  it("switches to read-only on 403 submit, reloads on 404 submit, and hides composer when canComment=false", async () => {
    vi.mocked(createTaskComment).mockRejectedValueOnce(new ApiError("Không có quyền bình luận", 403));
    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    await typeText(view.element<HTMLTextAreaElement>("textarea"), "Bị chặn 403");
    await click(view.button("Gửi bình luận"));
    expect(view.container.textContent).toContain("Thảo luận chỉ đọc.");
    expect(listTaskComments).toHaveBeenCalledTimes(2);

    vi.mocked(createTaskComment).mockRejectedValueOnce(new ApiError("Không thấy", 404));
    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} taskId={51} canViewDiscussion />
      </MemoryRouter>,
    );
    await typeText(view.element<HTMLTextAreaElement>("textarea"), "Bị 404");
    await click(view.button("Gửi bình luận"));
    expect(listTaskComments).toHaveBeenCalledTimes(4);

    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion canComment={false} />
      </MemoryRouter>,
    );
    expect(view.container.textContent).toContain("Thảo luận chỉ đọc.");
    expect(view.container.querySelector("textarea")).toBeNull();
  });

  it("renders list load errors (401, 404 shared/private, 500 reload) and comment pagination", async () => {
    vi.mocked(listTaskComments).mockRejectedValueOnce(new ApiError("Unauthorized", 401));
    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDiscussion {...props} canViewDiscussion />} />
          <Route path="/app/login" element={<LoginTarget />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(view.element("output").textContent).toBe(route);

    vi.mocked(listTaskComments).mockRejectedValueOnce(new ApiError("Not found", 404));
    await view.render(
      <MemoryRouter key="shared-404" initialEntries={["/app/tasks/50?tab=discussion"]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    expect(view.element<HTMLAnchorElement>("a.app-back").getAttribute("href")).toBe("/app/tasks");

    vi.mocked(listTaskComments).mockRejectedValueOnce(new ApiError("Not found", 404));
    await view.render(
      <MemoryRouter key="private-404" initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    expect(view.element<HTMLAnchorElement>("a.app-back").getAttribute("href")).toBe(
      "/app/tasks/50?tab=discussion",
    );

    vi.mocked(listTaskComments)
      .mockRejectedValueOnce(new Error("Mất kết nối"))
      .mockResolvedValueOnce({ items: [fieldComment], next_cursor: "next-1" })
      .mockResolvedValueOnce({ items: [submissionComment], next_cursor: null });
    await view.render(
      <MemoryRouter key="retry-500" initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );
    await click(view.button("Tải lại"));
    await click(view.button("Tải thêm bình luận"));
    expect(view.container.textContent).toContain("Mở @SUB-12");
  });

  it("opens MentionPicker, switches type/searches, inserts mention at caret, and handles empty/error/loadMore", async () => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.mocked(listMentionOptions)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        items: [{ type: "field", id: 60, label: "Kinh phí" }],
        next_cursor: "m-2",
      })
      .mockResolvedValueOnce({
        items: [{ type: "field", id: 61, label: "Thời gian" }],
        next_cursor: null,
      })
      .mockResolvedValueOnce({ items: [], next_cursor: null });

    await view.render(
      <MemoryRouter initialEntries={[route]}>
        <TaskDiscussion {...props} canViewDiscussion />
      </MemoryRouter>,
    );

    await click(view.button("Nhắc đến"));
    expect(view.element('[role="alert"]').textContent).toContain("Không thể tải gợi ý.");

    await click(view.button("Thử lại"));
    expect(view.container.textContent).toContain("Kinh phí");
    await click(view.button("Tải thêm gợi ý"));
    expect(view.container.textContent).toContain("Thời gian");

    // Switch type to submission (only available in private channel) -> empty results
    const typeSelect = view.element<HTMLSelectElement>('.dsc-mention-drawer select');
    await act(async () => {
      typeSelect.value = "submission";
      typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(view.container.textContent).toContain("Không có kết quả.");

    // Search and pick a mention option
    vi.mocked(listMentionOptions).mockResolvedValue({
      items: [{ type: "submission", id: 12, label: "SUB-12" }],
      next_cursor: null,
    });
    await typeText(view.element<HTMLInputElement>('.dsc-mention-drawer input[type="search"]'), "SUB");
    await click(view.button("SUB-12"));

    expect(view.element<HTMLTextAreaElement>("textarea").value).toBe("@SUB-12 ");
    expect(view.container.querySelector(".dsc-mention-drawer")).toBeNull();
  });
});
