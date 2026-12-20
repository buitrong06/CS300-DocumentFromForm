import { useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import "./auth.css";

let authEntrancePlayed = false;

export function AuthLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [playEnter] = useState(() => {
    if (authEntrancePlayed) return false;
    authEntrancePlayed = true;
    return true;
  });

  return (
    <div className={`auth-shell${playEnter ? " auth-enter" : ""}`} lang="vi">
      <div className="auth-brand-bar">
        <div className="auth-brand-mark" aria-hidden="true">
          DF
        </div>
        <div>
          <p className="auth-brand-title">DocFill</p>
          <p className="auth-brand-subtitle">Document: Fill and Deliver</p>
        </div>
      </div>

      <aside className="auth-brand-panel" aria-label="Giới thiệu DocFill">
        <div className="auth-brand-inner">
          <div className="auth-brand-mark" aria-hidden="true">
            DF
          </div>
          <h1 className="auth-brand-title">DocFill</h1>
          <p className="auth-brand-subtitle">Document: Fill and Deliver</p>
          <ul className="auth-brand-list">
            <li>Chuẩn hóa thể thức theo Nghị định 30/2020/NĐ-CP</li>
            <li>Giao việc, phân quyền trường và tổng hợp nhiều cấp</li>
            <li>Xuất DOCX và PDF nhất quán từ biểu mẫu</li>
          </ul>
          <div className="auth-paper-stack" aria-hidden="true">
            <span className="auth-paper auth-paper-back" />
            <span className="auth-paper auth-paper-mid" />
            <span className="auth-paper auth-paper-front" />
          </div>
        </div>
      </aside>

      <main className="auth-form-panel">
        <div key={pathname} className="auth-form-slot auth-form-crossfade">
          {children}
        </div>
      </main>
    </div>
  );
}
