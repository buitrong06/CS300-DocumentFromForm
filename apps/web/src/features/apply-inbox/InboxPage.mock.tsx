import { useState } from "react";

import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockData, type MockEnvelope } from "../../shared/demo/mockData";
import { countUnread, markAllRead, markRead } from "./inboxState";

export type NotificationKind = "assignment_created" | "submission_reviewed" | "task_cancelled";

export interface MockNotification {
  id: number;
  kind: NotificationKind;
  title: string;
  body: string;
  created_at: string;
  read: boolean;
}

export interface MockNotifications extends MockEnvelope {
  items: MockNotification[];
}

const KIND_FILTERS: Array<{ value: NotificationKind | "all"; label: string }> = [
  { value: "all", label: "Tất cả" },
  { value: "assignment_created", label: "Giao việc" },
  { value: "submission_reviewed", label: "Duyệt bài" },
  { value: "task_cancelled", label: "Hủy việc" },
];

const KIND_CHIP: Record<NotificationKind, string> = {
  assignment_created: "fapp-chip fapp-chip-violet",
  submission_reviewed: "fapp-chip fapp-chip-green",
  task_cancelled: "fapp-chip fapp-chip-red",
};

const KIND_LABEL: Record<NotificationKind, string> = {
  assignment_created: "Giao việc",
  submission_reviewed: "Duyệt bài",
  task_cancelled: "Hủy việc",
};

/** Demo body for `InboxPage` (Owner: TV5 in the real slice). */
export function InboxPageMock() {
  const { data, loading, error } = useMockData<MockNotifications>("/api/me/notifications");
  const [localItems, setLocalItems] = useState<MockNotification[] | null>(null);
  const [filter, setFilter] = useState<NotificationKind | "all">("all");

  const items = localItems ?? data?.items ?? [];

  const visible = filter === "all" ? items : items.filter((item) => item.kind === filter);
  const unread = countUnread(items);

  return (
    <section aria-label="Thông báo">
      <div className="fapp-toolbar">
        <h2>Thông báo</h2>
        <MockBadge label={data?.mock_label} />
        <span className="fapp-chip fapp-chip-gray">{unread} chưa đọc</span>
        <button
          type="button"
          className="fapp-btn fapp-btn-secondary fapp-btn-sm"
          disabled={unread === 0}
          onClick={() => setLocalItems((previous) => markAllRead(previous ?? data?.items ?? []))}
        >
          Đánh dấu tất cả đã đọc
        </button>
      </div>
      <MockNote>Đánh dấu đã đọc chỉ đổi trên màn hình, không gửi lên máy chủ.</MockNote>

      <div className="fapp-toolbar" role="group" aria-label="Lọc thông báo">
        {KIND_FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={
              filter === option.value
                ? "fapp-btn fapp-btn-primary fapp-btn-sm"
                : "fapp-btn fapp-btn-ghost fapp-btn-sm"
            }
            aria-pressed={filter === option.value}
            onClick={() => setFilter(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {loading && <MockLoading />}
      {error && <MockError message={error} />}

      {!loading && !error && (
        <ul className="fapp-row-list">
          {visible.map((item) => (
            <li className="fapp-row-item" key={item.id}>
              <button
                type="button"
                className="fapp-btn fapp-btn-ghost"
                onClick={() =>
                  setLocalItems((previous) => markRead(previous ?? data?.items ?? [], item.id))
                }
              >
                <span className="fapp-row-title">{item.read ? item.title : `● ${item.title}`}</span>
                <span className="fapp-section-help">{item.body}</span>
              </button>
              <div className="fapp-toolbar">
                <span className={KIND_CHIP[item.kind]}>{KIND_LABEL[item.kind]}</span>
                <span className="fapp-section-help">
                  {new Date(item.created_at).toLocaleString("vi-VN")}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
