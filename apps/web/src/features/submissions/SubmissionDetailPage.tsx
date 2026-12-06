import { useParams } from "react-router-dom";

import { useDemoMode } from "../../figma-app/demoMode";
import { SubmissionDetailPageMock } from "./SubmissionDetailPage.mock";

/** Owner: TV3 (UC-B05 review & UC-A09 A4 submission preview/export). */
export function SubmissionDetailPage() {
  const { taskId, submissionId } = useParams();

  if (useDemoMode()) return <SubmissionDetailPageMock />;

  return (
    <section aria-label="Chi tiết bài nộp">
      <h2>
        Bài nộp #{submissionId} (Công việc #{taskId})
      </h2>
      <p>Placeholder cho TV3 (`UC-B05`, `UC-A09 A4` — xem snapshot, duyệt/yêu cầu sửa, xem PDF & tải DOCX/PDF).</p>
    </section>
  );
}
