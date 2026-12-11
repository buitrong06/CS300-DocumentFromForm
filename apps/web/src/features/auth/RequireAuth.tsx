import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { useAuth } from "./useAuth";

export function RequireAuth({ children }: { children: ReactNode }) {
  const { mode, status } = useAuth();
  const location = useLocation();

  if (mode === "dev") {
    return <>{children}</>;
  }

  if (status === "loading") {
    return (
      <p className="route-loading" role="status">
        Đang xác thực phiên đăng nhập…
      </p>
    );
  }

  if (status === "anonymous") {
    const target = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/login" state={{ from: target }} replace />;
  }

  return <>{children}</>;
}
