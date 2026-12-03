import { useParams, useSearchParams } from "react-router-dom";

import { ApplyTab } from "../apply-inbox/ApplyTab";
import { SubmissionsTab } from "../submissions/SubmissionsTab";
import { SubtasksTab } from "../subtasks/SubtasksTab";
import { TaskDiscussion } from "../workspaces/TaskDiscussion";

type TaskTab = "overview" | "submissions" | "subtasks" | "apply" | "discussion";

const TABS: Array<{ id: TaskTab; label: string }> = [
  { id: "overview", label: "Tổng quan" },
  { id: "submissions", label: "Bài nộp" },
  { id: "subtasks", label: "Việc con" },
  { id: "apply", label: "Tích hợp kết quả" },
  { id: "discussion", label: "Thảo luận" },
];

/** Owner: TV2 (TaskDetail shell, progress/cancel/reassign). Hosts tabs from TV1, TV3, TV4, TV5. */
export function TaskDetailPage() {
  const { taskId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const activeTab: TaskTab = TABS.some((item) => item.id === rawTab) ? (rawTab as TaskTab) : "overview";
  const parsedTaskId = Number(taskId);

  if (!Number.isInteger(parsedTaskId) || parsedTaskId <= 0) {
    return <p>Mã công việc không hợp lệ.</p>;
  }

  return (
    <section aria-label="Chi tiết công việc">
      <div role="tablist" aria-label="Mục công việc" style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setSearchParams(tab.id === "overview" ? {} : { tab: tab.id })}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "overview" && (
        <div>
          <h2>Tổng quan công việc #{parsedTaskId}</h2>
          <p>Placeholder cho TV2 (`UC-B02`, `UC-B08` — chi tiết Task, tiến độ, hủy và giao lại).</p>
        </div>
      )}
      {activeTab === "submissions" && <SubmissionsTab taskId={parsedTaskId} />}
      {activeTab === "subtasks" && <SubtasksTab taskId={parsedTaskId} parentAssignmentId={null} />}
      {activeTab === "apply" && <ApplyTab taskId={parsedTaskId} />}
      {activeTab === "discussion" && (
        <TaskDiscussion
          taskId={parsedTaskId}
          myAssignmentId={null}
          canViewDiscussion={true}
          canComment={false}
        />
      )}
    </section>
  );
}
