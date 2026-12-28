import { Component, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { fetchPreviewBlob } from "./api";

/** One action inside the entry's three-dot settings menu. */
export interface LibraryEntryAction {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
}

export interface LibraryEntryItemProps {
  /** Destination opened when the entry is chosen (title link and preview click). */
  to: string;
  title: string;
  /** Short status label shown as a chip under the title. */
  statusLabel: string;
  /** Colour tone for the status chip, matching the app-chip-* palette. */
  statusTone: "violet" | "green" | "yellow" | "gray" | "red";
  /** ISO timestamp of the last modification. */
  updatedAt: string;
  /** API path returning the first-page PNG preview. */
  previewPath: string;
  /** Entries in the settings menu (Rename / Delete); the menu is hidden when empty. */
  menuActions?: LibraryEntryAction[];
  /** Called when an entry link is activated, so the Library can record the access. */
  onOpen?: () => void;
  /** Singular noun for the preview alt text, e.g. "Mẫu biểu" or "Tài liệu". */
  previewKindLabel?: string;
}

interface LibraryEntryItemState {
  previewUrl: string | null;
  previewState: "loading" | "ready" | "error";
  /** Number of automatic refresh retries spent on the current preview path. */
  retries: number;
  menuOpen: boolean;
  /** True until the card has come near the viewport for the first time. */
  revealed: boolean;
}

const MAX_PREVIEW_RETRIES = 1;

/**
 * The Library can hold many cards, and each preview is a first-page render (a
 * DOCX fill, a LibreOffice conversion and a rasterise on a cache miss). Cards off
 * screen therefore show only their placeholder until they scroll close: a
 * Library with 30 forms must not queue 30 renders on mount.
 */
function supportsIntersectionObserver(): boolean {
  return typeof IntersectionObserver !== "undefined";
}

/**
 * One document in the Library: first-page preview, then title, status and the
 * last modification date. Both the personal documents strip and the Forms grid
 * use this same card, at the same size. Kept as a class (not a function component)
 * so the preview object URL's lifecycle is explicit: a new preview path aborts
 * the stale fetch and the unmount revokes the URL.
 */
export class LibraryEntryItem extends Component<LibraryEntryItemProps, LibraryEntryItemState> {
  state: LibraryEntryItemState = {
    previewUrl: null,
    previewState: "loading",
    retries: 0,
    menuOpen: false,
    revealed: false,
  };

  private mounted = false;
  private requestId = 0;
  private objectUrl: string | null = null;
  private menuRoot: HTMLDivElement | null = null;
  private root: HTMLElement | null = null;
  private observer: IntersectionObserver | null = null;

  componentDidMount(): void {
    this.mounted = true;
    document.addEventListener("pointerdown", this.handlePointerDown);
    document.addEventListener("keydown", this.handleKeyDown);
    if (!supportsIntersectionObserver()) {
      this.reveal();
      return;
    }
    const root = this.root;
    if (!root) {
      this.reveal();
      return;
    }
    this.observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          this.observer?.disconnect();
          this.observer = null;
          this.reveal();
        }
      },
      { rootMargin: "200px 0px" },
    );
    this.observer.observe(root);
  }

  componentDidUpdate(previous: LibraryEntryItemProps): void {
    if (previous.previewPath !== this.props.previewPath && this.state.revealed) {
      this.releasePreview();
      void this.loadPreview(this.props.previewPath, 0);
    }
  }

  componentWillUnmount(): void {
    this.mounted = false;
    document.removeEventListener("pointerdown", this.handlePointerDown);
    document.removeEventListener("keydown", this.handleKeyDown);
    this.observer?.disconnect();
    this.observer = null;
    this.releasePreview();
  }

  private reveal(): void {
    if (this.state.revealed || !this.props.previewPath) return;
    this.setState({ revealed: true });
    void this.loadPreview(this.props.previewPath, 0);
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (!this.state.menuOpen) return;
    const target = event.target as Node | null;
    if (this.menuRoot && target && !this.menuRoot.contains(target)) {
      this.setState({ menuOpen: false });
    }
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.state.menuOpen) {
      this.setState({ menuOpen: false });
    }
  };

  private releasePreview(): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }

  private async loadPreview(previewPath: string, attempt: number): Promise<void> {
    const requestId = ++this.requestId;
    if (attempt === 0) {
      this.setState({ previewUrl: null, previewState: "loading", retries: 0 });
    }
    const path =
      attempt > 0 ? `${previewPath}${previewPath.includes("?") ? "&" : "?"}refresh=1` : previewPath;
    try {
      const blob = await fetchPreviewBlob(path);
      if (!this.mounted || requestId !== this.requestId) return;
      const url = URL.createObjectURL(blob);
      this.releasePreview();
      this.objectUrl = url;
      this.setState({ previewUrl: url, previewState: "ready" });
    } catch {
      if (!this.mounted || requestId !== this.requestId) return;
      if (attempt < MAX_PREVIEW_RETRIES) {
        // A stale cached PNG is the usual cause; ask the server to render it again once.
        void this.loadPreview(previewPath, attempt + 1);
        return;
      }
      this.setState({ previewUrl: null, previewState: "error", retries: attempt });
    }
  }

  private renderPreview(): ReactNode {
    const { title, previewKindLabel = "Tài liệu" } = this.props;
    const { previewUrl, previewState } = this.state;
    if (!this.state.revealed) {
      return (
        <div
          className="lib-entry-preview-skeleton"
          role="status"
          aria-label={`Chưa tải xem trước ${title}`}
        >
          <span className="lib-entry-page-glyph lib-entry-page-glyph-plain" aria-hidden="true" />
        </div>
      );
    }
    if (previewState === "ready" && previewUrl) {
      return (
        <img
          className="lib-entry-preview-image"
          src={previewUrl}
          alt={`Bản xem trước trang đầu của ${title}`}
          draggable={false}
        />
      );
    }
    if (previewState === "error") {
      return (
        <div
          className="lib-entry-preview-placeholder"
          role="img"
          aria-label={`Không xem trước được ${previewKindLabel.toLowerCase()} ${title}`}
        >
          <span className="lib-entry-page-glyph lib-entry-page-glyph-plain" aria-hidden="true" />
          <span className="lib-entry-preview-note">Chưa xem trước được</span>
        </div>
      );
    }
    return (
      <div
        className="lib-entry-preview-skeleton"
        role="status"
        aria-label={`Đang tạo xem trước ${title}`}
      >
        <span className="lib-entry-page-glyph lib-entry-page-glyph-plain" aria-hidden="true" />
      </div>
    );
  }

  private selectAction(action: LibraryEntryAction): void {
    this.setState({ menuOpen: false });
    action.onSelect();
  }

  private renderMenu(): ReactNode {
    const actions = this.props.menuActions ?? [];
    if (actions.length === 0) return null;
    const { menuOpen } = this.state;
    const { title } = this.props;
    return (
      <div
        className="lib-entry-menu"
        ref={(element) => {
          this.menuRoot = element;
        }}
      >
        <button
          type="button"
          className="lib-entry-menu-trigger"
          aria-label={`Tùy chọn ${title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => this.setState({ menuOpen: !menuOpen })}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        </button>
        {menuOpen && (
          <div className="lib-entry-menu-popup" role="menu" aria-label={`Tùy chọn ${title}`}>
            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                className={`lib-entry-menu-item${action.danger ? " is-danger" : ""}`}
                disabled={action.disabled}
                onClick={() => this.selectAction(action)}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  render(): ReactNode {
    const { to, title, statusLabel, statusTone, updatedAt, onOpen } = this.props;
    return (
      <article
        className="lib-entry"
        ref={(element) => {
          this.root = element;
        }}
      >
        <Link className="lib-entry-preview" to={to} tabIndex={-1} aria-hidden="true" onClick={onOpen}>
          {this.renderPreview()}
        </Link>
        <div className="lib-entry-body">
          <Link className="lib-entry-title" to={to} title={title} onClick={onOpen}>
            {title}
          </Link>
          <div className="lib-entry-meta">
            <span className={`app-chip app-chip-${statusTone} lib-entry-status`}>{statusLabel}</span>
            <span className="lib-entry-date">Cập nhật {formatUpdatedAt(updatedAt)}</span>
          </div>
        </div>
        {this.renderMenu()}
      </article>
    );
  }
}

const statusLabels: Record<string, string> = {
  draft: "Đang cấu hình",
  published: "Đã xuất bản",
  archived: "Đã lưu trữ",
};

export function templateStatusLabel(status: string): string {
  return statusLabels[status] ?? status;
}

export function templateStatusTone(status: string): "violet" | "green" | "gray" {
  if (status === "published") return "green";
  if (status === "archived") return "gray";
  return "violet";
}

const dateTimeFormat = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** Compact Vietnamese date (dd/mm/yyyy); falls back to "vừa xong" for unparsable input. */
export function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "vừa xong";
  return dateTimeFormat.format(date);
}
