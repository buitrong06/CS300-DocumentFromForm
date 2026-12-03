import { useParams } from "react-router-dom";

/** Owner: TV2 (UC-B01 POST /api/workspaces/{workspace_id}/tasks). */
export function CreateTaskPage() {
  const { workspaceId } = useParams();

  return (
    <section aria-label="Giao việc mới">
      <h2>Giao việc mới trong Workspace #{workspaceId}</h2>
      <p>Placeholder cho TV2 (`UC-B01` — chọn 1 mẫu published và 1 hoặc nhiều người nhận).</p>
    </section>
  );
}
