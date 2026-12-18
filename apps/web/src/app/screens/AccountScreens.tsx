import { Link, useNavigate } from 'react-router-dom';
import { useAuth, userInitials } from '../../features/auth/useAuth';

export interface ProfileScreenProps {
  onClose?: () => void;
  compact?: boolean;
}

/** Profile screen / header account popover (Hồ sơ cá nhân). */
export function ProfileScreen({ onClose, compact = false }: ProfileScreenProps) {
  const { user, mode, signOut } = useAuth();
  const navigate = useNavigate();

  const displayName = user?.display_name ?? 'Dev User';
  const email = user?.email ?? 'dev@example.com';
  const initials = userInitials(displayName);

  const handleSignOut = async () => {
    onClose?.();
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div
      className={compact ? undefined : 'app-card'}
      style={{
        maxWidth: compact ? undefined : 680,
        padding: compact ? '16px 20px' : undefined,
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? 16 : 24,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <div
          className="app-avatar"
          style={{
            width: compact ? 48 : 68,
            height: compact ? 48 : 68,
            fontSize: compact ? 16 : 20,
            borderRadius: '50%',
          }}
        >
          {initials}
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="app-section-title" style={{ fontSize: compact ? 17 : 20, margin: 0 }}>
            {displayName}
          </div>
          <p className="app-muted">
            {mode === 'firebase' ? 'Tài khoản Firebase đã xác thực' : 'Chế độ phát triển (Dev Bypass)'}
          </p>
        </div>
      </div>

      <div>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 4 }}>Email</div>
        <div style={{ fontSize: 14.5, fontWeight: 500, overflowWrap: 'anywhere' }}>{email}</div>
      </div>

      <div className="app-actions">
        <Link
          to="/app/workspaces"
          className="app-btn app-btn-secondary"
          onClick={() => onClose?.()}
        >
          Mở danh sách workspace
        </Link>
        <button
          type="button"
          className="app-btn app-btn-secondary"
          onClick={() => void handleSignOut()}
        >
          Đăng xuất
        </button>
      </div>
    </div>
  );
}
