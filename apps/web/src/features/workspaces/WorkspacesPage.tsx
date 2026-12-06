import { useDemoMode } from "../../figma-app/demoMode";
import { WorkspacesPageMock } from "./WorkspacesPage.mock";

/** Owner: TV1 (GET/POST /api/workspaces). */
export function WorkspacesPage() {
  if (useDemoMode()) return <WorkspacesPageMock />;

  return (
    <section aria-label="Không gian làm việc">
      <h2>Không gian làm việc</h2>
      <p>Placeholder cho TV1 — danh sách và tạo mới Workspace (`/app/workspaces`).</p>
    </section>
  );
}
