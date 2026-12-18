import type { ReactNode } from "react";

interface PageHeaderProps {
  title: ReactNode;
  /** Small line above the title, e.g. "Workspace / Tổng quan". */
  sub?: ReactNode;
  /** Optional back control rendered above the title. */
  back?: ReactNode;
  /** Right-hand slot: page actions or the profile avatar. */
  right?: ReactNode;
}

/**
 * One page header for the whole app. The shell renders it for static routes
 * and the form pages render it for their dynamic titles, so every screen
 * shares the same header markup and styles.
 */
export function PageHeader({ title, sub, back, right }: PageHeaderProps) {
  return (
    <header className="app-page-header">
      <div>
        {back}
        <h1 className="app-heading">{title}</h1>
        {sub && <p className="app-subheading">{sub}</p>}
      </div>

      {right && <div className="app-header-right">{right}</div>}
    </header>
  );
}
