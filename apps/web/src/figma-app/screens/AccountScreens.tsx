import { Link, useNavigate } from 'react-router-dom';
import { useAuth, userInitials } from '../../features/auth/useAuth';

/** Workspace selector — matches Figma 102:20 (Chọn workspace) */
export function WorkspaceScreen() {
  return (
    <>
      <div className="fapp-card" style={{ maxWidth: 620, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div className="fapp-section-title">CS300 · Team space</div>
          <p className="fapp-section-help">4 thành viên · Hoạt động hôm nay</p>
        </div>
        <span className="fapp-chip fapp-chip-green">Đang dùng</span>
      </div>

      <div className="fapp-actions">
        <Link to="/app/overview" className="fapp-btn fapp-btn-primary">Tiếp tục</Link>
        <button type="button" className="fapp-btn fapp-btn-secondary">Tạo workspace mới</button>
      </div>
    </>
  );
}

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
        <Link to="/app/workspace" className="fapp-btn fapp-btn-secondary">Đổi workspace</Link>
        <button type="button" className="fapp-btn fapp-btn-secondary" onClick={() => void handleSignOut()}>
          Đăng xuất
        </button>
      </div>
    </div>
  );
}
