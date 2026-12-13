import { Link } from 'react-router-dom';

export function OverviewScreen() {
  return (
    <div className="fapp-overview-links">
      <section className="fapp-card fapp-stack">
        <h2 className="fapp-section-title">Giao và theo dõi công việc</h2>
        <Link to="/app/tasks/assign" className="fapp-btn fapp-btn-primary">Giao việc mới</Link>
        <Link to="/app/workspaces" className="fapp-btn fapp-btn-secondary">Theo dõi tiến độ theo workspace</Link>
      </section>
      <section className="fapp-card fapp-stack">
        <h2 className="fapp-section-title">Công việc được giao</h2>
        <Link to="/app/tasks" className="fapp-btn fapp-btn-secondary">Việc của tôi</Link>
        <Link to="/app/inbox" className="fapp-btn fapp-btn-secondary">Xem thông báo</Link>
      </section>
    </div>
  );
}
