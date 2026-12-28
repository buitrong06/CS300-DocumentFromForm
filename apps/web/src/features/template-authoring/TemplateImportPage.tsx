import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { PageHeader } from "../../app/PageHeader";
import { SkeletonList, SkeletonPreview, useAppToast } from "../../shared/ui";
import { createDraft } from "../document-filling/api";
import { DraftFieldInput } from "../document-filling/components/DraftFieldInput";
import { PresetPreview } from "../presets/PresetPreview";
import { BindingPicker } from "./components/BindingPicker";
import { ChecklistEditor } from "./components/ChecklistEditor";
import { FieldEditor } from "./components/FieldEditor";
import { FieldReviewActions } from "./components/FieldReviewActions";
import { PresetComposer } from "./components/PresetComposer";
import { SignerAuthorityFields } from "./components/SignerAuthorityFields";
import {
  compositionForSave,
  DEFAULT_AUTHORITY_PREFIXES,
  hasStarterOutline,
  starterComposition,
  validateComposition,
} from "./composerModel";
import {
  clampPreviewZoom,
  computePreviewFitScale,
  lockSourcePreviewControls,
  resolveClickedFieldId,
  syncSourcePreviewSelection,
  syncSourcePreviewStatuses,
} from "./sourcePreviewSelection";
import {
  addBinding,
  manualField,
  mergeFields,
  nextPendingFieldId,
  prepareForSave,
  removeBinding,
  TYPE_LABELS,
} from "./reviewEditing";
import { ApiError } from "../../shared/api/http";
import {
  createOneOffDraft,
  createPresetTemplate,
  downloadTemplateSource,
  getPresetDetail,
  getTemplate,
  getTemplateSourcePreview,
  listAvailablePresets,
  normalizeTemplatePageFont,
  publishTemplate,
  saveTemplateReview,
  setTemplateCompliancePreset,
  updatePresetComposition,
  testCheckTemplate,
  testFillTemplate,
  uploadTemplate,
} from "./api";
import type {
  CandidateStatus,
  ContentCheck,
  FieldCandidate,
  FormattingPresetOption,
  PresetDetail,
  PresetTemplateComposition,
  SourceLocation,
  TemplateDraft,
} from "./formGeneration";

const REVIEW_STATUS_LABELS: Record<FieldCandidate["status"], string> = {
  proposed: "Chờ duyệt",
  accepted: "Đã duyệt",
  rejected: "Giữ cố định",
};

function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) {
    return "Dữ liệu đã được thay đổi ở nơi khác. Hãy tải lại trước khi tiếp tục.";
  }
  return error instanceof Error ? error.message : "Không thể hoàn tất yêu cầu.";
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

function candidateValues(candidates: FieldCandidate[]): Record<string, string> {
  return Object.fromEntries(
    candidates
      .filter((candidate) => candidate.status === "accepted")
      .map((candidate) => [candidate.id, candidate.default_value ?? ""]),
  );
}

function collectOrgConstants(
  type: { org_constants: Array<{ key: string }>; supports_no_parent_agency: boolean } | null,
  values: Record<string, string>,
  noParent: boolean,
): Record<string, string> {
  const payload: Record<string, string> = {};
  for (const constant of type?.org_constants ?? []) {
    const value = (values[constant.key] ?? "").trim();
    if (!value) continue;
    if (constant.key === "governing_org" && noParent) continue;
    payload[constant.key] = value;
  }
  if (noParent && type?.supports_no_parent_agency) payload.no_parent_agency = "true";
  return payload;
}

function defaultDraftTitle(loaded: TemplateDraft): string {
  if (loaded.is_one_off) {
    const stripped = loaded.name.replace(/\.docx$/i, "").trim();
    return stripped || loaded.name;
  }
  return `${loaded.name} – Bản nháp`;
}

const AUTHORING_STEPS = [
  { id: 1, label: "Nguồn mẫu" },
  { id: 2, label: "Cấu hình trường" },
  { id: 3, label: "Checklist kiểm tra" },
  { id: 4, label: "Xuất bản" },
] as const;

function AuthoringStepper({ current }: { current: 1 | 2 | 3 | 4 }) {
  return (
    <ol className="doc-stepper" aria-label="Tiến trình tạo Mẫu biểu">
      {AUTHORING_STEPS.map((step) => (
        <li
          key={step.id}
          className={`doc-stepper-item${step.id === current ? " is-current" : ""}${
            step.id < current ? " is-done" : ""
          }`}
          aria-current={step.id === current ? "step" : undefined}
        >
          <span className="doc-stepper-index">{step.id}</span>
          <span>{step.label}</span>
        </li>
      ))}
    </ol>
  );
}

