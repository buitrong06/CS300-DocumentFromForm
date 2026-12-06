/** Presentation-only pieces of the Group B demo screens (Owner: TV2). */
import type { ReactNode } from "react";

import { MOCK_LABEL } from "./mockData";

/** Amber badge every mock section carries, so demo rows are never mistaken for real ones. */
export function MockBadge({ label }: { label?: string }) {
  return (
    <span className="fapp-demo-badge" title="Dữ liệu giả lập cho bản minh hoạ">
      {label ?? MOCK_LABEL} · Dữ liệu minh hoạ
    </span>
  );
}

export function MockNote({ children }: { children: ReactNode }) {
  return <p className="fapp-demo-note">{children}</p>;
}

export function MockLoading() {
  return <p>Đang tải dữ liệu minh hoạ…</p>;
}

export function MockError({ message }: { message: string }) {
  return (
    <p role="alert">
      {message}
      <MockNote>Bật “Dữ liệu minh hoạ” trong thanh bên để xem bản giả lập.</MockNote>
    </p>
  );
}
