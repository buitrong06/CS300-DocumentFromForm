import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { ConfirmDialog, SkeletonList, useAppToast } from "../../shared/ui";
import { deleteDraft, listDrafts, renameDraft } from "../document-filling/api";
import type { DraftSummary } from "../document-filling/types";
import { deleteTemplate, listTemplates, renameTemplate, uploadTemplate } from "../template-authoring/api";
import type { TemplateSummary } from "../template-authoring/formGeneration";
import { LibraryEntryItem, templateStatusLabel, templateStatusTone } from "./LibraryEntryItem";
import { AddEntryButton, PersonalDocumentsBar } from "./PersonalDocumentsBar";
import { SortControls } from "./SortControls";
import { templatePreviewPath } from "./api";
import { DEFAULT_SORT, recordAccess, sortLibraryEntries } from "./librarySort";
import "./library.css";

type RenameTarget =
  | { kind: "draft"; id: number }
  | { kind: "template"; id: number };

type DeleteTarget = RenameTarget;

/** Template library (UC-A05) and the way back into a saved Draft (UC-A06 step 5). */
export function LibraryPage() {
  const personaRevision = useDevPersonaRevision();
  const navigate = useNavigate();
  const { showToast } = useAppToast();
  const addDocumentInput = useRef<HTMLInputElement>(null);
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [drafts, setDrafts] = useState<DraftSummary[] | null>(null);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [renamingTitle, setRenamingTitle] = useState("");
  const [editingTitle, setEditingTitle] = useState("");
  const [busyDraftId, setBusyDraftId] = useState<number | null>(null);
  const [busyTemplateId, setBusyTemplateId] = useState<number | null>(null);
  const [importingPersonalDoc, setImportingPersonalDoc] = useState(false);
  const [templateSort, setTemplateSort] = useState(DEFAULT_SORT);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "published" | "draft">("published");

  useEffect(() => {
    let active = true;
    Promise.all([listTemplates(), listDrafts()])
      .then(([loadedTemplates, loadedDrafts]) => {
        if (!active) return;
        setTemplates(loadedTemplates);
        setDrafts(loadedDrafts);
      })
      .catch((cause: unknown) => {
        if (active)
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

  function startRename(kind: "draft" | "template", id: number, currentTitle: string) {
    setRenameTarget({ kind, id });
    setRenamingTitle(currentTitle);
    setEditingTitle(currentTitle);
  }

  function cancelRename() {
    setRenameTarget(null);
    setRenamingTitle("");
    setEditingTitle("");
  }

  async function submitRename() {
    if (!renameTarget) return;
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      showToast("Tên tài liệu không được để trống.", undefined, "error");
      return;
    }
    if (renameTarget.kind === "draft") {
      const draft = drafts?.find((item) => item.id === renameTarget.id);
      if (!draft) return;
      setBusyDraftId(draft.id);
      try {
        const updated = await renameDraft(draft.id, trimmed, draft.version);
        setDrafts((current) =>
          current ? current.map((item) => (item.id === draft.id ? updated : item)) : current,
        );
        cancelRename();
      } catch (cause: unknown) {
        showToast(
          "Không thể đổi tên bản nháp.",
          cause instanceof Error ? cause.message : undefined,
          "error",
        );
      } finally {
        setBusyDraftId(null);
      }
      return;
    }
    const template = templates?.find((item) => item.id === renameTarget.id);
    if (!template) return;
    setBusyTemplateId(template.id);
    try {
      const updated = await renameTemplate(template.id, trimmed);
      setTemplates((current) =>
        current ? current.map((item) => (item.id === template.id ? updated : item)) : current,
      );
      cancelRename();
    } catch (cause: unknown) {
      showToast(
        "Không thể đổi tên mẫu biểu.",
        cause instanceof Error ? cause.message : undefined,
        "error",
      );
    } finally {
      setBusyTemplateId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleteBusy) return;
    const target = deleteTarget;
    if (target.kind === "draft") {
      const draft = drafts?.find((item) => item.id === target.id);
      if (!draft) {
        setDeleteTarget(null);
        return;
      }
      setBusyDraftId(draft.id);
      try {
        await deleteDraft(draft.id);
        setDrafts((current) =>
          current ? current.filter((item) => item.id !== draft.id) : current,
        );
        setDeleteTarget(null);
        if (renameTarget?.kind === "draft" && renameTarget.id === draft.id) {
          cancelRename();
        }
      } catch (cause: unknown) {
        setDeleteTarget(null);
        showToast(
          "Không thể xóa bản nháp.",
          cause instanceof Error ? cause.message : undefined,
          "error",
        );
      } finally {
        setBusyDraftId(null);
      }
      return;
    }
    const template = templates?.find((item) => item.id === target.id);
    if (!template) {
      setDeleteTarget(null);
      return;
    }
    setBusyTemplateId(template.id);
    try {
      await deleteTemplate(template.id);
      setTemplates((current) =>
        current ? current.filter((item) => item.id !== template.id) : current,
      );
      setDeleteTarget(null);
      if (renameTarget?.kind === "template" && renameTarget.id === template.id) {
        cancelRename();
      }
    } catch (cause: unknown) {
      setDeleteTarget(null);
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

  const renameBusy =
    renameTarget?.kind === "draft" ? busyDraftId === renameTarget.id : busyTemplateId === renameTarget?.id;
  const deleteBusy =
    deleteTarget?.kind === "draft" ? busyDraftId === deleteTarget.id : busyTemplateId === deleteTarget?.id;

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase("vi");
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
        onRename={(draft) => startRename("draft", draft.id, draft.title)}
        onDelete={(draft) => setDeleteTarget({ kind: "draft", id: draft.id })}
      />

      {renameTarget && (
        <form
          className="lib-rename-bar lib-rename-form"
          aria-label={`Đổi tên ${renameTarget.kind === "draft" ? "bản nháp" : "mẫu biểu"} ${renamingTitle}`}
          onSubmit={(event) => {
            event.preventDefault();
            void submitRename();
          }}
        >
          <input
            aria-label="Tên mới"
            value={editingTitle}
            onChange={(event) => setEditingTitle(event.target.value)}
            disabled={renameBusy}
          />
          <button
            type="submit"
            className="app-btn app-btn-primary"
            disabled={renameBusy || !editingTitle.trim()}
          >
            Lưu
          </button>
          <button
            type="button"
            className="app-btn app-btn-secondary"
            onClick={cancelRename}
            disabled={renameBusy}
          >
            Hủy
          </button>
        </form>
      )}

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
          <button
            type="button"
            className={statusFilter === "all" ? "lib-status-pill active" : "lib-status-pill"}
            aria-pressed={statusFilter === "all"}
            onClick={() => setStatusFilter("all")}
          >
            Tất cả ({searchedTemplates?.length ?? 0})
          </button>
        </div>
        {!templates && <SkeletonList rows={4} label="Đang tải…" />}
        <div className="lib-forms-grid" role="list" aria-label="Mẫu biểu">
          <div className="lib-forms-grid-item" role="listitem">
            <AddEntryButton
              to="/app/forms/new"
              title="Thêm mẫu biểu"
              hint="Tải DOCX hoặc tạo từ Preset"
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
                onOpen={() => recordAccess("template", template.id)}
                menuActions={[
                  {
                    label: "Đổi tên",
                    onSelect: () => startRename("template", template.id, template.name),
                    disabled: busyTemplateId === template.id,
                  },
                  {
                    label: "Xóa",
                    onSelect: () => setDeleteTarget({ kind: "template", id: template.id }),
                    disabled: busyTemplateId === template.id,
                    danger: true,
                  },
                ]}
              />
            </div>
          ))}
        </div>
        {templates?.length === 0 && (
          <p className="app-muted">Chưa có Mẫu biểu nào. Chọn “Thêm mẫu biểu” để tạo mới.</p>
        )}
      </section>
      {importingPersonalDoc && (
        <p className="app-muted" role="status">
          Đang phân tích tài liệu DOCX…
        </p>
      )}
      <ConfirmDialog
        open={deleteTarget !== null}
        title={
          deleteTarget?.kind === "draft"
            ? "Xóa bản nháp?"
            : "Xóa mẫu biểu?"
        }
        body={
          deleteTarget?.kind === "draft"
            ? `Xóa bản nháp "${drafts?.find((item) => item.id === deleteTarget.id)?.title ?? ""}"?`
            : `Xóa mẫu biểu "${templates?.find((item) => item.id === deleteTarget?.id)?.name ?? ""}"?`
        }
        cancelLabel="Hủy"
        confirmLabel="Xóa"
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
