import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { deleteDraft, listDrafts, renameDraft } from "../document-filling/api";
import type { DraftSummary } from "../document-filling/types";
import { listTemplates, uploadTemplate } from "../template-authoring/api";
import type { TemplateSummary } from "../template-authoring/formGeneration";

const STATUS_LABELS: Record<TemplateSummary["status"], string> = {
  draft: "Đang cấu hình",
  published: "Đã xuất bản",
  archived: "Đã lưu trữ",
};

/** Template library (UC-A05) and the way back into a saved Draft (UC-A06 step 5). */
export function LibraryPage() {
  const navigate = useNavigate();
  const personalFileInput = useRef<HTMLInputElement>(null);
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [drafts, setDrafts] = useState<DraftSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [busyDraftId, setBusyDraftId] = useState<number | null>(null);
  const [importingPersonalDoc, setImportingPersonalDoc] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([listTemplates(), listDrafts()])
      .then(([loadedTemplates, loadedDrafts]) => {
        if (!active) return;
        setTemplates(loadedTemplates);
        setDrafts(loadedDrafts);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Không thể tải thư viện.");
      });
    return () => {
      active = false;
    };
  }, []);

  function startRename(draft: DraftSummary) {
    setError(null);
    setEditingDraftId(draft.id);
    setEditingTitle(draft.title);
  }

  function cancelRename() {
    setEditingDraftId(null);
    setEditingTitle("");
  }

  async function submitRename(draft: DraftSummary) {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setError("Tên bản nháp không được để trống.");
      return;
    }
    setBusyDraftId(draft.id);
    setError(null);
    try {
      const updated = await renameDraft(draft.id, trimmed, draft.version);
      setDrafts((current) =>
        current ? current.map((item) => (item.id === draft.id ? updated : item)) : current,
      );
      setEditingDraftId(null);
      setEditingTitle("");
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Không thể đổi tên bản nháp.");
    } finally {
      setBusyDraftId(null);
    }
  }

  async function handleDelete(draft: DraftSummary) {
    if (!window.confirm(`Xóa bản nháp "${draft.title}"?`)) {
      return;
    }
    setBusyDraftId(draft.id);
    setError(null);
    try {
      await deleteDraft(draft.id);
      setDrafts((current) =>
        current ? current.filter((item) => item.id !== draft.id) : current,
      );
      if (editingDraftId === draft.id) {
        cancelRename();
      }
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Không thể xóa bản nháp.");
    } finally {
      setBusyDraftId(null);
    }
  }

  async function handlePersonalImport(file: File) {
    setImportingPersonalDoc(true);
    setError(null);
    try {
      const created = await uploadTemplate(file, { oneOff: true });
      navigate(`/app/forms/${created.id}`);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error ? cause.message : "Không thể phân tích tài liệu DOCX cá nhân.",
      );
    } finally {
      setImportingPersonalDoc(false);
    }
  }

  return (
    <div className="pa04-shell">
      <header className="pa04-page-header">
        <div>
          <h1>Thư viện biểu mẫu</h1>
        </div>
        <Link className="fapp-btn fapp-btn-primary" to="/app/forms/new">
          Tạo mẫu biểu
        </Link>
      </header>
      {error && (
        <p className="pa04-message" role="alert">
          {error}
        </p>
      )}
      <div className="pa04-library-grid">
        <section className="pa04-card pa04-library-panel">
          <h2>Mẫu biểu</h2>
          {!templates && !error && <p className="pa04-help">Đang tải…</p>}
          {templates?.length === 0 && <p className="pa04-help">Chưa có Mẫu biểu nào.</p>}
          <ul>
            {templates?.map((template) => (
              <li key={template.id}>
                <Link to={`/app/forms/${template.id}`}>{template.name}</Link>
                <span>
                  {STATUS_LABELS[template.status]} · v{template.version}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section className="pa04-card pa04-library-panel">
          <div className="pa04-panel-heading">
            <h2>Bản nháp cá nhân</h2>
            <button
              type="button"
              className="fapp-btn fapp-btn-secondary"
              disabled={importingPersonalDoc}
              onClick={() => personalFileInput.current?.click()}
            >
              {importingPersonalDoc ? "Đang phân tích…" : "Import DOCX cá nhân"}
            </button>
            <input
              ref={personalFileInput}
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
          </div>
          {!drafts && !error && <p className="pa04-help">Đang tải…</p>}
          {drafts?.length === 0 && (
            <p className="pa04-help">Chưa có Bản nháp. Hãy mở một Mẫu biểu đã xuất bản để tạo.</p>
          )}
          <ul>
            {drafts?.map((draft) => {
              const isEditing = editingDraftId === draft.id;
              const isBusy = busyDraftId === draft.id;
              return (
                <li key={draft.id}>
                  {isEditing ? (
                    <form
                      className="pa04-actions"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void submitRename(draft);
                      }}
                    >
                      <input
                        aria-label="Tên bản nháp mới"
                        value={editingTitle}
                        onChange={(event) => setEditingTitle(event.target.value)}
                        disabled={isBusy}
                      />
                      <button
                        type="submit"
                        className="fapp-btn fapp-btn-primary"
                        disabled={isBusy || !editingTitle.trim()}
                      >
                        Lưu
                      </button>
                      <button
                        type="button"
                        className="fapp-btn fapp-btn-secondary"
                        onClick={cancelRename}
                        disabled={isBusy}
                      >
                        Hủy
                      </button>
                    </form>
                  ) : (
                    <>
                      <Link to={`/app/drafts/${draft.id}`}>{draft.title}</Link>
                      <span>
                        {draft.template_name} · v{draft.version} ·{" "}
                        {new Date(draft.updated_at).toLocaleString("vi-VN")}
                      </span>
                      <div className="pa04-actions">
                        <button
                          type="button"
                          className="fapp-btn fapp-btn-secondary"
                          onClick={() => startRename(draft)}
                          disabled={isBusy}
                        >
                          Đổi tên
                        </button>
                        <button
                          type="button"
                          className="fapp-btn fapp-btn-secondary"
                          onClick={() => void handleDelete(draft)}
                          disabled={isBusy}
                        >
                          Xóa
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
