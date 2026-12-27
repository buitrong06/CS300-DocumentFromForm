import { ChevronLeft20Regular, ChevronRight20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { PERSONAL_DOCUMENT_ENTRY } from "../../app/entryFragments";
import type { DraftSummary } from "../document-filling/types";
import { LibraryEntryItem } from "./LibraryEntryItem";
import { SortControls } from "./SortControls";
import { draftPreviewPath } from "./api";
import { DEFAULT_SORT, recordAccess, sortLibraryEntries } from "./librarySort";

export interface PersonalDocumentsBarProps {
  drafts: DraftSummary[] | null;
  onRename: (draft: DraftSummary) => void;
  onDelete: (draft: DraftSummary) => void;
  onAddClick: () => void;
  busyDraftId: number | null;
  children?: ReactNode;
  searchActive?: boolean;
}

/**
 * Personal documents (Bản nháp cá nhân): a horizontally scrollable strip at the
 * top of the Library, scrolling independently from the page. The first entry is
 * the Add button, drawn as a blank page with a plus. Edges fade where content
 * continues off-screen.
 */
export function PersonalDocumentsBar({
  drafts,
  onRename,
  onDelete,
  onAddClick,
  busyDraftId,
  children,
  searchActive,
}: PersonalDocumentsBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [fadeLeft, setFadeLeft] = useState(false);
  const [fadeRight, setFadeRight] = useState(false);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [gridView, setGridView] = useState(false);

  const sortedDrafts = useMemo(
    () =>
      drafts
        ? sortLibraryEntries(
            drafts.map((draft) => ({
              ...draft,
              createdAt: draft.created_at,
              updatedAt: draft.updated_at,
            })),
            sort,
            "draft",
          )
        : null,
    [drafts, sort],
  );

  const updateFade = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    setFadeLeft(track.scrollLeft > 4);
    setFadeRight(maxScroll > 4 && track.scrollLeft < maxScroll - 4);
  }, []);

  useEffect(() => {
    updateFade();
    const track = trackRef.current;
    if (!track) return;
    track.addEventListener("scroll", updateFade, { passive: true });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateFade) : null;
    observer?.observe(track);
    window.addEventListener("resize", updateFade);
    return () => {
      track.removeEventListener("scroll", updateFade);
      observer?.disconnect();
      window.removeEventListener("resize", updateFade);
    };
  }, [updateFade, drafts]);

  return (
    <section className="lib-section lib-personal-section" aria-labelledby="lib-personal-heading">
      <header className="lib-section-header">
        <h2 id="lib-personal-heading" className="lib-section-title">
          Bản nháp cá nhân{drafts ? ` (${drafts.length})` : ""}
        </h2>
        <div className="lib-personal-actions">
          {(drafts?.length ?? 0) > 6 && (
            <button
              type="button"
              className="app-btn app-btn-secondary app-btn-sm"
              onClick={() => setGridView((current) => !current)}
            >
              {gridView ? "Thu gọn" : "Xem dạng lưới"}
            </button>
          )}
          <SortControls listLabel="bản nháp cá nhân" value={sort} onChange={setSort} />
        </div>
      </header>
      {gridView ? (
        <div className="lib-forms-grid" role="list" aria-label="Bản nháp cá nhân">
          <div className="lib-forms-grid-item" role="listitem">
            <AddEntryButton id={PERSONAL_DOCUMENT_ENTRY} onClick={onAddClick} title="Thêm tài liệu" hint="Tải lên DOCX cá nhân" />
          </div>
          {sortedDrafts?.map((draft) => (
            <div className="lib-forms-grid-item" role="listitem" key={draft.id}>
              <LibraryEntryItem
                to={`/app/drafts/${draft.id}`}
                title={draft.title}
                statusLabel="Bản nháp"
                statusTone="violet"
                updatedAt={draft.updated_at}
                previewPath={draftPreviewPath(draft.id)}
                previewKindLabel="Tài liệu"
                onOpen={() => recordAccess("draft", draft.id)}
                menuActions={[
                  {
                    label: "Đổi tên",
                    onSelect: () => onRename(draft),
                    disabled: busyDraftId === draft.id,
                  },
                  {
                    label: "Xóa",
                    onSelect: () => onDelete(draft),
                    disabled: busyDraftId === draft.id,
                    danger: true,
                  },
                ]}
              />
            </div>
          ))}
        </div>
      ) : (
        <div
          className={`lib-hscroll${fadeLeft ? " has-fade-left" : ""}${fadeRight ? " has-fade-right" : ""}`}
        >
          {(fadeLeft || fadeRight) && (
            <>
              <button
                type="button"
                className="lib-hscroll-chevron is-left"
                aria-label="Cuộn bản nháp sang trái"
                disabled={!fadeLeft}
                onClick={() => trackRef.current?.scrollBy({ left: -240, behavior: "smooth" })}
              >
                <ChevronLeft20Regular />
              </button>
              <button
                type="button"
                className="lib-hscroll-chevron is-right"
                aria-label="Cuộn bản nháp sang phải"
                disabled={!fadeRight}
                onClick={() => trackRef.current?.scrollBy({ left: 240, behavior: "smooth" })}
              >
                <ChevronRight20Regular />
              </button>
            </>
          )}
          <div
            ref={trackRef}
            className="lib-hscroll-track"
            role="list"
            aria-label="Bản nháp cá nhân"
            tabIndex={0}
          >
            <div className="lib-hscroll-item" role="listitem">
              <AddEntryButton id={PERSONAL_DOCUMENT_ENTRY} onClick={onAddClick} title="Thêm tài liệu" hint="Tải lên DOCX cá nhân" />
            </div>
            {!drafts && (
              <div className="lib-hscroll-item" role="listitem">
                <div className="lib-entry-preview-skeleton" role="status" aria-label="Đang tải…">
                  <span className="ui-skeleton-row" aria-hidden="true" />
                </div>
              </div>
            )}
            {sortedDrafts?.map((draft) => (
              <div className="lib-hscroll-item" role="listitem" key={draft.id}>
                <LibraryEntryItem
                  to={`/app/drafts/${draft.id}`}
                  title={draft.title}
                  statusLabel="Bản nháp"
                  statusTone="violet"
                  updatedAt={draft.updated_at}
                  previewPath={draftPreviewPath(draft.id)}
                  previewKindLabel="Tài liệu"
                  onOpen={() => recordAccess("draft", draft.id)}
                  menuActions={[
                    {
                      label: "Đổi tên",
                      onSelect: () => onRename(draft),
                      disabled: busyDraftId === draft.id,
                    },
                    {
                      label: "Xóa",
                      onSelect: () => onDelete(draft),
                      disabled: busyDraftId === draft.id,
                      danger: true,
                    },
                  ]}
                />
              </div>
            ))}
          </div>
        </div>
      )}
      {drafts?.length === 0 && !children && (
        <p className="lib-empty-hint">
          {searchActive ? "Không có tài liệu cá nhân khớp với tìm kiếm." : <>Chưa có tài liệu cá nhân nào. Chọn <strong>Thêm tài liệu</strong> để bắt đầu.</>}
        </p>
      )}
      {children}
    </section>
  );
}

interface AddEntryButtonProps {
  id?: string;
  onClick?: () => void;
  to?: string;
  title: string;
  hint: string;
}

/**
 * Add-document entry: a blank page with a plus, matching a document's footprint.
 * Rendered as a button (flows that open a file picker / menu) or a link.
 */
export function AddEntryButton({ id, onClick, to, title, hint }: AddEntryButtonProps) {
  const content = (
    <>
      <span className="lib-add-preview" aria-hidden="true">
        <span className="lib-add-page">
          <span className="lib-add-plus" />
        </span>
      </span>
      <span className="lib-add-caption">
        <span className="lib-add-title">{title}</span>
        <span className="lib-add-hint">{hint}</span>
      </span>
    </>
  );
  if (to) {
    return (
      <Link className="lib-add-entry" to={to} title={title}>
        {content}
      </Link>
    );
  }
  return (
    <button id={id} type="button" className="lib-add-entry" onClick={onClick} title={title}>
      {content}
    </button>
  );
}
