import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { apiJson, getDevPersonaUid, setDevPersonaUid } from '../../shared/api/http';
import { setDemoMode, setDevEnabled, useDemoMode } from '../demoMode';
import { SIDEBAR_NAV_ITEMS } from '../navigation';

interface DevPersonaOption {
  id: number;
  firebase_uid: string;
  email: string;
  display_name: string;
}

export function Sidebar() {
  const { pathname } = useLocation();
  const demoMode = useDemoMode();
  const [personas, setPersonas] = useState<DevPersonaOption[]>([]);
  const [selectedUid, setSelectedUid] = useState<string>(() => getDevPersonaUid() ?? 'dev-user-001');

  useEffect(() => {
    let active = true;
    apiJson<DevPersonaOption[]>('/api/auth/dev-personas')
      .then((items) => {
        if (!active) return;
        setDevEnabled(true);
        setPersonas(items);
        if (!getDevPersonaUid() && items.length > 0) {
          setSelectedUid(items[0].firebase_uid);
        }
      })
      .catch(() => {
        // Hidden when the backend is not a development instance or is unreachable.
        if (active) setDevEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handlePersonaChange = (nextUid: string) => {
    setSelectedUid(nextUid);
    setDevPersonaUid(nextUid);
    window.location.reload();
  };

  const isActive = (prefixes: string[], id: string) => {
    if (id === 'overview' && (pathname === '/app' || pathname === '/app/')) return true;
    return prefixes.some((p) => pathname.startsWith(p));
  };

  return (
    <aside className="fapp-sidebar">
      <div className="fapp-brand">
        <div className="fapp-brand-name">EXTRACT FIELD</div>
        <div className="fapp-brand-sub">Không gian tài liệu</div>
      </div>

      <nav className="fapp-nav-section" aria-label="Điều hướng chính">
        {SIDEBAR_NAV_ITEMS.map(({ id, label, icon, path, matchPrefixes }) => (
          <Link
            key={id}
            to={path}
            className={`fapp-nav-item${isActive(matchPrefixes, id) ? ' active' : ''}`}
            aria-current={isActive(matchPrefixes, id) ? 'page' : undefined}
          >
            <span className="fapp-nav-icon" aria-hidden="true">{icon}</span>
            <span>{label}</span>
          </Link>
        ))}
      </nav>

      {personas.length > 0 && (
        <div className="fapp-workspace" style={{ marginBottom: 8 }}>
          <label htmlFor="dev-persona-select" className="fapp-workspace-note" style={{ display: 'block', marginBottom: 4 }}>
            Dev user
          </label>
          <select
            id="dev-persona-select"
            value={selectedUid}
            onChange={(e) => handlePersonaChange(e.target.value)}
            style={{ width: '100%', fontSize: 12, padding: '4px 6px' }}
          >
            {personas.map((persona) => (
              <option key={persona.firebase_uid} value={persona.firebase_uid}>
                {persona.display_name} ({persona.firebase_uid})
              </option>
            ))}
          </select>

          <label className="fapp-switch" htmlFor="dev-demo-mode" style={{ marginTop: 8 }}>
            <input
              id="dev-demo-mode"
              type="checkbox"
              checked={demoMode}
              onChange={(e) => setDemoMode(e.target.checked)}
            />
            <span>
              Dữ liệu minh hoạ <span className="fapp-demo-badge">MOCK_DATA</span>
            </span>
          </label>
        </div>
      )}

      <Link to="/app/workspace" className="fapp-workspace" aria-label="Chọn workspace">
        <div className="fapp-workspace-name">CS300 · Team space</div>
        <div className="fapp-workspace-note">4 thành viên online</div>
      </Link>
    </aside>
  );
}
