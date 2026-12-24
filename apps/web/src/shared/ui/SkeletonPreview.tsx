export interface SkeletonPreviewProps {
  label?: string;
}

/** Paper frame that occupies the same box as the PDF preview iframe. */
export function SkeletonPreview({ label = "Đang tạo bản xem trước PDF…" }: SkeletonPreviewProps) {
  return (
    <div className="ui-skeleton-preview doc-pdf-frame" role="status" aria-label={label}>
      <div className="ui-skeleton-preview-page" aria-hidden="true">
        <div className="ui-skeleton-row" />
        <div className="ui-skeleton-row" />
        <div className="ui-skeleton-row" />
        <div className="ui-skeleton-row" />
      </div>
    </div>
  );
}
