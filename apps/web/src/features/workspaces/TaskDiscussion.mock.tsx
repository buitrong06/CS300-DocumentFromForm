import { useState } from "react";

import type { EntityId } from "../../shared/api/contracts";
import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockData, type MockEnvelope } from "../../shared/demo/mockData";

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
      <section aria-label="Thảo luận công việc">
        <p>Bạn không có quyền xem thảo luận của công việc này.</p>
      </section>
    );
  }

  const privateLocked = myAssignmentId === null;
  const activeChannel: Channel = privateLocked ? "shared" : channel;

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
      aria-label="Thảo luận công việc"
      data-task-id={taskId}
      data-assignment-id={myAssignmentId ?? ""}
    >
      <div className="fapp-toolbar">
        <h2>Thảo luận công việc #{taskId}</h2>
        <MockBadge label={data?.mock_label} />
      </div>
      <MockNote>Tin nhắn chỉ nằm trong bộ nhớ của trang minh hoạ.</MockNote>

      <div className="fapp-toolbar" role="group" aria-label="Kênh thảo luận">
        {(["shared", "private"] as Channel[]).map((option) => (
          <button
            key={option}
            type="button"
            className={
              activeChannel === option
                ? "fapp-btn fapp-btn-primary fapp-btn-sm"
                : "fapp-btn fapp-btn-ghost fapp-btn-sm"
            }
            aria-pressed={activeChannel === option}
            disabled={option === "private" && privateLocked}
            onClick={() => setChannel(option)}
          >
            {CHANNEL_LABELS[option]}
          </button>
        ))}
        {privateLocked && (
          <span className="fapp-section-help">Kênh Riêng mở khi bạn là người nhận việc.</span>
        )}
      </div>

      {loading && <MockLoading />}
      {error && <MockError message={error} />}

      {!loading && !error && (
        <>
          <ul className="fapp-row-list">
            {[...(data?.channels[activeChannel] ?? []), ...posted[activeChannel]].map((message) => (
              <li className="fapp-row-item" key={message.id}>
                <div className="fapp-row-activity">
                  <div className="fapp-row-title">{message.author_name}</div>
                  <p>{message.body}</p>
                  {message.mine && <span className="fapp-chip fapp-chip-gray">Bạn</span>}
                </div>
                <span className="fapp-section-help">
                  {new Date(message.created_at).toLocaleString("vi-VN")}
                </span>
              </li>
            ))}
          </ul>

          <div className="fapp-toolbar">
            <input
              className="fapp-input"
              aria-label="Nội dung thảo luận"
              value={draft}
              disabled={!canComment}
              placeholder={canComment ? "Viết trao đổi…" : "Bạn chỉ được xem thảo luận"}
              onChange={(event) => setDraft(event.target.value)}
            />
            <button
              type="button"
              className="fapp-btn fapp-btn-primary"
              disabled={!canComment || draft.trim() === ""}
              onClick={post}
            >
              Gửi
            </button>
          </div>
          {!canComment && <MockNote>Chỉ người nhận việc đang hoạt động mới gửi được.</MockNote>}
        </>
      )}
    </section>
  );
}
