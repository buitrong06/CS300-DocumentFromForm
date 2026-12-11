import type { ReactNode } from "react";

import "../../figma-app/styles.css";

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        minHeight: "100dvh",
        background: "#f6f7fb",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "32px 20px",
        gap: 20,
      }}
      lang="vi"
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div
          className="fapp-avatar"
          style={{ width: 40, height: 40, fontSize: 15, borderRadius: 12 }}
        >
          DF
        </div>
        <div>
          <div style={{ fontSize: 19, fontWeight: 800, color: "#111827", lineHeight: 1.2 }}>
            DocFill
          </div>
          <div style={{ fontSize: 12.5, color: "#64748b" }}>Document: Fill and Deliver</div>
        </div>
      </div>

      {children}
    </div>
  );
}
