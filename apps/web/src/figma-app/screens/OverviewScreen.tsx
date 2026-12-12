import { Link } from 'react-router-dom';

export function OverviewScreen() {
  return (
    <div className="fapp-card fapp-actions">
      <Link to="/app/tasks/assign" className="fapp-btn fapp-btn-primary">Giao việc mới</Link>
      <Link to="/app/tasks" className="fapp-btn fapp-btn-secondary">Việc của tôi</Link>
      <Link to="/app/workspaces" className="fapp-btn fapp-btn-secondary">Theo dõi tiến độ theo workspace</Link>
      <Link to="/app/inbox" className="fapp-btn fapp-btn-secondary">Xem thông báo</Link>
    </div>
  );
}
