import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { DraftEditorPage } from "../../document-filling/DraftEditorPage";
import { TaskDetailPage } from "../TaskDetailPage";

describe("back to the fixed parent", () => {
  it("offers 'Việc của tôi' on the task detail while it is still loading", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/tasks/12"]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(html).toContain("Đang tải chi tiết công việc…");
    expect(html).toContain('class="fapp-back"');
    expect(html).toContain('href="/app/tasks"');
    expect(html).toContain("Việc của tôi");
  });

  it("offers the same back link while the draft editor is loading", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/drafts/42"]}>
        <Routes>
          <Route path="/drafts/:draftId" element={<DraftEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(html).toContain("Đang tải Bản nháp…");
    expect(html).toContain('href="/app/tasks"');
    expect(html).toContain("Việc của tôi");
  });
});
