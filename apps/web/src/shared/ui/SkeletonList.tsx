export interface SkeletonListProps {
  rows?: number;
  label?: string;
}

/** Neutral loading placeholder rows matching list/table heights. */
export function SkeletonList({ rows = 4, label = "Đang tải…" }: SkeletonListProps) {
  return (
    <div className="ui-skeleton-list" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="ui-skeleton-row" aria-hidden="true" />
      ))}
    </div>
  );
}
