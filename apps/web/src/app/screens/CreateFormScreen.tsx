import { Link } from 'react-router-dom';

/** Create Form — matches Figma 17:55 (Tạo biểu mẫu / Light) */
export function CreateFormScreen() {
  return (
    <>
      <div className="app-section-title">Chọn nguồn để bắt đầu.</div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 28 }}>
        <div className="app-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <span className="app-chip app-chip-violet" style={{ alignSelf: 'flex-start' }}>01</span>
          <div>
            <div className="app-section-title">Upload DOCX</div>
            <p className="app-section-help">Tải mẫu văn bản có sẵn lên workspace.</p>
          </div>
          <div style={{ marginTop: 'auto', paddingTop: 8 }}>
            <Link to="/app/forms/extract" className="app-btn app-btn-primary">Upload DOCX</Link>
          </div>
        </div>

        <div className="app-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <span className="app-chip app-chip-gray" style={{ alignSelf: 'flex-start' }}>02</span>
          <div>
            <div className="app-section-title">Tạo từ preset</div>
            <p className="app-section-help">Bắt đầu từ một preset đã được duyệt.</p>
          </div>
          <div style={{ marginTop: 'auto', paddingTop: 8 }}>
            <Link to="/app/forms/config" className="app-btn app-btn-secondary">Tạo từ preset</Link>
          </div>
        </div>
      </div>

      <div className="app-footer-bar">
        <Link to="/app/forms" className="app-btn app-btn-secondary">Quay lại biểu mẫu</Link>
      </div>
    </>
  );
}
