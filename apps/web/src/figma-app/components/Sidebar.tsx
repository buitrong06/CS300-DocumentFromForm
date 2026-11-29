import { Link, useLocation } from "react-router-dom";

import { SIDEBAR_NAV_ITEMS } from "../navigation";

export function Sidebar() {
  const { pathname } = useLocation();

  return (
    <aside className="fapp-sidebar">
      <div className="fapp-brand">
        <div className="fapp-brand-name">DOCUMENT</div>
        <div className="fapp-brand-sub">Không gian tài liệu</div>
      </div>

      <nav className="fapp-nav-section" aria-label="Điều hướng chính">
        {SIDEBAR_NAV_ITEMS.map(({ label, icon, path, matchPrefixes }) => {
          const active = matchPrefixes.some((prefix) => pathname.startsWith(prefix));
          return (
            <Link
              key={path}
              to={path}
              className={`fapp-nav-item${active ? " active" : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <span className="fapp-nav-icon" aria-hidden="true">{icon}</span>
              <span>{label}</span>
            </Link>
          );
        })}
        <Link className="fapp-nav-item" to="/prototype">Prototype PA02</Link>
      </nav>
    </aside>
  );
}