export function TemplateImportPage({
  initialTab = "fields",
}: {
  initialTab?: "fields" | "checklist";
} = {}) {
  const { templateId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialPreset = !templateId ? searchParams.get("preset") : null;
  const fileInput = useRef<HTMLInputElement>(null);
  const fieldListScroll = useRef<HTMLDivElement>(null);
  const fieldSettingsScroll = useRef<HTMLDivElement>(null);
  const sourcePreviewScroll = useRef<HTMLDivElement>(null);
  const sourcePaperRef = useRef<HTMLDivElement>(null);
  const [template, setTemplate] = useState<TemplateDraft | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  // Whether the State 2 configuration panel is open. Closing it keeps `selectedId`
  // so the remembered field stays highlighted in State 1.
  const [configOpen, setConfigOpen] = useState(false);
  const [leftPanelTab, setLeftPanelTab] = useState<"fields" | "compliance">("fields");
  const [checklistOpen, setChecklistOpen] = useState(initialTab === "checklist");
  const [fieldFilter, setFieldFilter] = useState<"all" | "proposed" | "accepted">("all");
  const [sourcePreview, setSourcePreview] = useState<{ templateId: number; html: string } | null>(
    null,
  );
  const [previewFitScale, setPreviewFitScale] = useState(1);
  const [manualPreviewZoom, setManualPreviewZoom] = useState<number | null>(null);
  const [paperNaturalSize, setPaperNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [presetOptions, setPresetOptions] = useState<FormattingPresetOption[]>([]);
  const requestedPresetId = searchParams.get("preset") ?? "";
  const requestedTypeKey = searchParams.get("type") ?? "";
  const [dragOver, setDragOver] = useState(false);
  const [sourceMode, setSourceMode] = useState<"upload" | "preset">(
    requestedPresetId && !templateId ? "preset" : "upload",
  );
  const [loadedPresetDetail, setPresetDetail] = useState<PresetDetail | null>(null);
  const [orgValues, setOrgValues] = useState<Record<string, string>>({});
  const [noParentAgency, setNoParentAgency] = useState(false);
  const [composition, setComposition] = useState<PresetTemplateComposition | null>(null);
  const { showToast } = useAppToast();
  const notifyError = useCallback(
    (text: string) => showToast(text, undefined, "error"),
    [showToast],
  );
  const notify = useCallback(
    (text: string, intent: "success" | "info" = "success") =>
      showToast(text, undefined, intent),
    [showToast],
  );
  const [busy, setBusy] = useState(false);
  const [testValues, setTestValues] = useState<Record<string, string>>({});
  const [testMode, setTestMode] = useState(false);
  const [contentCheck, setContentCheck] = useState<ContentCheck | null>(null);
  const [unsavedReview, setUnsavedReview] = useState(false);
  const [unsavedComposition, setUnsavedComposition] = useState(false);
  // Bumped after every server round-trip so FieldEditor re-reads normalized text.
  const [editorGeneration, setEditorGeneration] = useState(0);
  const [draftTitle, setDraftTitle] = useState("");
  const [presetForm, setPresetForm] = useState({
    presetId: initialPreset ?? "",
    documentTypeKey: "",
    name: "",
  });
  const [uploadPresetId, setUploadPresetId] = useState("");
  // An existing template is fetched asynchronously. Until it arrives the page must
  // show a loading state — never the create/import screen, which belongs to
  // /app/forms/new (no templateId) only.
  const [loadState, setLoadState] = useState<"idle" | "loading" | "error">(
    templateId ? "loading" : "idle",
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!templateId) return;
    let active = true;
    void getTemplate(Number(templateId))
      .then((loaded) => {
        if (!active) return;
        setLoadState("idle");
        setTemplate(loaded);
        setSelectedId(null);
        setManualOpen(false);
        setConfigOpen(false);
        setTestValues(candidateValues(loaded.review?.candidates ?? []));
        setDraftTitle(defaultDraftTitle(loaded));
        if (loaded.source_type === "preset") {
          const constants = Object.fromEntries(
            Object.entries(loaded.org_constants).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          );
          setOrgValues(constants);
          setNoParentAgency(constants.no_parent_agency === "true");
          setComposition(loaded.preset_composition ?? null);
          setUnsavedComposition(false);
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadState("error");
        setLoadError(errorMessage(error));
        notifyError(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [templateId, notifyError]);

  const editingPresetId = template?.source_type === "preset" ? template.preset_id : null;
  const editingTypeKey = template?.document_type_key ?? null;
  const editingTemplateId = template?.id ?? null;

  useEffect(() => {
    if (!editingTemplateId || !editingPresetId) return;
    let active = true;
    void getPresetDetail(editingPresetId)
      .then((detail) => {
        if (!active) return;
        setPresetDetail(detail);
        const type = detail.document_types.find((item) => item.key === editingTypeKey) ?? null;
        setComposition((current) => {
          if (current) return current;
          if (hasStarterOutline(type)) setUnsavedComposition(true);
          return starterComposition(type);
        });
      })
      .catch((error: unknown) => active && notifyError(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [editingTemplateId, editingPresetId, editingTypeKey, notifyError]);

  const creatingTemplate = templateId === undefined;
  const editingUploadedDraft =
    template?.source_type === "uploaded_docx" && template.status === "draft";

  useEffect(() => {
    if (sourceMode !== "preset" && !creatingTemplate && !editingUploadedDraft) return;
    let active = true;
    void listAvailablePresets()
      .then((options) => {
        if (!active) return;
        setPresetOptions(options);
        if (sourceMode !== "preset" || !creatingTemplate) return;
        setPresetForm((current) => {
          const wanted = current.presetId || requestedPresetId;
          const chosen = options.find((option) => String(option.id) === wanted) ?? options[0];
          return { ...current, presetId: chosen ? String(chosen.id) : "" };
        });
        if (!options.length) notifyError("Chưa có FormattingPreset nào khả dụng.");
      })
      .catch((error: unknown) => active && notifyError(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [sourceMode, requestedPresetId, creatingTemplate, editingUploadedDraft, notifyError]);

  useEffect(() => {
    if (sourceMode !== "preset" || !presetForm.presetId) return;
    let active = true;
    void Promise.resolve(getPresetDetail(Number(presetForm.presetId)))
      .then((detail) => {
        if (!active || !detail) return;
        setPresetDetail(detail);
        setPresetForm((current) => {
          const keys = detail.document_types.map((type) => type.key);
          const key = keys.includes(current.documentTypeKey)
            ? current.documentTypeKey
            : keys.includes(requestedTypeKey)
              ? requestedTypeKey
              : (keys[0] ?? "");
          return { ...current, documentTypeKey: key };
        });
      })
      .catch((error: unknown) => active && notifyError(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [sourceMode, presetForm.presetId, requestedTypeKey, notifyError]);

  const presetDetail =
    loadedPresetDetail && String(loadedPresetDetail.id) === presetForm.presetId
      ? loadedPresetDetail
      : null;
  const selectedPresetType =
    presetDetail?.document_types.find((type) => type.key === presetForm.documentTypeKey) ?? null;
  const presetConstants = useMemo(
    () => collectOrgConstants(selectedPresetType, orgValues, noParentAgency),
    [selectedPresetType, orgValues, noParentAgency],
  );
  const composerType =
    template?.source_type === "preset" && loadedPresetDetail?.id === template.preset_id
      ? (loadedPresetDetail.document_types.find(
          (type) => type.key === template.document_type_key,
        ) ?? null)
      : null;
  const composerFormatRules =
    template?.source_type === "preset" && loadedPresetDetail?.id === template.preset_id
      ? loadedPresetDetail.format_rules
      : [];

  const previewTemplateId = template?.id;
  const reviewRevision = template?.review?.revision;

  useEffect(() => {
    if (!previewTemplateId) return;
    let active = true;
    void getTemplateSourcePreview(previewTemplateId)
      .then((html) => active && setSourcePreview({ templateId: previewTemplateId, html }))
      .catch((error: unknown) => active && notifyError(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [previewTemplateId, reviewRevision, notifyError]);

  const review = template?.review ?? null;
  const previewHtml =
    sourcePreview && sourcePreview.templateId === template?.id ? sourcePreview.html : "";
  const previewMarkup = useMemo(() => ({ __html: previewHtml }), [previewHtml]);
  const selected = review?.candidates.find((candidate) => candidate.id === selectedId) ?? null;
  // Two-panel authoring layout: State 1 shows field list + preview; State 2 swaps the
  // field list for the field configuration panel. `selectedId` is kept across the
  // switch back to State 1 so the remembered field stays highlighted.
  const editing = configOpen && Boolean(selected || manualOpen);
  const unresolvedCount = useMemo(
    () => review?.candidates.filter((candidate) => candidate.status === "proposed").length ?? 0,
    [review],
  );
  const acceptedCount = useMemo(
    () => review?.candidates.filter((candidate) => candidate.status === "accepted").length ?? 0,
    [review],
  );
  const totalCandidates = review?.candidates.length ?? 0;
  const filteredCandidates = useMemo(() => {
    const candidates = review?.candidates ?? [];
    if (fieldFilter === "all") return candidates;
    return candidates.filter((candidate) => candidate.status === fieldFilter);
  }, [fieldFilter, review]);

  const effectivePreviewScale = manualPreviewZoom ?? previewFitScale;
  const isComposerView = template?.source_type === "preset" && Boolean(composition);

  useEffect(() => {
    const viewport = sourcePreviewScroll.current;
    const paper = sourcePaperRef.current;
    if (!viewport || !paper || !previewHtml) return;

    const measure = () => {
      const page = paper.querySelector<HTMLElement>(".docx-preview-page") ?? paper;
      const naturalWidth = page.offsetWidth || 794;
      const naturalHeight = page.offsetHeight || 0;
      const styles = window.getComputedStyle(viewport);
      const padX =
        (Number.parseFloat(styles.paddingLeft) || 0) +
        (Number.parseFloat(styles.paddingRight) || 0);
      const availableWidth = Math.max(0, viewport.clientWidth - padX - 4);
      setPaperNaturalSize((current) =>
        current && current.width === naturalWidth && current.height === naturalHeight
          ? current
          : { width: naturalWidth, height: naturalHeight },
      );
      setPreviewFitScale(computePreviewFitScale(availableWidth, naturalWidth));
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    const page = paper.querySelector<HTMLElement>(".docx-preview-page");
    if (page) observer.observe(page);
    return () => observer.disconnect();
  }, [previewHtml, isComposerView]);

  useEffect(() => {
    if (sourcePreviewScroll.current && previewHtml) {
      syncSourcePreviewSelection(sourcePreviewScroll.current, selectedId);
    }
  }, [effectivePreviewScale, previewHtml, selectedId]);

  useEffect(() => {
    if (!sourcePreviewScroll.current || !previewHtml) return;
    lockSourcePreviewControls(sourcePreviewScroll.current);
    const statuses = new Map(
      (review?.candidates ?? []).map((candidate) => [candidate.id, candidate.status]),
    );
    syncSourcePreviewStatuses(sourcePreviewScroll.current, statuses);
  }, [previewHtml, review?.candidates]);

  function handleSourcePreviewClick(event: React.MouseEvent<HTMLDivElement>): void {
    const target =
      event.target instanceof Element ? event.target.closest<HTMLElement>("[data-field-id]") : null;
    if (!target) return;
    if (target instanceof HTMLInputElement && target.type === "checkbox") {
      event.preventDefault();
    }
    const knownIds = new Set((review?.candidates ?? []).map((candidate) => candidate.id));
    const clickedId = resolveClickedFieldId(target.dataset.fieldId, knownIds);
    if (clickedId) {
      selectField(clickedId);
    }
  }

  function selectField(id: string): void {
    setManualOpen(false);
    setSelectedId(id);
    setConfigOpen(true);
  }

  function openManualEditor(): void {
    setSelectedId(null);
    setManualOpen(true);
    setConfigOpen(true);
  }

  function renderPreviewZoomControls(ariaLabel: string) {
    if (!previewHtml) return null;
    return (
      <div className="doc-zoom-controls" aria-label={ariaLabel}>
        <button
          type="button"
          className="doc-zoom-btn"
          title="Thu nhỏ tài liệu"
          onClick={() => setManualPreviewZoom(clampPreviewZoom(effectivePreviewScale - 0.1))}
        >
          −
        </button>
        <span className="doc-zoom-value">{Math.round(effectivePreviewScale * 100)}%</span>
        <button
          type="button"
          className="doc-zoom-btn"
          title="Phóng to tài liệu"
          onClick={() => setManualPreviewZoom(clampPreviewZoom(effectivePreviewScale + 0.1))}
        >
          +
        </button>
        <button
          type="button"
          className={manualPreviewZoom === null ? "doc-zoom-btn active" : "doc-zoom-btn"}
          title="Tự vừa chiều rộng khung xem trước"
          onClick={() => setManualPreviewZoom(null)}
        >
          Vừa khung
        </button>
      </div>
    );
  }

  function renderScaledPreviewBody(interactive: boolean) {
    return (
      <div
        ref={sourcePreviewScroll}
        className="doc-review-scroll doc-preview-scroll"
        role="region"
        aria-label="Bản xem trước DOCX nguồn"
        tabIndex={0}
      >
        {previewHtml ? (
          <div
            className="doc-source-stage"
            style={
              paperNaturalSize
                ? {
                    width: `${Math.round(paperNaturalSize.width * effectivePreviewScale)}px`,
                    height: `${Math.round(paperNaturalSize.height * effectivePreviewScale)}px`,
                  }
                : undefined
            }
          >
            <div
              ref={sourcePaperRef}
              className="doc-source-paper"
              style={
                paperNaturalSize
                  ? {
                      width: `${paperNaturalSize.width}px`,
                      transform: `scale(${effectivePreviewScale})`,
                      transformOrigin: "top left",
                    }
                  : undefined
              }
              onClick={interactive ? handleSourcePreviewClick : undefined}
              dangerouslySetInnerHTML={previewMarkup}
            />
          </div>
        ) : (
          <SkeletonPreview label="Đang tải bản xem trước…" />
        )}
      </div>
    );
  }

  useEffect(() => {
    if (!testMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTestMode(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [testMode]);

  useEffect(() => {
    if (fieldSettingsScroll.current) fieldSettingsScroll.current.scrollTop = 0;
    const list = fieldListScroll.current;
    const row = list?.querySelector('[aria-pressed="true"]');
    if (!list || !row || list.scrollHeight <= list.clientHeight) return;

    const listTop = list.getBoundingClientRect().top;
    const listBottom = listTop + list.clientHeight;
    const { top, bottom } = row.getBoundingClientRect();
    if (top < listTop) {
      list.scrollTop += top - listTop;
    } else if (bottom > listBottom) {
      list.scrollTop += bottom - listBottom;
    }
  }, [selectedId, editing]);

  function replaceTemplate(next: TemplateDraft): void {
    setTemplate(next);
    setSelectedId((current) =>
      next.review?.candidates.some((candidate) => candidate.id === current) ? current : null,
    );
    if (!next.review?.candidates.some((candidate) => candidate.id === selectedId)) {
      setConfigOpen(false);
    }
    // Sample values survive a save; they stay in this tab only and are never persisted.
    setTestValues((current) => ({ ...candidateValues(next.review?.candidates ?? []), ...current }));
    setUnsavedReview(false);
    setUnsavedComposition(false);
    setEditorGeneration((value) => value + 1);
    setDraftTitle((current) => (current.trim() ? current : defaultDraftTitle(next)));
  }

  function markCompositionDirty(): void {
    setUnsavedComposition(true);
    setTestMode(false);
    setContentCheck(null);
  }

  async function upload(file: File): Promise<void> {
    setBusy(true);
    try {
      const presetId = uploadPresetId ? Number(uploadPresetId) : undefined;
      const created = await uploadTemplate(file, presetId ? { presetId } : undefined);
      // The route remounts per Template id and loads it there.
      navigate(`/app/forms/${created.id}`, { replace: true });
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function changeCompliancePreset(presetId: number | null): Promise<void> {
    if (!template || template.status !== "draft" || template.source_type !== "uploaded_docx") {
      return;
    }
    setBusy(true);
    try {
      replaceTemplate(await setTemplateCompliancePreset(template.id, presetId));
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function normalizePageAndFont(): Promise<void> {
    if (!template || template.status !== "draft" || template.preset_id === null) return;
    setBusy(true);
    try {
      const saved = await normalizeTemplatePageFont(template.id);
      replaceTemplate(saved);
      const html = await getTemplateSourcePreview(saved.id);
      setSourcePreview({ templateId: saved.id, html });
      const remaining = saved.compliance?.deviations.length ?? 0;
      notify(
        remaining === 0
          ? "Đã chuẩn hóa khổ giấy và phông mặc định. Bản đối chiếu khớp preset."
          : "Đã chỉnh khổ giấy, bốn lề và phông mặc định. Các điểm lệch còn lại được gán trên đoạn văn, nên không bị ghi đè.",
      );
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function applyComposition(): Promise<TemplateDraft | null> {
    if (!template || !composition) return null;
    const missing = (composerType?.org_constants ?? []).filter(
      (constant) => constant.required && !(orgValues[constant.key] || "").trim(),
    );
    if (missing.length) {
      notifyError(`Cần nhập: ${missing.map((constant) => constant.label).join(", ")}.`);
      return null;
    }
    const compositionIssue = validateComposition(composition);
    if (compositionIssue) {
      notifyError(compositionIssue);
      return null;
    }
    const payload = compositionForSave(composition);
    setBusy(true);
    try {
      const saved = await updatePresetComposition(
        template.id,
        collectOrgConstants(composerType, orgValues, noParentAgency),
        payload,
      );
      replaceTemplate(saved);
      setComposition(saved.preset_composition ?? payload);
      notify("Đã áp dụng khung văn bản.");
      return saved;
    } catch (error) {
      notifyError(errorMessage(error));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function downloadFrame(): Promise<void> {
    if (!template) return;
    if (template.status === "draft" && template.source_type === "preset" && unsavedComposition) {
      if (!(await applyComposition())) return;
    }
    setBusy(true);
    try {
      const file = await downloadTemplateSource(template.id);
      downloadBlob(file.blob, file.filename, "khung.docx");
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function createFromPreset(): Promise<void> {
    if (!presetForm.presetId || !presetForm.documentTypeKey || !presetForm.name.trim()) {
      notifyError("Chọn bộ định dạng, loại văn bản và nhập tên mẫu biểu.");
      return;
    }
    const missing = (selectedPresetType?.org_constants ?? []).filter(
      (constant) => constant.required && !(presetConstants[constant.key] || "").trim(),
    );
    if (missing.length) {
      notifyError(`Cần nhập: ${missing.map((constant) => constant.label).join(", ")}.`);
      return;
    }
    setBusy(true);
    try {
      const created = await createPresetTemplate({
        preset_id: Number(presetForm.presetId),
        document_type_key: presetForm.documentTypeKey,
        name: presetForm.name.trim(),
        org_constants: presetConstants,
        ...(hasStarterOutline(selectedPresetType)
          ? { composition: compositionForSave(starterComposition(selectedPresetType)) }
          : {}),
      });
      // The route remounts per Template id and loads it there.
      navigate(`/app/forms/${created.id}`, { replace: true });
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function setCandidates(candidates: FieldCandidate[]): void {
    if (!template || !review) return;
    setTemplate({ ...template, review: { ...review, candidates } });
    setUnsavedReview(true);
    setTestMode(false);
    setContentCheck(null);
  }

  function updateCandidate(change: Partial<FieldCandidate>): void {
    if (!review || !selected) return;
    setCandidates(
      review.candidates.map((candidate) =>
        candidate.id === selected.id ? { ...candidate, ...change } : candidate,
      ),
    );
  }

  function reviewSelectedField(status: CandidateStatus): void {
    if (!review || !selected) return;
    updateCandidate({ status });
    if (status === "proposed") return;

    const nextId = nextPendingFieldId(review.candidates, selected.id);
    if (nextId !== null) setSelectedId(nextId);
  }

  async function saveCandidates(
    nextCandidates: FieldCandidate[],
    successMessage = "Đã lưu cấu hình trường.",
    nextSelectedId?: string | null,
  ): Promise<TemplateDraft | null> {
    if (!template || !review) return null;
    setCandidates(nextCandidates);
    if (nextSelectedId !== undefined) setSelectedId(nextSelectedId);
    setBusy(true);
    try {
      const saved = await saveTemplateReview(
        template.id,
        review.revision,
        prepareForSave(nextCandidates),
      );
      replaceTemplate(saved);
      if (nextSelectedId !== undefined) {
        const next =
          nextSelectedId && saved.review?.candidates.some((c) => c.id === nextSelectedId)
            ? nextSelectedId
            : null;
        setSelectedId(next);
        // Deleting the configured field (or losing it) returns to State 1.
        if (next === null) setConfigOpen(false);
      }
      notify(successMessage);
      return saved;
    } catch (error) {
      notifyError(errorMessage(error));
      return null;
    } finally {
      setBusy(false);
    }
  }

  function createManualField(label: string, binding: SourceLocation): void {
    if (!review) return;
    const created = manualField(`manual-${crypto.randomUUID()}`, label, binding);
    void saveCandidates(
      [...review.candidates, created],
      `Đã tạo và lưu trường "${label}".`,
      created.id,
    );
  }

  function deleteSelected(): void {
    if (!review || !selected) return;
    void saveCandidates(
      review.candidates.filter((candidate) => candidate.id !== selected.id),
      "Đã xóa trường và cập nhật bản xem trước.",
      null,
    );
  }

  async function saveReview(): Promise<TemplateDraft | null> {
    if (!template || !review) return null;
    return saveCandidates(review.candidates);
  }

  /**
   * "Lưu và quay lại thư viện": flush whatever the page is holding dirty — an
   * unsaved Field review or an unapplied preset frame — then return to the
   * Biểu mẫu library. If the save fails the page stays put and shows the error.
   */
  async function saveAndBackToLibrary(): Promise<void> {
    if (!template) {
      navigate("/app/forms");
      return;
    }
    if (template.status === "draft") {
      if (template.source_type === "preset") {
        if (unsavedComposition && !(await applyComposition())) return;
      } else if (unsavedReview && !(await saveReview())) {
        return;
      }
    }
    navigate("/app/forms");
  }

  async function openChecklist(): Promise<void> {
    if (!template || template.is_one_off) return;
    if (template.status === "draft") {
      if (template.source_type === "preset") {
        if (unsavedComposition && !(await applyComposition())) return;
      } else if (unsavedReview && !(await saveReview())) {
        return;
      }
    }
    setChecklistOpen(true);
  }

  async function openTestMode(): Promise<void> {
    if (template?.source_type === "preset") {
      if (unsavedComposition && !(await applyComposition())) return;
    } else if (unsavedReview && !(await saveReview())) {
      return;
    }
    setTestMode(true);
  }

  function testSamples(fields: TemplateDraft["fields"]): Record<string, string> {
    return Object.fromEntries(
      fields.map((field) => [field.field_key, testValues[field.field_key] ?? ""]),
    );
  }

  async function runContentCheck(): Promise<void> {
    if (!template) return;
    setBusy(true);
    try {
      setContentCheck(await testCheckTemplate(template.id, testSamples(template.fields)));
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function downloadTestFill(): Promise<void> {
    if (!template) return;
    setBusy(true);
    try {
      const result = await testFillTemplate(template.id, testSamples(template.fields));
      downloadBlob(result.blob, result.filename, "test-fill.docx");
      notify("Đã tải bản điền thử. Dữ liệu thử không được lưu thành bản nháp.");
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function publish(): Promise<void> {
    if (!template || !review) return;
    if (
      !contentCheck &&
      !window.confirm(
        "Bạn chưa chạy kiểm tra nội dung trong chế độ test. Mẫu biểu đã xuất bản không thể sửa. Vẫn xuất bản?",
      )
    ) {
      return;
    }
    const saved =
      template.source_type === "preset"
        ? unsavedComposition
          ? await applyComposition()
          : template
        : unsavedReview
          ? await saveReview()
          : template;
    if (!saved) return;
    setBusy(true);
    try {
      const published = await publishTemplate(saved.id);
      replaceTemplate(published);
      setTestMode(false);
      setTestValues({});
      setContentCheck(null);
      notify("Mẫu biểu đã được xuất bản và không thể sửa trực tiếp.");
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function openDraft(): Promise<void> {
    if (!template || template.status !== "published" || !draftTitle.trim()) return;
    setBusy(true);
    try {
      const editor = await createDraft(template.id, draftTitle.trim());
      navigate(`/app/drafts/${editor.draft.id}`);
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function completeOneOffDraft(): Promise<void> {
    if (!template || !review || !template.is_one_off || !draftTitle.trim()) return;
    const saved =
      template.source_type === "preset"
        ? unsavedComposition
          ? await applyComposition()
          : template
        : unsavedReview
          ? await saveReview()
          : template;
    if (!saved) return;
    setBusy(true);
    try {
      const editor = await createOneOffDraft(saved.id, draftTitle.trim());
      navigate(`/app/drafts/${editor.draft.id}`, { replace: true });
    } catch (error) {
      notifyError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  if (!template) {
    // Only /app/forms/new (no templateId) is the create/import screen. Opening an
    // existing template waits for getTemplate; a failed fetch shows an error panel
    // instead of falling through to the import UI.
    if (!creatingTemplate) {
      if (loadState === "error") {
        return (
          <div className="doc-page">
            <PageHeader
              title="Không tải được mẫu biểu"
              sub={loadError ?? undefined}
              back={
                <button
                  type="button"
                  className="app-back doc-save-back"
                  onClick={() => navigate("/app/forms")}
                >
                  ← Quay lại thư viện
                </button>
              }
            />
            <section className="doc-card doc-create-card">
              <p>
                Không thể tải mẫu biểu này. Hãy quay lại thư viện và thử mở lại.
              </p>
              <button
                type="button"
                className="doc-primary"
                onClick={() => navigate("/app/forms")}
              >
                Về Thư viện biểu mẫu
              </button>
            </section>
          </div>
        );
      }
      return (
        <div className="doc-page">
          <PageHeader title="Đang tải mẫu biểu…" />
          <div className="doc-authoring-grid is-selecting">
            <section className="doc-card doc-review-panel doc-fields-panel">
              <div className="doc-review-scroll">
                <SkeletonList rows={6} label="Đang tải danh sách Field…" />
              </div>
            </section>
            <section className="doc-card doc-review-panel doc-source-preview">
              <div className="doc-review-scroll">
                <SkeletonPreview label="Đang tải bản xem trước DOCX…" />
              </div>
            </section>
          </div>
        </div>
      );
    }
    return (
      <>
        <PageHeader
          title="Tạo Mẫu biểu"
          back={
            <button
              type="button"
              className="app-back doc-save-back"
              disabled={busy}
              onClick={() => void saveAndBackToLibrary()}
            >
              ← Lưu và quay lại thư viện
            </button>
          }
        />
        <section className="doc-create doc-create-source">
          <AuthoringStepper current={1} />
          <div className="app-source-options" aria-label="Nguồn Mẫu biểu" role="group">
            <button
              className="app-card"
              onClick={() => setSourceMode("upload")}
              aria-pressed={sourceMode === "upload"}
            >
              <span className="app-section-title">Tải DOCX</span>
            </button>
            <button
              className="app-card"
              onClick={() => setSourceMode("preset")}
              aria-pressed={sourceMode === "preset"}
            >
              <span className="app-section-title">Tạo từ Preset</span>
            </button>
          </div>
          {sourceMode === "upload" ? (
            <div className="doc-card doc-create-card">
              <h2>DOCX nguồn</h2>
              <label className="doc-stack-field">
                Đối chiếu thể thức
                <select
                  aria-label="Preset đối chiếu khi tải DOCX"
                  value={uploadPresetId}
                  onChange={(event) => setUploadPresetId(event.target.value)}
                >
                  <option value="">Không đối chiếu</option>
                  {presetOptions.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name} (v{preset.version})
                    </option>
                  ))}
                </select>
              </label>
              <div
                className={`doc-dropzone${dragOver ? " is-dragover" : ""}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragOver(false);
                  const file = event.dataTransfer.files[0];
                  if (file) void upload(file);
                }}
              >
                <p>Kéo thả tệp DOCX vào đây, hoặc chọn tệp từ máy.</p>
                <p className="doc-status-note">
                  DocFill tự nhận diện marker {"{{tu_khoa}}"}, chú thích Word và chỗ trống dạng
                  ...... hoặc ______.
                </p>
                <button
                  disabled={busy}
                  onClick={() => fileInput.current?.click()}
                  className="doc-primary"
                >
                  {busy ? "Đang phân tích…" : "Chọn tệp DOCX"}
                </button>
              </div>
              <input
                ref={fileInput}
                type="file"
                accept=".docx"
                aria-label="Chọn tệp DOCX"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
            </div>
          ) : (
            <form
              className="doc-card doc-create-card doc-form-grid"
              onSubmit={(event) => {
                event.preventDefault();
                void createFromPreset();
              }}
            >
              <label>
                FormattingPreset
                <select
                  required
                  value={presetForm.presetId}
                  onChange={(event) => {
                    setPresetForm((current) => ({
                      ...current,
                      presetId: event.target.value,
                      documentTypeKey: "",
                    }));
                  }}
                >
                  <option value="">Chọn Preset</option>
                  {presetOptions.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name} · v{preset.version}
                    </option>
                  ))}
                </select>
                <span className="doc-hint">
                  Không có preset phù hợp?{" "}
                  <Link to="/app/presets/import">Import preset từ DOCX mẫu</Link> hoặc{" "}
                  <button
                    type="button"
                    className="doc-link-button"
                    onClick={() => setSourceMode("upload")}
                  >
                    tải DOCX làm mẫu
                  </button>
                  .
                </span>
              </label>
              <label>
                Loại văn bản
                <select
                  required
                  value={presetForm.documentTypeKey}
                  disabled={!presetDetail}
                  aria-label="Loại văn bản"
                  onChange={(event) =>
                    setPresetForm((current) => ({
                      ...current,
                      documentTypeKey: event.target.value,
                    }))
                  }
                >
                  {(presetDetail?.document_types ?? []).map((type) => (
                    <option key={type.key} value={type.key}>
                      {type.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Tên Mẫu biểu
                <input
                  required
                  value={presetForm.name}
                  onChange={(event) =>
                    setPresetForm((current) => ({ ...current, name: event.target.value }))
                  }
                />
              </label>
              {(selectedPresetType?.org_constants ?? []).map((constant) => (
                <label key={constant.key}>
                  {constant.label}
                  {constant.key === "signer_authority" ? (
                    <SignerAuthorityFields
                      prefixes={
                        constant.allowed_prefixes?.length
                          ? constant.allowed_prefixes
                          : DEFAULT_AUTHORITY_PREFIXES
                      }
                      value={orgValues[constant.key] ?? ""}
                      onChange={(next) =>
                        setOrgValues((current) => ({ ...current, [constant.key]: next }))
                      }
                    />
                  ) : constant.key === "place" ? (
                    <span className="composer-stack">
                      <select
                        aria-label="Cách ghi địa danh"
                        value={(orgValues.place ?? "").trim() ? "fixed" : "fill"}
                        onChange={(event) =>
                          setOrgValues((current) => ({
                            ...current,
                            place:
                              event.target.value === "fill"
                                ? ""
                                : current.place || "Thành phố Hồ Chí Minh",
                          }))
                        }
                      >
                        <option value="fixed">Cố định</option>
                        <option value="fill">Người điền nhập</option>
                      </select>
                      {(orgValues.place ?? "").trim() && (
                        <input
                          aria-label="Địa danh cố định"
                          value={orgValues.place ?? ""}
                          placeholder={constant.placeholder}
                          onChange={(event) =>
                            setOrgValues((current) => ({ ...current, place: event.target.value }))
                          }
                        />
                      )}
                    </span>
                  ) : (
                    <input
                      value={orgValues[constant.key] ?? ""}
                      placeholder={constant.placeholder}
                      disabled={constant.key === "governing_org" && noParentAgency}
                      onChange={(event) =>
                        setOrgValues((current) => ({
                          ...current,
                          [constant.key]: event.target.value,
                        }))
                      }
                    />
                  )}
                </label>
              ))}
              {selectedPresetType?.supports_no_parent_agency &&
                selectedPresetType.org_constants.some(
                  (constant) => constant.key === "governing_org",
                ) && (
                  <label className="doc-check-label">
                    <span>
                      <input
                        type="checkbox"
                        checked={noParentAgency}
                        onChange={(event) => setNoParentAgency(event.target.checked)}
                      />{" "}
                      Không có cơ quan chủ quản
                    </span>
                  </label>
                )}
              {selectedPresetType && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <strong>Các trường sẽ có trong mẫu ({selectedPresetType.fields.length})</strong>
                  <ul className="doc-status-note">
                    {selectedPresetType.fields.map((field) => (
                      <li key={field.key}>
                        {field.label}
                        {field.required ? " (bắt buộc)" : ""}
                        {field.format_description ? ` - ${field.format_description}` : ""}
                      </li>
                    ))}
                  </ul>
                  {presetDetail && (
                    <Link to={`/app/presets/${presetDetail.id}`} className="doc-status-note">
                      Xem chi tiết quy cách của preset
                    </Link>
                  )}
                </div>
              )}
              {presetDetail && selectedPresetType && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <strong>Xem trước mẫu</strong>
                  <PresetPreview
                    presetId={presetDetail.id}
                    documentTypeKey={selectedPresetType.key}
                    orgConstants={presetConstants}
                  />
                </div>
              )}
              <button disabled={busy} className="doc-primary" type="submit">
                {busy ? "Đang tạo…" : "Tạo bản nháp Mẫu biểu"}
              </button>
            </form>
          )}
                  </section>
      </>
    );
  }

  const showComplianceTab =
    template.source_type === "uploaded_docx" &&
    (template.status === "draft" || Boolean(template.compliance));

  return (
    <div
      className={
        template.source_type === "preset" && composition ? "doc-page is-composer" : "doc-page"
      }
    >
      <PageHeader
        title={template.name}
        back={
          <button
            type="button"
            className="app-back doc-save-back"
            disabled={busy}
            onClick={() => void saveAndBackToLibrary()}
          >
            ← Lưu và quay lại thư viện
          </button>
        }
        sub={
          template.status === "draft" ? (
            <span aria-live="polite">
              {unresolvedCount === 0 && acceptedCount === 0
                ? template.is_one_off
                  ? "Cần duyệt ít nhất 1 trường trước khi tạo bản nháp."
                  : "Cần duyệt ít nhất 1 trường trước khi xuất bản."
                : unresolvedCount === 0 && review?.candidates.length
                  ? "Đã duyệt hết Field"
                  : `${unresolvedCount} Field chờ duyệt`}
              {(unsavedReview || unsavedComposition) &&
                (template.source_type === "preset"
                  ? " · Chưa áp dụng khung"
                  : " · Chưa lưu cấu hình")}
            </span>
          ) : undefined
        }
        right={
          <div className="doc-actions">
            {template.source_type === "preset" && (
              <button
                disabled={busy}
                className="doc-secondary"
                onClick={() => void downloadFrame()}
              >
                Tải khung .docx
              </button>
            )}
            {template.status === "draft" && template.source_type === "preset" && (
              <button
                disabled={busy || !composition}
                className="doc-secondary"
                onClick={() => void applyComposition()}
              >
                Áp dụng khung
              </button>
            )}
            {template.status === "draft" && template.source_type !== "preset" && (
              <button disabled={busy} className="doc-secondary" onClick={() => void saveReview()}>
                Lưu cấu hình
              </button>
            )}
            {!template.is_one_off && (
              <button
                type="button"
                disabled={busy}
                className="doc-secondary"
                onClick={() => (checklistOpen ? setChecklistOpen(false) : void openChecklist())}
              >
                {checklistOpen
                  ? "Cấu hình trường"
                  : template.checklist_approved
                    ? "Checklist (Đã duyệt)"
                    : "Checklist kiểm tra"}
              </button>
            )}
            {template.status === "draft" && (
              <>
                <button
                  disabled={busy}
                  className="doc-secondary"
                  onClick={() => void openTestMode()}
                >
                  Chế độ test
                </button>
                {template.is_one_off ? (
                  <>
                    <input
                      aria-label="Tên tài liệu cá nhân"
                      placeholder="Tên tài liệu…"
                      value={draftTitle}
                      onChange={(event) => setDraftTitle(event.target.value)}
                    />
                    <button
                      type="button"
                      disabled={
                        busy || unresolvedCount > 0 || acceptedCount === 0 || !draftTitle.trim()
                      }
                      className="doc-primary"
                      onClick={() => void completeOneOffDraft()}
                    >
                      Tạo bản nháp &amp; Điền ngay
                    </button>
                    {!draftTitle.trim() && (
                      <span className="app-muted">Nhập tên trước khi tạo (không chỉ khoảng trắng).</span>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy || unresolvedCount > 0 || acceptedCount === 0}
                    className="doc-primary"
                    onClick={() => void publish()}
                  >
                    Xuất bản Mẫu biểu
                  </button>
                )}
              </>
            )}
            {template.status === "published" && !template.is_one_off && (
              <>
                <input
                  aria-label="Tên Bản nháp"
                  placeholder="Nhập tên Bản nháp…"
                  value={draftTitle}
                  onChange={(event) => setDraftTitle(event.target.value)}
                />
                <button
                  type="button"
                  disabled={busy || !draftTitle.trim()}
                  className="doc-primary"
                  onClick={() => void openDraft()}
                >
                  Tạo Bản nháp
                </button>
                {!draftTitle.trim() && (
                  <span className="app-muted">Nhập tên trước khi tạo (không chỉ khoảng trắng).</span>
                )}
              </>
            )}
            {template.status === "published" && template.is_one_off && (
              <Link className="doc-secondary" to="/app/forms">
                Về Thư viện biểu mẫu
              </Link>
            )}
          </div>
        }
      />
      <AuthoringStepper
        current={template.status === "published" ? 4 : checklistOpen ? 3 : 2}
      />
      {checklistOpen && !template.is_one_off ? (
        <ChecklistEditor
          key={`${template.id}:${template.review?.revision ?? 0}:${template.fields.length}`}
          templateId={template.id}
          disabled={template.status !== "draft"}
          onBack={() => setChecklistOpen(false)}
          onSaved={async () => {
            replaceTemplate(await getTemplate(template.id));
          }}
          onNotify={(text) => notify(text)}
          onError={(text) => notifyError(text)}
        />
      ) : template.source_type === "preset" && composition ? (
        <div className="preset-composer-grid">
          <section className="doc-card doc-review-panel">
            <div className="doc-review-scroll">
              <PresetComposer
                documentType={composerType}
                orgConstants={orgValues}
                noParentAgency={noParentAgency}
                composition={composition}
                disabled={template.status !== "draft" || busy}
                formatRules={composerFormatRules}
                onOrgChange={(key, value) => {
                  setOrgValues((current) => ({ ...current, [key]: value }));
                  markCompositionDirty();
                }}
                onNoParentAgencyChange={(checked) => {
                  setNoParentAgency(checked);
                  markCompositionDirty();
                }}
                onCompositionChange={(next) => {
                  setComposition(next);
                  markCompositionDirty();
                }}
              />
            </div>
          </section>
          <section className="doc-card doc-review-panel doc-source-preview">
            <header className="doc-review-heading">
              <div className="doc-source-heading-row">
                <h2>Bản xem trước</h2>
                {renderPreviewZoomControls("Thu phóng Bản xem trước")}
              </div>
            </header>
            {renderScaledPreviewBody(false)}
          </section>
        </div>
      ) : (
        <div className={`doc-authoring-grid${editing ? " is-configuring" : " is-selecting"}`}>
          {/* State 1: only the field list + document preview are shown. The field list is
              swapped out for the field configuration panel in State 2. */}
          {!editing && (
            <section className="doc-card doc-review-panel doc-fields-panel">
              <header className="doc-review-heading">
                {showComplianceTab && (
                  <div className="doc-panel-tabs" role="tablist" aria-label="Bảng công cụ mẫu">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={leftPanelTab === "fields"}
                      className={`doc-panel-tab${leftPanelTab === "fields" ? " active" : ""}`}
                      onClick={() => setLeftPanelTab("fields")}
                    >
                      Duyệt các field
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={leftPanelTab === "compliance"}
                      className={`doc-panel-tab${leftPanelTab === "compliance" ? " active" : ""}`}
                      onClick={() => setLeftPanelTab("compliance")}
                    >
                      Đối chiếu thể thức
                      {(template.compliance?.deviations.length ?? 0) > 0
                        ? ` (${template.compliance?.deviations.length})`
                        : ""}
                    </button>
                  </div>
                )}
                {(leftPanelTab === "fields" || !showComplianceTab) && (
                  <>
                    <div className="doc-source-heading-row">
                      <div className="doc-title-count">
                        <h2>Field phát hiện</h2>
                        <span className="doc-count-pill">
                          {acceptedCount}/{totalCandidates}
                        </span>
                      </div>
                      <div className="doc-zoom-controls">
                        {template.status === "draft" && review && (
                          <button
                            type="button"
                            className="doc-zoom-btn"
                            title="Đánh dấu vị trí thủ công"
                            onClick={() => openManualEditor()}
                          >
                            + Thêm
                          </button>
                        )}
                      </div>
                    </div>
                    <div
                      className="doc-filter-pills"
                      role="group"
                      aria-label="Lọc trạng thái Field"
                    >
                      <button
                        type="button"
                        className={
                          fieldFilter === "all" ? "doc-filter-pill active" : "doc-filter-pill"
                        }
                        aria-pressed={fieldFilter === "all"}
                        onClick={() => setFieldFilter("all")}
                      >
                        Tất cả ({totalCandidates})
                      </button>
                      <button
                        type="button"
                        className={
                          fieldFilter === "proposed" ? "doc-filter-pill active" : "doc-filter-pill"
                        }
                        aria-pressed={fieldFilter === "proposed"}
                        onClick={() => setFieldFilter("proposed")}
                      >
                        Chờ duyệt ({unresolvedCount})
                      </button>
                      <button
                        type="button"
                        className={
                          fieldFilter === "accepted" ? "doc-filter-pill active" : "doc-filter-pill"
                        }
                        aria-pressed={fieldFilter === "accepted"}
                        onClick={() => setFieldFilter("accepted")}
                      >
                        Đã duyệt ({acceptedCount})
                      </button>
                    </div>
                  </>
                )}
              </header>
              {leftPanelTab === "compliance" && showComplianceTab ? (
                <div
                  className="doc-review-scroll doc-compliance-body"
                  role="tabpanel"
                  aria-label="Đối chiếu thể thức"
                  tabIndex={0}
                >
                  {template.status === "draft" ? (
                    <label className="doc-stack-field">
                      Preset đối chiếu
                      <select
                        aria-label="Preset đối chiếu"
                        value={template.preset_id ?? ""}
                        disabled={busy}
                        onChange={(event) => {
                          const raw = event.target.value;
                          void changeCompliancePreset(raw === "" ? null : Number(raw));
                        }}
                      >
                        <option value="">Không đối chiếu</option>
                        {presetOptions.map((preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.name} (v{preset.version})
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <p>Preset: {template.compliance?.preset_name}</p>
                  )}
                  {template.compliance ? (
                    template.compliance.deviations.length === 0 ? (
                      <p>Khổ giấy, bốn lề và phông mặc định khớp preset.</p>
                    ) : (
                      <ul>
                        {template.compliance.deviations.map((item) => (
                          <li key={item.path}>{item.message}</li>
                        ))}
                      </ul>
                    )
                  ) : (
                    <p className="doc-status-note">Chưa chọn preset để đối chiếu.</p>
                  )}
                  {template.status === "draft" &&
                    template.preset_id !== null &&
                    (template.compliance?.deviations.length ?? 0) > 0 && (
                      <div className="doc-compliance-actions">
                        <button
                          type="button"
                          className="doc-secondary"
                          disabled={busy}
                          onClick={() => void normalizePageAndFont()}
                        >
                          Chuẩn hóa khổ giấy và phông mặc định
                        </button>
                      </div>
                    )}
                </div>
              ) : (
                <>
                  <div
                    ref={fieldListScroll}
                    className="doc-review-scroll"
                    role="region"
                    aria-label="Danh sách Field phát hiện"
                    tabIndex={0}
                  >
                    {filteredCandidates.length > 0 ? (
                      filteredCandidates.map((candidate) => (
                        <button
                          key={candidate.id}
                          type="button"
                          className={
                            candidate.id === selectedId ? "doc-field-row active" : "doc-field-row"
                          }
                          aria-pressed={candidate.id === selectedId}
                          onClick={() => selectField(candidate.id)}
                        >
                          <strong>{candidate.label}</strong>
                          <span>{TYPE_LABELS[candidate.type]}</span>
                          <span className={`doc-status ${candidate.status}`}>
                            {REVIEW_STATUS_LABELS[candidate.status]}
                          </span>
                        </button>
                      ))
                    ) : (
                      <p className="doc-status-note">Không có Field phù hợp bộ lọc.</p>
                    )}
                  </div>
                  {template.status === "draft" && (
                    <footer className="doc-panel-footer">
                      <button
                        type="button"
                        className="doc-secondary doc-add-field-btn"
                        disabled={busy}
                        onClick={openManualEditor}
                      >
                        + Thêm Field thủ công
                      </button>
                    </footer>
                  )}
                </>
              )}
            </section>
          )}
          <section className="doc-card doc-review-panel doc-source-preview">
            <header className="doc-review-heading">
              <div className="doc-source-heading-row">
                <div
                  style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 12 }}
                >
                  {configOpen && (
                    <button
                      type="button"
                      className="doc-zoom-btn"
                      aria-label="Quay lại danh sách Field"
                      title="Quay lại danh sách Field"
                      onClick={() => {
                        // Back to State 1: the field list returns and the configuration
                        // panel hides. `selectedId` is kept so the remembered field stays
                        // highlighted in the list.
                        setManualOpen(false);
                        setConfigOpen(false);
                      }}
                    >
                      ← Quay lại
                    </button>
                  )}
                  <h2>DOCX nguồn</h2>
                </div>
                {renderPreviewZoomControls("Thu phóng DOCX nguồn")}
              </div>
              <div className="doc-legend" aria-label="Chú thích màu trên tài liệu">
                <span className="doc-legend-item">
                  <i className="is-proposed" aria-hidden="true" />
                  Chờ duyệt
                </span>
                <span className="doc-legend-item">
                  <i className="is-accepted" aria-hidden="true" />
                  Đã duyệt
                </span>
                <span className="doc-legend-item">
                  <i className="is-rejected" aria-hidden="true" />
                  Giữ cố định
                </span>
                <span className="doc-legend-item">
                  <i className="is-selected" aria-hidden="true" />
                  Đang chọn
                </span>
              </div>
            </header>
            {renderScaledPreviewBody(true)}
          </section>
          {editing && review && (
            <section className="doc-card doc-review-panel doc-field-editor">
              <header className="doc-review-heading">
                <div className="doc-source-heading-row">
                  <h2>{selected ? "Thiết lập Field" : "Thêm Field thủ công"}</h2>
                  {/* <button */}
                  {/*   type="button" */}
                  {/*   className="doc-zoom-btn" */}
                  {/*   aria-label="Quay lại danh sách Field" */}
                  {/*   title="Quay lại danh sách Field" */}
                  {/*   onClick={() => { */}
                  {/*     // Back to State 1: the field list returns and the configuration */}
                  {/*     // panel hides. `selectedId` is kept so the remembered field stays */}
                  {/*     // highlighted in the list. */}
                  {/*     setManualOpen(false); */}
                  {/*     setConfigOpen(false); */}
                  {/*   }} */}
                  {/* > */}
                  {/*   ← Quay lại */}
                  {/* </button> */}
                </div>
                {selected && template.status === "draft" && (
                  <FieldReviewActions
                    field={selected}
                    disabled={busy}
                    onReview={reviewSelectedField}
                  />
                )}
              </header>
              <div
                ref={fieldSettingsScroll}
                className="doc-review-scroll"
                role="region"
                aria-label="Cấu hình Field đang chọn"
                tabIndex={0}
              >
                {selected && (
                  <FieldEditor
                    key={`${selected.id}:${selected.occurrences.length}:${editorGeneration}`}
                    field={selected}
                    blocks={review.blocks}
                    otherFields={review.candidates.filter(
                      (candidate) => candidate.id !== selected.id,
                    )}
                    disabled={template.status !== "draft"}
                    onChange={updateCandidate}
                    onRemoveBinding={(index) =>
                      void saveCandidates(
                        removeBinding(review.candidates, selected.id, index),
                        "Đã gỡ vị trí và cập nhật bản xem trước.",
                      )
                    }
                    onMergeInto={(targetId) => {
                      void saveCandidates(
                        mergeFields(review.candidates, review.blocks, selected.id, targetId),
                        "Đã gộp trường và cập nhật bản xem trước.",
                        targetId,
                      );
                    }}
                    onDelete={deleteSelected}
                  />
                )}
                {template.status === "draft" && (
                  <BindingPicker
                    blocks={review.blocks}
                    selectedLabel={selected?.label ?? null}
                    defaultOpen={!selected}
                    onCreate={(label, binding) => {
                      setManualOpen(false);
                      createManualField(label, binding);
                    }}
                    onAttach={(binding) =>
                      selected &&
                      void saveCandidates(
                        addBinding(review.candidates, selected.id, binding),
                        "Đã thêm vị trí và cập nhật bản xem trước.",
                      )
                    }
                  />
                )}
              </div>
            </section>
          )}
        </div>
      )}
      {template.status === "draft" && testMode && (
        <div
          className="doc-test-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setTestMode(false);
          }}
        >
          <section
            className="doc-card doc-test-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="doc-test-drawer-title"
          >
            <header className="doc-review-heading doc-source-heading-row">
              <div>
                <h2 id="doc-test-drawer-title">Chế độ test</h2>
              </div>
              <button
                type="button"
                className="doc-zoom-btn"
                aria-label="Đóng chế độ test"
                title="Đóng chế độ test"
                onClick={() => setTestMode(false)}
              >
                ×
              </button>
            </header>
            <div className="doc-review-scroll">
              <div className="doc-draft-fields">
                {template.fields.map((field) => (
                  <DraftFieldInput
                    key={field.id}
                    field={field}
                    value={testValues[field.field_key] ?? ""}
                    findings={
                      contentCheck?.findings.filter(
                        (finding) => finding.field_key === field.field_key,
                      ) ?? []
                    }
                    onChange={(value) => {
                      setTestValues((values) => ({ ...values, [field.field_key]: value }));
                      setContentCheck(null);
                    }}
                  />
                ))}
              </div>
              {contentCheck && (
                <p className="doc-message" role="status">
                  {contentCheck.gate.final_export_allowed
                    ? "Qua kiểm tra bắt buộc, kiểu dữ liệu và quy tắc tự động."
                    : `Có ${contentCheck.gate.blocking_codes.length} lỗi cần xem lại.`}{" "}
                  Chưa có kiểm tra ngữ nghĩa.
                </p>
              )}
            </div>
            <footer className="doc-panel-footer doc-actions">
              <button
                disabled={busy}
                className="doc-primary"
                onClick={() => void runContentCheck()}
              >
                Kiểm tra nội dung
              </button>
              <button
                disabled={busy}
                className="doc-secondary"
                onClick={() => void downloadTestFill()}
              >
                Tải DOCX test-fill
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
