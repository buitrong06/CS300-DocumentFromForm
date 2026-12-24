export interface SkeletonFormProps {
  label?: string;
  fields?: number;
}

/** Label and input placeholders matching a create/edit form. */
export function SkeletonForm({ label = "Đang tải…", fields = 4 }: SkeletonFormProps) {
  return (
    <div className="ui-skeleton-form" role="status" aria-label={label}>
      {Array.from({ length: fields }, (_, index) => (
        <div key={index} className="ui-skeleton-field" aria-hidden="true">
          <div className="ui-skeleton-label" />
          <div className="ui-skeleton-row" />
        </div>
      ))}
    </div>
  );
}
