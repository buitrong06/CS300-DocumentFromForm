import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { createDraft } from "../document-filling/api";
import { DraftFieldInput } from "../document-filling/components/DraftFieldInput";
import { BindingPicker } from "./components/BindingPicker";
import { FieldEditor } from "./components/FieldEditor";
import { FieldReviewActions } from "./components/FieldReviewActions";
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
  getTemplate,
  getTemplateSourcePreview,
  listAvailablePresets,
  publishTemplate,
  saveTemplateReview,
  testCheckTemplate,
  testFillTemplate,
  uploadTemplate,
} from "./api";
import type {
  CandidateStatus,
  ContentCheck,
  FieldCandidate,
  FormattingPresetOption,
  SourceLocation,
  TemplateDraft,
} from "./formGeneration";

const PA04_SUPPORTED_DOCUMENT_TYPE = "to_trinh";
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

function defaultDraftTitle(loaded: TemplateDraft): string {
  if (loaded.is_one_off) {
    const stripped = loaded.name.replace(/\.docx$/i, "").trim();
    return stripped || loaded.name;
  }
  return `${loaded.name} – Bản nháp`;
}

export function TemplateImportPage() {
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
  const [fieldsCollapsed, setFieldsCollapsed] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [sourcePreview, setSourcePreview] = useState<{ templateId: number; html: string } | null>(null);
  const [previewFitScale, setPreviewFitScale] = useState(1);
  const [manualPreviewZoom, setManualPreviewZoom] = useState<number | null>(null);
  const [paperNaturalSize, setPaperNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [presetOptions, setPresetOptions] = useState<FormattingPresetOption[]>([]);
  const [sourceMode, setSourceMode] = useState<"upload" | "preset">(initialPreset ? "preset" : "upload");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testValues, setTestValues] = useState<Record<string, string>>({});
  const [testMode, setTestMode] = useState(false);
  const [contentCheck, setContentCheck] = useState<ContentCheck | null>(null);
  const [unsavedReview, setUnsavedReview] = useState(false);
  // Bumped after every server round-trip so FieldEditor re-reads normalized text.
  const [editorGeneration, setEditorGeneration] = useState(0);
  const [draftTitle, setDraftTitle] = useState("");
  const [presetForm, setPresetForm] = useState({
    presetId: initialPreset ?? "",
    documentTypeKey: "",
    name: "",
    issuingOrg: "",
    governingOrg: "",
    signerTitle: "",
  });

  useEffect(() => {
    if (!templateId) return;
    let active = true;
    void getTemplate(Number(templateId))
      .then((loaded) => {
        if (!active) return;
        setTemplate(loaded);
        setSelectedId(null);
        setManualOpen(false);
        setTestValues(candidateValues(loaded.review?.candidates ?? []));
        setDraftTitle(defaultDraftTitle(loaded));
      })
      .catch((error: unknown) => active && setMessage(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [templateId]);

  useEffect(() => {
    if (sourceMode !== "preset") return;
    let active = true;
    void listAvailablePresets()
      .then((options) => {
        if (!active) return;
        const supported = options.filter((option) =>
          option.document_type_keys.includes(PA04_SUPPORTED_DOCUMENT_TYPE),
        );
        setPresetOptions(supported);
        setPresetForm((current) => ({
          ...current,
          presetId: supported.some((option) => String(option.id) === current.presetId)
            ? current.presetId
            : String(supported[0]?.id ?? ""),
          documentTypeKey: PA04_SUPPORTED_DOCUMENT_TYPE,
        }));
        if (!supported.length) {
          setMessage("Chưa có FormattingPreset nào hỗ trợ loại văn bản to_trinh trong PA04.");
        }
      })
      .catch((error: unknown) => active && setMessage(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [sourceMode]);

  const previewTemplateId = template?.id;
  const reviewRevision = template?.review?.revision;

  useEffect(() => {
    if (!previewTemplateId) return;
    let active = true;
    void getTemplateSourcePreview(previewTemplateId)
      .then((html) => active && setSourcePreview({ templateId: previewTemplateId, html }))
      .catch((error: unknown) => active && setMessage(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [previewTemplateId, reviewRevision]);

  const review = template?.review ?? null;
  const previewHtml =
    sourcePreview && sourcePreview.templateId === template?.id ? sourcePreview.html : "";
  const previewMarkup = useMemo(() => ({ __html: previewHtml }), [previewHtml]);
  const selected = review?.candidates.find((candidate) => candidate.id === selectedId) ?? null;
  const unresolvedCount = useMemo(
    () => review?.candidates.filter((candidate) => candidate.status === "proposed").length ?? 0,
    [review],
  );
  const acceptedCount = useMemo(
    () => review?.candidates.filter((candidate) => candidate.status === "accepted").length ?? 0,
    [review],
  );

  const effectivePreviewScale = manualPreviewZoom ?? previewFitScale;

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
  }, [previewHtml]);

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
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-field-id]") : null;
    if (!target) return;
    if (target instanceof HTMLInputElement && target.type === "checkbox") {
      event.preventDefault();
    }
    const knownIds = new Set((review?.candidates ?? []).map((candidate) => candidate.id));
    const clickedId = resolveClickedFieldId(target.dataset.fieldId, knownIds);
    if (clickedId) {
      setManualOpen(false);
      setSelectedId(clickedId);
    }
  }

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
  }, [selectedId]);

  function replaceTemplate(next: TemplateDraft): void {
    setTemplate(next);
    setSelectedId((current) =>
      next.review?.candidates.some((candidate) => candidate.id === current) ? current : null,
    );
    // Sample values survive a save; they stay in this tab only and are never persisted.
    setTestValues((current) => ({ ...candidateValues(next.review?.candidates ?? []), ...current }));
    setUnsavedReview(false);
    setEditorGeneration((value) => value + 1);
    setDraftTitle((current) => (current.trim() ? current : defaultDraftTitle(next)));
  }

  async function upload(file: File): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      const created = await uploadTemplate(file);
      // The route remounts per Template id and loads it there.
      navigate(`/app/forms/${created.id}`, { replace: true });
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function createFromPreset(): Promise<void> {
    if (!presetForm.presetId || !presetForm.documentTypeKey || !presetForm.name.trim()) {
      setMessage("Chọn preset, loại văn bản và nhập tên Mẫu biểu.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const created = await createPresetTemplate({
        preset_id: Number(presetForm.presetId),
        document_type_key: presetForm.documentTypeKey,
        name: presetForm.name.trim(),
        org_constants: {
          issuing_org: presetForm.issuingOrg,
          governing_org: presetForm.governingOrg,
          signer_title: presetForm.signerTitle,
        },
      });
      // The route remounts per Template id and loads it there.
      navigate(`/app/forms/${created.id}`, { replace: true });
    } catch (error) {
      setMessage(errorMessage(error));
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
    successMessage = "Đã lưu cấu hình Field.",
    nextSelectedId?: string | null,
  ): Promise<TemplateDraft | null> {
    if (!template || !review) return null;
    setCandidates(nextCandidates);
    if (nextSelectedId !== undefined) setSelectedId(nextSelectedId);
    setBusy(true);
    setMessage(null);
    try {
      const saved = await saveTemplateReview(
        template.id,
        review.revision,
        prepareForSave(nextCandidates),
      );
      replaceTemplate(saved);
      if (nextSelectedId !== undefined) {
        setSelectedId(
          nextSelectedId && saved.review?.candidates.some((c) => c.id === nextSelectedId)
            ? nextSelectedId
            : null,
        );
      }
      setMessage(successMessage);
      return saved;
    } catch (error) {
      setMessage(errorMessage(error));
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
      `Đã tạo và lưu Field "${label}".`,
      created.id,
    );
  }

  function deleteSelected(): void {
    if (!review || !selected) return;
    void saveCandidates(
      review.candidates.filter((candidate) => candidate.id !== selected.id),
      "Đã xóa Field và cập nhật bản xem trước.",
      null,
    );
  }

  async function saveReview(): Promise<TemplateDraft | null> {
    if (!template || !review) return null;
    return saveCandidates(review.candidates);
  }

  async function openTestMode(): Promise<void> {
    if (unsavedReview && !(await saveReview())) return;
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
    setMessage(null);
    try {
      setContentCheck(await testCheckTemplate(template.id, testSamples(template.fields)));
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function downloadTestFill(): Promise<void> {
    if (!template) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await testFillTemplate(template.id, testSamples(template.fields));
      downloadBlob(result.blob, result.filename, "test-fill.docx");
      setMessage("Đã tải bản test-fill. Dữ liệu thử không được lưu thành Bản nháp.");
    } catch (error) {
      setMessage(errorMessage(error));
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
    const saved = unsavedReview ? await saveReview() : template;
    if (!saved) return;
    setBusy(true);
    try {
      const published = await publishTemplate(saved.id);
      replaceTemplate(published);
      setTestMode(false);
      setTestValues({});
      setContentCheck(null);
      setMessage("Mẫu biểu đã được xuất bản và không thể sửa trực tiếp.");
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function openDraft(): Promise<void> {
    if (!template || template.status !== "published" || !draftTitle.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      const editor = await createDraft(template.id, draftTitle.trim());
      navigate(`/app/drafts/${editor.draft.id}`);
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function completeOneOffDraft(): Promise<void> {
    if (!template || !review || !template.is_one_off || !draftTitle.trim()) return;
    const saved = unsavedReview ? await saveReview() : template;
    if (!saved) return;
    setBusy(true);
    setMessage(null);
    try {
      const editor = await createOneOffDraft(saved.id, draftTitle.trim());
      navigate(`/app/drafts/${editor.draft.id}`, { replace: true });
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  if (!template) {
    return (
      <div className="pa04-shell">
        <section className="pa04-create">
          <h1>Tạo Mẫu biểu</h1>
          <div className="fapp-source-options" aria-label="Nguồn Mẫu biểu" role="group">
            <button
              className="fapp-card"
              onClick={() => setSourceMode("upload")}
              aria-pressed={sourceMode === "upload"}
            >
              <span className="fapp-section-title">Tải DOCX</span>
              <span className="fapp-section-help">Dùng một văn bản có sẵn và giữ định dạng gốc.</span>
            </button>
            <button
              className="fapp-card"
              onClick={() => setSourceMode("preset")}
              aria-pressed={sourceMode === "preset"}
            >
              <span className="fapp-section-title">Tạo từ Preset</span>
              <span className="fapp-section-help">Sinh mẫu Tờ trình từ bộ định dạng có sẵn.</span>
            </button>
          </div>
          {sourceMode === "upload" ? (
            <div className="pa04-card pa04-create-card">
              <h2>DOCX nguồn</h2>
              <button disabled={busy} onClick={() => fileInput.current?.click()} className="pa04-primary">
                {busy ? "Đang phân tích…" : "Chọn tệp DOCX"}
              </button>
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
              className="pa04-card pa04-create-card pa04-form-grid"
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
                      documentTypeKey: PA04_SUPPORTED_DOCUMENT_TYPE,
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
              </label>
              <label>
                Loại văn bản được hỗ trợ trong PA04
                <input readOnly value={PA04_SUPPORTED_DOCUMENT_TYPE} aria-label="Loại văn bản" />
              </label>
              <label>
                Tên Mẫu biểu
                <input
                  required
                  value={presetForm.name}
                  onChange={(event) => setPresetForm((current) => ({ ...current, name: event.target.value }))}
                />
              </label>
              <label>
                Cơ quan chủ quản
                <input
                  value={presetForm.governingOrg}
                  onChange={(event) =>
                    setPresetForm((current) => ({ ...current, governingOrg: event.target.value }))
                  }
                />
              </label>
              <label>
                Cơ quan ban hành
                <input
                  value={presetForm.issuingOrg}
                  onChange={(event) =>
                    setPresetForm((current) => ({ ...current, issuingOrg: event.target.value }))
                  }
                />
              </label>
              <label>
                Chức danh người ký
                <input
                  value={presetForm.signerTitle}
                  onChange={(event) =>
                    setPresetForm((current) => ({ ...current, signerTitle: event.target.value }))
                  }
                />
              </label>
              <button disabled={busy} className="pa04-primary" type="submit">
                {busy ? "Đang tạo…" : "Tạo bản nháp Mẫu biểu"}
              </button>
            </form>
          )}
          {message && (
            <p className="pa04-message" role="status">
              {message}
            </p>
          )}
        </section>
      </div>
    );
  }

  const hasEditor = Boolean(selected || manualOpen);

  return (
    <div
      className={`pa04-shell${!hasEditor ? " is-two-pane" : ""}${!hasEditor && fieldsCollapsed ? " is-collapsed-pane" : ""}`}
    >
      <Link className="fapp-back" to="/app/forms">
        ← Thư viện biểu mẫu
      </Link>
      <header className="pa04-page-header">
        <div>
          <h1>{template.name}</h1>
          {template.status === "draft" && (
            <p aria-live="polite">
              {unresolvedCount === 0 && acceptedCount === 0
                ? template.is_one_off
                  ? "Cần duyệt ít nhất 1 trường trước khi tạo bản nháp."
                  : "Cần duyệt ít nhất 1 trường trước khi xuất bản."
                : unresolvedCount === 0 && review?.candidates.length
                  ? "Đã duyệt hết Field"
                  : `${unresolvedCount} Field chờ duyệt`}
              {unsavedReview && " · Chưa lưu cấu hình"}
            </p>
          )}
        </div>
        <div className="pa04-actions">
          {template.status === "draft" && (
            <>
              <button type="button" disabled={busy} className="pa04-secondary" onClick={() => void saveReview()}>
                Lưu cấu hình
              </button>
              <button type="button" disabled={busy} className="pa04-secondary" onClick={() => void openTestMode()}>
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
                    className="pa04-primary"
                    onClick={() => void completeOneOffDraft()}
                  >
                    Tạo bản nháp &amp; Điền ngay
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy || unresolvedCount > 0 || acceptedCount === 0}
                  className="pa04-primary"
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
                className="pa04-primary"
                onClick={() => void openDraft()}
              >
                Tạo Bản nháp
              </button>
            </>
          )}
          {template.status === "published" && template.is_one_off && (
            <Link className="pa04-secondary" to="/app/forms">
              Về Thư viện biểu mẫu
            </Link>
          )}
        </div>
      </header>
      {message && (
        <p className="pa04-message" role="status">
          {message}
        </p>
      )}
      <div
        className={`pa04-authoring-grid${fieldsCollapsed ? " is-fields-collapsed" : ""}${selected || manualOpen ? " has-editor" : ""}`}
      >
        <section className="pa04-card pa04-review-panel pa04-fields-panel">
          <header className="pa04-review-heading">
            <div className="pa04-source-heading-row">
              {!fieldsCollapsed && <h2>Field phát hiện</h2>}
              <div className="pa04-zoom-controls">
                {!fieldsCollapsed && template.status === "draft" && review && (
                  <button
                    type="button"
                    className="pa04-zoom-btn"
                    title="Đánh dấu vị trí thủ công"
                    onClick={() => {
                      setSelectedId(null);
                      setManualOpen(true);
                    }}
                  >
                    + Thêm
                  </button>
                )}
                <button
                  type="button"
                  className="pa04-zoom-btn"
                  aria-expanded={!fieldsCollapsed}
                  aria-label={fieldsCollapsed ? "Mở danh sách Field phát hiện" : "Thu gọn danh sách Field phát hiện"}
                  title={fieldsCollapsed ? "Mở danh sách Field" : "Thu gọn danh sách Field"}
                  onClick={() => setFieldsCollapsed((collapsed) => !collapsed)}
                >
                  {fieldsCollapsed ? "»" : "«"}
                </button>
              </div>
            </div>
            {fieldsCollapsed && unresolvedCount > 0 && (
              <span className="pa04-collapsed-badge" title={`${unresolvedCount} Field chờ duyệt`}>
                {unresolvedCount}
              </span>
            )}
          </header>
          {!fieldsCollapsed && (
            <div ref={fieldListScroll} className="pa04-review-scroll" role="region" aria-label="Danh sách Field phát hiện" tabIndex={0}>
              {review?.candidates.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  className={candidate.id === selectedId ? "pa04-field-row active" : "pa04-field-row"}
                  aria-pressed={candidate.id === selectedId}
                  onClick={() => {
                    setManualOpen(false);
                    setSelectedId(candidate.id);
                  }}
                >
                  <strong>{candidate.label}</strong>
                  <span>{TYPE_LABELS[candidate.type]}</span>
                  <span className={`pa04-status ${candidate.status}`}>{REVIEW_STATUS_LABELS[candidate.status]}</span>
                </button>
              ))}
            </div>
          )}
        </section>
        <section className="pa04-card pa04-review-panel pa04-source-preview">
          <header className="pa04-review-heading">
            <div className="pa04-source-heading-row">
              <h2>DOCX nguồn</h2>
              {previewHtml && (
                <div className="pa04-zoom-controls" aria-label="Thu phóng DOCX nguồn">
                  <button
                    type="button"
                    className="pa04-zoom-btn"
                    title="Thu nhỏ tài liệu"
                    onClick={() => setManualPreviewZoom(clampPreviewZoom(effectivePreviewScale - 0.1))}
                  >
                    −
                  </button>
                  <span className="pa04-zoom-value">{Math.round(effectivePreviewScale * 100)}%</span>
                  <button
                    type="button"
                    className="pa04-zoom-btn"
                    title="Phóng to tài liệu"
                    onClick={() => setManualPreviewZoom(clampPreviewZoom(effectivePreviewScale + 0.1))}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    className={manualPreviewZoom === null ? "pa04-zoom-btn active" : "pa04-zoom-btn"}
                    title="Tự vừa chiều rộng khung xem trước"
                    onClick={() => setManualPreviewZoom(null)}
                  >
                    Vừa khung
                  </button>
                </div>
              )}
            </div>
            <div className="pa04-legend" aria-label="Chú thích màu trên tài liệu">
              <span className="pa04-legend-item"><i className="is-proposed" aria-hidden="true" />Chờ duyệt</span>
              <span className="pa04-legend-item"><i className="is-accepted" aria-hidden="true" />Đã duyệt</span>
              <span className="pa04-legend-item"><i className="is-rejected" aria-hidden="true" />Giữ cố định</span>
              <span className="pa04-legend-item"><i className="is-selected" aria-hidden="true" />Đang chọn</span>
            </div>
          </header>
          <div ref={sourcePreviewScroll} className="pa04-review-scroll pa04-preview-scroll" role="region" aria-label="Bản xem trước DOCX nguồn" tabIndex={0}>
            {previewHtml ? (
              <div
                className="pa04-source-stage"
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
                  className="pa04-source-paper"
                  style={
                    paperNaturalSize
                      ? {
                          width: `${paperNaturalSize.width}px`,
                          transform: `scale(${effectivePreviewScale})`,
                          transformOrigin: "top left",
                        }
                      : undefined
                  }
                  onClick={handleSourcePreviewClick}
                  dangerouslySetInnerHTML={previewMarkup}
                />
              </div>
            ) : (
              <p className="pa04-help">Đang tải bản xem trước…</p>
            )}
          </div>
        </section>
        {(selected || manualOpen) && review && (
          <section className="pa04-card pa04-review-panel pa04-field-editor">
            <header className="pa04-review-heading">
              <div className="pa04-source-heading-row">
                <h2>{selected ? "Thiết lập Field" : "Thêm Field thủ công"}</h2>
                <button
                  type="button"
                  className="pa04-zoom-btn"
                  aria-label="Đóng thiết lập Field"
                  onClick={() => {
                    setSelectedId(null);
                    setManualOpen(false);
                  }}
                >
                  Đóng
                </button>
              </div>
              {selected && template.status === "draft" && (
                <FieldReviewActions
                  field={selected}
                  disabled={busy}
                  onReview={reviewSelectedField}
                />
              )}
            </header>
            <div ref={fieldSettingsScroll} className="pa04-review-scroll" role="region" aria-label="Cấu hình Field đang chọn" tabIndex={0}>
              {selected && (
                <FieldEditor
                  key={`${selected.id}:${selected.occurrences.length}:${editorGeneration}`}
                  field={selected}
                  blocks={review.blocks}
                  otherFields={review.candidates.filter((candidate) => candidate.id !== selected.id)}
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
                      "Đã gộp Field và cập nhật bản xem trước.",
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
      {template.status === "draft" && testMode && (
        <section className="pa04-card pa04-test-fill">
          <h2>Chế độ test</h2>
          <div className="pa04-draft-fields">
            {template.fields.map((field) => (
              <DraftFieldInput
                key={field.id}
                field={field}
                value={testValues[field.field_key] ?? ""}
                findings={
                  contentCheck?.findings.filter((finding) => finding.field_key === field.field_key) ?? []
                }
                onChange={(value) => {
                  setTestValues((values) => ({ ...values, [field.field_key]: value }));
                  setContentCheck(null);
                }}
              />
            ))}
          </div>
          {contentCheck && (
            <p className="pa04-message" role="status">
              {contentCheck.gate.final_export_allowed
                ? "Qua kiểm tra bắt buộc, kiểu dữ liệu và quy tắc tự động."
                : `Có ${contentCheck.gate.blocking_codes.length} lỗi cần xem lại.`}{" "}
              Chưa có kiểm tra ngữ nghĩa.
            </p>
          )}
          <div className="pa04-actions">
            <button disabled={busy} className="pa04-primary" onClick={() => void runContentCheck()}>
              Kiểm tra nội dung
            </button>
            <button disabled={busy} className="pa04-secondary" onClick={() => void downloadTestFill()}>
              Tải DOCX test-fill
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
