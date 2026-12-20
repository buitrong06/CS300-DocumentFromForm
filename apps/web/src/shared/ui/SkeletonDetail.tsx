export interface SkeletonDetailProps {
  label?: string;
}

/** Title and card placeholders matching a detail page layout. */
export function SkeletonDetail({ label = "Đang tải…" }: SkeletonDetailProps) {
  return (
    <div className="ui-skeleton-detail" role="status" aria-label={label}>
      <div className="ui-skeleton-title" aria-hidden="true" />
      <div className="ui-skeleton-card" aria-hidden="true">
        <div className="ui-skeleton-row" />
        <div className="ui-skeleton-row" />
        <div className="ui-skeleton-row" />
      </div>
      <div className="ui-skeleton-card" aria-hidden="true">
        <div className="ui-skeleton-row" />
        <div className="ui-skeleton-row" />
      </div>
    </div>
  );
}
