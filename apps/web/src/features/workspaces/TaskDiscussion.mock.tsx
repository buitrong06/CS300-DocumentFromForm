import { useState } from "react";

import type { EntityId } from "../../shared/api/contracts";
import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockData, type MockEnvelope } from "../../shared/demo/mockData";
import "./TaskDiscussion.css";

export interface MockCommentMessage {
  id: number;
  author_name: string;
  body: string;
  created_at: string;
  mine: boolean;
}

export interface MockComments extends MockEnvelope {
  channels: { shared: MockCommentMessage[]; private: MockCommentMessage[] };
}

type Channel = "shared" | "private";

const CHANNEL_LABELS: Record<Channel, string> = {
  shared: "Chung",
  private: "Riêng",
};

function mockInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Demo body for `TaskDiscussion` (Owner: TV1 in the real slice, two channels per DEC-026). */
export function TaskDiscussionMock({
  taskId,
  myAssignmentId,
  canViewDiscussion,
  canComment,
}: {
  taskId: EntityId;
  myAssignmentId: EntityId | null;
  canViewDiscussion: boolean;
  canComment: boolean;
}) {
  const { data, loading, error } = useMockData<MockComments>(`/api/tasks/${taskId}/comments`);
  const [channel, setChannel] = useState<Channel>("shared");
  const [posted, setPosted] = useState<Record<Channel, MockCommentMessage[]>>({
    shared: [],
    private: [],
  });
  const [draft, setDraft] = useState("");

  if (!canViewDiscussion) {
    return (
      <section className="dsc-shell" aria-label="Thảo luận công việc">
        <div className="tsk-empty-card">
          <p>Bạn không có quyền xem thảo luận của công việc này.</p>
        </div>
      </section>
    );
  }

  const privateLocked = myAssignmentId === null;
  const activeChannel: Channel = privateLocked ? "shared" : channel;
  const visibleMessages = [...(data?.channels[activeChannel] ?? []), ...posted[activeChannel]];

  function post(): void {
    const body = draft.trim();
    if (body === "" || !canComment) return;
    setPosted((previous) => ({
      ...previous,
      [activeChannel]: [
        ...previous[activeChannel],
        {
          id: Date.now(),
          author_name: "Bạn",
          body,
          created_at: new Date().toISOString(),
          mine: true,
        },
      ],
    }));
    setDraft("");
  }

  return (
    <section
      className="dsc-shell"
      aria-label="Thảo luận công việc"
      data-task-id={taskId}
      data-assignment-id={myAssignmentId ?? ""}
    >
      <header className={`dsc-header${activeChannel === "private" ? " is-private" : ""}`}>
        <div className="dsc-header-main">
          <div className="dsc-title-row">
            <h2>Thảo luận công việc #{taskId}</h2>
            <span className={`dsc-scope-badge${activeChannel === "private" ? " is-private" : ""}`}>
              {activeChannel === "shared" ? "Kênh chung" : "Kênh riêng"}
            </span>
            <MockBadge label={data?.mock_label} />
          </div>
          <p className="dsc-scope-note">
            {privateLocked
              ? "Kênh Riêng mở khi bạn là người nhận việc."
              : activeChannel === "shared"
                ? "Trao đổi chung — mọi thành viên tham gia công việc đều xem được."
                : "Trao đổi riêng 1:1 giữa người giao và bạn."}
          </p>
        </div>

        <div className="dsc-channel-group" role="group" aria-label="Kênh thảo luận">
          {(["shared", "private"] as Channel[]).map((option) => (
            <button
              key={option}
              type="button"
              className={
                activeChannel === option
                  ? "fapp-btn fapp-btn-primary fapp-btn-sm"
                  : "fapp-btn fapp-btn-secondary fapp-btn-sm"
              }
              aria-pressed={activeChannel === option}
              disabled={option === "private" && privateLocked}
              onClick={() => setChannel(option)}
            >
              {CHANNEL_LABELS[option]}
            </button>
          ))}
        </div>
      </header>
      <MockNote>Tin nhắn chỉ nằm trong bộ nhớ của trang minh hoạ.</MockNote>

      {loading && <MockLoading />}
      {error && <MockError message={error} />}

      {!loading && !error && (
        <>
          <div className="dsc-thread-card">
            {visibleMessages.length === 0 ? (
              <div className="dsc-empty">
                <p>Chưa có bình luận.</p>
                <span>Hãy gửi trao đổi đầu tiên trong kênh này.</span>
              </div>
            ) : (
              <ol className="dsc-thread-list" aria-label="Lịch sử thảo luận">
                {visibleMessages.map((message) => (
                  <li className="dsc-comment" key={message.id}>
                    <div
                      className={`dsc-avatar${message.mine ? " is-mine" : ""}`}
                      aria-hidden="true"
                    >
                      {mockInitials(message.author_name)}
                    </div>
                    <div className="dsc-comment-content">
                      <div className="dsc-comment-meta">
                        <span className="dsc-author-line">
                          <span className="dsc-author-name">{message.author_name}</span>
                          {message.mine && <span className="fapp-chip fapp-chip-gray">Bạn</span>}
                        </span>
                        <time className="dsc-comment-time" dateTime={message.created_at}>
                          {new Date(message.created_at).toLocaleString("vi-VN")}
                        </time>
                      </div>
                      <p className="dsc-comment-body">{message.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="dsc-composer">
            <div className="dsc-composer-actions">
              <input
                className="fapp-input"
                style={{ flex: "1 1 260px" }}
                aria-label="Nội dung thảo luận"
                value={draft}
                disabled={!canComment}
                placeholder={canComment ? "Viết trao đổi…" : "Bạn chỉ được xem thảo luận"}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button
                type="button"
                className="fapp-btn fapp-btn-primary fapp-btn-sm"
                disabled={!canComment || draft.trim() === ""}
                onClick={post}
              >
                Gửi
              </button>
            </div>
            {!canComment && <MockNote>Chỉ người nhận việc đang hoạt động mới gửi được.</MockNote>}
          </div>
        </>
      )}
    </section>
  );
}
