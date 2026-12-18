import type { ReactNode } from "react";

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-shell" lang="vi">
      <aside className="auth-brand-panel" aria-label="Giới thiệu DocFill">
        <div className="auth-brand-inner">
          <div className="auth-brand-mark">DF</div>
          <h1 className="auth-brand-title">DocFill</h1>
          <p className="auth-brand-subtitle">Document: Fill and Deliver</p>
          <ul className="auth-brand-list">
            <li>Chuẩn hóa thể thức theo Nghị định 30/2020/NĐ-CP</li>
            <li>Giao việc, phân quyền trường và tổng hợp nhiều cấp</li>
            <li>Xuất DOCX và PDF nhất quán từ biểu mẫu</li>
          </ul>
        </div>
      </aside>

      <main className="auth-form-panel">
        <div className="auth-form-slot">{children}</div>
      </main>
    </div>
  );
}
