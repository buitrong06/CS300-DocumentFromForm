# Library Screen Revamp — Plan

Date: 2026-12-17 · Screen: `/app/forms` (`apps/web/src/features/library/LibraryPage.tsx`) · APIs: `apps/api`

## 1. Goals

1. **Every document is rendered with its first page as a preview.** Below the preview: title,
   status, and last modification date. A dedicated class is responsible for displaying one entry.
2. **Personal documents (Bản nháp cá nhân)** are a **horizontal strip at the top** of the screen,
   scrolling independently from the page. The left-most entry is the **Add document** button,
   drawn as a blank page with a plus. Documents are laid out left → right, with **fade at the edges**.
3. **Forms (Mẫu biểu)** are laid out **vertically, five per row**, and scroll **with the page**
   (no independent scroll container). The first entry is the **Add** button (blank page with a plus).
4. Each list has a **header** that guides the user (title + short description + count).

## 2. Backend design

### 2.1 Problem
The library lists templates and personal drafts but has no way to show page previews. Existing
renders are full PDFs for a *specific draft version* (`render_snapshots`, produced only on demand
by the editor). The library needs a cheap, cacheable **first-page image** per document.

### 2.2 Preview service (`apps/api/app/modules/rendering/previews.py`)
- `template_preview_png(store, artifact) -> bytes`: take a template's source DOCX artifact, convert
  it to PDF with the existing `convert_to_pdf()` (keeps the DEC-003/DEC-022 concurrency cap,
  timeout, render-service/font behaviour), then rasterise **page 1** to PNG with
  `pdftoppm -f 1 -l 1 -scale-to 640 -png -singlefile`.
- `draft_preview_png(db, store, settings, draft, ...) -> bytes`: fill the template source with the
  draft's current `field_values` (reusing `render_filled_document` / `DocxFiller`, `allow_missing_required=True`),
  convert to PDF and rasterise page 1. No DB transaction is held while rendering (DEC-009).
  If the template has no reviewed bindings, fall back to the blank template source.
- Cache key in object storage (`<kind>-previews/<id>/<fingerprint>.png`):
  - Template: `v<id>-r<revision>-<source_sha256[:16]>` (revision = field-review count, changes when
    the reviewed fields/bindings change; one-off templates are private so their preview is served
    only to the owner).
  - Draft: `v<id>-d<draft.version>-r<revision>` — the draft `version` is the existing CAS token, so
    an edited draft gets a new fingerprint and the old PNG simply becomes unreachable.
- Cached path: `store.get_bytes(key)` → `200 image/png` with `Cache-Control: private, max-age=0,
  must-revalidate` and `ETag` (fingerprint). First request renders and writes the PNG via
  `store.put_bytes`.
- Concurrency: a small per-key `threading.Lock` registry collapses concurrent first requests for
  the same key to one render (duck-typed, not a domain lock).
- Graceful failure: `PreviewRenderError` → the route returns `422` with `{code:"PREVIEW_FAILED",
  message}`; the UI then shows a placeholder page instead of a broken image.
- Requires `pdftoppm` (poppler-utils) next to LibreOffice. Config: `PREVIEW_PDFTOPPM_BINARY`
  (default `pdftoppm`), `PREVIEW_IMAGE_WIDTH` (default 640).

### 2.3 Routes
| Route | Auth | Response |
| --- | --- | --- |
| `GET /api/templates/{template_id}/preview` | owner (`owned_template`) | `image/png` (first page) |
| `GET /api/drafts/{draft_id}/preview` | accessible draft (`resolve_accessible_draft`) | `image/png` (first page) |

Both are mounted from a new `preview_router` included in `app/main.py`. 404 when the resource is
missing/not owned. The browser `<img src>` cannot send an `Authorization` header, so the frontend
fetches the bytes through `apiDownload()` (auth header + reactivates the session on 401) and renders
an object URL.

### 2.4 Library list fixes
- `GET /api/templates` must exclude **other users' one-off (personal) templates**
  (`is_one_off = false OR owner_id = me`).
- `TemplateSummary` gains `updated_at` (derived from the latest draft `updated_at` or
  `published_at` or `created_at`; stored templates have no `updated_at` column — no migration).

