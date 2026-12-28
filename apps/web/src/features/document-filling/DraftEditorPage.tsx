import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { readNavBackState } from "../../app/navigation";
import { PageHeader } from "../../app/PageHeader";
import { apiDownload, ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { SkeletonForm, SkeletonPreview, useAppToast } from "../../shared/ui";
import { SubmitAssignmentAction } from "../submissions/SubmitAssignmentAction";
import {
  exportDraft,
  getDraft,
  requestCorrectionSuggestions,
  requestPreview,
  runSemanticCheck,
  saveDraft,
} from "./api";
import { CorrectionSuggestionsPanel } from "./components/CorrectionSuggestionsPanel";
import { DraftFieldInput } from "./components/DraftFieldInput";
import {
  applySuggestionToValue,
  markFieldSuggestionsStale,
  rebaseFieldSuggestions,
  toTrackedSuggestionItems,
} from "./corrections";
import {
  canExportPersistedDraft,
  hasUnsavedDraftEdits,
  isRealEdit,
  isRetryableSaveStatus,
  previewRefreshDelayMs,
  saveRetryDelayMs,
  type DraftSaveState,
} from "./state";
import type {
  DraftEditor,
  ProofreadLLMStatus,
  RenderSnapshot,
  SemanticCheckResult,
  TrackedSuggestionItem,
} from "./types";

type SaveState = DraftSaveState;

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
  const [values, setValues] = useState<Record<string, string>>({});
  const [saveState, setSaveState] = useState<SaveState>("loading");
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
  const [correctionItems, setCorrectionItems] = useState<TrackedSuggestionItem[] | null>(null);
  const correctionItemsRef = useRef<TrackedSuggestionItem[] | null>(null);
  const [correctionLoading, setCorrectionLoading] = useState(false);
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const [correctionStale, setCorrectionStale] = useState(false);
  const [correctionLLMStatus, setCorrectionLLMStatus] = useState<ProofreadLLMStatus>("ok");
  const [correctionPanelOpen, setCorrectionPanelOpen] = useState(false);
  const editorRef = useRef<DraftEditor | null>(null);
  const valuesRef = useRef<Record<string, string>>({});
  const saveInFlight = useRef<Promise<unknown> | null>(null);
  const saveStateRef = useRef<SaveState>("loading");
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

  const assignCorrectionItems = useCallback((next: TrackedSuggestionItem[] | null) => {
    correctionItemsRef.current = next;
    setCorrectionItems(next);
  }, []);

  const loadDraft = useCallback(
    async (preserveLocalEdits = false): Promise<void> => {
      if (!draftId || !Number.isInteger(Number(draftId))) {
        setMessage("Mã Bản nháp không hợp lệ.");
        return;
      }
      if (!preserveLocalEdits && editorRef.current === null) setSaveState("loading");
      const valuesBeforeLoad = valuesRef.current;
      try {
        const loaded = await getDraft(Number(draftId));
        if (!preserveLocalEdits && valuesRef.current !== valuesBeforeLoad) return;
        assignEditor(loaded);
        if (!preserveLocalEdits) {
          dirtyRef.current = false;
          assignValues(loaded.draft.field_values);
          assignCorrectionItems(null);
          setCorrectionPanelOpen(false);
          setCorrectionError(null);
          setCorrectionStale(false);
          setSaveState("saved");
          setMessage(null);
        } else {
          dirtyRef.current = true;
          setCorrectionStale(true);
          setSaveState("conflict");
          setMessage("Đã tải phiên bản mới. Chỉnh sửa cục bộ chưa bị ghi đè; hãy xem lại rồi lưu có chủ ý.");
        }
      } catch (error) {
        setSaveState("error");
        setMessage(errorMessage(error));
      }
    },
    [assignCorrectionItems, assignEditor, assignValues, draftId],
  );

  const saveCurrent = useCallback(async (): Promise<number | null> => {
    const current = editorRef.current;
    if (!current || saveInFlight.current) return null;
    if (!dirtyRef.current) return current.draft.version;
    const rawSnapshot = { ...valuesRef.current };
    const ctx = current.assignment_context;
    const snapshot = ctx
      ? Object.fromEntries(
          ctx.field_access
            .filter((item) => item.access_mode === "editable")
            .map((item) => [item.field_key, rawSnapshot[item.field_key] ?? ""]),
        )
      : rawSnapshot;
    setRetryDelay(null);
    setSaveState("saving");
    const request = saveDraft(current.draft.id, {
      expected_version: current.draft.version,
      field_values: snapshot,
    });
    saveInFlight.current = request;
    try {
      const saved = await request;
      assignEditor(saved);
      failedSaves.current = 0;
      if (!hasUnsavedDraftEdits(valuesRef.current, rawSnapshot)) {
        dirtyRef.current = false;
        assignValues(saved.draft.field_values);
        setSaveState("saved");
      } else {
        dirtyRef.current = true;
        setSaveState("unsaved");
      }
      setMessage(null);
      return saved.draft.version;
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null;
      if (status !== 409 && isRetryableSaveStatus(status)) {
        failedSaves.current += 1;
        setRetryDelay(saveRetryDelayMs(failedSaves.current));
      }
      setSaveState(status === 409 ? "conflict" : "error");
      setMessage(errorMessage(error));
      return null;
    } finally {
      saveInFlight.current = null;
    }
  }, [assignEditor, assignValues]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDraft(), 0);
    return () => window.clearTimeout(timer);
  }, [loadDraft, personaRevision]);

  useEffect(() => {
    if (!editor?.assignment_context || backState?.navSection) return;
    const currentState =
      location.state && typeof location.state === "object"
        ? (location.state as Record<string, unknown>)
        : {};
    navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      {
        replace: true,
        state: { ...currentState, navSection: "tasks" },
      },
    );
  }, [
    backState?.navSection,
    editor?.assignment_context,
    location.hash,
    location.pathname,
    location.search,
    location.state,
    navigate,
  ]);

  useEffect(() => {
    if (!editor || !dirtyRef.current || saveState === "error" || saveState === "conflict") return;
    const timer = window.setTimeout(() => void saveCurrent(), 750);
    return () => window.clearTimeout(timer);
  }, [editor, saveCurrent, saveState, values]);

  // UC-A06 A3: keep local edits and retry transient autosave failures with backoff.
  useEffect(() => {
    if (saveState !== "error" || retryDelay === null) return;
    const timer = window.setTimeout(() => void saveCurrent(), retryDelay);
    return () => window.clearTimeout(timer);
  }, [retryDelay, saveCurrent, saveState]);

  // ISS-025: retry pending transient autosave immediately when the browser comes back online.
  useEffect(() => {
    if (saveState !== "error" || retryDelay === null) return;
    const handleOnline = () => {
      if (dirtyRef.current) void saveCurrent();
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [retryDelay, saveCurrent, saveState]);

  useEffect(() => {
    saveStateRef.current = saveState;
  }, [saveState]);

  // In-app navigation unmounts the page before the autosave timer fires: save what is left.
  // A conflict still needs the filler's decision, so it is never saved here.
  useEffect(
    () => () => {
      const flush = () => {
        if (dirtyRef.current && saveStateRef.current !== "conflict") void saveCurrent();
      };
      if (saveInFlight.current) void saveInFlight.current.then(flush, () => {});
      else flush();
    },
    [saveCurrent],
  );

  const focusDraftField = useCallback((fieldKey: string) => {
    const targetField = editorRef.current?.fields.find((item) => item.field_key === fieldKey);
    setActiveFieldKey(fieldKey);
    const escapedKey =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(fieldKey)
        : fieldKey.replace(/["\\]/g, "\\$&");
    const wrapper = document.querySelector<HTMLElement>(
      `[data-field-key="${escapedKey}"]`,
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
      if (dirtyRef.current) event.preventDefault();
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
    (fieldKey: string, value: string, options: { fromSuggestion?: boolean } = {}): void => {
      if (!isRealEdit(valuesRef.current, fieldKey, value)) return;
      dirtyRef.current = true;
      assignValues({ ...valuesRef.current, [fieldKey]: value });
      if (!options.fromSuggestion && correctionItemsRef.current) {
        assignCorrectionItems(markFieldSuggestionsStale(correctionItemsRef.current, fieldKey));
      }
      // After a conflict only an explicit save may overwrite the newer version.
      setSaveState((state) => (state === "conflict" ? state : "unsaved"));
    },
    [assignCorrectionItems, assignValues],
  );

  async function triggerCorrectionSuggestions(): Promise<void> {
    if (!editor || correctionLoading || saveState !== "saved") return;
    setCorrectionLoading(true);
    setCorrectionError(null);
    try {
      const response = await requestCorrectionSuggestions(editor.draft.id);
      const readonlyFieldKeys = new Set(
        (editor.assignment_context?.field_access ?? [])
          .filter((item) => item.access_mode === "readonly")
          .map((item) => item.field_key),
      );
      const tracked = toTrackedSuggestionItems(
        response.suggestions.filter((item) => !readonlyFieldKeys.has(item.field_key)),
      );
      assignCorrectionItems(tracked);
      setCorrectionStale(response.is_stale);
      setCorrectionLLMStatus(response.llm_status);
      setCorrectionPanelOpen(true);
      if (response.is_stale) {
        showToast(
          "Bản nháp vừa thay đổi trong khi soát lỗi.",
          "Vui lòng chạy lại sau khi lưu xong.",
          "info",
        );
      } else if (
        tracked.length === 0 &&
        response.llm_status !== "failed" &&
        response.llm_status !== "partial"
      ) {
        showToast("Không phát hiện lỗi nhỏ cần đề xuất sửa.", undefined, "success");
      }
    } catch (error) {
      setCorrectionError(errorMessage(error));
    } finally {
      setCorrectionLoading(false);
    }
  }

  const handleAcceptSuggestion = useCallback(
    (suggestionId: string): void => {
      const currentEditor = editorRef.current;
      const currentItems = correctionItemsRef.current;
      if (!currentEditor || !currentItems) return;
      const target = currentItems.find(
        (item) => item.id === suggestionId && item.status === "pending",
      );
      if (!target) return;
      const field = currentEditor.fields.find((f) => f.field_key === target.field_key);
      if (!field) return;
      const currentValue = valuesRef.current[target.field_key] ?? "";
      const nextValue = applySuggestionToValue(field.field_type, currentValue, target);
      if (nextValue === null) {
        assignCorrectionItems(
          currentItems.map((item) =>
            item.id === suggestionId ? { ...item, status: "stale" } : item,
          ),
        );
        return;
      }
      assignCorrectionItems(rebaseFieldSuggestions(currentItems, suggestionId));
      updateValue(target.field_key, nextValue, { fromSuggestion: true });
    },
    [assignCorrectionItems, updateValue],
  );

  const handleRejectSuggestion = useCallback(
    (suggestionId: string): void => {
      const currentItems = correctionItemsRef.current;
      if (!currentItems) return;
      assignCorrectionItems(
        currentItems.map((item) =>
          item.id === suggestionId && item.status === "pending"
            ? { ...item, status: "rejected" }
            : item,
        ),
      );
    },
    [assignCorrectionItems],
  );

  const handleAcceptAllSafeSuggestions = useCallback((): void => {
    const currentEditor = editorRef.current;
    const currentItems = correctionItemsRef.current;
    if (!currentEditor || !currentItems) return;

    let workingItems = currentItems;
    const workingValues = { ...valuesRef.current };
    const changedKeys = new Set<string>();

    const readonlyFieldKeys = new Set(
      (currentEditor.assignment_context?.field_access ?? [])
        .filter((item) => item.access_mode === "readonly")
        .map((item) => item.field_key),
    );
    const safeIds = workingItems
      .filter(
        (item) =>
          item.status === "pending" &&
          !item.is_sensitive_entity &&
          !readonlyFieldKeys.has(item.field_key),
      )
      .map((item) => item.id);

    for (const id of safeIds) {
      const target = workingItems.find((item) => item.id === id && item.status === "pending");
      if (!target) continue;
      const field = currentEditor.fields.find((f) => f.field_key === target.field_key);
      if (!field) continue;
      const currentVal = workingValues[target.field_key] ?? "";
      const nextVal = applySuggestionToValue(field.field_type, currentVal, target);
      if (nextVal === null) {
        workingItems = workingItems.map((item) =>
          item.id === id ? { ...item, status: "stale" } : item,
        );
        continue;
      }
      workingValues[target.field_key] = nextVal;
      changedKeys.add(target.field_key);
      workingItems = rebaseFieldSuggestions(workingItems, id);
    }

    assignCorrectionItems(workingItems);
    if (changedKeys.size > 0) {
      dirtyRef.current = true;
      assignValues(workingValues);
      setSaveState((state) => (state === "conflict" ? state : "unsaved"));
    }
  }, [assignCorrectionItems, assignValues]);

  const handleRejectAllSuggestions = useCallback((): void => {
    const currentItems = correctionItemsRef.current;
    if (!currentItems) return;
    assignCorrectionItems(
      currentItems.map((item) => (item.status === "pending" ? { ...item, status: "rejected" } : item)),
    );
  }, [assignCorrectionItems]);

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
        showToast(
          "Bản nháp vừa thay đổi trong khi kiểm tra AI.",
          "Vui lòng chạy lại để cập nhật.",
          "info",
        );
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
  const failedFindings = editor.validation.findings.filter((finding) => finding.status === "failed");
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
  const hasProofreadableFields = editor.fields.some(
    (field) =>
      !readonlyKeys.has(field.field_key) &&
      (field.field_type === "short_text" || field.field_type === "long_text"),
  );
  const pendingCorrectionCount =
    correctionItems?.filter((item) => item.status === "pending").length ?? 0;
  const sensitivePendingCount =
    correctionItems?.filter((item) => item.status === "pending" && item.is_sensitive_entity)
      .length ?? 0;
  const semanticIsStale =
    semanticCheck !== null &&
    (semanticCheck.is_stale ||
      semanticCheck.draft_version !== editor.draft.version ||
      saveState !== "saved");
  // UC-A08 pre-condition: a content check comes first. Without semantic criteria the
  // automatic checks that run on every save are the whole content check.
  const needsContentCheck = hasSemanticCriteria && (semanticCheck === null || semanticIsStale);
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

  return (
    <>
      <PageHeader
        title={editor.draft.title}
        back={
          <Link className="app-back" to={resolvedBackTo}>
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
              disabled={saveState === "saving"}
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
                assignmentId={assignmentContext.assignment_id}
                draftVersion={editor.draft.version}
                canSubmit={assignmentContext.can_submit}
                submitAllowed={editor.validation.gate.submit_allowed}
                disabledReason={submitBlockedReason}
                onBeforeSubmit={async () => {
                  if (saveState === "conflict") {
                    throw new Error("Hãy xử lý xung đột và lưu bản nháp trước khi nộp.");
                  }
                  await saveInFlight.current?.catch(() => {});
                  const version = await saveCurrent();
                  if (version === null || dirtyRef.current) {
                    throw new Error("Không thể lưu bản nháp trước khi nộp. Vui lòng thử lại.");
                  }
                  return version;
                }}
                onSubmitted={() => void loadDraft()}
                onReloadRequired={() => void loadDraft(dirtyRef.current)}
              />
            )}
          </div>
          {submitBlockedReason && (
            <button
              type="button"
              className="doc-blocked-hint"
              onClick={() => {
                if (failedFindings[0]) focusDraftField(failedFindings[0].field_key);
              }}
            >
              Chưa thể nộp: {submitBlockedReason}
            </button>
          )}
          </div>
        }
      />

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
          {saveState === "conflict" && (
            <>
              <button type="button" onClick={() => void loadDraft(true)}>
                Tải phiên bản mới
              </button>
              <button type="button" onClick={() => void saveCurrent()}>
                Lưu thay đổi của tôi
              </button>
            </>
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
            {editor.fields.map((field) => (
              <DraftFieldInput
                key={field.id}
                field={field}
                value={values[field.field_key] ?? ""}
                findings={displayFindings.filter((finding) => finding.field_key === field.field_key)}
                disabled={readonlyKeys.has(field.field_key)}
                highlighted={activeFieldKey === field.field_key}
                suggestions={
                  correctionItems?.filter((item) => item.field_key === field.field_key) ?? []
                }
                onAcceptSuggestion={handleAcceptSuggestion}
                onRejectSuggestion={handleRejectSuggestion}
                onChange={(value) => updateValue(field.field_key, value)}
              />
            ))}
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
              <span className="doc-gate-pill is-blocked">
                Cần xử lý {failedFindings.length || editor.validation.gate.blocking_codes.length} lỗi
              </span>
            )}
            {editor.checklist_approved === false && (
              <span
                className="doc-gate-pill is-waiting"
                title="Mẫu biểu chưa có danh mục kiểm tra (Checklist) được duyệt; hệ thống kiểm tra trường bắt buộc, kiểu dữ liệu và các quy tắc đã đặt cho từng trường."
              >
                Chưa duyệt Checklist — vẫn áp dụng quy tắc đã đặt cho từng trường
              </span>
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
              <span className="doc-gate-pill is-blocked" role="alert">
                Lỗi AI: {semanticError}
              </span>
            )}
            {correctionItems !== null && (
              <button
                type="button"
                className={`doc-gate-pill ${
                  pendingCorrectionCount > 0 ? "is-advisory" : "is-ready"
                } doc-gate-pill-btn`}
                onClick={() => setCorrectionPanelOpen((open) => !open)}
              >
                {pendingCorrectionCount > 0
                  ? `Gợi ý sửa: ${pendingCorrectionCount}${
                      sensitivePendingCount > 0 ? ` (${sensitivePendingCount} nhạy cảm)` : ""
                    }`
                  : "Gợi ý sửa: 0 còn chờ"}
              </button>
            )}
            {correctionError && (
              <span className="doc-gate-pill is-blocked" role="alert">
                Lỗi soát lỗi: {correctionError}
              </span>
            )}
          </div>
          {hasProofreadableFields && needsContentCheck && (
            <p className="app-muted">
              Hãy chạy kiểm tra nội dung trước khi yêu cầu gợi ý sửa lỗi.
            </p>
          )}
          <div className="doc-export-actions">
            <button
              type="button"
              className="doc-secondary"
              disabled={
                !hasProofreadableFields ||
                needsContentCheck ||
                correctionLoading ||
                saveState !== "saved"
              }
              title={
                !hasProofreadableFields
                  ? "Biểu mẫu này không có trường văn bản thuộc phạm vi sửa lỗi."
                  : saveState !== "saved"
                    ? "Hãy lưu bản nháp trước khi yêu cầu gợi ý sửa lỗi."
                    : needsContentCheck
                      ? "Hãy chạy kiểm tra nội dung trước khi yêu cầu gợi ý sửa lỗi."
                      : "Đề xuất sửa lỗi nhỏ (chính tả, dấu câu, quy cách) dưới dạng tracked changes."
              }
              onClick={() => void triggerCorrectionSuggestions()}
            >
              {correctionLoading ? "Đang soát lỗi…" : "Gợi ý sửa lỗi"}
            </button>
            <button
              type="button"
              className="doc-secondary"
              disabled={!hasSemanticCriteria || semanticChecking || saveState !== "saved"}
              title={
                !hasSemanticCriteria
                  ? "Mẫu biểu này chưa có tiêu chí ngữ nghĩa AI (check_at: draft) cho các trường được sửa."
                  : saveState !== "saved"
                    ? "Hãy lưu bản nháp trước khi kiểm tra ngữ nghĩa AI."
                    : "Chạy kiểm tra ngữ nghĩa AI (chỉ tham khảo, không chặn xuất bản cuối)."
              }
              onClick={() => void triggerSemanticCheck()}
            >
              {semanticChecking ? "Đang kiểm tra AI…" : "Kiểm tra ngữ nghĩa (AI)"}
            </button>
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
        {correctionPanelOpen && correctionItems !== null && (
          <CorrectionSuggestionsPanel
            items={correctionItems}
            llmStatus={correctionLLMStatus}
            isStale={correctionStale}
            onFocusField={focusDraftField}
            onAcceptAllSafe={handleAcceptAllSafeSuggestions}
            onRejectAll={handleRejectAllSuggestions}
            onDismiss={() => setCorrectionPanelOpen(false)}
          />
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
