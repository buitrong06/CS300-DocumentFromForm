import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { SkeletonList } from "../../shared/ui";
import { useAuth } from "./useAuth";

export function RequireAuth({ children }: { children: ReactNode }) {
  const { mode, status } = useAuth();
  const location = useLocation();

  if (mode === "dev") {
    return <>{children}</>;
  }

  if (status === "loading") {
    return <SkeletonList rows={4} label="Đang xác thực phiên đăng nhập…" />;
  }

  if (status === "anonymous") {
    const target = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/login" state={{ from: target }} replace />;
  }

  return <>{children}</>;
}
