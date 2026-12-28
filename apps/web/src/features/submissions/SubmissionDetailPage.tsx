import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";

import type { RenderFormat, ReviewDecision, SubmissionDetail } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { fetchSubmissionDetail, fetchSubmissionFieldLabels } from "./api";
import { readSubmissionBack } from "./assignmentLinks";
import {
  exportSubmission,
  openSubmissionPreview,
  submitReview,
  type OpenedSubmissionPreview,
} from "./submissionDetail";
import { SubmissionDetailView } from "./SubmissionDetailView";
import { SkeletonDetail, useAppToast } from "../../shared/ui";

import { useDemoMode } from "../../app/demoMode";
import { SubmissionDetailPageMock } from "./SubmissionDetailPage.mock";

/** Owner: TV3 (UC-B05 review & UC-A09 A4 submission preview/export). */
export function SubmissionDetailPage() {
  const { taskId, submissionId } = useParams();
  const location = useLocation();
  const back = readSubmissionBack(location.state);
  const parsedTaskId = Number(taskId);
  const parsedSubmissionId = Number(submissionId);
  const validParams =
    Number.isInteger(parsedTaskId) &&
    parsedTaskId > 0 &&
    Number.isInteger(parsedSubmissionId) &&
    parsedSubmissionId > 0;

  const [detail, setDetail] = useState<SubmissionDetail | null>(null);
  const [snapshotLabels, setSnapshotLabels] = useState<{
    submissionId: number;
    labels: Record<string, string>;
  } | null>(null);
  const [feedback, setFeedback] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const { showToast } = useAppToast();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewRef = useRef<OpenedSubmissionPreview | null>(null);
  const demoMode = useDemoMode();

  useEffect(() => {
    if (!validParams) {
      return;
    }
    const request = new AbortController();

    async function fetchFreshDetail() {
      try {
        const loaded = await fetchSubmissionDetail(parsedSubmissionId, request.signal);
        if (request.signal.aborted) return;
        if (loaded.submission.task_id !== parsedTaskId) {
          setDetail(null);
          setLoadError("Không tìm thấy bài nộp thuộc công việc này.");
          return;
        }
        setDetail(loaded);
        if (!demoMode && Object.keys(loaded.submission.field_values_snapshot).length > 0) {
          void fetchSubmissionFieldLabels(parsedSubmissionId, request.signal)
            .then((labels) => {
              if (!request.signal.aborted) setSnapshotLabels({ submissionId: parsedSubmissionId, labels });
            })
            .catch(() => {
              // Historical snapshots can still display their recorded field keys.
            });
        }
      } catch (error) {
        if (!request.signal.aborted) {
          setDetail(null);
          setLoadError(
            error instanceof ApiError ? error.message : "Không thể tải chi tiết bài nộp.",
          );
        }
      }
    }

    void fetchFreshDetail();
    return () => request.abort();
  }, [demoMode, parsedSubmissionId, parsedTaskId, reloadNonce, validParams]);

  useEffect(() => {
    return () => {
      previewRef.current?.release();
      previewRef.current = null;
    };
  }, [parsedSubmissionId]);

  if (!validParams) {
    return (
      <section aria-label="Chi tiết bài nộp">
        <div role="alert">Đường dẫn bài nộp không hợp lệ.</div>
      </section>
    );
  }

  const currentDetail =
    detail && detail.submission.id === parsedSubmissionId ? detail : null;
  const loading = currentDetail === null && loadError === null;

  async function handleReview(decision: ReviewDecision) {
    if (!currentDetail || busy) return;
    setBusy(true);
    const result = await submitReview({
      submissionId: currentDetail.submission.id,
      decision,
      feedback,
    });
    setBusy(false);

    if (result.ok) {
      showToast(
        decision === "approved" ? "Đã duyệt bài nộp." : "Đã yêu cầu chỉnh sửa bài nộp.",
        undefined,
        "success",
      );
      setReloadNonce((n) => n + 1);
      return;
    }

    // Preserve drafted feedback across 409 conflicts and trigger reload
    setFeedback(result.feedback);
    if (result.reload) {
      setReloadNonce((n) => n + 1);
    }
    showToast("Không thể gửi kết quả duyệt.", result.message, "error");
  }

  async function handleOpenPreview() {
    if (!currentDetail || busy) return;
    setBusy(true);
    try {
      const opened = await openSubmissionPreview(currentDetail.submission.id);
      previewRef.current = opened;
      setPreviewUrl(opened.objectUrl);
    } catch (error) {
      showToast(
        "Không thể mở bản xem trước PDF.",
        error instanceof ApiError ? error.message : undefined,
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleExport(format: RenderFormat) {
    if (!currentDetail || busy) return;
    setBusy(true);
    const result = await exportSubmission({
      submissionId: currentDetail.submission.id,
      format,
    });
    setBusy(false);
    if (!result.ok) {
      showToast("Không thể tải bài nộp.", result.message, "error");
    }
  }

  if (demoMode) return <SubmissionDetailPageMock />;

  return (
    <section className="tsk-page" aria-label="Chi tiết bài nộp">
      <nav className="app-breadcrumb-bar" aria-label="Đường dẫn điều hướng">
        <Link
          className="app-back"
          to={back?.backTo ?? `/app/tasks/${parsedTaskId}?tab=submissions`}
          state={back ? back.backState : location.state}
        >
          ← {back?.backLabel ?? "Quay lại danh sách bài nộp"}
        </Link>
        <span className="app-breadcrumb-trail">
          <Link to={`/app/tasks/${parsedTaskId}`} state={location.state}>
            Công việc #{parsedTaskId}
          </Link>
          <span aria-hidden="true">›</span>
          <Link to={`/app/tasks/${parsedTaskId}?tab=submissions`} state={location.state}>
            Bài nộp
          </Link>
          <span aria-hidden="true">›</span>
          <strong>{currentDetail?.submission.public_code ?? `#${parsedSubmissionId}`}</strong>
        </span>
      </nav>

      {loading ? <SkeletonDetail label="Đang tải chi tiết bài nộp…" /> : null}
      {!loading && !currentDetail && loadError ? (
        <div className="tsk-alert-notice" role="alert">
          {loadError}
        </div>
      ) : null}

      {currentDetail ? (
        <SubmissionDetailView
          detail={currentDetail}
          fieldLabels={snapshotLabels?.submissionId === parsedSubmissionId ? snapshotLabels.labels : undefined}
          feedback={feedback}
          onFeedbackChange={setFeedback}
          onReviewDecision={(decision) => void handleReview(decision)}
          onExport={(format) => void handleExport(format)}
          onOpenPreview={() => void handleOpenPreview()}
          previewObjectUrl={previewUrl}
          busy={busy}
        />
      ) : null}
    </section>
  );
}
