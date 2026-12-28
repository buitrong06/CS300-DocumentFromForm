import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useBlocker, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { readNavBackState, type NavBackState } from "../../app/navigation";
import { PageHeader } from "../../app/PageHeader";
import { apiDownload, ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { SkeletonForm, SkeletonPreview, useAppToast } from "../../shared/ui";
import { SubmitAssignmentAction } from "../submissions/SubmitAssignmentAction";
import { submissionLinkState } from "../submissions/assignmentLinks";
import { exportDraft, getDraft, requestPreview, runSemanticCheck, saveDraft } from "./api";
import { DraftFieldInput } from "./components/DraftFieldInput";
import { RichTextField } from "./components/RichTextField";
import {
  canExportPersistedDraft,
  hasUnsavedDraftEdits,
  isRealEdit,
  isRetryableSaveStatus,
  mergeDraftValues,
  previewRefreshDelayMs,
  saveRetryDelayMs,
  type DraftSaveState,
  type DraftFieldConflict,
} from "./state";
import type { DraftEditor, DraftField, RenderSnapshot, SemanticCheckResult } from "./types";
import { useDraftTaskContext } from "./useDraftTaskContext";

type SaveState = DraftSaveState;
type DraftConflict = { stage: "reload" | "loading" } | { stage: "review"; fields: DraftFieldConflict[] };

function editableFieldKeys(editor: DraftEditor): string[] {
  return editor.assignment_context
    ? editor.assignment_context.field_access
        .filter((item) => item.access_mode === "editable")
        .map((item) => item.field_key)
    : editor.fields.map((field) => field.field_key);
}

function canSaveConflict(conflict: DraftConflict | null): boolean {
  return conflict === null || (conflict.stage === "review" && conflict.fields.length === 0);
}

function DraftConflictValue({ field, side, value }: { field: DraftField; side: "local" | "server"; value?: string }) {
  if (!value) return <p>(Trống)</p>;
  if (field.field_type === "long_text") {
    return (
      <RichTextField
        id={`conflict-${field.id}-${side}`}
        label={side === "local" ? "Chỉnh sửa của bạn" : "Phiên bản mới đã lưu"}
        value={value}
        disabled
        showToolbar={false}
        onChange={() => {}}
      />
    );
  }
  return <p>{field.choice_options.find((option) => option.value === value)?.label ?? value}</p>;
}

function downloadBlob(blob: Blob, filename: string | null, fallback: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename ?? fallback;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) {
    return "Bản nháp đã được thay đổi ở nơi khác. Các chỉnh sửa cục bộ vẫn được giữ lại.";
  }
  return error instanceof Error ? error.message : "Không thể hoàn tất yêu cầu.";
}

function saveLabel(state: SaveState): string {
  switch (state) {
    case "loading":
      return "Đang tải Bản nháp…";
    case "saved":
      return "Đã tự động lưu";
    case "unsaved":
      return "Có chỉnh sửa chưa lưu";
    case "saving":
      return "Đang tự động lưu…";
    case "error":
      return "Lưu thất bại — chỉnh sửa cục bộ vẫn còn";
    case "conflict":
      return "Xung đột phiên bản — cần xác nhận trước khi lưu lại";
  }
}

