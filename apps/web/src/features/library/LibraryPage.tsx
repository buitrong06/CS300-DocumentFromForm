import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { PERSONAL_DOCUMENT_ENTRY, useFocusFragment } from "../../app/entryFragments";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { SkeletonList, useAppToast } from "../../shared/ui";
import { createDraft, deleteDraft, listDrafts, renameDraft } from "../document-filling/api";
import type { DraftSummary } from "../document-filling/types";
import { deleteTemplate, listTemplates, renameTemplate, uploadTemplate } from "../template-authoring/api";
import type { TemplateSummary } from "../template-authoring/formGeneration";
import { LibraryEntryItem, templateStatusLabel, templateStatusTone } from "./LibraryEntryItem";
import { AddEntryButton, PersonalDocumentsBar } from "./PersonalDocumentsBar";
import { SortControls } from "./SortControls";
import { listPendingPersonalImports, templatePreviewPath } from "./api";
import { DEFAULT_SORT, recordAccess, sortLibraryEntries } from "./librarySort";
import "./library.css";

type LibraryAction = { kind: "draft" | "template" | "use"; id: number; title: string };

/** Template library (UC-A05) and the way back into a saved Draft (UC-A06 step 5). */
export function LibraryPage() {
  useFocusFragment(PERSONAL_DOCUMENT_ENTRY);
  const personaRevision = useDevPersonaRevision();
  const navigate = useNavigate();
  const { showToast } = useAppToast();
  const addDocumentInput = useRef<HTMLInputElement>(null);
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [drafts, setDrafts] = useState<DraftSummary[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [action, setAction] = useState<LibraryAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [editingTitle, setEditingTitle] = useState("");
  const [busyDraftId, setBusyDraftId] = useState<number | null>(null);
  const [busyTemplateId, setBusyTemplateId] = useState<number | null>(null);
  const [importingPersonalDoc, setImportingPersonalDoc] = useState(false);
  const [templateSort, setTemplateSort] = useState(DEFAULT_SORT);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "published" | "draft">("all");
  const [importReload, setImportReload] = useState(0);
  const [personalImports, setPersonalImports] = useState<{
    personaRevision: number;
    revision: number;
    items: TemplateSummary[];
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([listTemplates(), listDrafts()])
      .then(([loadedTemplates, loadedDrafts]) => {
        if (!active) return;
        setLoadFailed(false);
        setTemplates(loadedTemplates);
        setDrafts(loadedDrafts);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setLoadFailed(true);
        showToast(
          "Không thể tải thư viện.",
          cause instanceof Error ? cause.message : undefined,
          "error",
        );
      });
    return () => {
      active = false;
    };
  }, [personaRevision, showToast]);

  useEffect(() => {
    const request = new AbortController();
    void listPendingPersonalImports(request.signal)
      .then((items) => {
        if (!request.signal.aborted) setPersonalImports({ personaRevision, revision: importReload, items, failed: false });
      })
      .catch(() => {
        if (!request.signal.aborted) setPersonalImports({ personaRevision, revision: importReload, items: [], failed: true });
      });
    return () => request.abort();
  }, [importReload, personaRevision]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!action || !dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [action]);

  function openAction(kind: LibraryAction["kind"], id: number, title: string) {
    setActionError(null);
    setEditingTitle(kind === "use" ? "" : title);
    setAction({ kind, id, title });
  }

  async function submitAction() {
    if (!action || actionBusy || !editingTitle.trim()) return;
    const title = editingTitle.trim();
    setActionError(null);
    setActionBusy(true);
    try {
      if (action.kind === "use") {
        const editor = await createDraft(action.id, title);
        recordAccess("template", action.id);
        setAction(null);
        navigate(`/app/drafts/${editor.draft.id}`, {
          state: { backTo: "/app/forms", backLabel: "Thư viện tài liệu", navSection: "forms" },
        });
        return;
      }
      if (action.kind === "draft") {
        const draft = drafts?.find((item) => item.id === action.id);
        if (!draft) return;
        const updated = await renameDraft(draft.id, title, draft.version);
        setDrafts((current) => current?.map((item) => (item.id === updated.id ? updated : item)) ?? null);
      } else {
        const updated = await renameTemplate(action.id, title);
        setTemplates((current) => current?.map((item) => (item.id === updated.id ? updated : item)) ?? null);
      }
      setAction(null);
    } catch (cause: unknown) {
      setActionError(cause instanceof Error ? cause.message : "Không thể lưu. Vui lòng thử lại.");
    } finally {
      setActionBusy(false);
    }
  }

  async function handleDeleteDraft(draft: DraftSummary) {
    if (!window.confirm(`Xóa bản nháp "${draft.title}"?`)) {
      return;
    }
    setBusyDraftId(draft.id);
    try {
      await deleteDraft(draft.id);
      setDrafts((current) => (current ? current.filter((item) => item.id !== draft.id) : current));
    } catch (cause: unknown) {
      showToast(
        "Không thể xóa bản nháp.",
        cause instanceof Error ? cause.message : undefined,
        "error",
      );
    } finally {
      setBusyDraftId(null);
    }
  }

  async function handleDeleteTemplate(template: TemplateSummary) {
    if (!window.confirm(`Xóa mẫu biểu "${template.name}"?`)) {
      return;
    }
    setBusyTemplateId(template.id);
    try {
      await deleteTemplate(template.id);
      setTemplates((current) =>
        current ? current.filter((item) => item.id !== template.id) : current,
      );
    } catch (cause: unknown) {
      showToast(
        "Không thể xóa mẫu biểu.",
        cause instanceof Error ? cause.message : undefined,
        "error",
      );
    } finally {
      setBusyTemplateId(null);
    }
  }

  async function handlePersonalImport(file: File) {
    setImportingPersonalDoc(true);
    try {
      const created = await uploadTemplate(file, { oneOff: true });
      navigate(`/app/forms/${created.id}`);
    } catch (cause: unknown) {
      showToast(
        "Không thể phân tích tài liệu DOCX cá nhân.",
        cause instanceof Error ? cause.message : undefined,
        "error",
      );
    } finally {
      setImportingPersonalDoc(false);
    }
  }

  function openAddDocumentPicker() {
    addDocumentInput.current?.click();
  }

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase("vi");
  const currentImports = personalImports?.personaRevision === personaRevision && personalImports.revision === importReload
    ? personalImports
    : null;
  const pendingImports = useMemo(
    () => currentImports?.items.filter((item) => item.name.toLocaleLowerCase("vi").includes(normalizedQuery)) ?? [],
    [currentImports, normalizedQuery],
  );
  const searchedTemplates = useMemo(() => {
    if (!templates) return null;
    if (!normalizedQuery) return templates;
    return templates.filter((template) =>
      template.name.toLocaleLowerCase("vi").includes(normalizedQuery),
    );
  }, [templates, normalizedQuery]);
  const searchedDrafts = useMemo(() => {
    if (!drafts) return null;
    if (!normalizedQuery) return drafts;
    return drafts.filter(
      (draft) =>
        draft.title.toLocaleLowerCase("vi").includes(normalizedQuery) ||
        draft.template_name.toLocaleLowerCase("vi").includes(normalizedQuery),
    );
  }, [drafts, normalizedQuery]);
  const publishedCount = searchedTemplates?.filter((template) => template.status === "published").length ?? 0;
  const draftCount = searchedTemplates?.filter((template) => template.status === "draft").length ?? 0;
  const visibleTemplates = useMemo(() => {
    if (!searchedTemplates) return null;
    if (statusFilter === "all") return searchedTemplates;
    return searchedTemplates.filter((template) => template.status === statusFilter);
  }, [searchedTemplates, statusFilter]);

  const sortedTemplates = useMemo(
    () =>
      visibleTemplates
        ? sortLibraryEntries(
            visibleTemplates.map((template) => ({
              ...template,
              title: template.name,
              createdAt: template.created_at,
              updatedAt: template.updated_at ?? template.created_at,
            })),
            templateSort,
            "template",
          )
        : null,
    [visibleTemplates, templateSort],
  );

  return (
    <>
      <input
        ref={addDocumentInput}
        type="file"
        accept=".docx"
        aria-label="Chọn tệp DOCX cá nhân"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void handlePersonalImport(file);
        }}
      />

      <div className="lib-toolbar">
        <input
          type="search"
          className="lib-search"
          aria-label="Tìm kiếm mẫu biểu hoặc bản nháp"
          placeholder="Tìm kiếm mẫu biểu hoặc bản nháp…"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
      </div>

      <PersonalDocumentsBar
        drafts={searchedDrafts}
        busyDraftId={busyDraftId}
        onAddClick={openAddDocumentPicker}
        searchActive={Boolean(normalizedQuery && (drafts?.length || currentImports?.items.length))}
        onRename={(draft) => openAction("draft", draft.id, draft.title)}
        onDelete={(draft) => void handleDeleteDraft(draft)}
      >
        {pendingImports.length > 0 ? (
          <section className="app-stack" aria-labelledby="lib-pending-imports">
            <h3 id="lib-pending-imports">Đang chuẩn bị</h3>
            <ul className="app-row-list">
              {pendingImports.map((item) => (
                <li className="app-row-item" key={item.id}>
                  <span>{item.name}</span>
                  <Link className="app-btn app-btn-secondary app-btn-sm" to={`/app/forms/${item.id}`} aria-label={`Tiếp tục rà soát ${item.name}`}>
                    Tiếp tục rà soát
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : currentImports?.failed ? (
          <div className="app-toolbar" role="alert">
            <span>Không thể tải tài liệu đang chuẩn bị.</span>
            <button type="button" className="app-btn app-btn-secondary app-btn-sm" onClick={() => setImportReload((revision) => revision + 1)}>
              Thử lại
            </button>
          </div>
        ) : null}
      </PersonalDocumentsBar>

      <dialog
        ref={dialogRef}
        className="lib-action-dialog"
        aria-labelledby="lib-action-title"
        onCancel={(event) => {
          event.preventDefault();
          if (!actionBusy) setAction(null);
        }}
      >
        {action && (
          <form className="lib-rename-form app-stack" onSubmit={(event) => {
            event.preventDefault();
            void submitAction();
          }}>
            <h2 id="lib-action-title">
              {action.kind === "use" ? "Dùng mẫu" : `Đổi tên ${action.kind === "draft" ? "bản nháp" : "mẫu biểu"}`}
            </h2>
            <p>{action.title}</p>
            <label>
              {action.kind === "use" ? "Tên tài liệu cá nhân" : "Tên mới"}
              <input autoFocus required value={editingTitle} readOnly={actionBusy}
                onChange={(event) => setEditingTitle(event.target.value)} />
            </label>
            {actionError && <p role="alert">{actionError}</p>}
            <div className="app-toolbar">
              <button type="submit" className="app-btn app-btn-primary" disabled={actionBusy || !editingTitle.trim()}>
                {action.kind === "use" ? "Tạo bản nháp" : "Lưu"}
              </button>
              <button type="button" className="app-btn app-btn-secondary" onClick={() => setAction(null)} disabled={actionBusy}>
                Hủy
              </button>
            </div>
          </form>
        )}
      </dialog>

      <section className="lib-section lib-forms-section" aria-labelledby="lib-forms-heading">
        <header className="lib-section-header">
          <h2 id="lib-forms-heading" className="lib-section-title">
            Mẫu biểu
          </h2>
          <SortControls listLabel="mẫu biểu" value={templateSort} onChange={setTemplateSort} />
        </header>
        <div className="lib-status-pills" role="group" aria-label="Lọc trạng thái mẫu biểu">
          <button
            type="button"
            className={statusFilter === "all" ? "lib-status-pill active" : "lib-status-pill"}
            aria-pressed={statusFilter === "all"}
            onClick={() => setStatusFilter("all")}
          >
            Tất cả ({searchedTemplates?.length ?? 0})
          </button>
          <button
            type="button"
            className={statusFilter === "published" ? "lib-status-pill active" : "lib-status-pill"}
            aria-pressed={statusFilter === "published"}
            onClick={() => setStatusFilter("published")}
          >
            Đã xuất bản ({publishedCount})
          </button>
          <button
            type="button"
            className={statusFilter === "draft" ? "lib-status-pill active" : "lib-status-pill"}
            aria-pressed={statusFilter === "draft"}
            onClick={() => setStatusFilter("draft")}
          >
            Đang cấu hình ({draftCount})
          </button>
        </div>
        {!templates && !loadFailed && <SkeletonList rows={4} label="Đang tải…" />}
        <div className="lib-forms-grid" role="list" aria-label="Mẫu biểu">
          <div className="lib-forms-grid-item" role="listitem">
            <AddEntryButton
              to="/app/forms/new"
              title="Thêm mẫu biểu"
              hint="Tải DOCX hoặc tạo từ thể thức"
            />
          </div>
          {sortedTemplates?.map((template) => (
            <div className="lib-forms-grid-item" role="listitem" key={template.id}>
              <LibraryEntryItem
                to={`/app/forms/${template.id}`}
                title={template.name}
                statusLabel={templateStatusLabel(template.status)}
                statusTone={templateStatusTone(template.status)}
                updatedAt={template.updated_at ?? template.created_at}
                previewPath={templatePreviewPath(template.id)}
                previewKindLabel="Mẫu biểu"
                primaryAction={template.status === "published" ? (
                  <button type="button" className="app-btn app-btn-secondary app-btn-sm lib-use-template"
                    aria-label={`Dùng mẫu ${template.name}`}
                    onClick={() => openAction("use", template.id, template.name)}>
                    Dùng mẫu
                  </button>
                ) : undefined}
                onOpen={() => recordAccess("template", template.id)}
                menuActions={[
                  {
                    label: "Đổi tên",
                    onSelect: () => openAction("template", template.id, template.name),
                    disabled: busyTemplateId === template.id,
                  },
                  {
                    label: "Xóa",
                    onSelect: () => void handleDeleteTemplate(template),
                    disabled: busyTemplateId === template.id,
                    danger: true,
                  },
                ]}
              />
            </div>
          ))}
        </div>
        {Boolean(templates?.length) && sortedTemplates?.length === 0 && (
          <p className="app-muted" role="status">Không có mẫu biểu khớp với tìm kiếm hoặc bộ lọc.</p>
        )}
        {templates?.length === 0 && (
          <p className="app-muted">Chưa có Mẫu biểu nào. Chọn “Thêm mẫu biểu” để tạo mới.</p>
        )}
      </section>
      {importingPersonalDoc && (
        <p className="app-muted" role="status">
          Đang phân tích tài liệu DOCX…
        </p>
      )}
    </>
  );
}
