import { Link, useNavigate } from 'react-router-dom';
import { useAuth, userInitials } from '../../features/auth/useAuth';

/** Profile screen — matches Figma 102:51 (Hồ sơ cá nhân) */
export function ProfileScreen() {
  const { user, mode, signOut } = useAuth();
  const navigate = useNavigate();

  const displayName = user?.display_name ?? 'Dev User';
  const email = user?.email ?? 'dev@example.com';
  const initials = userInitials(displayName);

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="fapp-card" style={{ maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <div className="fapp-avatar" style={{ width: 68, height: 68, fontSize: 20, borderRadius: 16 }}>
          {initials}
        </div>
        <div>
          <div className="fapp-section-title" style={{ fontSize: 20 }}>{displayName}</div>
          <p className="fapp-section-help">
            {mode === 'firebase' ? 'Tài khoản Firebase đã xác thực' : 'Chế độ phát triển (Dev Bypass)'}
          </p>
        </div>
      </div>

      <div>
        <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 4 }}>Email</div>
        <div style={{ fontSize: 14.5, fontWeight: 500 }}>{email}</div>
      </div>

      <div className="fapp-actions">
        <Link to="/app/workspaces" className="fapp-btn fapp-btn-secondary">Mở danh sách workspace</Link>
        <button type="button" className="fapp-btn fapp-btn-secondary" onClick={() => void handleSignOut()}>
          Đăng xuất
        </button>
      </div>
    </div>
  );
}