export function DraftEditorPage() {
  const { draftId } = useParams();
  const personaRevision = useDevPersonaRevision();
  const { showToast } = useAppToast();
  const location = useLocation();
  const navigate = useNavigate();
  const backState = readNavBackState(location.state);
  const [searchParams] = useSearchParams();
  const focusedFieldKey = searchParams.get("field");
  const [activeFieldKey, setActiveFieldKey] = useState<string | null>(focusedFieldKey);
  const scrolledFieldRef = useRef<string | null>(null);
  const [editor, setEditor] = useState<DraftEditor | null>(null);
  const [submissionRevision, setSubmissionRevision] = useState(0);
  const taskContext = useDraftTaskContext(editor?.assignment_context, editor?.draft.id, personaRevision, submissionRevision);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [conflict, setConflict] = useState<DraftConflict | null>(null);
  const [leaveAfterSave, setLeaveAfterSave] = useState(false);
  const leaveDialogRef = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<RenderSnapshot | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState(true);
  const [exportCollapsed, setExportCollapsed] = useState(true);
  const [exporting, setExporting] = useState<string | null>(null);
  const [semanticCheck, setSemanticCheck] = useState<SemanticCheckResult | null>(null);
  const [semanticChecking, setSemanticChecking] = useState(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const editorRef = useRef<DraftEditor | null>(null);
  const valuesRef = useRef<Record<string, string>>({});
  const baseValuesRef = useRef<Record<string, string>>({});
  const loadSequence = useRef(0);
  const saveInFlight = useRef(false);
  const dirtyRef = useRef(false);
  const failedSaves = useRef(0);
  const [retryDelay, setRetryDelay] = useState<number | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [previewSettled, setPreviewSettled] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewInFlight = useRef(false);
  const immediatePreviewRef = useRef(false);
  const requestedPreview = useRef("");

  const assignEditor = useCallback((next: DraftEditor) => {
    editorRef.current = next;
    setEditor(next);
    if (next.semantic_check !== undefined) {
      setSemanticCheck(next.semantic_check ?? null);
    }
  }, []);

  const assignValues = useCallback((next: Record<string, string>) => {
    valuesRef.current = next;
    setValues(next);
  }, []);

  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    currentLocation.pathname !== nextLocation.pathname &&
    (dirtyRef.current || saveInFlight.current || conflict !== null),
  );
  const navigationBlocked = blocker.state === "blocked";

  useEffect(() => {
    const dialog = leaveDialogRef.current;
    if (!dialog || !navigationBlocked) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [navigationBlocked]);

  const loadDraft = useCallback(
    async (mode: "load" | "conflict" | "refresh" = "load"): Promise<void> => {
      if (!draftId || !Number.isInteger(Number(draftId))) {
        setMessage("Mã Bản nháp không hợp lệ.");
        return;
      }
      if (saveInFlight.current && mode !== "load") return;
      const sequence = ++loadSequence.current;
      if (mode === "conflict") setConflict({ stage: "loading" });
      if (mode === "load" && editorRef.current === null) setSaveState("loading");
      try {
        const loaded = await getDraft(Number(draftId));
        if (sequence !== loadSequence.current) return;
        if (mode === "refresh" && (
          saveInFlight.current || loaded.draft.version < (editorRef.current?.draft.version ?? 0)
        )) return;
        const server = loaded.draft.field_values;
        const merged = mode === "load"
          ? { values: server, conflicts: [] }
          : mergeDraftValues(baseValuesRef.current, valuesRef.current, server, editableFieldKeys(loaded));
        const dirty = hasUnsavedDraftEdits(merged.values, server);
        const requiresReview = merged.conflicts.length > 0 || (mode === "conflict" && dirty);
        assignEditor(loaded);
        baseValuesRef.current = server;
        dirtyRef.current = dirty;
        assignValues(merged.values);
        setConflict(requiresReview ? { stage: "review", fields: merged.conflicts } : null);
        setSaveState(requiresReview ? "conflict" : dirty ? "unsaved" : "saved");
        setMessage(requiresReview ? "Đã tải phiên bản mới. Hãy xem lại thay đổi trước khi lưu." : null);
      } catch (error) {
        if (sequence !== loadSequence.current) return;
        if (mode === "conflict") setConflict({ stage: "reload" });
        setSaveState(mode === "conflict" ? "conflict" : "error");
        setMessage(errorMessage(error));
      }
    },
    [assignEditor, assignValues, draftId],
  );

  const saveCurrent = useCallback(async (): Promise<number | null> => {
    const current = editorRef.current;
    if (!current || saveInFlight.current || !canSaveConflict(conflict)) return null;
    if (!dirtyRef.current) {
      if (conflict) {
        setConflict(null);
        setSaveState("saved");
        setMessage(null);
      }
      return current.draft.version;
    }
    const rawSnapshot = valuesRef.current;
    const snapshot = current.assignment_context
      ? Object.fromEntries(
          editableFieldKeys(current).map((fieldKey) => [fieldKey, rawSnapshot[fieldKey] ?? ""]),
        )
      : rawSnapshot;
    saveInFlight.current = true;
    setRetryDelay(null);
    setSaveState("saving");
    try {
      const saved = await saveDraft(current.draft.id, {
        expected_version: current.draft.version,
        field_values: snapshot,
      });
      if (editorRef.current !== current) return null;
      const server = saved.draft.field_values;
      // This response acknowledges our save. Carry forward only edits made while it was in flight.
      const nextValues = { ...server };
      for (const key of editableFieldKeys(saved)) {
        const localValue = valuesRef.current[key] ?? "";
        if (localValue !== (rawSnapshot[key] ?? "") && localValue !== (server[key] ?? "")) {
          nextValues[key] = localValue;
        }
      }
      const dirty = hasUnsavedDraftEdits(nextValues, server);
      assignEditor(saved);
      baseValuesRef.current = server;
      failedSaves.current = 0;
      dirtyRef.current = dirty;
      assignValues(nextValues);
      setConflict(null);
      setSaveState(dirty ? "unsaved" : "saved");
      setMessage(null);
      return saved.draft.version;
    } catch (error) {
      if (editorRef.current !== current) return null;
      const status = error instanceof ApiError ? error.status : null;
      if (status === 409) {
        setConflict({ stage: "reload" });
      } else if (!conflict && isRetryableSaveStatus(status)) {
        failedSaves.current += 1;
        setRetryDelay(saveRetryDelayMs(failedSaves.current));
      }
      setSaveState(status === 409 || conflict ? "conflict" : "error");
      setMessage(errorMessage(error));
      return null;
    } finally {
      saveInFlight.current = false;
    }
  }, [assignEditor, assignValues, conflict]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDraft(), 0);
    return () => {
      window.clearTimeout(timer);
      loadSequence.current += 1;
      editorRef.current = null;
    };
  }, [loadDraft, personaRevision]);

  useEffect(() => {
    if (!editor?.assignment_context || backState?.navSection) return;
    const currentState =
      location.state && typeof location.state === "object"
        ? (location.state as Record<string, unknown>)
        : {};
    navigate(".", {
      replace: true,
      state: { ...currentState, navSection: "tasks" },
    });
  }, [backState?.navSection, editor?.assignment_context, location.state, navigate]);

  useEffect(() => {
    if (!editor || !dirtyRef.current || navigationBlocked || saveState !== "unsaved") return;
    const timer = window.setTimeout(() => void saveCurrent(), 750);
    return () => window.clearTimeout(timer);
  }, [editor, navigationBlocked, saveCurrent, saveState, values]);

  // UC-A06 A3: keep local edits and retry transient autosave failures with backoff.
  useEffect(() => {
    if (navigationBlocked || saveState !== "error" || retryDelay === null) return;
    const timer = window.setTimeout(() => void saveCurrent(), retryDelay);
    return () => window.clearTimeout(timer);
  }, [navigationBlocked, retryDelay, saveCurrent, saveState]);

  useEffect(() => {
    if (blocker.state === "blocked" && leaveAfterSave && saveState === "saved" && !dirtyRef.current) {
      if (leaveDialogRef.current?.open) leaveDialogRef.current.close();
      blocker.proceed();
    }
  }, [blocker, leaveAfterSave, saveState]);

  const focusDraftField = useCallback((fieldKey: string) => {
    const targetField = editorRef.current?.fields.find((item) => item.field_key === fieldKey);
    setActiveFieldKey(fieldKey);
    const wrapper = document.querySelector<HTMLElement>(
      `[data-field-key="${CSS.escape(fieldKey)}"]`,
    );
    wrapper?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (targetField) {
      document.getElementById(`field-${targetField.id}`)?.focus();
    }
  }, []);

  useEffect(() => {
    if (!editor || !focusedFieldKey) return;
    const key = `${editor.draft.id}:${focusedFieldKey}`;
    if (scrolledFieldRef.current === key) return;
    if (!editor.fields.some((item) => item.field_key === focusedFieldKey)) return;
    scrolledFieldRef.current = key;

    const timer = window.setTimeout(() => focusDraftField(focusedFieldKey), 60);
    return () => window.clearTimeout(timer);
  }, [editor, focusedFieldKey, focusDraftField]);

  useEffect(() => {
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || saveInFlight.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, []);

  const previewDraftId = editor?.draft.id;
  const previewVersion = editor?.draft.version;
  const canPreview = editor !== null;
  const hasExistingPreview = preview !== null;

  // One preview at a time: pause while editing, debounce after autosave, and keep the
  // previous PDF iframe mounted so the page never jumps while a new snapshot renders.
  useEffect(() => {
    if (!previewDraftId || !previewVersion || !canPreview || !previewExpanded) return;
    const key = `${previewDraftId}:${previewVersion}:${previewAttempt}`;
    if (previewInFlight.current || requestedPreview.current === key) return;
    const delay = immediatePreviewRef.current
      ? 0
      : previewRefreshDelayMs(hasExistingPreview, saveState);
    if (delay === null) return;
    const timer = window.setTimeout(() => {
      if (previewInFlight.current || requestedPreview.current === key) return;
      immediatePreviewRef.current = false;
      previewInFlight.current = true;
      requestedPreview.current = key;
      setPreviewLoading(true);
      setPreviewError(null);
      void requestPreview(previewDraftId, previewVersion)
        .then(setPreview)
        .catch((error: unknown) => {
          if (editorRef.current?.draft.version === previewVersion) {
            setPreviewError(errorMessage(error));
          }
        })
        .finally(() => {
          previewInFlight.current = false;
          setPreviewLoading(false);
          setPreviewSettled((count) => count + 1);
        });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    canPreview,
    hasExistingPreview,
    previewAttempt,
    previewDraftId,
    previewExpanded,
    previewSettled,
    previewVersion,
    saveState,
  ]);

  useEffect(() => {
    if (!preview || !previewExpanded) {
      const timer = window.setTimeout(() => setPreviewBlobUrl(null), 0);
      return () => window.clearTimeout(timer);
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    void apiDownload(preview.content_url)
      .then((result) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(result.blob);
        setPreviewBlobUrl(createdUrl);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setPreviewBlobUrl(null);
        setPreviewError(`Không tải được bản xem trước PDF: ${errorMessage(error)}`);
      });
    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [preview, previewExpanded]);

  async function refreshPreviewNow(): Promise<void> {
    if (dirtyRef.current && saveState !== "conflict" && (await saveCurrent()) === null) return;
    immediatePreviewRef.current = true;
    setPreviewAttempt((attempt) => attempt + 1);
  }

  const updateValue = useCallback(
    (fieldKey: string, value: string): void => {
      if (!isRealEdit(valuesRef.current, fieldKey, value)) return;
      const next = { ...valuesRef.current, [fieldKey]: value };
      if (value === "" && baseValuesRef.current[fieldKey] === undefined) delete next[fieldKey];
      dirtyRef.current = hasUnsavedDraftEdits(next, baseValuesRef.current);
      assignValues(next);
      if (!conflict && !saveInFlight.current) setSaveState(dirtyRef.current ? "unsaved" : "saved");
    },
    [assignValues, conflict],
  );

  function resolveFieldConflict(field: DraftFieldConflict, useServerValue: boolean) {
    if (conflict?.stage !== "review") return;
    const next = { ...valuesRef.current };
    if (useServerValue) {
      if (field.serverValue === undefined) delete next[field.fieldKey];
      else next[field.fieldKey] = field.serverValue;
    }
    const remaining = conflict.fields.filter((item) => item.fieldKey !== field.fieldKey);
    dirtyRef.current = hasUnsavedDraftEdits(next, baseValuesRef.current);
    assignValues(next);
    if (!dirtyRef.current && remaining.length === 0) {
      setConflict(null);
      setSaveState("saved");
      setMessage(null);
    } else {
      setConflict({ stage: "review", fields: remaining });
    }
  }

  function stayOnDraft() {
    if (blocker.state !== "blocked") return;
    if (leaveDialogRef.current?.open) leaveDialogRef.current.close();
    setLeaveAfterSave(false);
    blocker.reset();
  }

  function leaveDraft() {
    if (blocker.state !== "blocked") return;
    if (leaveDialogRef.current?.open) leaveDialogRef.current.close();
    blocker.proceed();
  }

  async function downloadExport(format: "docx" | "pdf", purpose: "draft_export" | "final_export"): Promise<void> {
    if (!editor) return;
    setExporting(`${purpose}:${format}`);
    setMessage(null);
    try {
      const result = await exportDraft(editor.draft.id, {
        expected_version: editor.draft.version,
        format,
        purpose,
      });
      downloadBlob(result.blob, result.filename, `${editor.template_name}.${format}`);
      showToast(
        `Đã tạo ${purpose === "draft_export" ? "bản nháp" : "bản cuối"} ${format.toUpperCase()}.`,
        undefined,
        "success",
      );
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setExporting(null);
    }
  }

  async function triggerSemanticCheck(): Promise<void> {
    if (!editor || semanticChecking || saveState !== "saved") return;
    setSemanticChecking(true);
    setSemanticError(null);
    try {
      const checked = await runSemanticCheck(editor.draft.id, { force: false });
      setSemanticCheck(checked);
      if (checked.is_stale) {
        showToast("Bản nháp vừa thay đổi trong khi kiểm tra AI. Vui lòng chạy lại để cập nhật.", undefined, "info");
      }
    } catch (error) {
      setSemanticError(errorMessage(error));
    } finally {
      setSemanticChecking(false);
    }
  }

  if (!editor) {
    const stillLoading = saveState === "loading" && !message;
    return (
      <>
        <PageHeader
          title={stillLoading ? "Đang tải Bản nháp…" : "Không thể mở Bản nháp"}
          back={
            <Link className="app-back" to={backState?.backTo ?? "/app/tasks"}>
              ← {backState?.backLabel ?? "Việc của tôi"}
            </Link>
          }
        />
        {message && <p className="doc-message">{message}</p>}
        {stillLoading && (
          <div className="doc-draft-grid">
            <section className="doc-card">
              <SkeletonForm label="Đang tải Bản nháp…" fields={5} />
            </section>
            <section className="doc-card doc-preview-panel">
              <SkeletonPreview label="Đang tạo bản xem trước PDF…" />
            </section>
          </div>
        )}
      </>
    );
  }

  const displayedPreview = canPreview ? preview : null;
  const previewOutdated =
    displayedPreview !== null && displayedPreview.source_draft_version !== editor.draft.version;
  const displayedPreviewError = previewError;
  const blockingCodes = new Set(editor.validation.gate.blocking_codes);
  const failedFindings = editor.validation.findings.filter((finding) =>
    finding.kind !== "semantic_criterion" && finding.status === "failed" && blockingCodes.has(finding.code),
  );
  const showBlockingFindings = () => {
    setExportCollapsed(false);
    if (failedFindings[0]) {
      focusDraftField(failedFindings[0].field_key);
    } else {
      document.getElementById("doc-export-panel")?.focus();
    }
  };
  const exportAllowed = canExportPersistedDraft(saveState, values, editor.draft.field_values);
  const assignmentContext = editor.assignment_context ?? null;
  const submitBlockedReason =
    assignmentContext?.can_submit && !editor.validation.gate.submit_allowed
      ? failedFindings[0]?.message ??
        `Còn ${editor.validation.gate.blocking_codes.length || 1} mục chưa đạt điều kiện nộp.`
      : null;
  const readonlyKeys = new Set(
    (assignmentContext?.field_access ?? [])
      .filter((item) => item.access_mode === "readonly")
      .map((item) => item.field_key),
  );
  const hasSemanticCriteria = editor.fields.some(
    (field) => !readonlyKeys.has(field.field_key) && field.semantic_criteria.length > 0,
  );
  const semanticIsStale =
    semanticCheck !== null &&
    (semanticCheck.is_stale ||
      semanticCheck.draft_version !== editor.draft.version ||
      saveState !== "saved");
  const semanticFindings = semanticIsStale ? [] : (semanticCheck?.findings ?? []);
  const semanticAdvisoryCount = semanticFindings.filter(
    (finding) => finding.status === "warning" || finding.status === "uncertain",
  ).length;
  const displayFindings = [
    ...editor.validation.findings.filter((finding) => finding.kind !== "semantic_criterion"),
    ...semanticFindings,
  ];

  const resolvedBackTo =
    backState?.backTo ??
    (assignmentContext ? `/app/tasks/${assignmentContext.task_id}` : "/app/forms");
  const resolvedBackLabel =
    backState?.backLabel ??
    (assignmentContext ? `Công việc #${assignmentContext.task_id}` : "Thư viện biểu mẫu");
  const showTaskContextLink =
    assignmentContext !== null && resolvedBackTo !== `/app/tasks/${assignmentContext.task_id}`;
  const draftReturn: NavBackState = {
    backTo: `${location.pathname}${location.search}${location.hash}`,
    backLabel: "Về bản nháp",
    navSection: backState?.navSection ?? "tasks",
    backState: location.state,
  };
  const editableKeys = new Set(editableFieldKeys(editor));
  const taskKind = taskContext?.detail.task.kind;
  const isSubtask = taskKind === "subtask" || (taskKind === undefined && readonlyKeys.size > 0);
  const submitScope = assignmentContext && isSubtask
    ? editor.fields.filter((field) => editableKeys.has(field.field_key)).map((field) => field.label).join(", ")
    : undefined;
  const conflictPreventsSave = !canSaveConflict(conflict);

  return (
    <>
      <PageHeader
        title={editor.draft.title}
        back={
          <Link className="app-back" to={resolvedBackTo} state={backState?.backState}>
            ← {resolvedBackLabel}
          </Link>
        }
        sub={
          <span className="doc-draft-meta" style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <span>Mẫu: {editor.template_name}</span>
            <span>Bản nháp v{editor.draft.version}</span>
            {showTaskContextLink && (
              <Link
                to={`/app/tasks/${assignmentContext.task_id}`}
                state={backState ?? undefined}
                style={{ color: "var(--brand-primary)", fontWeight: 600, textDecoration: "none" }}
              >
                Mở chi tiết Công việc #{assignmentContext.task_id} →
              </Link>
            )}
          </span>
        }
        right={
          <div className="doc-header-right">
            <div className="doc-actions">
            <span className={`doc-save-state ${saveState}`} aria-live="polite">
              {saveLabel(saveState)}
            </span>
            <button
              type="button"
              className="doc-secondary"
              onClick={() => void saveCurrent()}
              disabled={saveState === "saving" || conflictPreventsSave}
            >
              Lưu ngay
            </button>
            {assignmentContext === null && (
              <button
                type="button"
                className="doc-primary"
                onClick={() => {
                  setExportCollapsed(false);
                  document.getElementById("doc-export-panel")?.scrollIntoView({
                    behavior: "smooth",
                    block: "nearest",
                  });
                }}
              >
                Xuất văn bản
              </button>
            )}
            {assignmentContext && (
              <SubmitAssignmentAction
                key={`${personaRevision}:${assignmentContext.assignment_id}`}
                assignmentId={assignmentContext.assignment_id}
                draftVersion={editor.draft.version}
                canSubmit={assignmentContext.can_submit}
                submitAllowed={!conflict && editor.validation.gate.submit_allowed}
                disabledReason={conflict ? "Hãy xử lý xung đột và lưu bản nháp trước khi nộp." : submitBlockedReason}
                onBeforeSubmit={async () => {
                  if (conflict) {
                    throw new Error("Hãy xử lý xung đột và lưu bản nháp trước khi nộp.");
                  }
                  const version = await saveCurrent();
                  if (version === null || dirtyRef.current) {
                    throw new Error("Không thể lưu bản nháp trước khi nộp. Vui lòng thử lại.");
                  }
                  return version;
                }}
                scopeDescription={submitScope}
                draftReturn={draftReturn}
                onReloadRequired={() => void loadDraft("conflict")}
                onSubmitted={() => {
                  setSubmissionRevision((revision) => revision + 1);
                  void loadDraft("refresh");
                }}
              />
            )}
          </div>
          {submitBlockedReason && (
            <button
              type="button"
              className="doc-blocked-hint"
              aria-controls="doc-export-panel"
              onClick={showBlockingFindings}
            >
              Chưa thể nộp: {submitBlockedReason}
            </button>
          )}
          </div>
        }
      />

      {taskContext && (taskContext.detail.instructions || taskContext.detail.task.due_at || taskContext.revision) && (
        <section className="doc-message doc-task-context" aria-label="Thông tin công việc">
          {taskContext.detail.task.due_at && (
            <p><strong>Hạn hoàn thành</strong> {new Date(taskContext.detail.task.due_at).toLocaleString("vi-VN")}</p>
          )}
          {taskContext.detail.instructions && <p><strong>Hướng dẫn</strong> {taskContext.detail.instructions}</p>}
          {taskContext.revision && (
            <div>
              <strong>Yêu cầu sửa</strong>
              {taskContext.revision.review?.feedback && <p>{taskContext.revision.review.feedback}</p>}
              <Link
                className="app-btn app-btn-secondary app-btn-sm"
                to={`/app/tasks/${taskContext.detail.task.id}/submissions/${taskContext.revision.submission.id}`}
                state={submissionLinkState(draftReturn)}
              >
                Xem yêu cầu sửa
              </Link>
            </div>
          )}
        </section>
      )}

      {blocker.state === "blocked" && (
        <dialog
          ref={leaveDialogRef}
          className="doc-leave-dialog"
          aria-labelledby="doc-leave-title"
          onCancel={(event) => {
            event.preventDefault();
            stayOnDraft();
          }}
        >
          <h2 id="doc-leave-title">Rời bản nháp?</h2>
          <p aria-live="polite">
            {saveState === "saving" ? "Bản nháp đang được lưu."
              : conflictPreventsSave ? "Hãy ở lại để xử lý xung đột trước khi lưu."
              : saveState === "error" ? "Chưa lưu được bản nháp. Bạn có thể thử lại hoặc ở lại để tiếp tục."
              : saveState === "saved" ? "Các thay đổi đã được lưu."
              : "Bạn có thay đổi chưa lưu trong bản nháp này."}
          </p>
          <div className="doc-leave-actions">
            <button type="button" className="doc-secondary" onClick={stayOnDraft}>
              Ở lại
            </button>
            {saveState !== "saved" && (
              <button type="button" className="doc-secondary" disabled={saveState === "saving"} onClick={leaveDraft}>
                Rời đi và bỏ thay đổi
              </button>
            )}
            <button
              type="button"
              className="doc-primary"
              disabled={saveState === "saving" || conflictPreventsSave}
              onClick={() => {
                if (saveState === "saved") {
                  leaveDraft();
                } else {
                  setLeaveAfterSave(true);
                  void saveCurrent().then((version) => {
                    if (version === null || dirtyRef.current) setLeaveAfterSave(false);
                  });
                }
              }}
            >
              {saveState === "saved" ? "Rời đi" : "Lưu và rời đi"}
            </button>
          </div>
        </dialog>
      )}

      {message && (
        <section
          className="doc-message doc-message-action"
          role={saveState === "error" || saveState === "conflict" ? "alert" : "status"}
        >
          <span>
            {message}
            {saveState === "error" && retryDelay !== null && ` Sẽ tự thử lại sau ${retryDelay / 1000} giây.`}
          </span>
          {saveState === "error" && (
            <button type="button" onClick={() => void saveCurrent()}>
              Thử lưu lại
            </button>
          )}
          {conflict && conflict.stage !== "review" && (
            <button type="button" disabled={conflict.stage === "loading"} onClick={() => void loadDraft("conflict")}>
              {conflict.stage === "loading" ? "Đang tải phiên bản mới…" : "Tải phiên bản mới"}
            </button>
          )}
          {conflict?.stage === "review" && (
            <button type="button" disabled={conflictPreventsSave || saveState === "saving"} onClick={() => void saveCurrent()}>
              Lưu thay đổi của tôi
            </button>
          )}
        </section>
      )}

      <div className={previewExpanded ? "doc-draft-grid" : "doc-draft-grid collapsed"}>
        <section className="doc-card doc-draft-form">
          <div className="doc-panel-heading">
            <h2>Biểu mẫu</h2>
            <span className="doc-progress" title="Số trường bắt buộc đã điền">
              {editor.required_total === 0
                ? "Không có trường bắt buộc"
                : `${editor.required_complete}/${editor.required_total} bắt buộc`}
            </span>
          </div>
          <div className="doc-draft-fields">
            {editor.fields.map((field) => {
              const fieldConflict = conflict?.stage === "review"
                ? conflict.fields.find((item) => item.fieldKey === field.field_key)
                : undefined;
              const value = values[field.field_key] ?? "";
              return (
                <div className="doc-draft-field-group" key={field.id}>
                  <DraftFieldInput
                    field={field}
                    value={value}
                    findings={displayFindings.filter((finding) => finding.field_key === field.field_key)}
                    disabled={readonlyKeys.has(field.field_key)}
                    highlighted={activeFieldKey === field.field_key}
                    onChange={(next) => updateValue(field.field_key, next)}
                  />
                  {fieldConflict && (
                    <fieldset className="doc-field-conflict">
                      <legend>Chọn giá trị cho {field.label}</legend>
                      <div>
                        <strong>Chỉnh sửa của bạn</strong>
                        <DraftConflictValue field={field} side="local" value={value} />
                        <button type="button" className="doc-secondary" onClick={() => resolveFieldConflict(fieldConflict, false)}>
                          Giữ chỉnh sửa của tôi
                        </button>
                      </div>
                      <div>
                        <strong>Phiên bản mới đã lưu</strong>
                        <DraftConflictValue field={field} side="server" value={fieldConflict.serverValue} />
                        <button type="button" className="doc-secondary" onClick={() => resolveFieldConflict(fieldConflict, true)}>
                          Dùng giá trị đã lưu
                        </button>
                      </div>
                    </fieldset>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section className="doc-card doc-preview-panel">
          <div className="doc-panel-heading">
            <div>
              <h2>Bản xem trước PDF</h2>
              <p>
                {previewLoading
                  ? "Đang cập nhật bản xem trước PDF…"
                  : displayedPreviewError
                    ? "Chưa tạo được bản xem trước PDF — xem thông báo bên dưới."
                    : !displayedPreview
                      ? "Bản xem trước PDF sẽ tự động hiển thị tại đây."
                      : previewOutdated
                        ? `Đang hiển thị bản v${displayedPreview.source_draft_version} — tự cập nhật sau khi bạn ngừng gõ.`
                        : "Khớp với phiên bản bản nháp hiện tại."}
              </p>
            </div>
            <div className="doc-actions">
              {previewExpanded && (
                <button
                  type="button"
                  className="doc-secondary"
                  disabled={previewLoading || saveState === "saving"}
                  onClick={() => void refreshPreviewNow()}
                >
                  {previewLoading ? "Đang cập nhật…" : "Cập nhật preview"}
                </button>
              )}
              <button
                type="button"
                className="doc-secondary"
                onClick={() => setPreviewExpanded((expanded) => !expanded)}
              >
                {previewExpanded ? "Thu gọn" : "Mở preview"}
              </button>
            </div>
          </div>
          {previewExpanded && (
            <>
              {displayedPreviewError && (
                <div className="doc-message doc-message-action" role="alert">
                  <span>{displayedPreviewError}</span>
                  <button
                    type="button"
                    className="doc-secondary"
                    onClick={() => void refreshPreviewNow()}
                  >
                    Thử tạo lại preview
                  </button>
                </div>
              )}
              {displayedPreview && previewBlobUrl ? (
                <iframe
                  key={previewBlobUrl}
                  className="doc-pdf-frame"
                  title={`PDF preview ${displayedPreview.filename}`}
                  src={previewBlobUrl}
                />
              ) : (
                !displayedPreviewError && (
                  <SkeletonPreview label="Đang tạo bản xem trước PDF…" />
                )
              )}
            </>
          )}
        </section>
      </div>

      <section
        id="doc-export-panel"
        tabIndex={-1}
        className={`doc-card doc-export-panel${exportCollapsed ? " is-collapsed" : ""}`}
      >
        <div className="doc-export-bar">
          <div className="doc-export-status">
            <h2>Kiểm tra và xuất</h2>
            {!exportAllowed ? (
              <span className="doc-gate-pill is-waiting">Đang chờ lưu bản nháp…</span>
            ) : editor.validation.gate.final_export_allowed ? (
              <span className="doc-gate-pill is-ready">Đạt điều kiện xuất bản cuối</span>
            ) : (
              <button type="button" className="doc-gate-pill is-blocked" onClick={showBlockingFindings}>
                Chưa thể xuất bản cuối · {blockingCodes.size} lỗi
              </button>
            )}
            {semanticCheck && (
              <span
                className={`doc-gate-pill ${semanticIsStale ? "is-waiting" : "is-advisory"}`}
                title="Cảnh báo AI chỉ mang tính tham khảo, không chặn xuất bản hoặc nộp bài."
              >
                {semanticIsStale
                  ? "AI: cần kiểm tra lại"
                  : semanticAdvisoryCount > 0
                    ? `AI: ${semanticAdvisoryCount} lưu ý`
                    : "AI: đã kiểm tra"}
              </span>
            )}
            {semanticError && (
              <span className="doc-gate-pill is-advisory" role="alert">
                Lỗi AI: {semanticError}
              </span>
            )}
          </div>
          <div className="doc-export-actions">
            {hasSemanticCriteria && (
              <button
                type="button"
                className="doc-secondary"
                disabled={semanticChecking || !exportAllowed}
                aria-describedby={!exportAllowed || !exportCollapsed ? "doc-semantic-hint" : undefined}
                onClick={() => void triggerSemanticCheck()}
              >
                {semanticChecking ? "Đang kiểm tra AI…" : "Kiểm tra ngữ nghĩa (AI)"}
              </button>
            )}
            {!exportCollapsed && (
              <>
                <button
                  type="button"
                  className="doc-secondary"
                  disabled={exporting !== null || !exportAllowed}
                  onClick={() => void downloadExport("docx", "draft_export")}
                >
                  {exporting === "draft_export:docx" ? "Đang tạo…" : "Tải DOCX bản nháp"}
                </button>
                <button
                  type="button"
                  className="doc-secondary"
                  disabled={exporting !== null || !exportAllowed}
                  onClick={() => void downloadExport("pdf", "draft_export")}
                >
                  {exporting === "draft_export:pdf" ? "Đang tạo…" : "Tải PDF bản nháp"}
                </button>
                <button
                  type="button"
                  className="doc-primary"
                  disabled={
                    exporting !== null || !exportAllowed || !editor.validation.gate.final_export_allowed
                  }
                  onClick={() => void downloadExport("docx", "final_export")}
                >
                  {exporting === "final_export:docx" ? "Đang tạo…" : "Tải DOCX bản cuối"}
                </button>
                <button
                  type="button"
                  className="doc-primary"
                  disabled={
                    exporting !== null || !exportAllowed || !editor.validation.gate.final_export_allowed
                  }
                  onClick={() => void downloadExport("pdf", "final_export")}
                >
                  {exporting === "final_export:pdf" ? "Đang tạo…" : "Tải PDF bản cuối"}
                </button>
              </>
            )}
            <button
              type="button"
              className="doc-secondary doc-export-toggle"
              aria-expanded={!exportCollapsed}
              aria-label={exportCollapsed ? "Mở thanh kiểm tra và xuất" : "Thu gọn thanh kiểm tra và xuất"}
              onClick={() => setExportCollapsed((collapsed) => !collapsed)}
            >
              {exportCollapsed ? "Mở rộng" : "Thu gọn"}
            </button>
          </div>
        </div>
        {hasSemanticCriteria && (!exportAllowed || !exportCollapsed) && (
          <p className="app-muted" id="doc-semantic-hint">
            {exportAllowed
              ? "Cảnh báo AI chỉ để tham khảo. Bạn vẫn có thể nộp bài hoặc xuất bản cuối khi đạt điều kiện bắt buộc."
              : "Hãy lưu bản nháp để kiểm tra ngữ nghĩa bằng AI."}
          </p>
        )}
        {!exportCollapsed && failedFindings.length > 0 && (
          <ul className="doc-findings" aria-label="Lỗi cần xử lý trước khi xuất bản cuối">
            {failedFindings.map((finding) => (
              <li key={finding.code}>
                <button
                  type="button"
                  className="doc-finding-link"
                  onClick={() => focusDraftField(finding.field_key)}
                >
                  {finding.message}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
