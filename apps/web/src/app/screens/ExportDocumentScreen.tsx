import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { FillDocumentValues } from '../state';
import { DocumentPreviewCard } from '../DocumentPreviewCard';

interface ExportDocumentScreenProps {
  values: FillDocumentValues;
  onNotify: (title: string, detail: string) => void;
}

/**
 * Export Document — matches Figma 17:329 (Xuất tài liệu / Light).
 * Integrates live DocumentPreviewCard + DOCX/PDF format selection and download toast.
 */
export function ExportDocumentScreen({ values, onNotify }: ExportDocumentScreenProps) {
  const [format, setFormat] = useState<'DOCX' | 'PDF'>('DOCX');
  const [filename, setFilename] = useState('dang-ky-ten-dinh-danh-nguyen-minh-anh');

  return (
    <>
      <div>
        <div className="app-section-title" style={{ fontSize: 20 }}>Tài liệu đã sẵn sàng để tải</div>
        <p className="app-section-help">
          Bản xem trước dùng cùng định nghĩa trường đã duyệt. Tên tệp sẽ tự thêm đuôi tương ứng.
        </p>
      </div>

      <div className="app-two-col">
        <div className="app-card">
          <div className="app-field-group">
            <span className="app-field-label">Định dạng tải xuống</span>
            <div className="app-actions">
              {(['DOCX', 'PDF'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  className={`app-chip ${format === fmt ? 'app-chip-violet' : 'app-chip-gray'}`}
                  style={{ border: 'none', cursor: 'pointer' }}
                  onClick={() => setFormat(fmt)}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          <div className="app-field-group">
            <span className="app-field-label">Trạng thái kiểm tra</span>
            <div>
              <span className="app-chip app-chip-green">Sẵn sàng tải</span>
            </div>
          </div>

          <div className="app-field-group">
            <label className="app-field-label" htmlFor="export-filename">Tên tệp</label>
            <input
              id="export-filename"
              className="app-input"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
            />
            <span style={{ fontSize: 12, color: '#64748b' }}>
              Tệp xuất: {filename}.{format.toLowerCase()}
            </span>
          </div>
        </div>

        <DocumentPreviewCard values={values} title="Xem trước tài liệu" />
      </div>

      <div className="app-footer-bar">
        <Link to="/app/tasks/check" className="app-btn app-btn-secondary">← Quay lại kết quả</Link>
        <div className="app-actions">
          <button
            type="button"
            className="app-btn app-btn-secondary"
            onClick={() => onNotify('Đã tải PDF', `${filename}.pdf đã được tạo thành công.`)}
          >
            Tải PDF
          </button>
          <button
            type="button"
            className="app-btn app-btn-primary"
            onClick={() => onNotify('Đã tải DOCX', `${filename}.docx đã được tạo thành công.`)}
          >
            Tải DOCX
          </button>
        </div>
      </div>
    </>
  );
}