## 3. Frontend design (`apps/web/src/features/library/`)

### 3.1 `LibraryEntryItem` — class component (per requirement, implemented as `LibraryEntryItem.tsx`)
Props: `kind`, `title`, `status`, `updatedAt`, `to`, `previewPath`, `actions?`.
Renders: preview frame (`<img alt="Bản xem trước trang đầu của <title>">` loaded lazily via
`apiDownload(previewPath)`; skeleton while loading; placeholder page on error) → body with title
link, status chip, formatted "Cập nhật …" date, optional actions (rename/delete for drafts).
On image error it retries once with a `?refresh=1` query (regenerates a stale cached PNG).

### 3.2 `PersonalDocumentsBar` — horizontal strip (implemented)
`<section aria-labelledby>` with header (h2 "Bản nháp cá nhân" + guidance line + count) and a
horizontally scrollable track (`overflow-x: auto`, `scroll-snap-type: x proximity`, `tabIndex=0`
for keyboard scrolling, `aria-label`). First item: `<a to="/app/forms/new?oneOff=1">` —
blank-page CSS glyph with a plus, label "Thêm tài liệu". Then one `LibraryEntryItem` per draft
(drafts without a template binding are still listed). Edge fade via `mask-image` on the track,
controlled by boolean state `fade-left`/`fade-right` updated on scroll/resize.

### 3.3 `LibraryPage`
`PageHeader` "Thư viện biểu mẫu" + right "Tạo mẫu biểu". Then:
1. Personal docs strip (top).
2. Forms section: header (h2 "Mẫu biểu" + guidance + count) and a CSS grid
   `grid-template-columns: repeat(5, minmax(0, 1fr))` (responsive fallbacks 3/2/1) that flows with
   the page. First grid cell: `<a to="/app/forms/new">` add button (blank page + plus),
   either as the first item or full-width leading card with `grid-column: 1 / -1` (decide at
   implementation: keep it the first grid cell so the 5-per-row rhythm holds).
Items open `/app/forms/:id`; drafts open `/app/drafts/:id`.

### 3.4 Data/API
- `features/library/api.ts`: `previewTemplatePath`, `previewDraftPath`, `fetchPreviewBlob`
  (downloads the PNG with the normal auth headers; the component shows it as an object URL).
- One-off import stays in the library: the personal Add entry opens a hidden DOCX file input
  that calls `uploadTemplate(file, { oneOff: true })`, as before; the Forms Add entry links
  to `/app/forms/new`.

## 4. Styling
New `apps/web/src/features/library/library.css` imported by `LibraryPage`; delete the old
`.pa04-library-*` rules from `forms.css`. Reuse the app palette (#4f38c7, #d6deed, #f6f7fb).

## 5. Tests
- Backend: `tests/pa04/test_previews.py` — ownership 404s, PNG signature + cache reuse (renderer
  called once), draft cache invalidated by version bump, stale template revision, render failure →
  422, list endpoint hides other users' one-off templates.
- Frontend: `LibraryEntryItem.test.tsx` (preview, title/status/date, error placeholder, retry),
  `LibraryPage.test.tsx` (add buttons, sections, 5-col class names), `PersonalDocumentsBar` (add
  button first, horizontal layout class).

## 6. Documentation
- `DECISIONS.md`: DEC-032 (library first-page previews cached in object storage; list-templates
  one-off scoping + `updated_at`).
- `IMPLEMENTATION_STATUS.md`: update only after the verification commands pass.

## 7. Follow-up round (same day)

- **Settings menu**: Rename/Delete moved from inline buttons into a three-dot popup menu at the
  bottom-right of each card. Both lists use the exact same `LibraryEntryItem` (no compact variant),
  fixed `--lib-card-width: 200px`.
- **Template rename/delete**: new `PATCH /api/templates/{id}` and `DELETE /api/templates/{id}`
  (soft delete → `status = 'archived'`, hidden from `GET /api/templates`). Same menu on Forms cards.
- **Sorting**: per-list sort buttons (Truy cập gần nhất / Tên / Ngày tạo) + direction toggle.
  Last-accessed is client-side (`localStorage`), recorded on card open; `DraftSummary.created_at`
  added for the creation-day sort.
- **No `v{n}`** in status labels any more.
